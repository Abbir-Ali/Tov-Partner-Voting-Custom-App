#!/usr/bin/env node
/**
 * Jobs checks: POST /jobs/cleanup auth, dry run, a real run on test data this script
 * creates (an expired board + an orphan voter), idempotence, and notify retry.
 * Creates only its own data (guest boards, no owner email) and deletes it in finally.
 *
 * Usage: node scripts/jobs-check.mjs
 */

import "dotenv/config";
import { randomBytes } from "crypto";

const { getAdminClient } = await import("../app/services/admin-token.server.js");
const { getByHandle, create, update, remove } = await import("../app/lib/store.server.js");
const { createBoard } = await import("../app/models/board.server.js");
const { getSettings } = await import("../app/models/settings.server.js");
const { newToken } = await import("../app/utils/tokens.server.js");
const { clearBoardSnapshot } = await import("../app/services/board-snapshot.server.js");
const { handleCleanupRequest, runCleanup } = await import("../app/lib/jobs.server.js");
const { hasFailedNotifications, retryFailedNotifications } = await import("../app/services/notify.server.js");

const SHOP = process.env.TEST_SHOP || "abbir-official-dev-store.myshopify.com";
const DAY_MS = 864e5;

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`✓ ${name}`);
    passed++;
  } catch (err) {
    console.log(`✗ ${name}: ${err.message}`);
    failed++;
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const created = { boards: [], voters: [] };

async function makeBoard(admin, settings, name) {
  const result = await createBoard({
    shop: SHOP,
    customerId: null,
    settings,
    data: {
      ownerFirstName: "Jobs Check",
      ownerEmail: null, // no email, so a notify retry never sends
      voterNames: ["Jobs Voter"],
      partnerFirstName: "Jobs Voter",
      name,
      items: [{ productId: "gid://shopify/Product/1", variantId: "gid://shopify/ProductVariant/1", position: 0 }],
      creatorKey: randomBytes(16).toString("hex"),
      groupVoting: false,
    },
  });
  created.boards.push(result.shareToken);
  for (const v of result.voterTokens) created.voters.push(v.token);
  return result;
}

async function cleanupAll(admin) {
  for (const h of created.voters) {
    const v = await getByHandle(admin, "pvb_voter", h).catch(() => null);
    if (v?.id) await remove(admin, "pvb_voter", v.id).catch(() => {});
  }
  for (const h of created.boards) {
    const b = await getByHandle(admin, "pvb_board", h).catch(() => null);
    if (b?.id) await remove(admin, "pvb_board", b.id).catch(() => {});
  }
  clearBoardSnapshot(SHOP);
}

async function main() {
  console.log(`Jobs check (shop: ${SHOP})\n`);
  const admin = await getAdminClient(SHOP);
  const settings = await getSettings(SHOP);

  // ---- Auth ----
  const prevSecret = process.env.PVB_JOB_SECRET;
  const prevShops = process.env.PVB_SHOPS;
  process.env.PVB_JOB_SECRET = "test-secret-" + randomBytes(8).toString("hex");
  process.env.PVB_SHOPS = SHOP;
  const noop = async (shop, o) => ({ shop, dryRun: o.dryRun, boardsDeleted: 0, votersDeleted: 0, notifyRetried: 0, durationMs: 0 });
  const req = (headers = {}, qs = "") => new Request(`https://app.test/jobs/cleanup${qs}`, { method: "POST", headers });
  try {
    await test("missing secret -> 401", async () => {
      const r = await handleCleanupRequest(req(), { runner: noop });
      assert(r.status === 401, `got ${r.status}`);
    });
    await test("wrong secret -> 401", async () => {
      const r = await handleCleanupRequest(req({ "X-PVB-Job-Secret": "nope" }), { runner: noop });
      assert(r.status === 401, `got ${r.status}`);
    });
    await test("right secret -> 200 with a summary per shop", async () => {
      const r = await handleCleanupRequest(req({ "X-PVB-Job-Secret": process.env.PVB_JOB_SECRET }, "?dryRun=1"), { runner: noop });
      const body = await r.json();
      assert(r.status === 200 && body.ok && body.results[0].shop === SHOP && body.results[0].dryRun === true, JSON.stringify(body));
    });
    await test("GET-style method -> 405", async () => {
      const r = await handleCleanupRequest(new Request("https://app.test/jobs/cleanup", { method: "GET", headers: { "X-PVB-Job-Secret": process.env.PVB_JOB_SECRET } }), { runner: noop });
      assert(r.status === 405, `got ${r.status}`);
    });
  } finally {
    if (prevSecret === undefined) delete process.env.PVB_JOB_SECRET; else process.env.PVB_JOB_SECRET = prevSecret;
    if (prevShops === undefined) delete process.env.PVB_SHOPS; else process.env.PVB_SHOPS = prevShops;
  }

  // ---- Test data: an expired board and an orphan voter ----
  const expired = await makeBoard(admin, settings, "Jobs Check Expired");
  const raw = await getByHandle(admin, "pvb_board", expired.shareToken);
  await update(admin, "pvb_board", raw.id, { expiresAt: new Date(Date.now() - 10 * DAY_MS) });
  const orphanHandle = newToken();
  await create(admin, "pvb_voter", orphanHandle, { boardHandle: "jobs-check-missing-board", firstName: "Orphan Test", kind: "PERSONAL", avatarKey: "sam" });
  created.voters.push(orphanHandle);
  const only = { boardRefs: new Set([raw.boardRef]), voterHandles: new Set([orphanHandle]) };

  await test("dry run lists the expired board and the orphan voter", async () => {
    const r = await runCleanup(SHOP, { dryRun: true, only, retryNotify: false });
    const refs = r.wouldDelete.boards.map((b) => b.boardRef);
    assert(refs.length === 1 && refs[0] === raw.boardRef && r.wouldDelete.boards[0].voters === 1, `boards: ${JSON.stringify(r.wouldDelete.boards)}`);
    assert(r.wouldDelete.orphanTotal === 1 && r.wouldDelete.orphanVoters.length === 1, `orphans: ${JSON.stringify(r.wouldDelete)}`);
    assert(!JSON.stringify(r).includes(orphanHandle) && !JSON.stringify(r).includes(expired.shareToken), "dry run leaked a token");
    assert(await getByHandle(admin, "pvb_board", expired.shareToken), "dry run deleted the board");
  });

  await test("real run deletes exactly the test board, its voter and the orphan", async () => {
    const r = await runCleanup(SHOP, { only, retryNotify: false });
    assert(r.boardsDeleted === 1 && r.votersDeleted === 2, `got boards ${r.boardsDeleted}, voters ${r.votersDeleted}`);
    assert(!(await getByHandle(admin, "pvb_board", expired.shareToken)), "board still there");
    assert(!(await getByHandle(admin, "pvb_voter", orphanHandle)), "orphan still there");
  });

  await test("second run deletes 0", async () => {
    const r = await runCleanup(SHOP, { only, retryNotify: false });
    assert(r.boardsDeleted === 0 && r.votersDeleted === 0, `got boards ${r.boardsDeleted}, voters ${r.votersDeleted}`);
  });

  // ---- Notify: a failed voter shows, retry resets it ----
  if (!settings.klaviyoConnectedAt) {
    console.log("- notify tests skipped: Klaviyo not connected on this shop");
  } else {
    const live = await makeBoard(admin, settings, "Jobs Check Notify");
    const voter = await getByHandle(admin, "pvb_voter", live.voterTokens[0].token);
    await update(admin, "pvb_voter", voter.id, { completedAt: new Date(), notifyAttempts: 3 });
    clearBoardSnapshot(SHOP);

    await test("voter at max attempts shows in hasFailedNotifications", async () => {
      assert((await hasFailedNotifications(SHOP)) === true, "not reported as failed");
    });

    await test("retryFailedNotifications resets it", async () => {
      const r = await retryFailedNotifications(SHOP);
      assert(r.reset >= 1, `reset ${r.reset}`);
      const after = await getByHandle(admin, "pvb_voter", live.voterTokens[0].token);
      assert((after.notifyAttempts || 0) === 0, `attempts ${after.notifyAttempts}`);
    });
  }
}

let fatal = false;
try {
  await main();
} catch (err) {
  fatal = true;
  console.error("Script error:", err.message);
} finally {
  await cleanupAll(await getAdminClient(SHOP));
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 && !fatal ? 0 : 1);
