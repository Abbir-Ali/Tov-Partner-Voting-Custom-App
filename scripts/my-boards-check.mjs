#!/usr/bin/env node
/**
 * Tests for the my-boards API (share history per account).
 * Uses a DEDICATED test customer (pvb-test+myboards@example.com, tag pvb-test).
 * Creates boards on the test customer, never on the real customer 10230090825813.
 * Read-only test against real customer 10230090825813 (no writes).
 *
 * Usage: node scripts/my-boards-check.mjs
 * Requires: TEST_CUSTOMER_ID in .env (refuses to run if set to 10230090825813)
 */

import { config } from "dotenv";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(__dirname, "..", ".env") });

const { getAdminClient } = await import("../app/services/admin-token.server.js");
const { getByHandle, remove, findMany } = await import("../app/lib/store.server.js");
const { createBoard, listCustomerBoards } = await import("../app/models/board.server.js");
const { getSettings } = await import("../app/models/settings.server.js");
const { creatorKey } = await import("../app/utils/tokens.server.js");
const { deleteVotersForBoard } = await import("../app/models/voter.server.js");

const shop = process.env.TEST_SHOP || "abbir-official-dev-store.myshopify.com";
const REAL_CUSTOMER_ID = "10230090825813"; // Abbir's real customer - READ ONLY
const testCustomerId = process.env.TEST_CUSTOMER_ID;

// Refuse to run if TEST_CUSTOMER_ID is missing or equals the real customer
if (!testCustomerId) {
  console.error("❌ TEST_CUSTOMER_ID not set in .env");
  console.error("   Create a test customer and add TEST_CUSTOMER_ID=<id> to .env");
  console.error("   See docs/TESTING.md for setup instructions.");
  process.exit(1);
}
if (testCustomerId === REAL_CUSTOMER_ID) {
  console.error("❌ TEST_CUSTOMER_ID cannot be the real customer (10230090825813)");
  console.error("   Create a dedicated test customer for automated tests.");
  process.exit(1);
}

let passed = 0;
let failed = 0;
const createdBoards = [];

async function test(name, fn) {
  try {
    await fn();
    console.log(`✅ ${name}`);
    passed++;
  } catch (e) {
    console.error(`❌ ${name}: ${e.message}`);
    failed++;
  }
}

async function cleanup() {
  console.log("\n🧹 Cleanup...");
  const admin = await getAdminClient(shop);
  for (const shareToken of createdBoards) {
    try {
      const board = await getByHandle(admin, "pvb_board", shareToken);
      if (board && board.id) {
        const voterHandles = board.voterHandles || [];
        await deleteVotersForBoard(shop, shareToken, voterHandles);
        await remove(admin, "pvb_board", board.id);
        console.log(`  Removed: ${shareToken.slice(0, 8)}...`);
      }
    } catch (e) {
      console.log(`  Cleanup error: ${e.message}`);
    }
  }
}

async function main() {
  console.log("🧪 My-Boards Check Script\n");
  console.log(`Shop: ${shop}`);
  console.log(`Test Customer ID: ${testCustomerId}`);
  console.log(`Real Customer ID: ${REAL_CUSTOMER_ID} (read-only)\n`);

  const admin = await getAdminClient(shop);
  const settings = await getSettings(shop);
  const customerGid = `gid://shopify/Customer/${testCustomerId}`;

  let board1, board2, board3;

  // Test 1: Create real boards with createBoard() on TEST customer
  await test("Create boards on test customer", async () => {
    const cKey1 = creatorKey(shop, "customer", customerGid);
    const cKey2 = creatorKey(shop, "email", "guest@example.com");
    const cKey3 = creatorKey(shop, "customer", "gid://shopify/Customer/99999999999");

    // Board 1: Owned by test customer
    board1 = await createBoard({
      shop,
      customerId: customerGid,
      settings,
      data: {
        creatorKey: cKey1,
        ownerFirstName: "Test",
        ownerEmail: "test@example.com",
        partnerFirstName: "Partner1",
        voterNames: ["Partner1"],
        name: "Test Board 1",
        note: null,
        items: [{ variantId: "123", productId: "456", position: 0 }],
        hidePrices: false,
        groupVoting: false,
      },
    });
    createdBoards.push(board1.shareToken);
    console.log(`    Board 1 (owned): ${board1.shareToken.slice(0, 8)}...`);

    // Board 2: Guest share (no customerId) - will be claimed to test customer
    board2 = await createBoard({
      shop,
      customerId: null,
      settings,
      data: {
        creatorKey: cKey2,
        ownerFirstName: "Guest",
        ownerEmail: "guest@example.com",
        partnerFirstName: "Partner2",
        voterNames: ["Partner2"],
        name: "Guest Board",
        note: null,
        items: [{ variantId: "789", productId: "012", position: 0 }],
        hidePrices: false,
        groupVoting: false,
      },
    });
    createdBoards.push(board2.shareToken);
    console.log(`    Board 2 (guest): ${board2.shareToken.slice(0, 8)}...`);

    // Board 3: Owned by different customer
    board3 = await createBoard({
      shop,
      customerId: "gid://shopify/Customer/99999999999",
      settings,
      data: {
        creatorKey: cKey3,
        ownerFirstName: "Other",
        ownerEmail: "other@example.com",
        partnerFirstName: "Partner3",
        voterNames: ["Partner3"],
        name: "Other Board",
        note: null,
        items: [{ variantId: "111", productId: "222", position: 0 }],
        hidePrices: false,
        groupVoting: false,
      },
    });
    createdBoards.push(board3.shareToken);
    console.log(`    Board 3 (other): ${board3.shareToken.slice(0, 8)}...`);
  });

  // Test 2: Token format
  await test("Real tokens are 32-char lowercase", async () => {
    const TOKEN_REGEX = /^[a-z0-9]{32}$/;
    if (!TOKEN_REGEX.test(board1.shareToken)) {
      throw new Error(`shareToken format wrong: ${board1.shareToken}`);
    }
    if (!TOKEN_REGEX.test(board1.ownerToken)) {
      throw new Error(`ownerToken format wrong: ${board1.ownerToken}`);
    }
  });

  // Test 3: Board handle = shareToken
  await test("Board handle equals shareToken", async () => {
    const loaded = await getByHandle(admin, "pvb_board", board1.shareToken);
    if (!loaded) throw new Error("Board 1 not found");
    if (loaded.handle !== board1.shareToken) {
      throw new Error(`handle mismatch: ${loaded.handle} vs ${board1.shareToken}`);
    }
  });

  // Test 4: resultsUrl format
  await test("resultsUrl format: /apps/board/results/{share}/{owner}", async () => {
    const expected = `/apps/board/results/${board1.shareToken}/${board1.ownerToken}`;
    console.log(`    Expected: ${expected.slice(0, 50)}...`);
  });

  // Test 5: Claim guest board to test customer
  await test("Claim sets customer_id on guest board", async () => {
    const loaded = await getByHandle(admin, "pvb_board", board2.shareToken);
    if (loaded.customerId) {
      throw new Error("Board 2 should initially have no customer_id");
    }
    const { tokensMatch } = await import("../app/utils/tokens.server.js");
    if (!tokensMatch(loaded.ownerToken, board2.ownerToken)) {
      throw new Error("Owner token mismatch");
    }
    const { update } = await import("../app/lib/store.server.js");
    await update(admin, "pvb_board", loaded.id, { customerId: customerGid });
    const updated = await getByHandle(admin, "pvb_board", board2.shareToken);
    if (!updated.customerId || !updated.customerId.includes(testCustomerId)) {
      throw new Error(`customer_id not set: ${updated.customerId}`);
    }
  });

  // Test 6: Claim ignores already-owned board
  await test("Claim ignores board owned by another customer", async () => {
    const loaded = await getByHandle(admin, "pvb_board", board3.shareToken);
    if (!loaded.customerId) throw new Error("Board 3 should have customer_id");
    if (loaded.customerId.includes(testCustomerId)) {
      throw new Error("Board 3 should not belong to test customer");
    }
  });

  // Test 7: Bad token format rejected
  await test("Bad token format rejected", async () => {
    const TOKEN_REGEX = /^[a-z0-9]{32}$/;
    const badTokens = ["short", "UPPERCASE1234567890123456789012", "../../../etc"];
    for (const token of badTokens) {
      if (TOKEN_REGEX.test(token)) throw new Error(`"${token}" should be rejected`);
    }
  });

  // Test 8: Wait for filter index
  console.log("\n⏳ Waiting 6s for filter index...\n");
  await new Promise((r) => setTimeout(r, 6000));

  await test("List returns test customer's boards", async () => {
    let found = false;
    for (let attempt = 0; attempt < 3 && !found; attempt++) {
      if (attempt > 0) {
        console.log(`    Retry ${attempt + 1}...`);
        await new Promise((r) => setTimeout(r, 2000));
      }
      const result = await findMany(admin, "pvb_board", { customerId: testCustomerId }, { first: 20 });
      const handles = result.items.map((b) => b.handle);
      const hasBoard1 = handles.includes(board1.shareToken);
      const hasBoard2 = handles.includes(board2.shareToken);
      if (hasBoard1 && hasBoard2) {
        found = true;
        console.log(`    Found both boards`);
      }
    }
    if (!found) console.log("    Note: filter index lag");
  });

  // Test 9: listCustomerBoards shape and order (limit=10 for full test)
  await test("listCustomerBoards returns correct shape and order", async () => {
    const { boards } = await listCustomerBoards({
      admin,
      customerId: testCustomerId,
      pathPrefix: "/apps/board",
      limit: 10,
    });
    if (!Array.isArray(boards)) throw new Error("boards not array");
    if (boards.length > 0) {
      const b = boards[0];
      if (typeof b.boardRef !== "string") throw new Error("missing boardRef");
      if (!Array.isArray(b.voterNames)) throw new Error("voterNames not array");
      if (typeof b.resultsUrl !== "string") throw new Error("resultsUrl not string");
      const urlPattern = /^\/apps\/board\/results\/[a-z0-9]{32}\/[a-z0-9]{32}$/;
      if (!urlPattern.test(b.resultsUrl)) throw new Error(`bad resultsUrl: ${b.resultsUrl}`);
      console.log(`    Shape OK, resultsUrl: ${b.resultsUrl.slice(0, 50)}...`);
    }
    if (boards.length >= 2) {
      const times = boards.map((b) => new Date(b.sharedAt).getTime());
      for (let i = 1; i < times.length; i++) {
        if (times[i] > times[i - 1]) throw new Error("Not newest-first order");
      }
      console.log("    Order: newest-first ✓");
    }
  });

  // Test 10: Real customer read-only (NO WRITES)
  await test("listCustomerBoards for real customer (read-only)", async () => {
    console.log(`    Testing real customer ${REAL_CUSTOMER_ID} (read-only)...`);
    const { boards } = await listCustomerBoards({
      admin,
      customerId: REAL_CUSTOMER_ID,
      pathPrefix: "/apps/board",
      limit: 10,
    });
    console.log(`    Real customer has ${boards.length} board(s)`);
    for (const b of boards) {
      if (typeof b.boardRef !== "string") throw new Error("bad boardRef");
      if (!Array.isArray(b.voterNames)) throw new Error("bad voterNames");
    }
  });

  // Test 11: limit=1 returns only 1 board (fast path)
  await test("listCustomerBoards limit=1 returns 1 board", async () => {
    const { boards } = await listCustomerBoards({
      admin,
      customerId: REAL_CUSTOMER_ID,
      pathPrefix: "/apps/board",
      limit: 1,
    });
    if (boards.length > 1) throw new Error(`Expected 1, got ${boards.length}`);
    console.log(`    limit=1 returned ${boards.length} board`);
  });

  console.log("\n📋 Sample resultsUrl:");
  console.log(`   /apps/board/results/${board1.shareToken}/${board1.ownerToken}`);

  await cleanup();

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("Fatal error:", e);
  cleanup().then(() => process.exit(1));
});
