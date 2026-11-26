/**
 * Vote model: submit and manage votes on board items.
 * H05c: Votes stored in voter entry's votes JSON field on metaobjects.
 * Per-voter lock prevents lost updates during fast swiping.
 *
 * Note: Run one app instance, or the per-voter lock must move to a shared
 * store (e.g. Redis).
 */

import { sendVotingCompleted } from "../services/notify.server.js";
import { log } from "../utils/log.server.js";
import {
  VERDICTS,
  VOTE_ERRORS,
  RATE_LIMIT_MULTIPLIER,
  RATE_LIMIT_WINDOW_MS,
} from "./vote.shared.js";
import { isValidReason } from "./reasons.shared.js";
import {
  getVoterByToken,
  getBoardVoters,
  countCompletedVoters,
} from "./voter.server.js";
import { getBoardByShareToken } from "./board.server.js";
import { getAdminClient } from "../services/admin-token.server.js";
import { getByHandle, update } from "../lib/store.server.js";
import { acquireLock } from "../lib/keyed-lock.server.js";
import { track } from "../lib/analytics.server.js";

export { VERDICTS, VOTE_ERRORS };

// PII patterns: email and phone (US/intl formats)
const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PHONE_PATTERN = /(?:\+?\d{1,3}[-.\s]?)?\(?\d{2,4}\)?[-.\s]?\d{2,4}[-.\s]?\d{2,9}/g;

/**
 * Sanitize reasonText: trim, collapse whitespace, strip PII.
 * @param {string} text
 * @returns {string|null}
 */
function sanitizeReasonText(text) {
  if (!text || typeof text !== "string") return null;
  let clean = text.trim().replace(/\s+/g, " ");
  if (clean.length > 120) clean = clean.slice(0, 120);
  clean = clean.replace(EMAIL_PATTERN, "…");
  clean = clean.replace(PHONE_PATTERN, "…");
  return clean || null;
}

/**
 * Count votes by verdict from voter.votes JSON.
 */
function countVotes(votes) {
  const counts = { love: 0, maybe: 0, pass: 0 };
  for (const voteData of Object.values(votes || {})) {
    const v = voteData.verdict?.toLowerCase();
    if (v && counts[v] !== undefined) counts[v]++;
  }
  return counts;
}

/**
 * Submit a vote for a board item by a voter.
 * Uses per-voter lock to prevent lost updates during fast swiping.
 *
 * H05c: Votes stored in voter.votes JSON on metaobject.
 * Rate limit stored on voter entry (voteWrites, voteWindowStart).
 * Optimized: single voter read inside lock, board from cache.
 *
 * @param {{ shop: string, voterToken: string, itemId: string, verdict: string, reason?: string, reasonText?: string, settings: object }}
 * @returns {{ ok: true, data: object } | { ok: false, error: { code: string, status: number } }}
 */
export async function submitVote({ shop, voterToken, itemId, verdict, reason, reasonText, settings }) {
  // Validate verdict
  if (!VERDICTS.includes(verdict)) {
    return { ok: false, error: { code: VOTE_ERRORS.INVALID, status: 400 } };
  }

  // Validate reason if provided
  if (reason && !isValidReason(verdict, reason, settings.reasonChips, false)) {
    return { ok: false, error: { code: VOTE_ERRORS.INVALID, status: 400 } };
  }

  // Check if feature is enabled
  if (!settings.enabled) {
    return { ok: false, error: { code: VOTE_ERRORS.DISABLED, status: 404 } };
  }

  const now = new Date();
  const windowStart = new Date(now.getTime() - RATE_LIMIT_WINDOW_MS);

  // Acquire per-voter lock for read-modify-write
  const release = await acquireLock(voterToken);
  try {
    const admin = await getAdminClient(shop);

    // Single voter read inside lock
    const voter = await getByHandle(admin, "pvb_voter", voterToken);
    if (!voter) {
      return { ok: false, error: { code: VOTE_ERRORS.NOT_FOUND, status: 404 } };
    }

    // Voter already completed: no more votes allowed
    if (voter.completedAt) {
      return { ok: false, error: { code: VOTE_ERRORS.LOCKED, status: 409 } };
    }

    // Get board from cache (30s TTL)
    const board = await getBoardByShareToken(shop, voter.boardHandle);
    if (!board || board.shop !== shop) {
      return { ok: false, error: { code: VOTE_ERRORS.NOT_FOUND, status: 404 } };
    }

    // Check expiry
    if (board.expiresAt < new Date()) {
      return { ok: false, error: { code: VOTE_ERRORS.EXPIRED, status: 410 } };
    }

    // Check board status
    if (board.status !== "SHARED" && board.status !== "VOTED") {
      return { ok: false, error: { code: VOTE_ERRORS.NOT_FOUND, status: 404 } };
    }

    // Verify itemId belongs to this board
    const item = board.items?.find((i) => i.id === itemId);
    if (!item) {
      return { ok: false, error: { code: VOTE_ERRORS.INVALID, status: 400 } };
    }

    const totalItems = board.items.length;
    const maxWrites = totalItems * RATE_LIMIT_MULTIPLIER;

    // Rate limit check (stored on voter entry)
    const voterVoteWindowStart = voter.voteWindowStart
      ? new Date(voter.voteWindowStart)
      : null;
    const voterVoteWrites = voter.voteWrites || 0;

    if (
      voterVoteWindowStart &&
      voterVoteWindowStart > windowStart &&
      voterVoteWrites >= maxWrites
    ) {
      return { ok: false, error: { code: VOTE_ERRORS.RATE_LIMITED, status: 429 } };
    }

    // Get current votes
    const votes = voter.votes || {};
    const existingVote = votes[itemId];
    const verdictChanged = existingVote && existingVote.verdict !== verdict;

    // Build new vote data
    const effectiveReason = verdictChanged
      ? null
      : reason !== undefined
        ? reason || null
        : existingVote?.reason || null;
    const sanitizedText =
      effectiveReason === "other" && reasonText !== undefined
        ? sanitizeReasonText(reasonText)
        : verdictChanged
          ? null
          : reasonText !== undefined
            ? sanitizeReasonText(reasonText)
            : existingVote?.reasonText || null;

    votes[itemId] = {
      verdict,
      reason: effectiveReason,
      reasonText: effectiveReason === "other" ? sanitizedText : null,
      updatedAt: now.toISOString(),
    };

    // Update rate limit
    const shouldReset = !voterVoteWindowStart || voterVoteWindowStart <= windowStart;
    const newVoteWrites = shouldReset ? 1 : voterVoteWrites + 1;
    const newVoteWindowStart = shouldReset ? now : voterVoteWindowStart;

    // Check if voter just completed
    const votedCount = Object.keys(votes).length;
    const wasCompleted = !!voter.completedAt;
    const justCompleted = votedCount === totalItems && !wasCompleted;

    // Build update data
    const updateData = {
      votes,
      voteWrites: newVoteWrites,
      voteWindowStart: newVoteWindowStart,
    };

    if (justCompleted) {
      updateData.completedAt = now;
    }

    // Write to metaobject
    await update(admin, "pvb_voter", voter.id, updateData);

    // Count votes for response
    const counts = countVotes(votes);

    // Build result
    const voterCount = board.voterHandles?.length || 1;
    const result = {
      voterCompleted: justCompleted,
      boardHandle: board.shareToken,
      voterToken,
      voterFirstName: voter.firstName,
      voted: votedCount,
      total: totalItems,
      counts,
      votersTotal: voterCount,
    };

    return { ok: true, data: result, _postProcess: justCompleted ? { shop, result } : null };
  } finally {
    release();
  }
}

/**
 * Post-process after submitVote: completion events and notification.
 * Called outside the lock to avoid holding it during network calls.
 */
export async function postProcessVote(shop, result) {
  if (!result.voterCompleted) return null;

  // Get board for boardRef and counts
  const board = await getBoardByShareToken(shop, result.boardHandle);
  if (!board) return null;

  // Get completed voter count
  const completedCount = await countCompletedVoters(
    shop,
    result.boardHandle
  );

  // Record analytics event (use boardRef, not shareToken)
  track(shop, {
    type: "vote_completed",
    boardRef: board.boardRef,
    meta: {
      votersDone: completedCount,
      votersInvited: result.votersTotal,
    },
  });

  // Fire notification (fire-and-forget, but log errors)
  sendVotingCompleted(result.voterToken, result.boardHandle, shop).catch((err) => {
    log.error("notify.fire_and_forget_failed", { error: err?.code || "unknown" });
  });

  // Build group summary for thank-you screen
  const { buildGroupSummary } = await import("./voter.server.js");
  const items = board.items?.map((item) => ({ id: item.id, title: "" })) || [];
  const groupSummary = await buildGroupSummary(
    shop,
    result.boardHandle,
    result.voterToken,
    items,
    board.ownerFirstName,
    board.voterHandles || []
  );

  return groupSummary;
}

/**
 * Delete a single vote for a voter + item (undo).
 * Returns { ok: true } if deleted or not found (idempotent).
 * Returns LOCKED if voter already completed.
 *
 * H05c: Uses per-voter lock and metaobject storage.
 *
 * @param {{ shop: string, voterToken: string, itemId: string }}
 */
export async function deleteVote({ shop, voterToken, itemId }) {
  if (!voterToken || !itemId) {
    return { ok: false, error: { code: VOTE_ERRORS.INVALID, status: 400 } };
  }

  // Load voter with board
  const voter = await getVoterByToken(shop, voterToken);
  if (!voter) {
    return { ok: false, error: { code: VOTE_ERRORS.NOT_FOUND, status: 404 } };
  }

  const board = voter.board;
  if (!board || board.shop !== shop) {
    return { ok: false, error: { code: VOTE_ERRORS.NOT_FOUND, status: 404 } };
  }

  if (board.expiresAt < new Date()) {
    return { ok: false, error: { code: VOTE_ERRORS.EXPIRED, status: 410 } };
  }

  // Voter marked complete: do not allow undo (notification may have been sent)
  if (voter.completedAt) {
    return { ok: false, error: { code: VOTE_ERRORS.LOCKED, status: 409 } };
  }

  // Acquire per-voter lock
  const release = await acquireLock(voterToken);
  try {
    const admin = await getAdminClient(shop);

    // Re-fetch inside lock
    const freshVoter = await getByHandle(admin, "pvb_voter", voterToken);
    if (!freshVoter) {
      return { ok: false, error: { code: VOTE_ERRORS.NOT_FOUND, status: 404 } };
    }

    // Check completion again inside lock
    if (freshVoter.completedAt) {
      return { ok: false, error: { code: VOTE_ERRORS.LOCKED, status: 409 } };
    }

    // Remove vote from votes JSON
    const votes = { ...(freshVoter.votes || {}) };
    delete votes[itemId];

    await update(admin, "pvb_voter", freshVoter.id, { votes });

    return { ok: true };
  } finally {
    release();
  }
}

/**
 * Get votes for a specific voter (from metaobject).
 * Returns array in legacy format for vote page compatibility.
 *
 * @param {string} shop
 * @param {string} voterToken
 * @returns {Promise<Array<{ boardItemId: string, verdict: string }>>}
 */
export async function getVotesForVoter(shop, voterToken) {
  const voter = await getVoterByToken(shop, voterToken);
  if (!voter) return [];

  const votes = voter.votes || {};
  return Object.entries(votes).map(([itemId, data]) => ({
    boardItemId: itemId,
    verdict: data.verdict,
    reason: data.reason || null,
    reasonText: data.reasonText || null,
  }));
}

/**
 * Get all votes for a board (for results page).
 * Reads from all voters' votes JSON fields.
 *
 * @param {string} shop
 * @param {string} boardHandle
 * @param {string[]} voterHandles
 * @returns {Promise<Array<{ boardItemId, verdict, reason, reasonText, voter: { id, firstName } }>>}
 */
export async function getVotesForBoard(shop, boardHandle, voterHandles = []) {
  const admin = await getAdminClient(shop);
  const voters = await getBoardVoters(admin, boardHandle, voterHandles);

  const allVotes = [];
  for (const voter of voters) {
    const votes = voter.votes || {};
    for (const [itemId, data] of Object.entries(votes)) {
      allVotes.push({
        boardItemId: itemId,
        verdict: data.verdict,
        reason: data.reason || null,
        reasonText: data.reasonText || null,
        voter: {
          id: voter.token,
          firstName: voter.firstName,
        },
      });
    }
  }

  return allVotes;
}
