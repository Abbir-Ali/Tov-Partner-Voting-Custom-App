#!/usr/bin/env node
/**
 * One-time cleanup: remove test boards from customer 10230090825813.
 * Identifies boards created by check scripts (Partner1/Partner2 voters, 1 item, or malformed).
 * Lists them first, then deletes with confirmation.
 *
 * Usage: node scripts/cleanup-test-boards.mjs [--delete]
 */

import { config } from "dotenv";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(__dirname, "..", ".env") });

const { getAdminClient } = await import("../app/services/admin-token.server.js");
const { findMany, getByHandle, remove } = await import("../app/lib/store.server.js");
const { getBoardVoters, deleteVotersForBoard } = await import("../app/models/voter.server.js");
const { tokenRef } = await import("../app/utils/tokens.server.js");

const shop = "abbir-official-dev-store.myshopify.com";
const REAL_CUSTOMER_ID = "10230090825813";
const doDelete = process.argv.includes("--delete");

async function main() {
  console.log("🧹 Cleanup Test Boards from Real Customer\n");
  console.log(`Customer: ${REAL_CUSTOMER_ID}`);
  console.log(`Mode: ${doDelete ? "DELETE" : "DRY RUN (use --delete to remove)"}\n`);

  const admin = await getAdminClient(shop);
  const result = await findMany(admin, "pvb_board", { customerId: REAL_CUSTOMER_ID }, { first: 50 });

  console.log(`Found ${result.items.length} boards total.\n`);

  const testBoards = [];
  const realBoards = [];

  for (const board of result.items) {
    const voters = await getBoardVoters(admin, board.handle, board.voterHandles || []);
    const voterNames = voters.map((v) => v.firstName);
    const itemCount = Array.isArray(board.items) ? board.items.length : "N/A";

    // Identify test boards:
    // - Has Partner1 or Partner2 as voter (from my-boards-check)
    // - Has no voters and items is not array (malformed test board)
    // - Single item with variantId "123", "789", etc. (test data)
    const isTestVoter = voterNames.includes("Partner1") || voterNames.includes("Partner2");
    const isMalformed = voters.length === 0 && !Array.isArray(board.items);
    const isSingleTestItem = itemCount === 1 && Array.isArray(board.items) && 
      ["123", "789", "111"].some((v) => board.items[0]?.variantId?.includes(v));

    const isTest = isTestVoter || isMalformed || isSingleTestItem;

    const info = {
      handleRef: tokenRef(board.handle),
      handle: board.handle,
      voterNames: voterNames.join(", ") || "(none)",
      itemCount,
      createdAt: board.createdAt,
      voterHandles: board.voterHandles || [],
    };

    if (isTest) {
      testBoards.push(info);
    } else {
      realBoards.push(info);
    }
  }

  console.log("=== TEST BOARDS (to delete) ===");
  if (testBoards.length === 0) {
    console.log("None found.\n");
  } else {
    for (const b of testBoards) {
      console.log(`  ${b.handleRef} | ${b.voterNames} | ${b.itemCount} items | ${b.createdAt}`);
    }
    console.log(`\nTotal: ${testBoards.length} test board(s)\n`);
  }

  console.log("=== REAL BOARDS (keeping) ===");
  for (const b of realBoards) {
    console.log(`  ${b.handleRef} | ${b.voterNames} | ${b.itemCount} items | ${b.createdAt}`);
  }
  console.log(`\nTotal: ${realBoards.length} real board(s)\n`);

  if (!doDelete) {
    console.log("Dry run complete. Use --delete to remove test boards.");
    return;
  }

  if (testBoards.length === 0) {
    console.log("Nothing to delete.");
    return;
  }

  console.log("Deleting test boards...\n");
  let deleted = 0;
  let votersDeleted = 0;

  for (const b of testBoards) {
    try {
      // Delete voters first
      const board = await getByHandle(admin, "pvb_board", b.handle);
      if (board) {
        await deleteVotersForBoard(shop, b.handle, b.voterHandles);
        votersDeleted += b.voterHandles.length;
        await remove(admin, "pvb_board", board.id);
        deleted++;
        console.log(`  ✓ Deleted ${b.handleRef}`);
      }
    } catch (e) {
      console.log(`  ✗ Failed ${b.handleRef}: ${e.message}`);
    }
  }

  console.log(`\nDeleted: ${deleted} boards, ${votersDeleted} voters`);
}

main().catch((e) => {
  console.error("Error:", e);
  process.exit(1);
});
