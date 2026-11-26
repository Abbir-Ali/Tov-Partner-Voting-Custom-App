/**
 * Audit queries for the Boards, board detail and Customers admin pages.
 * Read-only, scoped by shop. Boards, voters and votes come from metaobjects
 * (cached snapshot, see board-snapshot.server.js); orders from Shopify orders
 * with the _pvb_board cart attribute. Never returns tokens, notes or emails.
 */
import { log } from "../utils/log.server.js";
import { SAVED_VIEWS, SORT_OPTIONS } from "../models/boards-list.shared.js";
import {
  getBoardStatus,
  getVoteCounts,
  formatVotersForDisplay,
  getVoterSummaryText,
} from "../models/board-metrics.shared.js";
import { getBoardSnapshot, boardProgress, normalizeBoard } from "./board-snapshot.server.js";
import { getAdminClient } from "./admin-token.server.js";
import { getByHandle } from "../lib/store.server.js";
import { getBoardVoters } from "../models/voter.server.js";

const PAGE_SIZE = 25;
const DAY_MS = 864e5;
const EXPIRING_DAYS = 3;

export { SAVED_VIEWS, SORT_OPTIONS };

function inRange(date, from, to) {
  if (!date) return false;
  const t = date.getTime();
  if (from && t < new Date(from).getTime()) return false;
  if (to) {
    const end = new Date(to);
    end.setHours(23, 59, 59, 999);
    if (t > end.getTime()) return false;
  }
  return true;
}

function orderFor(snapshot, boardId) {
  const o = snapshot.orderByBoard.get(boardId);
  return o
    ? {
        orderId: o.orderId,
        orderName: o.orderName,
        customerId: o.customerId,
        valueCents: o.valueCents,
        currencyCode: o.currencyCode,
        createdAt: o.createdAt,
      }
    : null;
}

/**
 * Summary counts for the Boards page header cards.
 * @param {string} shop
 * @param {object} filters - { from, to } date range on sharedAt
 * @returns {Promise<{ shared: number, waiting: number, partlyVoted: number, voted: number, expired: number, ordered: number, conversionPct: number, updatedAt: number, ordersOk: boolean }>}
 */
export async function getBoardSummaryCounts(shop, { from, to } = {}) {
  const snapshot = await getBoardSnapshot(shop);
  const now = Date.now();
  const counts = { shared: 0, waiting: 0, partlyVoted: 0, voted: 0, expired: 0, ordered: 0 };
  for (const b of snapshot.boards) {
    if ((from || to) && !inRange(b.sharedAt, from, to)) continue;
    counts.shared++;
    const p = boardProgress(b, now);
    if (p === "expired") counts.expired++;
    else if (p === "voted") counts.voted++;
    else if (p === "partly") counts.partlyVoted++;
    else counts.waiting++;
    if (snapshot.orderByBoard.has(b.id)) counts.ordered++;
  }
  return {
    ...counts,
    conversionPct: counts.shared ? Math.round((counts.ordered / counts.shared) * 100) : 0,
    updatedAt: snapshot.builtAt,
    ordersOk: snapshot.ordersOk,
  };
}

// Repeat buyers: customers with 2+ attributed orders
function repeatCustomerIds(snapshot) {
  const n = new Map();
  for (const o of snapshot.attributedOrders) {
    if (o.customerId) n.set(o.customerId, (n.get(o.customerId) || 0) + 1);
  }
  return new Set([...n].filter(([, c]) => c >= 2).map(([id]) => id));
}

function matchesFilters(b, o, ctx) {
  const { status, from, to, dateRange, hasOrder, shopperType, source, productId, reason, pieces, voterCount, hidePrices, view } = o;
  const progress = boardProgress(b, ctx.now);
  const order = ctx.snapshot.orderByBoard.get(b.id);

  if (dateRange && dateRange !== "all") {
    const days = parseInt(dateRange, 10);
    if (!Number.isNaN(days) && (!b.sharedAt || b.sharedAt.getTime() < ctx.now - days * DAY_MS)) return false;
  } else if ((from || to) && !inRange(b.sharedAt, from, to)) {
    return false;
  }

  if (status && progress !== status) return false;
  if (hasOrder === "yes" && !order) return false;
  if (hasOrder === "no" && order) return false;
  if (shopperType === "customer" && !b.customerId) return false;
  if (shopperType === "guest" && b.customerId) return false;
  if (source && b.source !== source) return false;
  if (hidePrices === "yes" && !b.hidePrices) return false;
  if (hidePrices === "no" && b.hidePrices) return false;
  if (productId && !b.items.some((i) => i.productId === productId)) return false;
  if (reason && !b.items.some((i) => i.votes.some((v) => v.reason === reason))) return false;

  if (pieces) {
    const bounds = { "1-2": [1, 2], "3-5": [3, 5], "6+": [6, Infinity] }[pieces];
    if (bounds && (b.items.length < bounds[0] || b.items.length > bounds[1])) return false;
  }
  if (voterCount) {
    const bounds = { "1": [1, 1], "2-3": [2, 3], "4-5": [4, 5] }[voterCount];
    if (bounds && (b.voters.length < bounds[0] || b.voters.length > bounds[1])) return false;
  }

  // Saved views
  if (view === "waiting" && progress !== "waiting") return false;
  if (view === "voted_no_order" && (progress !== "voted" || order)) return false;
  if (view === "ordered" && !order) return false;
  if (view === "repeat" && !(order?.customerId && ctx.repeat.has(order.customerId))) return false;
  if (view === "expiring") {
    const soon = ctx.now + EXPIRING_DAYS * DAY_MS;
    if (progress !== "waiting" || !b.expiresAt || b.expiresAt.getTime() > soon) return false;
  }
  return true;
}

// Search: board name, shopper or voter first name, order number, product title
function matchesSearch(b, term, ctx) {
  if ((b.name || "").toLowerCase().includes(term)) return true;
  if ((b.ownerFirstName || "").toLowerCase().includes(term)) return true;
  if (b.voters.some((v) => v.firstName.toLowerCase().includes(term))) return true;
  const order = ctx.snapshot.orderByBoard.get(b.id);
  const num = term.replace(/^#/, "");
  if (order && /^\d+$/.test(num) && order.orderName.includes(num)) return true;
  if (ctx.productIds && b.items.some((i) => ctx.productIds.has(i.productId))) return true;
  return false;
}

function sortBoards(list, sort, snapshot) {
  const by = (fn) => (a, b) => fn(b) - fn(a) || (b.sharedAt?.getTime() || 0) - (a.sharedAt?.getTime() || 0);
  switch (sort) {
    case "oldest":
      return list.sort((a, b) => (a.sharedAt?.getTime() || 0) - (b.sharedAt?.getTime() || 0));
    case "pieces_desc":
      return list.sort(by((b) => b.items.length));
    case "loved_desc":
      return list.sort(by((b) => getVoteCounts(b.items).love));
    case "value_desc":
      return list.sort(by((b) => snapshot.orderByBoard.get(b.id)?.valueCents || 0));
    case "expiring":
      return list.sort((a, b) => (a.expiresAt?.getTime() || Infinity) - (b.expiresAt?.getTime() || Infinity));
    default:
      return list.sort((a, b) => (b.sharedAt?.getTime() || 0) - (a.sharedAt?.getTime() || 0));
  }
}

function toListRow(b, snapshot) {
  const order = orderFor(snapshot, b.id);
  const voteCounts = getVoteCounts(b.items);
  const { status, tone } = getBoardStatus(b, !!order);
  return {
    id: b.id,
    name: b.name,
    source: b.source,
    shopperCustomerId: b.customerId,
    shopperFirstName: b.ownerFirstName,
    pieceCount: b.items.length,
    loveCount: voteCounts.love,
    maybeCount: voteCounts.maybe,
    passCount: voteCounts.pass,
    status,
    statusTone: tone,
    sharedAt: b.sharedAt,
    expiresAt: b.expiresAt,
    hidePrices: b.hidePrices,
    channel: null, // share channel lives in analytics events (H06)
    voters: formatVotersForDisplay(b.voters),
    voterCount: b.voters.length,
    voterSummary: getVoterSummaryText(b.voters),
    order,
    items: b.items.map((i) => ({
      id: i.id,
      productId: i.productId,
      variantId: i.variantId,
      verdict: i.votes[0]?.verdict || null,
      reason: i.votes[0]?.reason || null,
      reasonText: i.votes[0]?.reasonText || null,
    })),
  };
}

/**
 * Boards for the admin list: filters, search, sort and pagination over the snapshot.
 * @param {string} shop
 * @param {object} options - filters, sort, pagination
 * @param {object} [admin] - Admin client (product title search)
 * @returns {Promise<{ boards: array, total: number, page: number, pageCount: number }>}
 */
export async function getAuditBoards(shop, options = {}, admin = null) {
  const { q = "", sort = "newest", page = 1 } = options;
  const snapshot = await getBoardSnapshot(shop);
  const ctx = { snapshot, now: Date.now(), repeat: repeatCustomerIds(snapshot), productIds: null };

  const term = q.trim().toLowerCase();
  if (term && admin && term.length >= 2) {
    const ids = await searchProductsByTitle(admin, shop, term);
    ctx.productIds = ids.length ? new Set(ids) : null;
  }

  const matched = snapshot.boards.filter((b) => matchesFilters(b, options, ctx) && (!term || matchesSearch(b, term, ctx)));
  const total = matched.length;
  if (total === 0) return { boards: [], total: 0, page: 1, pageCount: 0 };

  const pageCount = Math.ceil(total / PAGE_SIZE);
  const safePage = Math.min(Math.max(1, page || 1), pageCount);
  const sorted = sortBoards(matched.slice(), sort, snapshot);
  const pageRows = sorted.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  return { boards: pageRows.map((b) => toListRow(b, snapshot)), total, page: safePage, pageCount };
}

// Product title search cache (60s TTL)
const productSearchCache = new Map();
const PRODUCT_CACHE_TTL = 60 * 1000;

/**
 * Search products by title using Admin GraphQL. Cached 60s per shop+term.
 * @returns {Promise<string[]>} Product GIDs
 */
async function searchProductsByTitle(admin, shop, term) {
  const cacheKey = `${shop}:${term.toLowerCase()}`;
  const cached = productSearchCache.get(cacheKey);
  if (cached && Date.now() - cached.time < PRODUCT_CACHE_TTL) {
    return cached.ids;
  }

  try {
    const escapedTerm = term.replace(/[\\:"]/g, "\\$&");
    const response = await admin.graphql(
      `query SearchProducts($query: String!) {
        products(first: 50, query: $query) {
          nodes { id }
        }
      }`,
      { variables: { query: `title:*${escapedTerm}*` } }
    );
    const json = await response.json();
    const ids = (json.data?.products?.nodes || []).map((n) => n.id);
    productSearchCache.set(cacheKey, { ids, time: Date.now() });
    return ids;
  } catch {
    log.warn("audit.product_search_failed", { code: "search_error" });
    return [];
  }
}

/**
 * One board for the detail page, read fresh (board + voters), order from the snapshot.
 * @param {string} shop
 * @param {string} boardId - boardRef
 * @returns {Promise<object|null>}
 */
export async function getBoardDetail(shop, boardId) {
  if (typeof boardId !== "string" || !/^[A-Za-z0-9_-]{6,40}$/.test(boardId)) return null;
  const snapshot = await getBoardSnapshot(shop);
  const cached = snapshot.boards.find((b) => b.id === boardId);
  if (!cached) return null;

  // Fresh read so new votes show without waiting for the snapshot
  let board = cached;
  try {
    const admin = await getAdminClient(shop);
    const raw = await getByHandle(admin, "pvb_board", cached.handle);
    if (raw && raw.boardRef === boardId) {
      const voters = await getBoardVoters(admin, raw.handle, raw.voterHandles || []);
      board = normalizeBoard(raw, voters);
    }
  } catch (err) {
    log.warn("audit.board_detail_fresh_failed", { code: err?.code || "unknown" });
  }

  const order = orderFor(snapshot, boardId);
  const voteCounts = getVoteCounts(board.items);
  const { status, tone } = getBoardStatus(board, !!order);

  const timeline = [];
  if (board.sharedAt) {
    timeline.push({ event: "Shared", detail: board.source === "list" ? "from a wishlist list" : null, at: board.sharedAt });
  }
  for (const v of board.voters) {
    if (v.openedAt) timeline.push({ event: `${v.firstName} ${v.kind === "GROUP" ? "joined" : "opened"}`, at: v.openedAt });
    if (v.completedAt) timeline.push({ event: `${v.firstName} finished voting`, at: v.completedAt });
    if (v.notifiedAt) timeline.push({ event: `Email sent for ${v.firstName}`, at: v.notifiedAt });
  }
  if (order) timeline.push({ event: "Order placed", detail: order.orderName, at: order.createdAt });
  timeline.sort((a, b) => new Date(b.at) - new Date(a.at));

  const voterMap = new Map(board.voters.map((v) => [v.id, v]));
  return {
    id: board.id,
    name: board.name,
    source: board.source,
    shopperCustomerId: board.customerId,
    shopperFirstName: board.ownerFirstName,
    pieceCount: board.items.length,
    loveCount: voteCounts.love,
    maybeCount: voteCounts.maybe,
    passCount: voteCounts.pass,
    status,
    statusTone: tone,
    sharedAt: board.sharedAt,
    expiresAt: board.expiresAt,
    hidePrices: board.hidePrices,
    channel: null, // share channel lives in analytics events (H06)
    voters: formatVotersForDisplay(board.voters),
    voterCount: board.voters.length,
    voterSummary: getVoterSummaryText(board.voters),
    partnerFirstName: board.voters[0]?.firstName || null,
    hasGroupLink: board.hasGroupLink,
    groupJoins: board.voters.filter((v) => v.kind === "GROUP").length,
    order,
    items: board.items.map((i) => ({
      id: i.id,
      productId: i.productId,
      variantId: i.variantId,
      verdict: i.votes[0]?.verdict || null,
      reason: i.votes[0]?.reason || null,
      reasonText: i.votes[0]?.reasonText || null,
      votes: i.votes.map((vote) => {
        const voter = voterMap.get(vote.voterId);
        return {
          voterId: vote.voterId,
          voterFirstName: voter?.firstName || "Unknown",
          voterAvatarKey: voter?.avatarKey || "sam",
          verdict: vote.verdict,
          reason: vote.reason,
          reasonText: vote.reasonText,
        };
      }),
    })),
    timeline,
  };
}

/**
 * Distinct products on shared boards (max 100) with titles.
 * @returns {Promise<Array<{ id: string, title: string }>>}
 */
export async function getProductsOnBoards(shop, admin) {
  const snapshot = await getBoardSnapshot(shop);
  const ids = [...new Set(snapshot.boards.flatMap((b) => b.items.map((i) => i.productId)).filter(Boolean))].slice(0, 100);
  const { map: titleMap } = await fetchProductTitles(admin, ids);
  return ids.map((id) => ({ id, title: titleMap.get(id) || "Product" }));
}

/**
 * Top customers by boards shared in the last `days` (customer_id on boards),
 * with attributed board orders and revenue in the same period.
 * @returns {Promise<{ customers: Array<{customerId, boards, orders, revenue, isRepeat}>, guestCount: number, guestBoards: number }>}
 */
export async function getTopBoardCustomers(shop, days, limit = 10) {
  const snapshot = await getBoardSnapshot(shop);
  const since = Date.now() - days * DAY_MS;
  const repeat = repeatCustomerIds(snapshot);
  const byCustomer = new Map();
  let guestBoards = 0;

  const row = (id) => {
    if (!byCustomer.has(id)) byCustomer.set(id, { customerId: id, boards: 0, orders: 0, revenue: 0 });
    return byCustomer.get(id);
  };
  for (const b of snapshot.boards) {
    if (!b.sharedAt || b.sharedAt.getTime() < since) continue;
    if (b.customerId) row(b.customerId).boards++;
    else guestBoards++;
  }
  let guestCount = 0; // guest checkouts on board orders
  for (const o of snapshot.attributedOrders) {
    if (!o.createdAt || o.createdAt.getTime() < since) continue;
    if (!o.customerId) { guestCount++; continue; }
    const r = row(o.customerId);
    r.orders++;
    r.revenue += o.valueCents;
  }

  const customers = [...byCustomer.values()]
    .map((c) => ({ ...c, isRepeat: repeat.has(c.customerId) }))
    .sort((a, b) => b.boards - a.boards || b.revenue - a.revenue)
    .slice(0, limit);
  return { customers, guestCount, guestBoards };
}

/**
 * Fetch customer display names from Admin API.
 * @param {object} admin - Shopify Admin API client
 * @param {string[]} customerIds - Array of customer GIDs
 * @returns {Promise<{ map: Map<string, string>, ok: boolean }>}
 */
export async function fetchCustomerNames(admin, customerIds) {
  if (!customerIds.length) return { map: new Map(), ok: true };

  // Filter out empty strings (guest markers)
  const validIds = customerIds.filter((id) => id && id !== "");
  if (!validIds.length) return { map: new Map(), ok: true };

  try {
    const response = await admin.graphql(
      `query GetCustomerNames($ids: [ID!]!) {
        nodes(ids: $ids) {
          ... on Customer {
            id
            displayName
          }
        }
      }`,
      { variables: { ids: validIds } }
    );

    const json = await response.json();

    if (json.errors) {
      log.warn("audit.customer_names_failed", { count: validIds.length });
      return { map: new Map(), ok: false };
    }

    const nameMap = new Map();
    for (const node of json.data?.nodes || []) {
      if (node?.id && node?.displayName) {
        nameMap.set(node.id, node.displayName);
      }
    }

    return { map: nameMap, ok: true };
  } catch {
    log.warn("audit.customer_names_failed", { count: validIds.length });
    return { map: new Map(), ok: false };
  }
}

/**
 * Fetch product titles from Admin API.
 * @param {object} admin - Shopify Admin API client
 * @param {string[]} productIds - Array of product GIDs
 * @returns {Promise<{ map: Map<string, string>, ok: boolean }>}
 */
export async function fetchProductTitles(admin, productIds) {
  if (!productIds.length) return { map: new Map(), ok: true };

  try {
    const response = await admin.graphql(
      `query GetProductTitles($ids: [ID!]!) {
        nodes(ids: $ids) {
          ... on Product {
            id
            title
          }
        }
      }`,
      { variables: { ids: productIds } }
    );

    const json = await response.json();

    if (json.errors) {
      log.warn("audit.product_titles_failed", { count: productIds.length });
      return { map: new Map(), ok: false };
    }

    const titleMap = new Map();
    for (const node of json.data?.nodes || []) {
      if (node?.id && node?.title) {
        titleMap.set(node.id, node.title);
      }
    }

    return { map: titleMap, ok: true };
  } catch {
    log.warn("audit.product_titles_failed", { count: productIds.length });
    return { map: new Map(), ok: false };
  }
}

/**
 * Fetch variant data from Admin API (title, product title, image).
 * @param {object} admin - Shopify Admin API client
 * @param {string[]} variantIds - Array of variant GIDs
 * @returns {Promise<{ map: Map<string, object>, ok: boolean }>}
 */
export async function fetchVariantData(admin, variantIds) {
  if (!variantIds.length) return { map: new Map(), ok: true };

  try {
    const response = await admin.graphql(
      `query GetVariantData($ids: [ID!]!) {
        nodes(ids: $ids) {
          ... on ProductVariant {
            id
            title
            image { url(transform: { maxWidth: 60, maxHeight: 60 }) }
            product { title featuredImage { url(transform: { maxWidth: 60, maxHeight: 60 }) } }
          }
        }
      }`,
      { variables: { ids: variantIds } }
    );

    const json = await response.json();

    if (json.errors) {
      log.warn("audit.variant_data_failed", { count: variantIds.length });
      return { map: new Map(), ok: false };
    }

    const dataMap = new Map();
    for (const node of json.data?.nodes || []) {
      if (node?.id) {
        dataMap.set(node.id, {
          variantTitle: node.title || "Default Title",
          productTitle: node.product?.title || "Product",
          imageUrl: node.image?.url || node.product?.featuredImage?.url || null,
        });
      }
    }

    return { map: dataMap, ok: true };
  } catch {
    log.warn("audit.variant_data_failed", { count: variantIds.length });
    return { map: new Map(), ok: false };
  }
}

/**
 * Fetch variant titles from Admin API.
 * Returns variant title and parent product title.
 * @param {object} admin - Shopify Admin API client
 * @param {string[]} variantIds - Array of variant GIDs
 * @returns {Promise<{ map: Map<string, { variantTitle: string, productTitle: string }>, ok: boolean }>}
 */
export async function fetchVariantTitles(admin, variantIds) {
  if (!variantIds.length) return { map: new Map(), ok: true };

  try {
    const response = await admin.graphql(
      `query GetVariantTitles($ids: [ID!]!) {
        nodes(ids: $ids) {
          ... on ProductVariant {
            id
            title
            product { title }
          }
        }
      }`,
      { variables: { ids: variantIds } }
    );

    const json = await response.json();

    if (json.errors) {
      log.warn("audit.variant_titles_failed", { count: variantIds.length });
      return { map: new Map(), ok: false };
    }

    const titleMap = new Map();
    for (const node of json.data?.nodes || []) {
      if (node?.id) {
        titleMap.set(node.id, {
          variantTitle: node.title || "Default Title",
          productTitle: node.product?.title || "Product",
        });
      }
    }

    return { map: titleMap, ok: true };
  } catch {
    log.warn("audit.variant_titles_failed", { count: variantIds.length });
    return { map: new Map(), ok: false };
  }
}
