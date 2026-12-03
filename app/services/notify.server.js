/**
 * Klaviyo notification service for "voting done" emails.
 * Sends events to Klaviyo; the email is built in Klaviyo flows.
 * Updated for group voting: notifications are per voter.
 */

import crypto from "node:crypto";
import { acquireLock } from "../lib/keyed-lock.server.js";
import { getByHandle, update, gql } from "../lib/store.server.js";
import { getBoardSnapshot, clearBoardSnapshot } from "./board-snapshot.server.js";
import { getAdminClient } from "./admin-token.server.js";
import { decrypt } from "../utils/crypto.server.js";
import { log } from "../utils/log.server.js";
import { tokenRef } from "../utils/tokens.server.js";
import { fetchVariants } from "./products.server.js";
import { track } from "../lib/analytics.server.js";
import { getSettings } from "../models/settings.server.js";
import { getWishlist } from "../models/wishlist.server.js";
import {
  getVoterForNotify,
  updateVoterNotify,
  countCompletedVoters,
} from "../models/voter.server.js";

const KLAVIYO_API_BASE = "https://a.klaviyo.com/api";
const KLAVIYO_REVISION = "2026-10-15";
const METRIC_NAME = "PVB Voting Completed";
const NOTIFY_TIMEOUT_MS = 8000;
const MAX_LOVED_ITEMS = 6;
const MAX_ATTEMPTS = 3;
const RETRY_WINDOW_HOURS = 24;

/**
 * Formats a price as "$1,234.00" for the given currency.
 */
function formatPrice(amount, currency) {
  if (amount == null) return "";
  const num = typeof amount === "string" ? parseFloat(amount) : amount;
  if (isNaN(num)) return "";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency || "USD",
  }).format(num);
}

/**
 * Sends a Klaviyo event via their Create Event API.
 * @returns {{ ok: true } | { ok: false, code: string }}
 */
async function sendKlaviyoEvent(apiKey, event) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), NOTIFY_TIMEOUT_MS);

  try {
    const res = await fetch(`${KLAVIYO_API_BASE}/events`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Klaviyo-API-Key ${apiKey}`,
        revision: KLAVIYO_REVISION,
      },
      body: JSON.stringify({ data: event }),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (res.status === 202) {
      return { ok: true };
    }
    return { ok: false, code: String(res.status) };
  } catch (err) {
    clearTimeout(timeout);
    if (err.name === "AbortError") {
      return { ok: false, code: "timeout" };
    }
    return { ok: false, code: err.code || "network" };
  }
}

/**
 * Validates a Klaviyo private key by calling GET /accounts.
 * @returns {{ ok: true } | { ok: false, code: string }}
 */
export async function validateKlaviyoKey(apiKey) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), NOTIFY_TIMEOUT_MS);

  try {
    const res = await fetch(`${KLAVIYO_API_BASE}/accounts`, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: `Klaviyo-API-Key ${apiKey}`,
        revision: KLAVIYO_REVISION,
      },
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (res.status === 200) {
      return { ok: true };
    }
    return { ok: false, code: String(res.status) };
  } catch (err) {
    clearTimeout(timeout);
    if (err.name === "AbortError") {
      return { ok: false, code: "timeout" };
    }
    return { ok: false, code: err.code || "network" };
  }
}

/**
 * Sends a test event to Klaviyo with sample data.
 */
export async function sendTestEvent(shop, email) {
  const settings = await getSettings(shop);
  if (!settings?.klaviyoKeyEncrypted) {
    return { ok: false, code: "no_key" };
  }

  const apiKey = decrypt(settings.klaviyoKeyEncrypted);
  if (!apiKey) {
    return { ok: false, code: "decrypt_failed" };
  }

  // Sample data for testing the flow
  const storeUrl = `https://${shop}`;
  const event = {
    type: "event",
    attributes: {
      metric: { data: { type: "metric", attributes: { name: METRIC_NAME } } },
      profile: {
        data: {
          type: "profile",
          attributes: {
            email,
            first_name: "Test",
          },
        },
      },
      unique_id: `test_${Date.now()}`,
      properties: {
        owner_first_name: "Test",
        voter_first_name: "Alex",
        // Keep partner_first_name for backward compatibility with existing flows
        partner_first_name: "Alex",
        loved_count: 2,
        maybe_count: 1,
        pass_count: 1,
        total: 4,
        voters_done: 2,
        voters_invited: 3,
        results_url: storeUrl,
        board_name: "Living Room Ideas",
        loved_items: [
          {
            title: "Sample Sofa",
            variant_title: "Gray / Large",
            price: "$1,299.00",
            image_url: "",
            product_url: storeUrl,
          },
          {
            title: "Accent Chair",
            variant_title: "Navy",
            price: "$499.00",
            image_url: "",
            product_url: storeUrl,
          },
        ],
      },
    },
  };

  const result = await sendKlaviyoEvent(apiKey, event);
  log.info("klaviyo.test_sent", { shop, ok: result.ok });
  return result;
}

/**
 * Sends the "voting completed" event to Klaviyo for a voter.
 * Called when a voter finishes voting on all items.
 * Skips silently if: notifications disabled, no key, no email, already notified.
 *
 * H05b: Uses voter model. voterToken is the voter handle, boardHandle is the board handle.
 *
 * @param {string} voterToken - The voter token (handle)
 * @param {string} boardHandle - The board handle (shareToken)
 * @param {string} shop - The shop domain
 */
export async function sendVotingCompleted(voterToken, boardHandle, shop) {
  // One send per voter at a time (job, admin load and the vote route can overlap)
  const release = await acquireLock(`notify:${voterToken}`);
  try {
    return await sendVotingCompletedNow(voterToken, boardHandle, shop);
  } finally {
    release();
  }
}

async function sendVotingCompletedNow(voterToken, boardHandle, shop) {
  // Load voter with board data using voter model
  const voter = await getVoterForNotify(shop, voterToken);

  if (!voter) {
    log.warn("notify.skipped", { ref: tokenRef(voterToken), reason: "voter_not_found" });
    return { ok: false, reason: "voter_not_found" };
  }

  const board = voter.board;

  // Already notified this voter?
  if (voter.notifiedAt) {
    log.info("notify.skipped", { shop, ref: tokenRef(voterToken), reason: "already_notified" });
    return { ok: false, reason: "already_notified" };
  }

  // No email to send to?
  if (!board.ownerEmail) {
    log.info("notify.skipped", { shop, ref: tokenRef(voterToken), reason: "no_email" });
    await updateVoterNotify(shop, voterToken, { notifyErrorCode: "no_email" });
    return { ok: false, reason: "no_email" };
  }

  // Load settings
  const settings = await getSettings(shop);

  // Notifications disabled?
  if (!settings?.notificationsEnabled) {
    log.info("notify.skipped", { shop, ref: tokenRef(voterToken), reason: "disabled" });
    await updateVoterNotify(shop, voterToken, { notifyErrorCode: "disabled" });
    return { ok: false, reason: "disabled" };
  }

  // No Klaviyo key?
  if (!settings.klaviyoKeyEncrypted) {
    log.info("notify.skipped", { shop, ref: tokenRef(voterToken), reason: "no_key" });
    await updateVoterNotify(shop, voterToken, { notifyErrorCode: "no_key" });
    return { ok: false, reason: "no_key" };
  }

  // Voter completed before Klaviyo was connected? Skip and mark.
  const completedAt = voter.completedAt instanceof Date
    ? voter.completedAt
    : new Date(voter.completedAt);

  if (settings.klaviyoConnectedAt && completedAt < settings.klaviyoConnectedAt) {
    if (voter.notifyErrorCode !== "skipped_old") {
      log.info("notify.skipped", { shop, ref: tokenRef(voterToken), reason: "before_connected" });
      await updateVoterNotify(shop, voterToken, { notifyErrorCode: "skipped_old" });
    }
    return { ok: false, reason: "before_connected" };
  }

  // Voter too old (over 24 hours)? Skip and mark.
  const retryCutoff = new Date(Date.now() - RETRY_WINDOW_HOURS * 60 * 60 * 1000);
  if (completedAt < retryCutoff) {
    if (voter.notifyErrorCode !== "skipped_old") {
      log.info("notify.skipped", { shop, ref: tokenRef(voterToken), reason: "too_old" });
      await updateVoterNotify(shop, voterToken, { notifyErrorCode: "skipped_old" });
    }
    return { ok: false, reason: "too_old" };
  }

  const apiKey = decrypt(settings.klaviyoKeyEncrypted);
  if (!apiKey) {
    log.warn("notify.skipped", { shop, ref: tokenRef(voterToken), reason: "decrypt_failed" });
    const attempts = (voter.notifyAttempts || 0) + 1;
    await updateVoterNotify(shop, voterToken, {
      notifyAttempts: attempts,
      notifyErrorCode: "decrypt_failed",
    });
    return { ok: false, reason: "decrypt_failed" };
  }

  // Count votes by verdict for this voter (from votes JSON on voter entry)
  const counts = { love: 0, maybe: 0, pass: 0 };
  const lovedVariantIds = [];
  const voterVotes = voter.votes || {};

  for (const [variantId, voteData] of Object.entries(voterVotes)) {
    const verdict = voteData.verdict?.toLowerCase();
    if (verdict && counts[verdict] !== undefined) {
      counts[verdict]++;
    }
    if (voteData.verdict === "LOVE") {
      lovedVariantIds.push(variantId);
    }
  }

  // Get voter stats (how many have completed)
  const votersCompleted = await countCompletedVoters(
    shop,
    boardHandle,
    board.voterHandles || []
  );

  // Fetch product details for loved items
  let lovedItems = [];
  if (lovedVariantIds.length > 0) {
    try {
      const admin = await getAdminClient(shop);
      const variantMap = await fetchVariants(admin, lovedVariantIds);

      for (const variantId of lovedVariantIds.slice(0, MAX_LOVED_ITEMS)) {
        const v = variantMap.get(variantId);
        if (v) {
          const variantTitle = v.variantTitle === "Default Title" ? "" : (v.variantTitle || "");
          lovedItems.push({
            title: v.productTitle || "Product",
            variant_title: variantTitle,
            price: formatPrice(v.price, v.currencyCode),
            image_url: v.imageUrl || "",
            product_url: `https://${shop}/products/${v.handle}`,
          });
        }
      }
    } catch (err) {
      log.warn("notify.variant_fetch_failed", { shop, ref: tokenRef(voterToken), code: err.code || "unknown" });
    }
  }

  // Build the results URL (new format: handle + ownerToken)
  const resultsUrl = `https://${shop}/apps/board/results/${boardHandle}/${board.ownerToken}`;

  // Build the event
  const event = {
    type: "event",
    attributes: {
      metric: { data: { type: "metric", attributes: { name: METRIC_NAME } } },
      profile: {
        data: {
          type: "profile",
          attributes: {
            email: board.ownerEmail,
            first_name: board.ownerFirstName || undefined,
          },
        },
      },
      unique_id: `${voterToken}_${completedAt.getTime()}`, // Prevents duplicates on retry
      properties: {
        owner_first_name: board.ownerFirstName || "Friend",
        voter_first_name: voter.firstName,
        // Keep partner_first_name for backward compatibility with existing flows
        partner_first_name: voter.firstName,
        loved_count: counts.love,
        maybe_count: counts.maybe,
        pass_count: counts.pass,
        total: board.items?.length || 0,
        voters_done: votersCompleted,
        voters_invited: board._count?.voters || 1,
        results_url: resultsUrl,
        board_name: board.name,
        loved_items: lovedItems,
      },
    },
  };

  // Send to Klaviyo
  const result = await sendKlaviyoEvent(apiKey, event);

  if (result.ok) {
    await updateVoterNotify(shop, voterToken, {
      notifiedAt: new Date(),
      notifyErrorCode: null,
    });
    log.info("notify.sent", { shop, ref: tokenRef(voterToken) });
    track(shop, { type: "notify_sent", boardRef: board.boardRef });
    return { ok: true };
  }

  // Failed: record attempt
  const attempts = (voter.notifyAttempts || 0) + 1;
  await updateVoterNotify(shop, voterToken, {
    notifyAttempts: attempts,
    notifyErrorCode: result.code,
  });
  log.warn("notify.failed", {
    shop,
    ref: tokenRef(voterToken),
    code: result.code,
    attempt: attempts,
  });
  return { ok: false, code: result.code };
}

// Admin load retries pending emails at most every 10 minutes per shop (the job runs it too)
const PENDING_THROTTLE_MS = 10 * 60 * 1000;
const PENDING_BATCH = 10;
const lastPendingRun = new Map();

// Cutoff for pending/failed: the later of 24 hours ago or when Klaviyo was connected
function retryCutoff(settings) {
  const cutoff = new Date(Date.now() - RETRY_WINDOW_HOURS * 60 * 60 * 1000);
  return cutoff > settings.klaviyoConnectedAt ? cutoff : settings.klaviyoConnectedAt;
}

/**
 * Voters that finished after the cutoff and weren't notified (from the board snapshot).
 * @returns {Promise<Array<{ token: string, boardHandle: string, attempts: number }>>}
 */
async function openNotifications(shop, settings, { fresh = false } = {}) {
  const snapshot = await getBoardSnapshot(shop, { force: fresh });
  const cutoff = retryCutoff(settings);
  const open = [];
  for (const b of snapshot.boards) {
    for (const v of b.voters) {
      if (!v.completedAt || v.completedAt < cutoff || v.notifiedAt || v.notifyErrorCode === "skipped_old") continue;
      const token = snapshot.voterTokens.get(`${b.id}:${v.id}`);
      if (token) open.push({ token, boardHandle: b.handle, attempts: v.notifyAttempts });
    }
  }
  return open;
}

/**
 * Retries pending notifications for a shop (voters that completed but weren't notified).
 * Called from admin Home (throttled) and the cleanup job (force).
 * Only sends for voters finished after Klaviyo was connected and within 24 hours.
 * sendVotingCompleted re-reads each voter, so a stale snapshot can't send twice.
 * @param {string} shop
 * @param {{ force?: boolean }} [opts] - force skips the 10-minute throttle and reads fresh data
 */
export async function sendPendingNotifications(shop, { force = false } = {}) {
  const settings = await getSettings(shop);
  if (!settings?.klaviyoConnectedAt) {
    return { attempted: 0, sent: 0 };
  }
  if (!force && Date.now() - (lastPendingRun.get(shop) || 0) < PENDING_THROTTLE_MS) {
    return { attempted: 0, sent: 0, throttled: true };
  }
  lastPendingRun.set(shop, Date.now());

  const pending = (await openNotifications(shop, settings, { fresh: force }))
    .filter((v) => v.attempts < MAX_ATTEMPTS)
    .slice(0, PENDING_BATCH);

  let sent = 0;
  for (const voter of pending) {
    const result = await sendVotingCompleted(voter.token, voter.boardHandle, shop);
    if (result.ok) sent++;
  }
  // Counts and banners change after a send
  if (pending.length) clearBoardSnapshot(shop);

  return { attempted: pending.length, sent };
}

/**
 * Checks if there are failed notifications that need attention.
 */
export async function hasFailedNotifications(shop) {
  const settings = await getSettings(shop);
  if (!settings?.klaviyoConnectedAt) {
    return false;
  }
  const open = await openNotifications(shop, settings);
  return open.some((v) => v.attempts >= MAX_ATTEMPTS);
}

/**
 * Returns notification stats for the admin dashboard.
 */
export async function getNotificationStats(shop) {
  const settings = await getSettings(shop);
  const thirtyDaysAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
  // Voters come from metaobjects (same cached snapshot as the admin Boards page)
  const { getBoardSnapshot } = await import("./board-snapshot.server.js");
  const voters = (await getBoardSnapshot(shop)).boards.flatMap((b) => b.voters);

  // Sent in last 30 days (no klaviyoConnectedAt filter - these already succeeded)
  const sent = voters.filter((v) => v.notifiedAt && v.notifiedAt.getTime() >= thirtyDaysAgo).length;

  // For pending/failed, only count voters after Klaviyo was connected and within 24h
  if (!settings?.klaviyoConnectedAt) {
    return { sent, pending: 0, failed: 0 };
  }

  const retryCutoff = new Date(Date.now() - RETRY_WINDOW_HOURS * 60 * 60 * 1000);
  const effectiveCutoff = retryCutoff > settings.klaviyoConnectedAt
    ? retryCutoff
    : settings.klaviyoConnectedAt;

  const open = voters.filter((v) =>
    v.completedAt && v.completedAt >= effectiveCutoff && !v.notifiedAt && v.notifyErrorCode !== "skipped_old"
  );
  return {
    sent,
    pending: open.filter((v) => v.notifyAttempts < MAX_ATTEMPTS).length, // can still retry
    failed: open.filter((v) => v.notifyAttempts >= MAX_ATTEMPTS).length, // exhausted retries
  };
}

/**
 * Resets notifyAttempts for failed voters and retries them.
 * Called from the "Retry Failed Now" button on admin Home.
 * Only retries voters finished after Klaviyo was connected and within 24 hours.
 */
export async function retryFailedNotifications(shop) {
  const settings = await getSettings(shop);
  if (!settings?.klaviyoConnectedAt) {
    return { reset: 0, sent: 0 };
  }

  const failed = (await openNotifications(shop, settings, { fresh: true })).filter((v) => v.attempts >= MAX_ATTEMPTS);
  const admin = await getAdminClient(shop);
  let reset = 0;
  for (const v of failed) {
    // One writer per voter; re-read so a send that just happened isn't undone
    const release = await acquireLock(`pvb_voter:${v.token}`);
    try {
      const row = await getByHandle(admin, "pvb_voter", v.token);
      if (row && !row.notifiedAt && (row.notifyAttempts || 0) >= MAX_ATTEMPTS) {
        await update(admin, "pvb_voter", row.id, { notifyAttempts: 0, notifyErrorCode: null });
        reset++;
      }
    } finally {
      release();
    }
  }
  clearBoardSnapshot(shop);

  // Now retry them
  const retryResult = await sendPendingNotifications(shop, { force: true });

  log.info("notify.retry_failed", { shop, reset, sent: retryResult.sent });
  return { reset, sent: retryResult.sent };
}

// ---------------------------------------------------------------------------
// Wishlist events: "Added to Wishlist" and "Wishlist Shared".
// Controlled by the Notifications toggle and the Klaviyo key. Fire and forget.
// ---------------------------------------------------------------------------

export const WISHLIST_METRICS = ["Added to Wishlist", "Wishlist Shared", "Price Drop", "Back In Stock", "Low Stock"];

/**
 * Sends one wishlist event to Klaviyo. Never throws. Logs codes only.
 * `deps` lets the check script replace settings and decrypt.
 * @returns {Promise<{ ok: true } | { ok: false, reason: string }>}
 */
export async function sendWishlistEvent(shop, { metric, email, properties } = {}, deps = {}) {
  try {
    if (!WISHLIST_METRICS.includes(metric)) return { ok: false, reason: "bad_metric" };
    const settings = await (deps.getSettings || getSettings)(shop);
    if (!settings?.notificationsEnabled) return { ok: false, reason: "disabled" };
    if (!settings.klaviyoKeyEncrypted) return { ok: false, reason: "no_key" };
    const address = typeof email === "string" ? email.trim() : "";
    if (!address) return { ok: false, reason: "no_email" };
    const apiKey = (deps.decrypt || decrypt)(settings.klaviyoKeyEncrypted);
    if (!apiKey) return { ok: false, reason: "decrypt_failed" };

    const result = await sendKlaviyoEvent(apiKey, {
      type: "event",
      attributes: {
        metric: { data: { type: "metric", attributes: { name: metric } } },
        profile: { data: { type: "profile", attributes: { email: address } } },
        unique_id: crypto.randomUUID(),
        properties: { ...properties, source: "pvb" },
      },
    });
    if (result.ok) {
      log.info("wishlist_event.sent", { shop, metric, status: 202 });
      track(shop, { type: "wishlist_event_sent", meta: { metric } });
      return { ok: true };
    }
    log.warn("wishlist_event.failed", { shop, metric, status: result.code });
    return { ok: false, reason: result.code };
  } catch (err) {
    log.warn("wishlist_event.failed", { shop, metric, step: "send", status: err?.code || "error", reason: safeReason(err) });
    return { ok: false, reason: "error" };
  }
}

/**
 * Short, safe text for logs: code or name plus a trimmed message.
 * Emails and key-like strings are removed. Never pass bodies or keys in.
 */
export function safeReason(err) {
  try {
    const head = String(err?.code || err?.name || "Error");
    const msg = String(err?.message || "")
      .replace(/[^\s@]+@[^\s@]+/g, "[email]")
      .replace(/pk_[A-Za-z0-9_]+/g, "[redacted]")
      .replace(/[A-Za-z0-9_\-+/=]{20,}/g, "[redacted]")
      .slice(0, 160);
    return msg ? `${head}: ${msg}` : head;
  } catch {
    return "Error";
  }
}

export async function lookupCustomerEmail(admin, customerGid) {
  const data = await gql(admin, "query CustomerEmail($id: ID!) { customer(id: $id) { email } }", { id: customerGid });
  return data?.customer?.email || "";
}

// Cheap gate so no Admin API call is made when events are off
async function eventsOn(shop, getSettingsFn) {
  const settings = await getSettingsFn(shop);
  return Boolean(settings?.notificationsEnabled && settings.klaviyoKeyEncrypted);
}

function warnPartial(shop, metric, step, err) {
  log.warn("wishlist_event.partial", { shop, metric, step, reason: safeReason(err) });
}

/**
 * "Added to Wishlist" for a new save. Call without await. Never throws.
 * `deps` (optional) replaces collaborators in the check script.
 */
export async function fireWishlistAdded(shop, admin, customerGid, { variantId, listId, saveType }, deps = {}) {
  const metric = "Added to Wishlist";
  let step = "gate";
  try {
    if (!(await eventsOn(shop, deps.getSettings || getSettings))) return;
    step = "email_lookup";
    const email = await (deps.lookupEmail || lookupCustomerEmail)(admin, customerGid);
    if (!email) {
      log.warn("wishlist_event.skipped", { shop, metric, step: "email_lookup", reason: "no_email" });
      return;
    }
    const gid = `gid://shopify/ProductVariant/${variantId}`;
    step = "variants";
    let v;
    try {
      const variants = await (deps.fetchVariants || fetchVariants)(admin, [gid]);
      v = variants?.get(gid);
    } catch (err) {
      warnPartial(shop, metric, "variants", err);
    }
    step = "wishlist";
    let list;
    try {
      const wishlist = await (deps.getWishlist || getWishlist)(admin, customerGid);
      list = (wishlist.lists || []).find((l) => l.id === listId);
    } catch (err) {
      warnPartial(shop, metric, "wishlist", err);
    }
    step = "send";
    await sendWishlistEvent(shop, {
      metric,
      email,
      properties: {
        product_title: v?.productTitle || "",
        product_url: v?.handle ? `https://${shop}/products/${v.handle}` : "",
        image_url: v?.imageUrl || "",
        price: v ? formatPrice(v.price, v.currencyCode) : "",
        variant_id: String(variantId),
        list_name: list?.name || "",
        save_type: saveType === "smart" ? "smart" : "manual",
      },
    }, deps);
  } catch (err) {
    log.warn("wishlist_event.failed", { shop, metric, step, status: err?.code || "error", reason: safeReason(err) });
  }
}

/**
 * "Wishlist Shared" after a list became public. Call without await. Never throws.
 */
export async function fireWishlistShared(shop, admin, customerGid, { listId }, deps = {}) {
  const metric = "Wishlist Shared";
  let step = "gate";
  try {
    if (!(await eventsOn(shop, deps.getSettings || getSettings))) return;
    step = "email_lookup";
    const email = await (deps.lookupEmail || lookupCustomerEmail)(admin, customerGid);
    if (!email) {
      log.warn("wishlist_event.skipped", { shop, metric, step: "email_lookup", reason: "no_email" });
      return;
    }
    step = "wishlist";
    const wishlist = await (deps.getWishlist || getWishlist)(admin, customerGid);
    const list = (wishlist.lists || []).find((l) => l.id === listId);
    if (!list) return;
    const isPublic = list.visibility === "public" && list.shareHandle;
    step = "send";
    await sendWishlistEvent(shop, {
      metric,
      email,
      properties: {
        list_name: list.name || "",
        item_count: (list.items || []).length,
        ...(isPublic ? { share_url: `https://${shop}/apps/board/list/${list.shareHandle}` } : {}),
      },
    }, deps);
  } catch (err) {
    log.warn("wishlist_event.failed", { shop, metric, step, status: err?.code || "error", reason: safeReason(err) });
  }
}

