/**
 * Dashboard data queries: read-only aggregates for the admin Home.
 * All queries scoped by shop.
 */
import { getNotificationStats } from "./notify.server.js";
import { log } from "../utils/log.server.js";
import { getBoardSnapshot } from "./board-snapshot.server.js";

// Valid ranges in days
const VALID_RANGES = new Set([7, 14, 30, 60]);
const DEFAULT_RANGE = 30;
// Attributed orders are read for the last 60 days (read_orders)
const ORDER_WINDOW_DAYS = 60;

/**
 * Parse and validate the days param. Falls back to 30.
 * @param {string|number|null} param
 * @returns {number}
 */
export function parseRange(param) {
  const n = parseInt(param, 10);
  return VALID_RANGES.has(n) ? n : DEFAULT_RANGE;
}

/**
 * Get date range boundaries.
 * @param {number} days
 * @returns {{ since: Date, previousSince: Date }}
 */
function getDateRange(days) {
  const now = Date.now();
  const since = new Date(now - days * 24 * 60 * 60 * 1000);
  const previousSince = new Date(now - 2 * days * 24 * 60 * 60 * 1000);
  return { since, previousSince };
}

/**
 * Revenue card: attributed Shopify orders (the _pvb_board cart attribute) in range,
 * the same orders the Boards page shows. Null when orders can't be read.
 * @param {object} snapshot - Board snapshot
 * @param {number} days
 */
function getRevenueData(snapshot, days) {
  if (!snapshot.ordersOk) return null;
  const { since, previousSince } = getDateRange(days);
  const currency = snapshot.shopCurrency || "USD";
  const current = snapshot.attributedOrders.filter((o) => o.createdAt && o.createdAt >= since);
  const previous = snapshot.attributedOrders.filter((o) => o.createdAt && o.createdAt >= previousSince && o.createdAt < since);
  const inShopCurrency = (list) => list.filter((o) => o.currencyCode === currency);
  const sum = (list) => list.reduce((n, o) => n + (o.valueCents || 0), 0);
  return {
    valueCents: sum(inShopCurrency(current)),
    // Full value of the same orders, and how many still use the old whole-order method
    orderTotalCents: inShopCurrency(current).reduce((n, o) => n + (o.orderValueCents ?? o.valueCents ?? 0), 0),
    oldMethodCount: inShopCurrency(current).filter((o) => o.attribution !== "lines").length,
    // Same orders as valueCents, so average order value stays in one currency
    orderCount: inShopCurrency(current).length,
    // Orders are read for 60 days, so the prior period is only known up to 30-day ranges
    previousValueCents: days * 2 <= ORDER_WINDOW_DAYS ? sum(inShopCurrency(previous)) : null,
    currencyCode: currency,
    hasMultipleCurrencies: current.some((o) => o.currencyCode !== currency),
  };
}

/**
 * Daily revenue for chart (cumulative, zero-filled, UTC days), shop currency only.
 * @param {object} snapshot - Board snapshot
 * @param {number} days
 */
function getDailyRevenue(snapshot, days) {
  const { since } = getDateRange(days);
  const currency = snapshot.shopCurrency || "USD";
  const byDate = new Map();
  for (const o of snapshot.attributedOrders) {
    if (!o.createdAt || o.createdAt < since || o.currencyCode !== currency) continue;
    const key = o.createdAt.toISOString().slice(0, 10);
    byDate.set(key, (byDate.get(key) || 0) + (o.valueCents || 0));
  }
  const result = [];
  let cumulative = 0;
  const now = Date.now();
  for (let i = days; i >= 0; i--) {
    const key = new Date(now - i * 864e5).toISOString().slice(0, 10);
    cumulative += byDate.get(key) || 0;
    result.push({ date: key, cents: cumulative });
  }
  return result;
}

// ---------------------------------------------------------------------------
// Board, voter and vote numbers: from the metaobject snapshot (board-snapshot.server.js).
// Event numbers (views, saves, channels): empty until BigQuery (H14). Revenue: Shopify orders.
// ---------------------------------------------------------------------------

function boardsInRange(snapshot, days) {
  const { since } = getDateRange(days);
  return snapshot.boards.filter((b) => b.sharedAt && b.sharedAt >= since);
}

/** KPI: vote rate = voters done / voters invited (boards shared in range). */
function getVoteRate(boards) {
  let invited = 0;
  let done = 0;
  for (const b of boards) {
    invited += b.voters.length;
    done += b.voters.filter((v) => v.completedAt).length;
  }
  return { voted: done, total: invited };
}

/** Votes cast on boards shared in range (every voter's verdict on every piece). */
function getVotesCast(boards) {
  return boards.reduce((n, b) => n + b.items.reduce((m, i) => m + i.votes.length, 0), 0);
}

/**
 * Funnel: board steps and orders from the snapshot.
 * Button seen, Saved and Added to cart come from tracking events: null (empty state)
 * until BigQuery is connected (H14).
 */
function getFunnelData(boards, snapshot, days) {
  const { since } = getDateRange(days);
  let opened = 0;
  let votingDone = 0;
  for (const b of boards) {
    if (b.voters.some((v) => v.openedAt)) opened++;
    if (b.voters.some((v) => v.completedAt)) votingDone++;
  }
  return {
    buttonSeen: null,
    saved: null,
    shared: boards.length,
    opened,
    votingDone,
    addedToCart: null,
    ordered: snapshot.ordersOk ? snapshot.attributedOrders.filter((o) => o.createdAt && o.createdAt >= since).length : null,
  };
}

/** Latest attributed orders (Shopify orders with _pvb_board), newest first. */
function getLatestOrders(snapshot, days, limit = 10) {
  const { since } = getDateRange(days);
  const byRef = new Map(snapshot.boards.map((b) => [b.id, b]));
  return snapshot.attributedOrders
    .filter((o) => o.createdAt && o.createdAt >= since)
    .slice(0, limit)
    .map((o) => {
      const board = byRef.get(o.boardRef);
      return {
        orderName: o.orderName,
        numericOrderId: o.orderId?.match(/Order\/(\d+)$/)?.[1] || null,
        valueCents: o.valueCents,
        orderValueCents: o.orderValueCents ?? o.valueCents,
        attribution: o.attribution || "whole_order",
        currencyCode: o.currencyCode,
        createdAt: o.createdAt,
        itemCount: board ? board.items.length : 0,
        lovedCount: board ? board.items.filter((i) => i.votes.some((v) => v.verdict === "LOVE")).length : 0,
      };
    });
}

/** Top shared products by distinct board count. */
function getTopSharedProducts(boards, limit = 6) {
  const productBoards = new Map();
  for (const b of boards) {
    for (const i of b.items) {
      if (!productBoards.has(i.productId)) productBoards.set(i.productId, new Set());
      productBoards.get(i.productId).add(b.id);
    }
  }
  return [...productBoards]
    .map(([productId, set]) => ({ productId, count: set.size, title: null }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

/** Most loved products: LOVE votes per product (all voters). */
function getTopLovedProducts(boards, limit = 5) {
  const loves = new Map();
  for (const b of boards) {
    for (const i of b.items) {
      const n = i.votes.filter((v) => v.verdict === "LOVE").length;
      if (n) loves.set(i.productId, (loves.get(i.productId) || 0) + n);
    }
  }
  return [...loves]
    .map(([productId, count]) => ({ productId, count, title: null }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

/** Partner feedback per product: every voter's vote, products with minVotes+. */
function getProductFeedback(boards, minVotes = 5, limit = 6) {
  const productMap = new Map();
  for (const b of boards) {
    for (const i of b.items) {
      for (const v of i.votes) {
        if (!productMap.has(i.productId)) productMap.set(i.productId, { love: 0, maybe: 0, pass: 0 });
        const p = productMap.get(i.productId);
        if (v.verdict === "LOVE") p.love++;
        else if (v.verdict === "MAYBE") p.maybe++;
        else if (v.verdict === "PASS") p.pass++;
      }
    }
  }
  const result = [];
  for (const [productId, c] of productMap) {
    const total = c.love + c.maybe + c.pass;
    if (total >= minVotes) result.push({ productId, ...c, total, lovePercent: Math.round((c.love / total) * 100), title: null });
  }
  return result.sort((a, b) => b.total - a.total).slice(0, limit);
}

/** Why partners pass or say maybe: reason counts and the latest 10 "other" texts. */
function getPartnerReasons(boards) {
  const passCounts = {};
  const maybeCounts = {};
  const otherRaw = [];
  let total = 0;
  for (const b of boards) {
    for (const i of b.items) {
      for (const v of i.votes) {
        if (!v.reason) continue;
        total++;
        if (v.verdict === "PASS") passCounts[v.reason] = (passCounts[v.reason] || 0) + 1;
        else if (v.verdict === "MAYBE") maybeCounts[v.reason] = (maybeCounts[v.reason] || 0) + 1;
        if (v.reason === "other" && v.reasonText) {
          otherRaw.push({ text: v.reasonText, productId: i.productId, verdict: v.verdict, at: v.at?.getTime() || 0 });
        }
      }
    }
  }
  const sortCounts = (m) => Object.entries(m).map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count);
  return {
    pass: sortCounts(passCounts),
    maybe: sortCounts(maybeCounts),
    total,
    otherTexts: otherRaw.sort((a, b) => b.at - a.at).slice(0, 10).map(({ text, productId, verdict }) => ({ text, productId, verdict })),
  };
}

/** Group voting stats: boards by voter count, average voters, % prices hidden, % group link. */
function getGroupVotingStats(boards) {
  if (boards.length === 0) {
    return { byVoterCount: { solo: 0, small: 0, large: 0 }, avgVotersPerBoard: 0, pctHidePrices: 0, pctGroupLink: 0 };
  }
  let solo = 0, small = 0, large = 0, totalVoters = 0, hidden = 0, group = 0;
  for (const b of boards) {
    const vc = b.voters.length;
    totalVoters += vc;
    if (vc <= 1) solo++;
    else if (vc <= 3) small++;
    else large++;
    if (b.hidePrices) hidden++;
    if (b.hasGroupLink) group++;
  }
  return {
    byVoterCount: { solo, small, large },
    avgVotersPerBoard: Math.round((totalVoters / boards.length) * 10) / 10,
    pctHidePrices: Math.round((hidden / boards.length) * 100),
    pctGroupLink: Math.round((group / boards.length) * 100),
  };
}

const EMPTY_REVENUE = { valueCents: 0, orderTotalCents: 0, oldMethodCount: 0, previousValueCents: null, orderCount: 0, currencyCode: "USD", hasMultipleCurrencies: false };
const EMPTY_NOTIFY = { sent: 0, pending: 0, failed: 0 };

/**
 * Main dashboard data loader. Boards, votes, orders and revenue are real data
 * (metaobjects + Shopify orders). Tracking events (button seen, saves, channels)
 * are empty until BigQuery is connected (eventsConnected: false).
 * @param {string} shop
 * @param {number} days
 */
export async function getDashboardData(shop, days) {
  const validDays = parseRange(days);
  const snapshot = await getBoardSnapshot(shop);
  const boards = boardsInRange(snapshot, validDays);

  let notifyStats = EMPTY_NOTIFY;
  try {
    notifyStats = await getNotificationStats(shop);
  } catch (err) {
    log.warn("dashboard.notify_stats_failed", { code: err?.code || "unknown" });
  }

  const revenue = getRevenueData(snapshot, validDays);
  const rev = revenue || EMPTY_REVENUE;
  const aov = rev.orderCount > 0 ? Math.round((rev.orderTotalCents ?? rev.valueCents) / rev.orderCount) : 0;

  return {
    range: validDays,
    revenueOk: !!revenue,
    eventsConnected: false,
    revenue: rev,
    dailyRevenue: getDailyRevenue(snapshot, validDays),
    boardsShared: boards.length,
    votesCast: getVotesCast(boards),
    listBoards: boards.filter((b) => b.source === "list").length,
    voteRate: getVoteRate(boards),
    funnel: getFunnelData(boards, snapshot, validDays),
    latestOrders: getLatestOrders(snapshot, validDays),
    topProducts: getTopSharedProducts(boards),
    topLoved: getTopLovedProducts(boards),
    productFeedback: getProductFeedback(boards),
    sharesByChannel: [],
    voteRateByChannel: [],
    partnerReasons: getPartnerReasons(boards),
    groupVotingStats: getGroupVotingStats(boards),
    notifyStats,
    aov,
    firstEventDate: null,
    boardsUpdatedAt: snapshot.builtAt,
  };
}

/**
 * Fetch product titles from Admin API.
 * Returns { map, ok } so loader can distinguish error from deleted product.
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
      log.warn("dashboard.titles_failed", { count: productIds.length });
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
    log.warn("dashboard.titles_failed", { count: productIds.length });
    return { map: new Map(), ok: false };
  }
}
