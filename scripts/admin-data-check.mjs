#!/usr/bin/env node
/**
 * Admin data check (read-only): the numbers the admin pages show (service functions)
 * against a direct count from metaobjects on the dev store.
 * The direct count reads pvb_board and joins voters per board with getBoardVoters,
 * a different path from the services' bulk snapshot. Any mismatch -> FAIL.
 *
 * Usage: node scripts/admin-data-check.mjs
 */

import "dotenv/config";
import { getAdminClient } from "../app/services/admin-token.server.js";
import { findMany } from "../app/lib/store.server.js";
import { getBoardVoters } from "../app/models/voter.server.js";
import { getBoardSnapshot, splitOrderValue, attachOrdersToBoards } from "../app/services/board-snapshot.server.js";
import {
  getBoardSummaryCounts,
  getAuditBoards,
  getTopBoardCustomers,
  getBoardDetail,
} from "../app/services/audit.server.js";
import { getDashboardData } from "../app/services/dashboard.server.js";

const SHOP = process.env.TEST_SHOP || "abbir-official-dev-store.myshopify.com";
const ALL_DAYS = 3650;
const CONCURRENCY = 8;

let failed = 0;
function compare(label, service, direct) {
  const ok = JSON.stringify(service) === JSON.stringify(direct);
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${label.padEnd(28)} admin: ${JSON.stringify(service)}  direct: ${JSON.stringify(direct)}`);
}

// Bounded parallel map
async function mapLimit(list, limit, fn) {
  const out = new Array(list.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (next < list.length) {
      const i = next++;
      out[i] = await fn(list[i]);
    }
  }));
  return out;
}

async function directCounts(admin) {
  const boards = [];
  let after = null;
  do {
    const r = await findMany(admin, "pvb_board", {}, { first: 250, after });
    boards.push(...r.items);
    after = r.pageInfo.hasNextPage ? r.pageInfo.endCursor : null;
  } while (after);
  const live = boards.filter((b) => b.shop === SHOP && b.boardRef && ["SHARED", "VOTED"].includes(b.status));

  const now = Date.now();
  const counts = { total: 0, waiting: 0, partly: 0, voted: 0, expired: 0, votes: 0, list: 0 };
  const perCustomer = {};
  let guestBoards = 0;
  const withVoters = await mapLimit(live, CONCURRENCY, async (b) => ({ b, voters: await getBoardVoters(admin, b.handle, b.voterHandles || []) }));

  for (const { b, voters } of withVoters) {
    counts.total++;
    if (b.source === "list") counts.list++;
    if (b.customerId) perCustomer[b.customerId] = (perCustomer[b.customerId] || 0) + 1;
    else guestBoards++;
    const expired = b.expiresAt && new Date(b.expiresAt).getTime() < now;
    const personal = voters.filter((v) => v.kind === "PERSONAL");
    if (expired) counts.expired++;
    else if (personal.length && personal.every((v) => v.completedAt)) counts.voted++;
    else if (voters.some((v) => v.completedAt)) counts.partly++;
    else counts.waiting++;
    const keys = new Set((Array.isArray(b.items) ? b.items : []).map((i) => i.id || i.variantId));
    for (const v of voters) {
      for (const [k, vote] of Object.entries(v.votes || {})) if (keys.has(k) && vote?.verdict) counts.votes++;
    }
  }
  return { counts, perCustomer, guestBoards, sample: live[0]?.boardRef };
}

async function main() {
  console.log(`Admin data check (shop: ${SHOP}), read-only\n`);

  // Line-level attribution split with fake orders (no network)
  const fakeLine = (title, cents, board) => ({
    title, quantity: 1,
    customAttributes: board ? [{ key: "_pvb_board", value: board }] : [],
    discountedTotalSet: { shopMoney: { amount: (cents / 100).toFixed(2) } },
  });
  const mixed = splitOrderValue([fakeLine("A", 10000, "b1"), fakeLine("B", 17900, "b1"), fakeLine("C", 60000, null)], "b1", 87900);
  compare("Split: 2 board + 1 other", [mixed.attribution, mixed.boardValueCents, mixed.orderValueCents], ["lines", 27900, 87900]);
  compare("Split: line flags", mixed.lines.map((l) => l.fromBoard), [true, true, false]);
  const legacy = splitOrderValue([fakeLine("A", 10000, null), fakeLine("B", 5000, null)], "b1", 15000);
  compare("Split: no properties", [legacy.attribution, legacy.boardValueCents], ["whole_order", 15000]);
  const otherBoard = splitOrderValue([fakeLine("A", 10000, "b2")], "b1", 10000);
  compare("Split: other board ref", otherBoard.attribution, "whole_order");
  compare("Split: lines unknown", splitOrderValue(null, "b1", 5000).attribution, "whole_order");

  // One board with two orders: a split one and an old whole-order one
  const fakeBoards = [{ id: "b1" }, { id: "b2" }];
  const splitO = splitOrderValue([fakeLine("A", 10000, "b1"), fakeLine("C", 5000, null)], "b1", 15000);
  const wholeO = splitOrderValue([fakeLine("D", 8000, null)], "b1", 8000);
  const mk = (id, day, s, full) => ({ boardRef: "b1", orderId: `gid://shopify/Order/${id}`, orderName: `#${id}`, createdAt: new Date(`2025-01-${day}T10:00:00Z`), valueCents: s.boardValueCents, boardValueCents: s.boardValueCents, orderValueCents: full, attribution: s.attribution, lines: s.lines, currencyCode: "USD" });
  const grouped = attachOrdersToBoards(fakeBoards, [mk(1012, "10", wholeO, 8000), mk(1013, "12", splitO, 15000), { ...mk(9, "11", wholeO, 1), boardRef: "gone" }]);
  compare("Board orders: count", fakeBoards[0].orders.length, 2);
  compare("Board orders: newest first, board.order", [fakeBoards[0].orders[0].orderName, fakeBoards[0].order.orderName], ["#1013", "#1013"]);
  compare("Board orders: attribution", fakeBoards[0].orders.map((o) => o.attribution), ["lines", "whole_order"]);
  compare("Board orders: revenue = split + whole", fakeBoards[0].revenueCents, 10000 + 8000);
  compare("Board orders: board without orders", [fakeBoards[1].orders.length, fakeBoards[1].order], [0, null]);
  compare("Board orders: unknown ref ignored", grouped.attributedOrders.length, 2);
  const admin = await getAdminClient(SHOP);

  let t = Date.now();
  const snap = await getBoardSnapshot(SHOP, { force: true });
  const coldMs = Date.now() - t;
  t = Date.now();
  await getBoardSnapshot(SHOP);
  const warmMs = Date.now() - t;

  t = Date.now();
  const summary = await getBoardSummaryCounts(SHOP);
  const list = await getAuditBoards(SHOP, { page: 1 });
  const customers = await getTopBoardCustomers(SHOP, ALL_DAYS, 1000);
  const dash = await getDashboardData(SHOP, 60);
  const serviceMs = Date.now() - t;

  t = Date.now();
  const direct = await directCounts(admin);
  const directMs = Date.now() - t;

  compare("Total boards", summary.shared, direct.counts.total);
  compare("Boards list total", list.total, direct.counts.total);
  compare("Waiting", summary.waiting, direct.counts.waiting);
  compare("Partly voted", summary.partlyVoted, direct.counts.partly);
  compare("Voted", summary.voted, direct.counts.voted);
  compare("Expired", summary.expired, direct.counts.expired);
  const snapVotes = snap.boards.reduce((n, b) => n + b.items.reduce((m, i) => m + i.votes.length, 0), 0);
  compare("Votes (all boards)", snapVotes, direct.counts.votes);
  compare("Boards from lists", snap.boards.filter((b) => b.source === "list").length, direct.counts.list);
  const servicePerCustomer = Object.fromEntries(customers.customers.filter((c) => c.boards > 0).map((c) => [c.customerId, c.boards]).sort());
  compare("Boards per customer", servicePerCustomer, Object.fromEntries(Object.entries(direct.perCustomer).sort()));
  compare("Guest shopper boards", customers.guestBoards, direct.guestBoards);

  // Home (last 60 days) must match the same snapshot over that window
  const since = Date.now() - 60 * 864e5;
  const inRange = snap.boards.filter((b) => b.sharedAt && b.sharedAt.getTime() >= since);
  compare("Home boards shared (60d)", dash.boardsShared, inRange.length);
  compare("Home votes cast (60d)", dash.votesCast, inRange.reduce((n, b) => n + b.items.reduce((m, i) => m + i.votes.length, 0), 0));
  compare("Home list boards (60d)", dash.listBoards, inRange.filter((b) => b.source === "list").length);

  // Detail never exposes tokens
  if (direct.sample) {
    const detail = await getBoardDetail(SHOP, direct.sample);
    const json = JSON.stringify(detail);
    const leaks = /groupToken|ownerToken|shareToken|"handle"|voterHandles|[a-z0-9]{32}/.test(json);
    if (leaks) failed++;
    console.log(`${leaks ? "✗" : "✓"} Detail has no tokens        (board ${direct.sample})`);
  }

  // Revenue = attributed Shopify orders (same as Boards "With an order"), never stored events
  const dash30 = await getDashboardData(SHOP, 30);
  const since30 = Date.now() - 30 * 864e5;
  const orderSum = snap.attributedOrders
    .filter((o) => o.createdAt && o.createdAt.getTime() >= since30 && o.currencyCode === snap.shopCurrency)
    .reduce((n, o) => n + o.valueCents, 0);
  compare("Home revenue (30d, cents)", dash30.revenueOk ? dash30.revenue.valueCents : null, snap.ordersOk ? orderSum : null);
  compare("Home event cards empty", [dash30.funnel.buttonSeen, dash30.funnel.saved, dash30.sharesByChannel.length], [null, null, 0]);

  console.log(`\nAttributed orders (Shopify, last 60 days): ${snap.attributedOrders.length}, ordersOk: ${snap.ordersOk}, revenueOk: ${dash.revenueOk}, shop currency: ${snap.shopCurrency}`);
  console.log(`Timings: snapshot cold ${coldMs} ms, warm ${warmMs} ms, service calls ${serviceMs} ms, direct count ${directMs} ms`);
  console.log(`\n${failed === 0 ? "PASS" : "FAIL"}: ${failed} mismatch(es)`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("Script error:", err.message);
  process.exit(1);
});
