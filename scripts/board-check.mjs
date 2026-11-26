#!/usr/bin/env node
/**
 * H05d Board Check Script: End-to-end tests for board and voter operations.
 *
 * Tests:
 *   1. Create board with 2 voters
 *   2. Load by various tokens (share, owner, group, boardRef)
 *   3. 3 parallel votes
 *   4. Undo a vote
 *   5. Complete voting (auto on last vote)
 *   6. Group join
 *   7. Derived status
 *   8. Expired board refusal
 *   9. getBoardByRef lookup
 *   10. Cleanup
 *
 * Usage: node scripts/board-check.mjs
 * Requires: SHOPIFY_API_KEY, SHOPIFY_API_SECRET, TEST_SHOP env vars
 */

import { randomBytes } from "crypto";
import { config } from "dotenv";

config();

const TEST_SHOP =
  process.env.TEST_SHOP || "abbir-official-dev-store.myshopify.com";

// Dynamic imports
const { getSettings } = await import("../app/models/settings.server.js");
const {
  createBoard,
  validateCreateInput,
  getBoardByShareToken,
  getBoardByOwnerToken,
  getBoardByGroupToken,
  getBoardByRef,
  invalidateBoardCache,
} = await import("../app/models/board.server.js");
const {
  getVoterByToken,
  setVoterOpenedAt,
  joinGroupBoard,
  deleteVotersForBoard,
} = await import("../app/models/voter.server.js");
const {
  submitVote,
  deleteVote,
  getVotesForVoter,
  postProcessVote,
} = await import("../app/models/vote.server.js");
const { getByHandle, remove } = await import("../app/lib/store.server.js");
const { splitShareable } = await import("../app/services/products.server.js");
const { getAdminClient } = await import("../app/services/admin-token.server.js");
const { attributeOrder } = await import("../app/services/order-attribution.server.js");

const results = [];
// Boards and voters this run created; deleted in finalCleanup even if a test throws
const cleanupBoards = [];
const cleanupVoters = [];

async function runTest(name, fn) {
  const start = performance.now();
  try {
    await fn();
    const elapsed = Math.round(performance.now() - start);
    results.push({ name, status: "PASS", elapsed });
    console.log(`  ✅ ${name} (${elapsed}ms)`);
    return true;
  } catch (err) {
    const elapsed = Math.round(performance.now() - start);
    results.push({ name, status: "FAIL", elapsed, error: err.message });
    console.log(`  ❌ ${name} (${elapsed}ms): ${err.message}`);
    return false;
  }
}

async function main() {
  console.log("\n🧪 Board Check Script (H05d)\n");
  console.log(`Shop: ${TEST_SHOP}`);

  const settings = await getSettings(TEST_SHOP);
  const admin = await getAdminClient(TEST_SHOP);

  // State to track created resources for cleanup
  let board, shareToken, ownerToken, groupToken, voterTokens, boardRef;

  // Test 1: Create board with 2 voters
  console.log("\n📦 Test 1: Create board with 2 voters...");
  await runTest("create board", async () => {
    const data = {
      ownerFirstName: "Test Owner",
      ownerEmail: "test@example.com",
      voterNames: ["Voter One", "Voter Two"],
      name: "Board Check Test",
      note: "This is a test board for board-check.mjs",
      items: [
        { productId: "gid://shopify/Product/1", variantId: "gid://shopify/ProductVariant/1", position: 0 },
        { productId: "gid://shopify/Product/2", variantId: "gid://shopify/ProductVariant/2", position: 1 },
        { productId: "gid://shopify/Product/3", variantId: "gid://shopify/ProductVariant/3", position: 2 },
      ],
      creatorKey: randomBytes(16).toString("hex"),
      groupVoting: true,
      maxVoters: 5,
      source: "list",
      listRef: "boardCheckRef123",
    };
    const result = await createBoard({ shop: TEST_SHOP, data, customerId: null, settings });
    if (!result.board) throw new Error("No board returned");
    if (!result.shareToken) throw new Error("No shareToken");
    if (!result.ownerToken) throw new Error("No ownerToken");
    if (!result.groupToken) throw new Error("No groupToken");
    if (!result.voterTokens || result.voterTokens.length !== 2) {
      throw new Error(`Expected 2 voterTokens, got ${result.voterTokens?.length}`);
    }
    if (!result.board.boardRef) throw new Error("No boardRef");

    board = result.board;
    shareToken = result.shareToken;
    ownerToken = result.ownerToken;
    groupToken = result.groupToken;
    voterTokens = result.voterTokens;
    boardRef = result.board.boardRef;

    cleanupBoards.push(shareToken);
    for (const v of voterTokens) {
      cleanupVoters.push(v.token);
    }

    console.log(`    boardRef: ${boardRef}`);
    console.log(`    voterTokens: ${voterTokens.map((v) => v.name).join(", ")}`);
  });

  // Verify all created tokens load by handle
  await runTest("verify tokens by handle", async () => {
    // shareToken (board handle)
    const boardLoaded = await getByHandle(admin, "pvb_board", shareToken);
    if (!boardLoaded) throw new Error(`Board not found by shareToken handle`);
    if (boardLoaded.handle !== shareToken) throw new Error(`Board handle mismatch: ${boardLoaded.handle} vs ${shareToken}`);

    // ownerToken is stored on board, not a separate entry
    if (boardLoaded.ownerToken !== ownerToken) throw new Error(`ownerToken mismatch on board`);

    // groupToken is stored on board
    if (boardLoaded.groupToken !== groupToken) throw new Error(`groupToken mismatch on board`);

    // Voter tokens (voter handles)
    for (const v of voterTokens) {
      const voterLoaded = await getByHandle(admin, "pvb_voter", v.token);
      if (!voterLoaded) throw new Error(`Voter not found by token handle: ${v.token}`);
      if (voterLoaded.handle !== v.token) throw new Error(`Voter handle mismatch: ${voterLoaded.handle} vs ${v.token}`);
    }
  });

  // Test 2: Load by various tokens
  console.log("\n📦 Test 2: Load by various tokens...");

  // Board from a wishlist list keeps source and listRef
  await runTest("board stores source and listRef", async () => {
    const raw = await getByHandle(admin, "pvb_board", shareToken);
    if (raw.source !== "list" || raw.listRef !== "boardCheckRef123") {
      throw new Error(`Got source=${raw.source} listRef=${raw.listRef}`);
    }
  });

  // listRef is kept only for logged-in list shares with a valid ref
  await runTest("validate source and listRef", async () => {
    const base = { ownerFirstName: "Sam", voterNames: ["Alex"], items: [{ variantId: "1" }] };
    const cases = [
      [{ ...base, source: "list", listRef: "abcDEF_123-xyz" }, true, "list", "abcDEF_123-xyz"],
      [{ ...base, source: "list", listRef: "bad ref!" }, true, "list", null],
      [{ ...base, source: "list", listRef: "abcDEF_123-xyz" }, false, "list", null],
      [{ ...base, source: "other", listRef: "abcDEF_123-xyz" }, true, "drawer", null],
      [base, true, "drawer", null],
    ];
    for (const [body, isLoggedIn, source, listRef] of cases) {
      const { data } = validateCreateInput({ ...body, ownerEmail: "t@example.com" }, settings, { isLoggedIn });
      if (data.source !== source || data.listRef !== listRef) {
        throw new Error(`Expected ${source}/${listRef}, got ${data.source}/${data.listRef}`);
      }
    }
  });

  // Unshareable pieces are left out; a board is still made from the rest
  const fakeVariant = (n, extra = {}) => ({
    productId: `gid://shopify/Product/${n}`, productStatus: "ACTIVE", isGiftCard: false,
    tags: [], availableForSale: true, ...extra,
  });
  const mixVariants = new Map([
    ["gid://shopify/ProductVariant/11", fakeVariant(11)],
    ["gid://shopify/ProductVariant/12", fakeVariant(12, { tags: ["PVB-Exclude"] })],
    ["gid://shopify/ProductVariant/13", fakeVariant(13, { availableForSale: false })],
    ["gid://shopify/ProductVariant/14", fakeVariant(14)],
  ]);
  const mixSettings = { ...settings, excludeTag: "pvb-exclude" };

  await runTest("mixed set: board made, skipped listed", async () => {
    const items = [11, 12, 13, 14].map((n) => ({ variantId: `gid://shopify/ProductVariant/${n}` }));
    const split = splitShareable(items, mixVariants, mixSettings);
    const reasons = split.skipped.map((s) => s.reason).join(",");
    if (split.items.length !== 2 || reasons !== "excluded_tag,not_available") {
      throw new Error(`Got ${split.items.length} shareable, skipped: ${reasons}`);
    }
    const result = await createBoard({
      shop: TEST_SHOP,
      settings,
      customerId: null,
      data: {
        ownerFirstName: "Test Owner", ownerEmail: "test@example.com", voterNames: ["Skip Test"],
        name: "Skip Check", items: split.items.map((it, i) => ({ ...it, productId: mixVariants.get(it.variantId).productId, position: i })),
        creatorKey: randomBytes(16).toString("hex"), groupVoting: false,
      },
    });
    try {
      const raw = await getByHandle(admin, "pvb_board", result.shareToken);
      if (raw.items.length !== 2) throw new Error(`Board has ${raw.items.length} items, expected 2`);
    } finally {
      // Clean up this board and its voter here
      for (const v of result.voterTokens) {
        const vo = await getByHandle(admin, "pvb_voter", v.token);
        if (vo) await remove(admin, "pvb_voter", vo.id);
      }
      const b = await getByHandle(admin, "pvb_board", result.shareToken);
      if (b) await remove(admin, "pvb_board", b.id);
    }
  });

  await runTest("all ineligible: nothing to share (route returns 400)", async () => {
    const items = [12, 13, 99].map((n) => ({ variantId: `gid://shopify/ProductVariant/${n}` }));
    const split = splitShareable(items, mixVariants, mixSettings);
    if (split.items.length !== 0 || split.skipped.length !== 3) throw new Error("Expected all skipped");
    if (split.skipped[2].reason !== "not_found") throw new Error("Unknown variant must be not_found");
  });

  await runTest("load by shareToken", async () => {
    const loaded = await getBoardByShareToken(TEST_SHOP, shareToken);
    if (!loaded) throw new Error("Not found");
    if (loaded.shareToken !== shareToken) throw new Error("shareToken mismatch");
    if (loaded.boardRef !== boardRef) throw new Error("boardRef mismatch");
  });

  await runTest("load by ownerToken", async () => {
    const loaded = await getBoardByOwnerToken(TEST_SHOP, ownerToken, shareToken);
    if (!loaded) throw new Error("Not found");
    if (loaded.ownerToken !== ownerToken) throw new Error("ownerToken mismatch");
  });

  await runTest("load by groupToken", async () => {
    const loaded = await getBoardByGroupToken(TEST_SHOP, groupToken, shareToken);
    if (!loaded) throw new Error("Not found");
    if (loaded.groupToken !== groupToken) throw new Error("groupToken mismatch");
  });

  // Wrong token tests
  await runTest("wrong ownerToken refused", async () => {
    const loaded = await getBoardByOwnerToken(TEST_SHOP, "wrong_owner_token_12345678", shareToken);
    if (loaded !== null) throw new Error("Expected null for wrong ownerToken");
  });

  await runTest("wrong groupToken refused", async () => {
    const loaded = await getBoardByGroupToken(TEST_SHOP, "wrong_group_token_12345678", shareToken);
    if (loaded !== null) throw new Error("Expected null for wrong groupToken");
  });

  // Test 3: 3 parallel votes
  console.log("\n📦 Test 3: 3 parallel votes...");

  const voter1Token = voterTokens[0].token;

  await runTest("set voter opened", async () => {
    await setVoterOpenedAt(TEST_SHOP, voter1Token);
    const voter = await getVoterByToken(TEST_SHOP, voter1Token);
    if (!voter.openedAt) throw new Error("openedAt not set");
  });

  // Vote on first 2 items only (don't complete yet)
  await runTest("2 parallel votes (incomplete)", async () => {
    const items = board.items;
    const promises = [
      submitVote({ shop: TEST_SHOP, voterToken: voter1Token, itemId: items[0].id, verdict: "LOVE", reason: null, reasonText: null, settings }),
      submitVote({ shop: TEST_SHOP, voterToken: voter1Token, itemId: items[1].id, verdict: "MAYBE", reason: "another_color", reasonText: null, settings }),
    ];
    const voteResults = await Promise.all(promises);
    for (const r of voteResults) {
      if (!r.ok) throw new Error(`Vote failed: ${r.error?.code}`);
    }
    // Should NOT be completed yet (only 2 of 3)
    const voter = await getVoterByToken(TEST_SHOP, voter1Token);
    if (voter.completedAt) throw new Error("Voter completed too early");
  });

  // Test 4: Undo a vote while incomplete
  console.log("\n📦 Test 4: Undo a vote...");
  await runTest("undo vote", async () => {
    const items = board.items;
    const result = await deleteVote({ shop: TEST_SHOP, voterToken: voter1Token, itemId: items[1].id });
    if (!result.ok) throw new Error(`Undo failed: ${result.error?.code}`);

    // Verify vote was removed
    const votes = await getVotesForVoter(TEST_SHOP, voter1Token);
    const undoneVote = votes.find(v => v.boardItemId === items[1].id);
    if (undoneVote) {
      throw new Error("Vote still exists after undo");
    }
  });

  // Re-vote the undone item
  await runTest("re-vote after undo", async () => {
    const items = board.items;
    const result = await submitVote({ shop: TEST_SHOP, voterToken: voter1Token, itemId: items[1].id, verdict: "PASS", reason: "style", reasonText: null, settings });
    if (!result.ok) throw new Error(`Re-vote failed: ${result.error?.code}`);
  });

  // Vote on 3rd item to complete
  await runTest("final vote (completes voting)", async () => {
    const items = board.items;
    const result = await submitVote({ shop: TEST_SHOP, voterToken: voter1Token, itemId: items[2].id, verdict: "PASS", reason: "size", reasonText: null, settings });
    if (!result.ok) throw new Error(`Final vote failed: ${result.error?.code}`);
    // Voting completes automatically when all items voted
    if (!result.data?.voterCompleted) throw new Error("Expected voterCompleted=true on last vote");
    // Call postProcessVote to trigger notification
    if (result._postProcess) {
      await postProcessVote(result._postProcess.shop, result._postProcess.result);
    }
  });

  // Test 5: Verify voter 1 completed
  console.log("\n📦 Test 5: Verify voter 1 completed...");
  await runTest("voter 1 completed", async () => {
    const voter = await getVoterByToken(TEST_SHOP, voter1Token);
    if (!voter.completedAt) throw new Error("completedAt not set");
  });

  // Test 5b: Locked after completion (no more votes/undos)
  await runTest("vote locked after completion", async () => {
    const items = board.items;
    const result = await submitVote({
      shop: TEST_SHOP,
      voterToken: voter1Token,
      itemId: items[0].id,
      verdict: "MAYBE",
      reason: null,
      reasonText: null,
      settings,
    });
    if (result.ok) throw new Error("Expected vote to be rejected after completion");
    if (result.error?.code !== "locked") throw new Error(`Expected locked error, got ${result.error?.code}`);
  });

  await runTest("undo locked after completion", async () => {
    const items = board.items;
    const result = await deleteVote({
      shop: TEST_SHOP,
      voterToken: voter1Token,
      itemId: items[0].id,
    });
    if (result.ok) throw new Error("Expected undo to be rejected after completion");
    if (result.error?.code !== "locked") throw new Error(`Expected locked error, got ${result.error?.code}`);
  });

  // Test 5c: Notification path invoked (check attempt or skip)
  await runTest("notification attempted after completion", async () => {
    // Poll until notification fields appear or timeout (fire-and-forget takes a while)
    let voterObj;
    let hasNotification = false;
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 500));
      voterObj = await getByHandle(admin, "pvb_voter", voter1Token);
      if (!voterObj) throw new Error("Voter not found");
      hasNotification = voterObj.notifiedAt || (voterObj.notifyAttempts && voterObj.notifyAttempts > 0) || voterObj.notifyErrorCode;
      if (hasNotification) break;
    }

    // Either notifiedAt is set (success) or notifyAttempts > 0 (failed attempt) or notifyErrorCode (skip reason)
    if (!hasNotification) {
      throw new Error("Expected notifiedAt, notifyAttempts > 0, or notifyErrorCode after completion");
    }
    // Note: Klaviyo likely not configured, so expect a skip reason like no_key/no_email
    console.log(`      notify: ${voterObj.notifiedAt ? "sent" : `skipped (${voterObj.notifyErrorCode || "attempts=" + voterObj.notifyAttempts})`}`);
  });

  // Test 6: Group join
  console.log("\n📦 Test 6: Group join...");
  let newVoterToken;
  await runTest("join board via groupToken", async () => {
    const result = await joinGroupBoard(TEST_SHOP, shareToken, "New Joiner", board.maxVoters, board.voterHandles || []);
    if (result.error) throw new Error(`Join failed: ${result.error}`);
    if (!result.voter?.token) throw new Error("No token returned");

    newVoterToken = result.voter.token;
    cleanupVoters.push(newVoterToken);

    // Verify voter exists
    const voter = await getVoterByToken(TEST_SHOP, newVoterToken);
    if (!voter) throw new Error("New voter not found");
    if (voter.firstName !== "New Joiner") throw new Error("Name mismatch");
  });

  // Test 7: Derived status
  console.log("\n📦 Test 7: Derived status...");
  await runTest("board status SHARED (partial voting)", async () => {
    const loaded = await getBoardByShareToken(TEST_SHOP, shareToken);
    // Status is still SHARED until all voters complete
    if (loaded.status !== "SHARED") {
      throw new Error(`Expected SHARED, got ${loaded.status}`);
    }
  });

  // Complete voting for voter 2
  const voter2Token = voterTokens[1].token;
  await runTest("voter 2 votes and completes", async () => {
    await setVoterOpenedAt(TEST_SHOP, voter2Token);
    const items = board.items;
    for (let i = 0; i < items.length; i++) {
      const result = await submitVote({ shop: TEST_SHOP, voterToken: voter2Token, itemId: items[i].id, verdict: "LOVE", reason: null, reasonText: null, settings });
      if (!result.ok) throw new Error(`Vote ${i} failed: ${result.error?.code}`);
    }
    const voter = await getVoterByToken(TEST_SHOP, voter2Token);
    if (!voter.completedAt) throw new Error("voter 2 not completed");
  });

  // Complete new joiner
  await runTest("new joiner votes and completes", async () => {
    await setVoterOpenedAt(TEST_SHOP, newVoterToken);
    const items = board.items;
    for (let i = 0; i < items.length; i++) {
      const result = await submitVote({ shop: TEST_SHOP, voterToken: newVoterToken, itemId: items[i].id, verdict: "MAYBE", reason: null, reasonText: null, settings });
      if (!result.ok) throw new Error(`Vote ${i} failed: ${result.error?.code}`);
    }
    const voter = await getVoterByToken(TEST_SHOP, newVoterToken);
    if (!voter.completedAt) throw new Error("new joiner not completed");
  });

  await runTest("board status VOTED (all complete)", async () => {
    // Status is derived from voter completion per Rule 4
    // All PERSONAL voters must be completed for board to be considered "VOTED"
    const loaded = await getBoardByOwnerToken(TEST_SHOP, ownerToken, shareToken);
    if (!loaded) throw new Error("Board not found");
    
    // Check that all PERSONAL voters have completedAt
    const personalVoters = (loaded.voters || []).filter(v => v.kind === "PERSONAL");
    const allCompleted = personalVoters.length > 0 && personalVoters.every(v => v.completedAt);
    
    if (!allCompleted) {
      const doneCount = personalVoters.filter(v => v.completedAt).length;
      throw new Error(`Expected all ${personalVoters.length} PERSONAL voters completed, got ${doneCount}`);
    }
  });

  // Test 8: Expired board refusal
  console.log("\n📦 Test 8: Expired board refusal...");
  await runTest("expired board returns null", async () => {
    // Get the board's GID first
    const boardObj = await getByHandle(admin, "pvb_board", shareToken);
    if (!boardObj) throw new Error("Board not found for expiry test");

    // Update board to be expired using upsert (which accepts handle)
    const { upsert } = await import("../app/lib/store.server.js");
    await upsert(admin, "pvb_board", shareToken, {
      expiresAt: new Date(Date.now() - 1000), // 1 second in the past
    });

    // Invalidate cache after direct update
    invalidateBoardCache(TEST_SHOP, shareToken);

    const loaded = await getBoardByShareToken(TEST_SHOP, shareToken);
    if (loaded !== null) {
      throw new Error("Expected null for expired board");
    }

    // Restore expiry for cleanup
    await upsert(admin, "pvb_board", shareToken, {
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    });

    // Invalidate cache again
    invalidateBoardCache(TEST_SHOP, shareToken);
  });

  // Test 9: getBoardByRef lookup
  console.log("\n📦 Test 9: getBoardByRef lookup...");
  await runTest("lookup by boardRef", async () => {
    // Wait for filter index
    await new Promise((r) => setTimeout(r, 5000));

    const loaded = await getBoardByRef(TEST_SHOP, boardRef);
    if (!loaded) throw new Error("Not found by boardRef");
    if (loaded.boardRef !== boardRef) throw new Error("boardRef mismatch");
    if (loaded.shareToken !== shareToken) throw new Error("shareToken mismatch");
  });

  // Test 10: Order attribution rejects unknown boardRef
  console.log("\n📦 Test 10: Order attribution validation...");
  await runTest("attribution rejects unknown boardRef", async () => {
    // Fake order with made-up boardRef
    const fakeOrder = {
      id: "gid://shopify/Order/999999999",
      note_attributes: [{ name: "_pvb_board", value: "fakeBoardRef12345" }],
      current_subtotal_price: "100.00",
      currency: "USD",
      name: "#FAKE",
    };
    const result = await attributeOrder(TEST_SHOP, fakeOrder, null);
    // Should skip with unknown ref
    if (!result.ok || !result.skipped) {
      throw new Error(`Expected skipped=true for unknown ref, got ok=${result.ok} skipped=${result.skipped}`);
    }
  });

  await runTest("attribution accepts valid boardRef", async () => {
    // Order with real boardRef
    const realOrder = {
      id: "gid://shopify/Order/888888888",
      note_attributes: [{ name: "_pvb_board", value: boardRef }],
      current_subtotal_price: "199.00",
      currency: "USD",
      name: "#TEST",
    };
    const result = await attributeOrder(TEST_SHOP, realOrder, null);
    if (!result.ok) throw new Error("Expected ok=true for valid ref");
    if (result.boardRef !== boardRef) throw new Error("boardRef mismatch");
  });

  // Test 11: Cleanup
  console.log("\n📦 Test 11: Cleanup...");

  // Delete voters first
  await runTest("delete voters", async () => {
    await deleteVotersForBoard(TEST_SHOP, shareToken, [...cleanupVoters]);
  });

  // Delete board
  await runTest("delete board", async () => {
    const boardObj = await getByHandle(admin, "pvb_board", shareToken);
    if (!boardObj) throw new Error("Board not found for deletion");
    await remove(admin, "pvb_board", boardObj.id);
  });

  // Summary
  console.log("\n" + "─".repeat(50));
  const passed = results.filter((r) => r.status === "PASS").length;
  const failed = results.filter((r) => r.status === "FAIL").length;
  console.log(`Results: ${passed} passed, ${failed} failed`);

  if (failed > 0) {
    console.log("\nFailed tests:");
    for (const r of results.filter((r) => r.status === "FAIL")) {
      console.log(`  - ${r.name}: ${r.error}`);
    }
    return; // exit code set after finalCleanup
  }

  console.log("\n✅ All tests passed!");
}

// Always delete what this script created (voters, then boards), even if a test throws.
// Safe to run after Test 11: already deleted rows are skipped.
async function finalCleanup() {
  const admin = await getAdminClient(TEST_SHOP);
  let removed = 0;
  for (const token of cleanupBoards) {
    const board = await getByHandle(admin, "pvb_board", token).catch(() => null);
    const handles = new Set([...(board?.voterHandles || []), ...cleanupVoters]);
    for (const h of handles) {
      const voter = await getByHandle(admin, "pvb_voter", h).catch(() => null);
      if (voter?.boardHandle === token || board?.voterHandles?.includes(h)) {
        await remove(admin, "pvb_voter", voter?.id).then(() => removed++, () => {});
      }
    }
    if (board?.id) await remove(admin, "pvb_board", board.id).then(() => removed++, () => {});
  }
  if (removed) console.log(`Final cleanup removed ${removed} leftover row(s).`);
}

let fatal = false;
try {
  await main();
} catch (err) {
  fatal = true;
  console.error("\n❌ Script error:", err.message);
} finally {
  await finalCleanup().catch((e) => console.error("Final cleanup failed:", e.message));
}
process.exit(fatal || results.some((r) => r.status === "FAIL") ? 1 : 0);
