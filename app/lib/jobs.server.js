/**
 * Cleanup job (POST /jobs/cleanup): per shop, delete boards expired more than
 * 7 days ago with their voters, delete orphan voters (board gone), and retry
 * pending "voting done" emails. At most 250 deletes per run; safe to repeat.
 *
 * @module jobs.server
 */

import { timingSafeEqual, createHash } from "node:crypto";
import { getAdminClient } from "../services/admin-token.server.js";
import { getByHandle, remove } from "./store.server.js";
import { getBoardSnapshot, clearBoardSnapshot } from "../services/board-snapshot.server.js";
import { sendPendingNotifications } from "../services/notify.server.js";
import { tokenRef } from "../utils/tokens.server.js";
import { log } from "../utils/log.server.js";

export const EXPIRY_GRACE_DAYS = 7;
export const MAX_DELETES_PER_RUN = 250;
// Stop deleting after this long; the next run continues (keeps the HTTP call short)
export const RUN_TIME_BUDGET_MS = 60 * 1000;
const running = new Set();
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Plan what one run would delete (no writes).
 * @returns {Promise<{ boards: Array, orphanVoters: Array, orphanTotal: number }>}
 */
export async function planCleanup(shop, { now = Date.now(), maxDeletes = MAX_DELETES_PER_RUN, only = null } = {}) {
  const snapshot = await getBoardSnapshot(shop, { force: true });
  const cutoff = now - EXPIRY_GRACE_DAYS * DAY_MS;
  let budget = maxDeletes;

  const boards = [];
  for (const b of snapshot.boards) {
    if (!b.expiresAt || b.expiresAt.getTime() >= cutoff) continue;
    if (only && !only.boardRefs?.has(b.id)) continue;
    const voterTokens = b.voters.map((v) => snapshot.voterTokens.get(`${b.id}:${v.id}`)).filter(Boolean);
    const cost = 1 + voterTokens.length;
    if (cost > budget) continue;
    budget -= cost;
    boards.push({ boardRef: b.id, handle: b.handle, expiresAt: b.expiresAt, voterTokens });
  }

  // A partial read could make live voters look orphaned: skip orphans then
  const all = snapshot.readTruncated ? [] : snapshot.orphanVoters;
  const orphans = only ? all.filter((v) => only.voterHandles?.has(v.handle)) : all;
  const orphanVoters = orphans.slice(0, Math.max(0, budget));
  return { boards, orphanVoters, orphanTotal: orphans.length };
}

/**
 * Run the cleanup for one shop.
 * @param {string} shop
 * @param {{ dryRun?: boolean, now?: number, maxDeletes?: number, retryNotify?: boolean }} [opts]
 * @returns {Promise<{ shop: string, dryRun: boolean, boardsDeleted: number, votersDeleted: number, notifyRetried: number, durationMs: number, wouldDelete?: object }>}
 */
export async function runCleanup(shop, { dryRun = false, now = Date.now(), maxDeletes = MAX_DELETES_PER_RUN, retryNotify = true, only = null } = {}) {
  if (running.has(shop)) return { shop, dryRun, skipped: "already_running", boardsDeleted: 0, votersDeleted: 0, notifyRetried: 0, durationMs: 0 };
  running.add(shop);
  try {
    return await runCleanupOnce(shop, { dryRun, now, maxDeletes, retryNotify, only });
  } finally {
    running.delete(shop);
  }
}

async function runCleanupOnce(shop, { dryRun, now, maxDeletes, retryNotify, only }) {
  const start = Date.now();
  // only: { boardRefs: Set, voterHandles: Set } limits the run (tests use it on their own data)
  const plan = await planCleanup(shop, { now, maxDeletes, only });

  if (dryRun) {
    return {
      shop,
      dryRun: true,
      boardsDeleted: 0,
      votersDeleted: 0,
      notifyRetried: 0,
      durationMs: Date.now() - start,
      wouldDelete: {
        boards: plan.boards.map((b) => ({ boardRef: b.boardRef, expiresAt: b.expiresAt, voters: b.voterTokens.length })),
        // Short refs only, never tokens
        orphanVoters: plan.orphanVoters.map((v) => tokenRef(v.handle)),
        orphanTotal: plan.orphanTotal,
      },
    };
  }

  const admin = await getAdminClient(shop);
  let boardsDeleted = 0;
  let votersDeleted = 0;

  const outOfTime = () => Date.now() - start > RUN_TIME_BUDGET_MS;
  for (const b of plan.boards) {
    if (outOfTime()) break;
    for (const token of b.voterTokens) {
      const row = await getByHandle(admin, "pvb_voter", token).catch(() => null);
      if (row?.id && (await remove(admin, "pvb_voter", row.id).then(() => true, () => false))) votersDeleted++;
    }
    const board = await getByHandle(admin, "pvb_board", b.handle).catch(() => null);
    if (board?.id && (await remove(admin, "pvb_board", board.id).then(() => true, () => false))) boardsDeleted++;
  }
  for (const v of plan.orphanVoters) {
    if (outOfTime()) break;
    // Re-check by handle (no index lag): a voter of a board that was just shared is kept
    if (v.boardHandle) {
      const board = await getByHandle(admin, "pvb_board", v.boardHandle).catch(() => "error");
      if (board) continue;
    }
    if (await remove(admin, "pvb_voter", v.id).then(() => true, () => false)) votersDeleted++;
  }
  if (boardsDeleted || votersDeleted) clearBoardSnapshot(shop);

  let notifyRetried = 0;
  if (retryNotify) {
    try {
      notifyRetried = (await sendPendingNotifications(shop, { force: true })).attempted;
    } catch (err) {
      log.warn("jobs.notify_failed", { shop, code: err?.code || "unknown" });
    }
  }

  const summary = { shop, dryRun: false, boardsDeleted, votersDeleted, notifyRetried, durationMs: Date.now() - start };
  log.info("jobs.cleanup", summary);
  return summary;
}

// ---------------------------------------------------------------------------
// HTTP handling for POST /jobs/cleanup (the route delegates here)
// ---------------------------------------------------------------------------

const SHOP_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

/** X-PVB-Job-Secret vs env PVB_JOB_SECRET, timing-safe (hashes keep lengths equal). Never logged. */
export function jobSecretOk(given) {
  const expected = process.env.PVB_JOB_SECRET;
  if (!expected || typeof given !== "string" || !given) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** Shops the job runs for: env PVB_SHOPS (comma-separated *.myshopify.com). */
export function jobShops() {
  return String(process.env.PVB_SHOPS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => SHOP_RE.test(s));
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

/**
 * Handle POST /jobs/cleanup. ?dryRun=1 lists only; ?shop= limits to one shop from PVB_SHOPS.
 * @param {Request} request
 * @param {{ runner?: Function }} [opts] - tests can pass their own runner
 * @returns {Promise<Response>}
 */
export async function handleCleanupRequest(request, { runner = runCleanup } = {}) {
  if (request.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  if (!jobSecretOk(request.headers.get("x-pvb-job-secret"))) {
    log.warn("jobs.unauthorized", {});
    return json({ ok: false, error: "unauthorized" }, 401);
  }

  const url = new URL(request.url);
  const dryRun = url.searchParams.get("dryRun") === "1";
  const onlyShop = url.searchParams.get("shop");
  let shops = jobShops();
  if (onlyShop) shops = shops.filter((s) => s === onlyShop.toLowerCase());
  if (!shops.length) return json({ ok: false, error: "no_shops", hint: "Set PVB_SHOPS" }, 400);

  const results = [];
  for (const shop of shops) {
    try {
      results.push(await runner(shop, { dryRun }));
    } catch (err) {
      log.error("jobs.cleanup_failed", { shop, code: err?.code || "unknown" });
      results.push({ shop, error: "failed" });
    }
  }
  return json({ ok: results.every((r) => !r.error), results });
}
