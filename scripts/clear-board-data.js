#!/usr/bin/env node
/* eslint-env node */
/**
 * Clear the TEST customer's boards (pvb_board metaobjects) and their voters.
 * Never touches other customers, guest boards or settings.
 * Dry run by default; --yes deletes.
 *
 * Requires TEST_CUSTOMER_ID in .env (refuses the real customer 10230090825813).
 *
 * Usage:
 *   npm run data:clear-boards            # dry run
 *   npm run data:clear-boards -- --yes   # delete
 */

import "dotenv/config";
import process from "node:process";

if (process.env.NODE_ENV === "production") {
  console.error("Error: clear-board-data.js cannot run in production.");
  process.exit(1);
}

const REAL_CUSTOMER_ID = "10230090825813";
const rawId = String(process.env.TEST_CUSTOMER_ID || "").trim();
if (!/^(\d+|gid:\/\/shopify\/Customer\/\d+)$/.test(rawId)) {
  console.error("Error: set TEST_CUSTOMER_ID in .env (numeric id or Customer gid).");
  process.exit(1);
}
const customerId = rawId.replace(/\D/g, "");
if (customerId === REAL_CUSTOMER_ID) {
  console.error("Error: TEST_CUSTOMER_ID is the real customer. Refusing.");
  process.exit(1);
}

// Dev stores only
const SHOP = process.env.TEST_SHOP || "abbir-official-dev-store.myshopify.com";
if (!/-dev-store\.myshopify\.com$/.test(SHOP)) {
  console.error("Error: TEST_SHOP must be a *-dev-store.myshopify.com shop.");
  process.exit(1);
}
const APPLY = process.argv.includes("--yes");

const { getAdminClient } = await import("../app/services/admin-token.server.js");
const { findMany, remove } = await import("../app/lib/store.server.js");

async function readAll(admin, type) {
  const out = [];
  let after = null;
  do {
    const r = await findMany(admin, type, {}, { first: 250, after });
    out.push(...r.items);
    after = r.pageInfo.hasNextPage ? r.pageInfo.endCursor : null;
  } while (after);
  return out;
}

// customerId may be stored numeric or as a gid; match only those two forms
function isTestCustomer(value) {
  const v = String(value || "");
  return v === customerId || v === `gid://shopify/Customer/${customerId}`;
}

async function main() {
  console.log(`Clear test customer boards (${SHOP}) - ${APPLY ? "DELETE" : "DRY RUN (use --yes to delete)"}\n`);
  const admin = await getAdminClient(SHOP);
  const [boards, voters] = await Promise.all([readAll(admin, "pvb_board"), readAll(admin, "pvb_voter")]);

  const mine = boards.filter((b) => b.shop === SHOP && isTestCustomer(b.customerId));
  const plan = mine.map((b) => {
    const handles = new Set(Array.isArray(b.voterHandles) ? b.voterHandles : []);
    const ownVoters = voters.filter((v) => handles.has(v.handle) || v.boardHandle === b.handle);
    return { board: b, voters: ownVoters };
  });

  for (const p of plan) {
    const pieces = Array.isArray(p.board.items) ? p.board.items.length : 0;
    console.log(`  ${p.board.boardRef || "(no ref)"}  "${p.board.name || "(no name)"}"  ${pieces} pieces, ${p.voters.length} voters`);
  }
  const voterTotal = plan.reduce((n, p) => n + p.voters.length, 0);
  console.log(`\n${plan.length} boards and ${voterTotal} voters on the test customer.`);
  if (!APPLY) return;

  let boardsDeleted = 0;
  let votersDeleted = 0;
  for (const p of plan) {
    for (const v of p.voters) {
      try {
        if (await remove(admin, "pvb_voter", v.id)) votersDeleted++;
        else console.log("  voter delete failed: not deleted");
      } catch (err) {
        console.log(`  voter delete failed: ${err.code || "error"}`);
      }
    }
    try {
      if (await remove(admin, "pvb_board", p.board.id)) boardsDeleted++;
      else console.log("  board delete failed: not deleted");
    } catch (err) {
      console.log(`  board delete failed: ${err.code || "error"}`);
    }
  }
  console.log(`Deleted: ${boardsDeleted} boards, ${votersDeleted} voters.`);
  console.log("Restart shopify app dev to drop cached boards.");
}

main().catch((err) => {
  console.error("Script error:", err.code || err.message);
  process.exit(1);
});
