#!/usr/bin/env node
/**
 * Debug script to reproduce the GET /my-boards 500 error.
 * Runs the loader logic directly against a real customer.
 * 
 * Usage: node scripts/debug-my-boards.mjs [customer_id]
 * Requires: TEST_CUSTOMER_ID in .env or customer_id argument
 */

import { config } from "dotenv";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(__dirname, "..", ".env") });

const { getAdminClient } = await import("../app/services/admin-token.server.js");
const { findMany } = await import("../app/lib/store.server.js");
const { getBoardVoters } = await import("../app/models/voter.server.js");
const { buildOwnerResultsUrl } = await import("../app/utils/urls.server.js");

const shop = process.env.TEST_SHOP || "abbir-official-dev-store.myshopify.com";

// Require customer ID from CLI arg or TEST_CUSTOMER_ID env var
const cliCustomerId = process.argv[2];
const envCustomerId = process.env.TEST_CUSTOMER_ID;
const customerId = cliCustomerId || envCustomerId;

if (!customerId) {
  console.error("❌ Customer ID required.");
  console.error("   Usage: node scripts/debug-my-boards.mjs <customer_id>");
  console.error("   Or set TEST_CUSTOMER_ID in .env");
  process.exit(1);
}

const pathPrefix = "/apps/board";

async function main() {
  console.log("🔍 Debug GET /my-boards\n");
  console.log(`Shop: ${shop}`);
  console.log(`Customer ID: ${customerId}\n`);

  try {
    const admin = await getAdminClient(shop);
    console.log("✓ Got admin client\n");

    // Step 1: findMany
    console.log("Step 1: findMany(pvb_board, { customerId })...");
    const result = await findMany(admin, "pvb_board", { customerId }, { first: 20 });
    console.log(`  Found ${result.items.length} boards\n`);

    // Step 2: Examine each board
    console.log("Step 2: Examining boards...");
    for (const board of result.items) {
      console.log(`  Board handle: ${board.handle?.slice(0, 8)}...`);
      console.log(`    status: ${board.status} (type: ${typeof board.status})`);
      console.log(`    voterHandles: ${JSON.stringify(board.voterHandles)}`);
      console.log(`    ownerToken: ${board.ownerToken ? "present" : "MISSING"}`);
      console.log(`    sharedAt: ${board.sharedAt}`);
      console.log(`    items: ${Array.isArray(board.items) ? board.items.length : "NOT_ARRAY"}`);
    }

    // Step 3: Filter by status
    console.log("\nStep 3: Filtering by status...");
    const filtered = result.items.filter((b) => b.status === "SHARED" || b.status === "VOTED");
    console.log(`  ${filtered.length} boards have SHARED or VOTED status`);

    // Check for boards without status
    const noStatus = result.items.filter((b) => !b.status);
    if (noStatus.length > 0) {
      console.log(`  ⚠️ ${noStatus.length} boards have NO status field`);
      for (const b of noStatus) {
        console.log(`    - ${b.handle?.slice(0, 8)}...`);
      }
    }

    // Step 4: Sort
    console.log("\nStep 4: Sorting by sharedAt desc...");
    const sorted = filtered.sort((a, b) => {
      const aTime = a.sharedAt ? new Date(a.sharedAt).getTime() : 0;
      const bTime = b.sharedAt ? new Date(b.sharedAt).getTime() : 0;
      return bTime - aTime;
    }).slice(0, 10);
    console.log(`  Taking top ${sorted.length} boards`);

    // Step 5: Load voters (this is likely where the error is)
    console.log("\nStep 5: Loading voters for each board...");
    for (const board of sorted) {
      console.log(`  Board ${board.handle?.slice(0, 8)}...:`);
      console.log(`    voterHandles: ${JSON.stringify(board.voterHandles)}`);
      try {
        const voters = await getBoardVoters(admin, board.handle, board.voterHandles || []);
        console.log(`    ✓ Got ${voters.length} voters`);
      } catch (e) {
        console.error(`    ❌ ERROR: ${e.message}`);
        console.error(`    Stack: ${e.stack?.split("\n").slice(0, 3).join("\n")}`);
      }
    }

    // Step 6: Build response
    console.log("\nStep 6: Building response...");
    const boards = await Promise.all(
      sorted.map(async (board) => {
        const voters = await getBoardVoters(admin, board.handle, board.voterHandles || []);
        const personalVoters = voters.filter((v) => v.kind === "personal");

        return {
          boardRef: board.boardRef,
          voterNames: personalVoters.map((v) => v.firstName).filter(Boolean),
          voterAvatars: personalVoters.map((v) => v.avatarKey).filter(Boolean),
          hasGroupLink: !!board.groupToken,
          itemCount: Array.isArray(board.items) ? board.items.length : 0,
          sharedAt: board.sharedAt,
          resultsUrl: buildOwnerResultsUrl({ pathPrefix, shareToken: board.handle, ownerToken: board.ownerToken }),
        };
      })
    );

    console.log(`\n✅ Success! Built ${boards.length} board responses`);
    console.log(JSON.stringify(boards, null, 2));

  } catch (e) {
    console.error("\n❌ ERROR:");
    console.error(`  Name: ${e.name}`);
    console.error(`  Message: ${e.message}`);
    console.error(`  Stack:\n${e.stack}`);
    process.exit(1);
  }
}

main();
