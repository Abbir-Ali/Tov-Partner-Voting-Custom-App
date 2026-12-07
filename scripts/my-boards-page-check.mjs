#!/usr/bin/env node
/**
 * Checks for the My Boards page data (listCustomerBoards with extended: true).
 * Creates boards on TEST_CUSTOMER_ID only (refuses Abbir's real account), removes them at the end.
 * Covers: status for each state, loved count, share link, owner check (another customer
 * gets no boards and no share link), existing api fields unchanged.
 *
 * Usage: node scripts/my-boards-page-check.mjs
 */

import { config } from "dotenv";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(__dirname, "..", ".env") });

const { getAdminClient } = await import("../app/services/admin-token.server.js");
const { getByHandle, remove, update } = await import("../app/lib/store.server.js");
const { createBoard, listCustomerBoards } = await import("../app/models/board.server.js");
const { getSettings } = await import("../app/models/settings.server.js");
const { creatorKey } = await import("../app/utils/tokens.server.js");
const { deleteVotersForBoard, setVoterCompleted } = await import("../app/models/voter.server.js");
const { myBoardStatus, lovedPieceCount } = await import("../app/models/my-boards.shared.js");

const shop = process.env.TEST_SHOP || "abbir-official-dev-store.myshopify.com";
const REAL = "10230090825813";
const testCustomerId = process.env.TEST_CUSTOMER_ID;
if (!testCustomerId || testCustomerId === REAL) {
  console.error("TEST_CUSTOMER_ID missing or equals the real customer. Stopping.");
  process.exit(1);
}

let passed = 0;
let failed = 0;
const created = [];
const check = (name, ok) => {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}`);
  ok ? passed++ : failed++;
};

// Pure helpers first
const v = (kind, done, votes) => ({ kind, completedAt: done ? new Date() : null, votes });
const past = new Date(Date.now() - 86400000).toISOString();
const future = new Date(Date.now() + 86400000).toISOString();
check("status waiting", myBoardStatus({ expiresAt: future }, [v("PERSONAL", false)]) === "waiting");
check("status partly", myBoardStatus({ expiresAt: future }, [v("PERSONAL", true), v("PERSONAL", false)]) === "partly");
check("status voted", myBoardStatus({ expiresAt: future }, [v("PERSONAL", true)]) === "voted");
check("status expired", myBoardStatus({ expiresAt: past }, [v("PERSONAL", true)]) === "expired");
check("status ordered beats expired", myBoardStatus({ expiresAt: past }, [], true) === "ordered");
check("loved count distinct pieces", lovedPieceCount([
  { votes: { a: { verdict: "LOVE" }, b: { verdict: "PASS" } } },
  { votes: { a: { verdict: "LOVE" }, c: { verdict: "LOVE" } } },
]) === 2);

async function make(admin, settings, name, voterNames, items) {
  const customerGid = `gid://shopify/Customer/${testCustomerId}`;
  const r = await createBoard({
    shop,
    customerId: customerGid,
    settings,
    data: {
      creatorKey: creatorKey(shop, "customer", customerGid),
      ownerFirstName: "Test",
      ownerEmail: "test@example.com",
      partnerFirstName: voterNames[0],
      voterNames,
      name,
      note: null,
      items: items.map((id, i) => ({ variantId: id, productId: id, position: i })),
      hidePrices: false,
      groupVoting: false,
    },
  });
  created.push(r.shareToken);
  return r;
}

async function cleanup(admin) {
  for (const handle of created) {
    try {
      const b = await getByHandle(admin, "pvb_board", handle);
      if (b && b.id) {
        await deleteVotersForBoard(shop, handle, b.voterHandles || []);
        await remove(admin, "pvb_board", b.id);
      }
    } catch (e) {
      console.log(`cleanup error: ${e.message}`);
    }
  }
}

const admin = await getAdminClient(shop);
try {
  const settings = await getSettings(shop);
  const waiting = await make(admin, settings, "Check Waiting", ["Ann"], ["1", "2"]);
  const partly = await make(admin, settings, "Check Partly", ["Bea", "Cy"], ["3", "4"]);
  const voted = await make(admin, settings, "Check Voted", ["Di"], ["5", "6"]);
  const expired = await make(admin, settings, "Check Expired", ["Ed"], ["7"]);

  await setVoterCompleted(shop, partly.voterTokens[0].token);
  await setVoterCompleted(shop, voted.voterTokens[0].token);
  const voter = await getByHandle(admin, "pvb_voter", voted.voterTokens[0].token);
  await update(admin, "pvb_voter", voter.id, { votes: { 5: { verdict: "LOVE" }, 6: { verdict: "PASS" } } });
  const exp = await getByHandle(admin, "pvb_board", expired.shareToken);
  await update(admin, "pvb_board", exp.id, { expiresAt: new Date(Date.now() - 2 * 86400000) });

  // The board index lags a few seconds
  let mine = [];
  for (let i = 0; i < 12; i++) {
    await new Promise((r) => setTimeout(r, 2500));
    ({ boards: mine } = await listCustomerBoards({ admin, customerId: testCustomerId, pathPrefix: "/apps/board", limit: 20, extended: true, shop }));
    if (created.every((h) => mine.some((b) => b.resultsUrl.includes(`/${h}/`)))) break;
  }
  const by = (name) => mine.find((b) => b.name === name);
  check("waiting board status", by("Check Waiting")?.status === "waiting");
  check("partly board status", by("Check Partly")?.status === "partly");
  check("voted board status and loved 1 of 2", by("Check Voted")?.status === "voted" && by("Check Voted")?.lovedCount === 1 && by("Check Voted")?.itemCount === 2);
  check("expired board status", by("Check Expired")?.status === "expired");
  check("owner gets share link", /^https:\/\/.+\/apps\/board\/[a-z0-9]{32}$/.test(by("Check Waiting")?.shareUrl || ""));
  check("first names only", by("Check Partly")?.voterNames.join(",") === "Bea,Cy");
  check("newest first", mine.map((b) => new Date(b.sharedAt).getTime()).every((t, i, a) => i === 0 || a[i - 1] >= t));

  // Owner check: another customer id must not get these boards or any share link
  const other = await listCustomerBoards({ admin, customerId: "1", pathPrefix: "/apps/board", limit: 20, extended: true, shop });
  check("other customer sees none of them", !other.boards.some((b) => created.some((h) => b.resultsUrl.includes(`/${h}/`)) || b.shareUrl));

  // Default call keeps the old shape (wishlist Projects section and drawer)
  const plain = await listCustomerBoards({ admin, customerId: testCustomerId, pathPrefix: "/apps/board", limit: 5 });
  const keys = Object.keys(plain.boards[0] || {}).sort().join(",");
  check("default response unchanged", keys === "boardRef,hasGroupLink,itemCount,resultsUrl,sharedAt,voterAvatars,voterNames");
} finally {
  await cleanup(admin);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
