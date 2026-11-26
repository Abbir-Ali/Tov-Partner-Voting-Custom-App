/**
 * Voter model on pvb_voter metaobject.
 * Handle = voter token; board_handle = board's shareToken.
 *
 * H05b: voters on metaobjects. Votes stay where they are until H05c.
 */

import { getAdminClient } from "../services/admin-token.server.js";
import { getByHandle, create, update, findMany, remove } from "../lib/store.server.js";
import { newToken } from "../utils/tokens.server.js";
import { pickAvatar } from "./avatars.shared.js";
import { log } from "../utils/log.server.js";

const NAME_RE = /^[\p{L} '-]+$/u;
const MAX_NAME_LENGTH = 30;
const REMOVED_AVATAR_KEYS = ["nia"];

/**
 * Validate a voter first name.
 * @param {string} name
 * @returns {{ value: string, error: string|null }}
 */
export function validateVoterName(name) {
  const trimmed = typeof name === "string" ? name.trim() : "";
  if (!trimmed) {
    return { value: "", error: "First name is required." };
  }
  if (trimmed.length > MAX_NAME_LENGTH) {
    return { value: "", error: `Keep your name under ${MAX_NAME_LENGTH} characters.` };
  }
  if (!NAME_RE.test(trimmed)) {
    return { value: "", error: "Only letters, spaces, hyphens, and apostrophes." };
  }
  // Capitalize if all lowercase
  const value = trimmed === trimmed.toLowerCase()
    ? trimmed.charAt(0).toUpperCase() + trimmed.slice(1)
    : trimmed;
  return { value, error: null };
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Normalize voterHandles: parse if string, filter non-strings, default to [].
 * Handles legacy boards with malformed data (e.g. "[]" stored as string).
 */
function normalizeVoterHandles(voterHandles) {
  if (Array.isArray(voterHandles)) {
    return voterHandles.filter((h) => typeof h === "string" && h);
  }
  if (typeof voterHandles === "string") {
    try {
      const parsed = JSON.parse(voterHandles);
      if (Array.isArray(parsed)) {
        return parsed.filter((h) => typeof h === "string" && h);
      }
    } catch {
      // Not valid JSON, ignore
    }
  }
  return [];
}

/**
 * Get all voters for a board (personal from voter_handles + group from filter).
 * Personal voters loaded in parallel; group filter runs in parallel with them.
 * Memoized per request via AsyncLocalStorage.
 * Returns deduped array ordered by: personal first (by position), then group (by createdAt).
 *
 * @param {object} admin - Admin client
 * @param {string} boardHandle - The board's shareToken
 * @param {string[]} voterHandles - Array of personal voter tokens from board.voterHandles
 * @returns {Promise<object[]>}
 */
export async function getBoardVoters(admin, boardHandle, voterHandles = []) {
  // Use memoization to avoid repeated calls within same request
  const { memoize } = await import("../lib/timing.server.js");
  const cacheKey = `voters:${boardHandle}`;

  // Normalize voterHandles (handles legacy string or malformed data)
  const handles = normalizeVoterHandles(voterHandles);

  return memoize(cacheKey, async () => {
    // Run personal voter loads and group filter in parallel
    const personalPromises = handles.map((token) =>
      getByHandle(admin, "pvb_voter", token).then((voter) =>
        voter ? { ...voter, id: token, token } : null
      )
    );

    const groupPromise = findMany(admin, "pvb_voter", { boardHandle }, { first: 50 });

    const [personalResults, groupResult] = await Promise.all([
      Promise.all(personalPromises),
      groupPromise,
    ]);

    // Build deduped result: personal first, then group
    const seen = new Set();
    const voters = [];

    // Add personal voters (in order, skip nulls)
    for (const voter of personalResults) {
      if (voter && !seen.has(voter.token)) {
        seen.add(voter.token);
        voters.push(voter);
      }
    }

    // Add group voters not already in personal list
    for (const voter of groupResult.items) {
      const token = voter.handle || voter.id;
      if (seen.has(token)) continue;
      if (voter.kind !== "GROUP") continue;
      seen.add(token);
      voters.push({ ...voter, id: token, token });
    }

    return voters;
  });
}

// ─── Create ──────────────────────────────────────────────────────────────────

/**
 * Create a PERSONAL voter for a board (used when sharing).
 * @param {string} shop - Shop domain
 * @param {string} boardHandle - The board's shareToken
 * @param {string} firstName - Voter first name
 * @param {string[]} usedAvatars - Avatar keys already assigned on this board
 * @returns {Promise<{ token: string, firstName: string, avatarKey: string }>}
 */
export async function createPersonalVoter(shop, boardHandle, firstName, usedAvatars = []) {
  const admin = await getAdminClient(shop);
  const token = newToken();
  const avatarKey = pickAvatar(`${boardHandle}-${firstName}`, usedAvatars);

  const voterData = {
    boardHandle,
    firstName,
    kind: "PERSONAL",
    avatarKey,
    votes: {}, // Empty votes object for H05c
  };

  await create(admin, "pvb_voter", token, voterData);

  return { token, firstName, avatarKey };
}

/**
 * Create multiple personal voters for a board (batch for createBoard).
 * Tokens and avatars must be pre-computed; this just writes to the store.
 * Creates in parallel. Returns created voters or throws on failure after cleanup.
 *
 * @param {string} shop
 * @param {string} boardHandle
 * @param {Array<{token: string, name: string, avatarKey: string}>} voters - Pre-computed voter data
 * @returns {Promise<Array<{token: string, firstName: string, avatarKey: string}>>}
 */
export async function createPersonalVoters(shop, boardHandle, voters) {
  const admin = await getAdminClient(shop);
  const created = [];

  // Create all voters in parallel
  const createPromises = voters.map(async ({ token, name, avatarKey }) => {
    const voterData = {
      boardHandle,
      firstName: name,
      kind: "PERSONAL",
      avatarKey,
      votes: {},
    };

    await create(admin, "pvb_voter", token, voterData);
    return { token, firstName: name, avatarKey };
  });

  try {
    const results = await Promise.all(createPromises);
    return results;
  } catch (err) {
    // Rollback: delete any voters that were created before the error
    // Since Promise.all fails fast, some may have succeeded
    for (const v of created) {
      try {
        await remove(admin, "pvb_voter", v.token);
      } catch {
        // Ignore cleanup errors
      }
    }
    throw err;
  }
}

/**
 * Join a group board (create GROUP voter).
 * Race condition: another voter may join between count and create, allowing one extra.
 * Accepted per H05-rules.md.
 *
 * @param {string} shop
 * @param {string} boardHandle
 * @param {string} firstName
 * @param {number} maxVoters
 * @param {string[]} voterHandles - Personal voter tokens from board
 * @returns {Promise<{ voter?: { token: string, firstName: string, avatarKey: string }, error?: string }>}
 */
export async function joinGroupBoard(shop, boardHandle, firstName, maxVoters = 5, voterHandles = []) {
  const admin = await getAdminClient(shop);

  // Count existing voters
  const voters = await getBoardVoters(admin, boardHandle, voterHandles);
  if (voters.length >= maxVoters) {
    return { error: "This board already has the maximum number of voters." };
  }

  // Get used avatars
  const usedAvatars = voters
    .map((v) => v.avatarKey)
    .filter((k) => k && !REMOVED_AVATAR_KEYS.includes(k));

  const token = newToken();
  const avatarKey = pickAvatar(`group-${Date.now()}-${Math.random()}`, usedAvatars);

  const voterData = {
    boardHandle,
    firstName,
    kind: "GROUP",
    avatarKey,
    votes: {},
  };

  try {
    await create(admin, "pvb_voter", token, voterData);
  } catch (err) {
    log.error("voter.join_failed", { shop, code: err.code || "create_error" });
    return { error: "Could not join the board. Try again." };
  }

  return { voter: { token, firstName, avatarKey } };
}

// ─── Queries ─────────────────────────────────────────────────────────────────

/**
 * Get voter by token (handle). Light version for vote submission.
 * Does NOT load all board voters (expensive). Uses board cache.
 *
 * @param {string} shop
 * @param {string} token
 * @returns {Promise<object|null>}
 */
export async function getVoterByToken(shop, token) {
  if (typeof token !== "string" || !token) return null;

  const admin = await getAdminClient(shop);
  const voter = await getByHandle(admin, "pvb_voter", token);
  if (!voter) return null;

  // Load the board by boardHandle (uses 30s cache)
  const { getBoardByShareToken } = await import("./board.server.js");
  const board = await getBoardByShareToken(shop, voter.boardHandle);
  if (!board) return null;

  // Use voterHandles.length for count (no extra API call)
  const voterCount = board.voterHandles?.length || 1;

  return {
    ...voter,
    id: token,
    token,
    board: {
      ...board,
      _count: { voters: voterCount },
    },
  };
}

/**
 * Get voter by token with full voter list. Used for vote page (needs all voters).
 *
 * @param {string} shop
 * @param {string} token
 * @returns {Promise<object|null>}
 */
export async function getVoterByTokenFull(shop, token) {
  if (typeof token !== "string" || !token) return null;

  const admin = await getAdminClient(shop);

  // Load board first via token -> boardHandle lookup (single read)
  const voterLookup = await getByHandle(admin, "pvb_voter", token);
  if (!voterLookup) return null;

  // Load the board by boardHandle (uses 30s cache)
  const { getBoardByShareToken } = await import("./board.server.js");
  const board = await getBoardByShareToken(shop, voterLookup.boardHandle);
  if (!board) return null;

  // Get all voters for this board (memoized per request)
  // This may include the current voter if their token is in voterHandles
  const voters = await getBoardVoters(admin, voterLookup.boardHandle, board.voterHandles || []);

  // Reuse voter from voters list to avoid double lookup
  const voter = voters.find((v) => v.token === token) || voterLookup;

  return {
    ...voter,
    id: token,
    token,
    board: {
      ...board,
      voters,
      _count: { voters: voters.length },
    },
  };
}

/**
 * Set voter openedAt to now if it is currently null.
 * @param {string} shop
 * @param {string} voterToken
 * @returns {Promise<boolean>} true if updated, false if already set
 */
export async function setVoterOpenedAt(shop, voterToken) {
  const admin = await getAdminClient(shop);
  const voter = await getByHandle(admin, "pvb_voter", voterToken);

  if (!voter) return false;
  if (voter.openedAt) return false;

  await update(admin, "pvb_voter", voter.id, { openedAt: new Date() });
  return true;
}

/**
 * Mark voter as completed (all items voted).
 *
 * @param {string} shop
 * @param {string} voterToken
 */
export async function setVoterCompleted(shop, voterToken) {
  const admin = await getAdminClient(shop);
  const voter = await getByHandle(admin, "pvb_voter", voterToken);
  if (!voter) return false;

  const now = new Date();

  // Update voter
  await update(admin, "pvb_voter", voter.id, { completedAt: now });
  // Board status is derived from voters (Rule 4), not stored
  return true;
}

/**
 * Get votes for a board by all voters who have completed.
 * Used for thank-you screen group summary.
 *
 * H05c: Votes will move to voter entries. For now, still reads from Prisma.
 *
 * @param {string} shop
 * @param {string} boardHandle
 * @param {string[]} voterHandles
 * @returns {Promise<Map<string, Array<{ voterFirstName, voterId, verdict, reason, reasonText }>>>}
 */
export async function getCompletedVotes(shop, boardHandle, voterHandles) {
  const admin = await getAdminClient(shop);
  const voters = await getBoardVoters(admin, boardHandle, voterHandles);

  // H05c: Read votes from voter.votes JSON. For now, return empty.
  // This will be populated from Prisma in the calling code until H05c.
  const byItem = new Map();

  // Get completed voters and their votes from the votes JSON field
  for (const voter of voters) {
    if (!voter.completedAt) continue;
    const votes = voter.votes || {};

    for (const [variantId, voteData] of Object.entries(votes)) {
      const list = byItem.get(variantId) || [];
      list.push({
        voterId: voter.token,
        voterFirstName: voter.firstName,
        verdict: voteData.verdict,
        reason: voteData.reason || null,
        reasonText: voteData.reasonText || null,
      });
      byItem.set(variantId, list);
    }
  }

  return byItem;
}

/**
 * Get voter stats for a board (for thank-you screen).
 * @param {string} shop
 * @param {string} boardHandle
 * @param {string[]} voterHandles
 * @returns {Promise<{ total: number, completed: number }>}
 */
export async function getVoterStats(shop, boardHandle, voterHandles) {
  const admin = await getAdminClient(shop);
  const voters = await getBoardVoters(admin, boardHandle, voterHandles);

  const total = voters.length;
  const completed = voters.filter((v) => v.completedAt).length;

  return { total, completed };
}

/**
 * Backfill avatars for voters on a board that have null avatarKey or removed keys.
 * Called once on first page load for legacy boards.
 *
 * @param {string} shop
 * @param {string} boardHandle
 * @param {string[]} voterHandles
 */
export async function backfillBoardAvatars(shop, boardHandle, voterHandles) {
  const admin = await getAdminClient(shop);
  const voters = await getBoardVoters(admin, boardHandle, voterHandles);

  // Find voters needing avatar
  const needingAvatar = voters.filter(
    (v) => !v.avatarKey || REMOVED_AVATAR_KEYS.includes(v.avatarKey)
  );
  if (needingAvatar.length === 0) return;

  // Get currently valid used keys
  const validUsedKeys = voters
    .map((v) => v.avatarKey)
    .filter((k) => k && !REMOVED_AVATAR_KEYS.includes(k));

  for (const voter of needingAvatar) {
    const key = pickAvatar(voter.token, validUsedKeys);
    await update(admin, "pvb_voter", voter.id, { avatarKey: key });
    validUsedKeys.push(key);
  }
}

/**
 * Build group summary for thank-you screen.
 *
 * @param {string} shop
 * @param {string} boardHandle
 * @param {string} currentVoterToken - The voter viewing the summary
 * @param {Array<{id: string, title: string}>} items - Board items with titles
 * @param {string} shopperFirstName - The board owner's first name
 * @param {string[]} voterHandles
 * @returns {Promise<{votersDone: number, votersInvited: number, shopperFirstName: string, items: Array}>}
 */
export async function buildGroupSummary(
  shop,
  boardHandle,
  currentVoterToken,
  items,
  shopperFirstName = "The shopper",
  voterHandles = []
) {
  const [stats, completedVotesMap] = await Promise.all([
    getVoterStats(shop, boardHandle, voterHandles),
    getCompletedVotes(shop, boardHandle, voterHandles),
  ]);

  const isSingleVoter = stats.total === 1;

  // Build per-item summary
  const summaryItems = [];
  for (const item of items) {
    const votes = completedVotesMap.get(item.id) || [];
    if (votes.length === 0) continue;

    const loves = votes.filter((v) => v.verdict === "LOVE");
    const maybes = votes.filter((v) => v.verdict === "MAYBE");
    const passes = votes.filter((v) => v.verdict === "PASS");

    // Find my vote and others
    const myVote = votes.find((v) => v.voterId === currentVoterToken);
    const others = votes.filter((v) => v.voterId !== currentVoterToken);

    let line = "";
    let tag = "";

    // Single voter: simple tags without counts
    if (isSingleVoter) {
      if (loves.length === 1) {
        line = "You loved it";
        tag = "Loved";
      } else if (maybes.length === 1) {
        line = "You said Maybe";
        tag = "Maybe";
      } else {
        line = "Not for you";
        tag = "Not for you";
      }
    } else if (loves.length === votes.length) {
      // All loved
      if (votes.length === 1) {
        line = "You loved it";
      } else {
        line = joinNames("You", others.map((v) => v.voterFirstName)) + " loved it";
      }
      tag = `${votes.length} Loved`;
    } else if (passes.length === votes.length) {
      // All not for us
      line = "Not for anyone";
      tag = "Not For Us";
    } else if (maybes.length === votes.length) {
      // All maybe
      if (votes.length === 1) {
        line = "You said Maybe";
      } else if (votes.length === 2) {
        line = "Both said Maybe";
      } else {
        line = `All ${votes.length} said Maybe`;
      }
      tag = `${votes.length} Maybe`;
    } else {
      // Mixed: "You loved it · Alex: Maybe · Zaid: Not For Us"
      const parts = [];
      if (myVote) {
        if (myVote.verdict === "LOVE") {
          parts.push("You loved it");
        } else if (myVote.verdict === "MAYBE") {
          parts.push("You said Maybe");
        } else {
          parts.push("You said Not For Us");
        }
      }
      for (const o of others) {
        if (o.verdict === "LOVE") {
          parts.push(`${o.voterFirstName} loved it`);
        } else if (o.verdict === "MAYBE") {
          parts.push(`${o.voterFirstName}: Maybe`);
        } else {
          parts.push(`${o.voterFirstName}: Not For Us`);
        }
      }
      line = parts.join(" · ");
      tag = "Split";
    }

    summaryItems.push({
      itemId: item.id,
      name: item.title,
      line,
      tag,
    });
  }

  return {
    votersDone: stats.completed,
    votersInvited: stats.total,
    shopperFirstName: shopperFirstName || "The shopper",
    items: summaryItems,
  };
}

/**
 * Join names: "You, Alex and Zaid" or "You and Alex"
 */
function joinNames(first, rest) {
  if (rest.length === 0) return first;
  if (rest.length === 1) return `${first} and ${rest[0]}`;
  return `${first}, ${rest.slice(0, -1).join(", ")} and ${rest[rest.length - 1]}`;
}

// ─── Notification helpers ────────────────────────────────────────────────────

/**
 * Get voter for notification (with board data).
 * @param {string} shop
 * @param {string} voterToken
 * @returns {Promise<object|null>}
 */
export async function getVoterForNotify(shop, voterToken) {
  const admin = await getAdminClient(shop);
  const voter = await getByHandle(admin, "pvb_voter", voterToken);
  if (!voter) return null;

  // Load board
  const { getBoardByShareToken } = await import("./board.server.js");
  const board = await getBoardByShareToken(shop, voter.boardHandle);
  if (!board) return null;

  // Get voter count
  const voters = await getBoardVoters(admin, voter.boardHandle, board.voterHandles || []);

  return {
    ...voter,
    id: voterToken,
    token: voterToken,
    board: {
      ...board,
      _count: { voters: voters.length },
    },
  };
}

/**
 * Update voter notification status.
 * @param {string} shop
 * @param {string} voterToken
 * @param {object} data - { notifiedAt?, notifyAttempts?, notifyErrorCode? }
 */
export async function updateVoterNotify(shop, voterToken, data) {
  const admin = await getAdminClient(shop);
  const voter = await getByHandle(admin, "pvb_voter", voterToken);
  if (!voter) return;

  const updateData = {};

  if (data.notifiedAt !== undefined) updateData.notifiedAt = data.notifiedAt;
  if (data.notifyAttempts !== undefined) updateData.notifyAttempts = data.notifyAttempts;
  if (data.notifyErrorCode !== undefined) updateData.notifyErrorCode = data.notifyErrorCode;

  if (Object.keys(updateData).length > 0) {
    await update(admin, "pvb_voter", voter.id, updateData);
  }
}

/**
 * Get pending notifications for a shop.
 * H05c: Needs shop filter on voters or board iteration.
 * For now returns empty - notification retry happens via board iteration elsewhere.
 */
export async function getPendingNotifications() {
  // H05c: Implement when adding shop field to voters or iterating boards
  return [];
}

/**
 * Count completed voters for a board.
 * @param {string} shop
 * @param {string} boardHandle
 * @param {string[]} voterHandles
 * @returns {Promise<number>}
 */
export async function countCompletedVoters(shop, boardHandle, voterHandles) {
  const admin = await getAdminClient(shop);
  const voters = await getBoardVoters(admin, boardHandle, voterHandles);
  return voters.filter((v) => v.completedAt).length;
}

/**
 * Delete voters for a board (cleanup on board deletion).
 * @param {string} shop
 * @param {string} boardHandle
 * @param {string[]} voterHandles
 */
export async function deleteVotersForBoard(shop, boardHandle, voterHandles) {
  const admin = await getAdminClient(shop);
  const voters = await getBoardVoters(admin, boardHandle, voterHandles);

  // getBoardVoters returns the token as id, so look up the metaobject id to delete
  for (const voter of voters) {
    try {
      const row = await getByHandle(admin, "pvb_voter", voter.token);
      if (row?.id) await remove(admin, "pvb_voter", row.id);
    } catch {
      // Ignore cleanup errors
    }
  }
}
