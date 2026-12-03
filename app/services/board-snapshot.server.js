/**
 * Admin board snapshot: every shared board of a shop with its voters, votes
 * and attributed order, read from metaobjects and Shopify orders.
 * Cached in memory per shop for 10 minutes; the Boards page can refresh it.
 * Tokens (share, owner, group, voter) never leave this module.
 *
 * @module board-snapshot.server
 */

import { getAdminClient } from "./admin-token.server.js";
import { findMany, gql } from "../lib/store.server.js";
import { log } from "../utils/log.server.js";

export const SNAPSHOT_TTL_MS = 10 * 60 * 1000;
const ORDERS_RETRY_MS = 60 * 1000;
const PAGE_SIZE = 250;
const MAX_PAGES = 40; // 10,000 metaobjects per type
// read_orders covers the last 60 days of orders
const ORDER_DAYS = 60;
const ORDER_MAX_PAGES = 8;
const LIVE_STATUSES = new Set(["SHARED", "VOTED"]);

// shop -> { at, data } or { promise }
const cache = new Map();

/** Read every metaobject of a type, 250 per page. */
async function readAll(admin, type) {
  const items = [];
  let after = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const r = await findMany(admin, type, {}, { first: PAGE_SIZE, after });
    items.push(...r.items);
    if (!r.pageInfo.hasNextPage) return items;
    after = r.pageInfo.endCursor;
  }
  log.warn("snapshot.page_limit", { type });
  items.truncated = true;
  return items;
}

function toDate(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

const LINE_BATCH = 5; // 5 orders x 100 lines stays under the query cost limit

/**
 * Split one order into board and other lines. A line is "from the board" when its
 * _pvb_board line property equals the board ref. Orders with no such line use the
 * whole order (old method, attribution "whole_order").
 * @param {Array|null} lineNodes - Order lineItems nodes (null when unknown)
 * @param {string} boardRef
 * @param {number} orderValueCents
 */
export function splitOrderValue(lineNodes, boardRef, orderValueCents) {
  const lines = (lineNodes || []).map((l) => {
    const prop = (l.customAttributes || []).find((a) => a.key === "_pvb_board");
    const cents = Math.round(parseFloat(l.discountedTotalSet?.shopMoney?.amount || "0") * 100);
    return {
      title: String(l.title || "Item").slice(0, 120),
      quantity: Number(l.quantity) || 1,
      cents,
      fromBoard: !!prop && String(prop.value) === String(boardRef),
    };
  });
  if (!lines.some((l) => l.fromBoard)) {
    return { attribution: "whole_order", boardValueCents: orderValueCents, orderValueCents, lines };
  }
  const boardValueCents = lines.filter((l) => l.fromBoard).reduce((n, l) => n + l.cents, 0);
  return { attribution: "lines", boardValueCents, orderValueCents, lines };
}

/** Read line items for a few orders at a time. Returns a Map of order id -> nodes. */
async function readOrderLines(admin, orderIds) {
  const query = `query PvbOrderLines($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on Order {
        id
        lineItems(first: 100) {
          nodes { title quantity customAttributes { key value } discountedTotalSet { shopMoney { amount } } }
        }
      }
    }
  }`;
  const map = new Map();
  for (let i = 0; i < orderIds.length; i += LINE_BATCH) {
    try {
      const data = await gql(admin, query, { ids: orderIds.slice(i, i + LINE_BATCH) });
      for (const n of data.nodes || []) if (n?.id) map.set(n.id, n.lineItems?.nodes || []);
    } catch (err) {
      log.warn("snapshot.order_lines_failed", { code: err?.code || "unknown" });
    }
  }
  return map;
}

/**
 * Orders with a _pvb_board cart attribute (last 60 days).
 * @returns {Promise<{ list: Array, ok: boolean }>}
 */
async function readAttributedOrders(admin) {
  const since = new Date(Date.now() - ORDER_DAYS * 864e5).toISOString().slice(0, 10);
  const query = `query PvbOrders($after: String, $q: String) {
    orders(first: 250, after: $after, query: $q, sortKey: CREATED_AT, reverse: true) {
      nodes {
        id name createdAt
        customer { id }
        currentSubtotalPriceSet { shopMoney { amount currencyCode } }
        customAttributes { key value }
      }
      pageInfo { hasNextPage endCursor }
    }
  }`;
  const list = [];
  try {
    let after = null;
    for (let page = 0; page < ORDER_MAX_PAGES; page++) {
      const data = await gql(admin, query, { after, q: `created_at:>=${since}` });
      for (const o of data.orders.nodes) {
        const attr = (o.customAttributes || []).find((a) => a.key === "_pvb_board");
        if (!attr?.value) continue;
        const money = o.currentSubtotalPriceSet?.shopMoney;
        list.push({
          boardRef: attr.value,
          orderId: o.id,
          orderName: o.name || "Order",
          customerId: o.customer?.id || null,
          valueCents: Math.round(parseFloat(money?.amount || "0") * 100),
          currencyCode: money?.currencyCode || "USD",
          createdAt: toDate(o.createdAt),
        });
      }
      if (!data.orders.pageInfo.hasNextPage) break;
      after = data.orders.pageInfo.endCursor;
    }
    const lineMap = await readOrderLines(admin, list.map((o) => o.orderId));
    for (const o of list) {
      const split = splitOrderValue(lineMap.get(o.orderId) || null, o.boardRef, o.valueCents);
      o.orderValueCents = o.valueCents;
      o.boardValueCents = split.boardValueCents;
      o.attribution = split.attribution;
      o.lines = split.lines;
      // valueCents is the board revenue everywhere downstream
      o.valueCents = split.boardValueCents;
    }
    return { list, ok: true };
  } catch (err) {
    log.warn("snapshot.orders_failed", { code: err?.code || "unknown" });
    return { list, ok: false };
  }
}

/**
 * Normalize one board: voters get index ids (v0, v1...), never tokens.
 * Personal voters come from voter_handles, then GROUP voters with this board_handle
 * (same rule as getBoardVoters on the storefront).
 */
export function normalizeBoard(raw, voterRows) {
  const voters = voterRows.map((v, i) => ({
    id: `v${i}`,
    firstName: v.firstName || "Someone",
    avatarKey: v.avatarKey || "sam",
    kind: v.kind || "PERSONAL",
    openedAt: toDate(v.openedAt),
    completedAt: toDate(v.completedAt),
    notifiedAt: toDate(v.notifiedAt),
    // Server only (notify stats); formatVotersForDisplay never passes these on
    notifyAttempts: Number(v.notifyAttempts) || 0,
    notifyErrorCode: v.notifyErrorCode || null,
  }));

  const items = (Array.isArray(raw.items) ? raw.items : [])
    .slice()
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
    .map((it) => {
      const key = it.id || it.variantId;
      const votes = [];
      voterRows.forEach((v, i) => {
        const vote = v.votes && typeof v.votes === "object" ? v.votes[key] : null;
        if (vote?.verdict) {
          votes.push({
            voterId: `v${i}`,
            verdict: vote.verdict,
            reason: vote.reason || null,
            reasonText: vote.reasonText || null,
            at: toDate(vote.updatedAt),
          });
        }
      });
      return { id: key, productId: it.productId, variantId: it.variantId, votes };
    });

  return {
    id: raw.boardRef,
    handle: raw.handle, // server only: used for a fresh detail read
    voterHandles: Array.isArray(raw.voterHandles) ? raw.voterHandles : [],
    customerId: raw.customerId || null,
    ownerFirstName: raw.ownerFirstName || null,
    name: raw.name || null,
    status: raw.status,
    hidePrices: raw.hidePrices === true,
    hasGroupLink: !!raw.groupToken,
    source: raw.source === "list" ? "list" : "drawer",
    listRef: raw.listRef || null,
    sharedAt: toDate(raw.sharedAt) || toDate(raw.createdAt),
    expiresAt: toDate(raw.expiresAt),
    notifiedAt: toDate(raw.notifiedAt),
    voters,
    items,
  };
}

/** Voters for one board from the bulk voter read. */
function votersFor(raw, byHandle, groupByBoard) {
  const seen = new Set();
  const rows = [];
  for (const h of Array.isArray(raw.voterHandles) ? raw.voterHandles : []) {
    const v = byHandle.get(h);
    if (v && !seen.has(h)) { seen.add(h); rows.push(v); }
  }
  for (const v of groupByBoard.get(raw.handle) || []) {
    if (!seen.has(v.handle)) { seen.add(v.handle); rows.push(v); }
  }
  return rows;
}

async function build(shop) {
  const start = Date.now();
  const admin = await getAdminClient(shop);
  const [rawBoards, rawVoters, orders, shopCurrency] = await Promise.all([
    readAll(admin, "pvb_board"),
    readAll(admin, "pvb_voter"),
    readAttributedOrders(admin),
    gql(admin, "{ shop { currencyCode } }").then((d) => d.shop?.currencyCode || "USD", () => "USD"),
  ]);

  const byHandle = new Map(rawVoters.map((v) => [v.handle, v]));
  const groupByBoard = new Map();
  for (const v of rawVoters) {
    if (v.kind !== "GROUP" || !v.boardHandle) continue;
    if (!groupByBoard.has(v.boardHandle)) groupByBoard.set(v.boardHandle, []);
    groupByBoard.get(v.boardHandle).push(v);
  }
  // Group joiners in join order
  for (const list of groupByBoard.values()) {
    list.sort((a, b) => (toDate(a.openedAt)?.getTime() || 0) - (toDate(b.openedAt)?.getTime() || 0));
  }

  // Server-only map for jobs (notify retry): "boardRef:vN" -> voter token.
  // Kept apart from the board objects so no page can serialize a token.
  const voterTokens = new Map();
  const boards = rawBoards
    .filter((b) => b.shop === shop && b.boardRef && LIVE_STATUSES.has(b.status))
    .map((b) => {
      const rows = votersFor(b, byHandle, groupByBoard);
      rows.forEach((v, i) => voterTokens.set(`${b.boardRef}:v${i}`, v.handle));
      return normalizeBoard(b, rows);
    })
    .sort((a, b) => (b.sharedAt?.getTime() || 0) - (a.sharedAt?.getTime() || 0));
  // Voters whose board no longer exists (cleanup job)
  const liveHandles = new Set(rawBoards.map((b) => b.handle));
  const linked = new Set([...voterTokens.values()]);
  for (const b of rawBoards) for (const h of Array.isArray(b.voterHandles) ? b.voterHandles : []) linked.add(h);
  const orphanVoters = rawVoters
    .filter((v) => !linked.has(v.handle) && !(v.boardHandle && liveHandles.has(v.boardHandle)))
    .map((v) => ({ id: v.id, handle: v.handle, boardHandle: v.boardHandle || null }));

  // All orders per board; orders for unknown refs are ignored
  const { orderByBoard, attributedOrders } = attachOrdersToBoards(boards, orders.list);

  const ms = Date.now() - start;
  log.info("snapshot.built", { shop, boards: boards.length, voters: rawVoters.length, orders: attributedOrders.length, ms });
  return { boards, orderByBoard, attributedOrders, ordersOk: orders.ok, shopCurrency, voterTokens, orphanVoters, readTruncated: !!(rawBoards.truncated || rawVoters.truncated), builtAt: Date.now(), buildMs: ms };
}

/**
 * Group attributed orders by board. Sets board.orders (newest first), board.order
 * (the newest) and board.revenueCents (sum of board value). Orders for unknown refs are ignored.
 * @param {Array} boards - Normalized boards (mutated)
 * @param {Array} orderList - Orders with boardRef, valueCents, boardValueCents, ...
 */
export function attachOrdersToBoards(boards, orderList) {
  const refs = new Set(boards.map((b) => b.id));
  const orderByBoard = new Map();
  const ordersByBoard = new Map();
  const attributedOrders = orderList
    .filter((o) => refs.has(o.boardRef))
    .sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0));
  for (const o of attributedOrders) {
    if (!orderByBoard.has(o.boardRef)) orderByBoard.set(o.boardRef, o);
    if (!ordersByBoard.has(o.boardRef)) ordersByBoard.set(o.boardRef, []);
    ordersByBoard.get(o.boardRef).push(o);
  }
  for (const b of boards) {
    b.orders = (ordersByBoard.get(b.id) || []).map((o) => ({
      orderId: o.orderId,
      orderName: o.orderName,
      createdAt: o.createdAt,
      customerId: o.customerId,
      boardValueCents: o.boardValueCents ?? o.valueCents,
      orderValueCents: o.orderValueCents ?? o.valueCents,
      currencyCode: o.currencyCode,
      attribution: o.attribution || "whole_order",
      lines: o.lines || [],
    }));
    b.order = b.orders[0] || null;
    b.revenueCents = b.orders.reduce((n, o) => n + o.boardValueCents, 0);
  }
  return { orderByBoard, attributedOrders };
}
/**
 * Cached snapshot for a shop (10 minutes). Concurrent callers share one build.
 * @param {string} shop
 * @param {{ force?: boolean }} [opts]
 */
export async function getBoardSnapshot(shop, { force = false } = {}) {
  const entry = cache.get(shop);
  // A snapshot without orders (orders query failed) is kept 1 minute only
  const ttl = entry?.data?.ordersOk === false ? ORDERS_RETRY_MS : SNAPSHOT_TTL_MS;
  if (!force && entry?.data && Date.now() - entry.data.builtAt < ttl) return entry.data;
  if (!force && entry?.promise) return entry.promise;

  // Only the newest build may write: an older one finishing late (after Refresh) is dropped
  const promise = build(shop).then(
    (data) => { if (cache.get(shop)?.promise === promise) cache.set(shop, { data }); return data; },
    (err) => { if (cache.get(shop)?.promise === promise) cache.delete(shop); throw err; },
  );
  cache.set(shop, { ...(entry?.data ? { data: entry.data } : {}), promise });
  return promise;
}

/** Drop the cached snapshot (Refresh button). */
export function clearBoardSnapshot(shop) {
  cache.delete(shop);
}

/**
 * Board progress, ignoring orders: expired, voted, partly, waiting.
 * Same rule as getBoardStatus (all PERSONAL voters done = voted).
 */
export function boardProgress(board, now = Date.now()) {
  if (board.expiresAt && board.expiresAt.getTime() < now) return "expired";
  const personal = board.voters.filter((v) => v.kind === "PERSONAL");
  if (personal.length > 0 && personal.every((v) => v.completedAt)) return "voted";
  if (board.voters.some((v) => v.completedAt)) return "partly";
  return "waiting";
}
