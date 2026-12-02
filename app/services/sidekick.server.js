/**
 * Sidekick tool handlers.
 * Boards, voters, votes and orders come from the admin board snapshot (metaobjects +
 * Shopify orders with _pvb_board), so Sidekick gives the same numbers as the admin.
 * Event-based answers (button seen, saves, channels) wait for BigQuery (H14).
 * PRIVACY RULE: Customer names, board order counts and revenue only via
 * top_board_customers, only when the merchant asks. Never emails, phones,
 * addresses, notes or partner names.
 */
import { getNotificationStats } from "./notify.server.js";
import { getSettings } from "../models/settings.server.js";
import { getReasonLabel } from "../models/reasons.shared.js";
import { getTopBoardCustomers, fetchCustomerNames } from "./audit.server.js";
import { getBoardSnapshot } from "./board-snapshot.server.js";
import { log } from "../utils/log.server.js";

const EVENTS_NOT_CONNECTED = "Event data isn't connected yet.";
const DAY_MS = 24 * 60 * 60 * 1000;

// In-memory cache: key -> { data, expiresAt }
const cache = new Map();
const CACHE_TTL_MS = 60 * 1000;

function cacheKey(shop, tool, params) {
  return `${shop}:${tool}:${JSON.stringify(params)}`;
}

function getCached(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.data;
}

function setCache(key, data) {
  cache.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS });
}

// Valid days values
const VALID_DAYS = new Set([7, 14, 30, 60]);

function parseDays(val) {
  const n = parseInt(val, 10);
  return VALID_DAYS.has(n) ? n : 30;
}

function parseLimit(val) {
  const n = parseInt(val, 10);
  if (!Number.isInteger(n) || n < 1) return 10;
  return Math.min(n, 10);
}

// Boards shared in the last `days` and orders in the same window
async function windowed(shop, days) {
  const snapshot = await getBoardSnapshot(shop);
  const since = Date.now() - days * DAY_MS;
  return {
    snapshot,
    boards: snapshot.boards.filter((b) => b.sharedAt && b.sharedAt.getTime() >= since),
    orders: snapshot.attributedOrders.filter((o) => o.createdAt && o.createdAt.getTime() >= since),
  };
}

/**
 * board_performance: revenue, orders, AOV, vote rate, funnel
 */
export async function boardPerformance(shop, params) {
  const days = parseDays(params.days);
  const key = cacheKey(shop, "board_performance", { days });
  const cached = getCached(key);
  if (cached) return cached;

  const { snapshot, boards, orders } = await windowed(shop, days);
  const currency = snapshot.shopCurrency || "USD";
  const shopOrders = orders.filter((o) => o.currencyCode === currency);
  const revenue = shopOrders.reduce((n, o) => n + o.valueCents, 0);
  const aov = shopOrders.length > 0 ? Math.round(revenue / shopOrders.length) : 0;

  let votersInvited = 0;
  let votersDone = 0;
  let boardsOpened = 0;
  let boardsVoted = 0;
  for (const b of boards) {
    votersInvited += b.voters.length;
    votersDone += b.voters.filter((v) => v.completedAt).length;
    if (b.voters.some((v) => v.openedAt)) boardsOpened++;
    if (b.voters.some((v) => v.completedAt)) boardsVoted++;
  }
  const voteRate = votersInvited > 0 ? Math.round((votersDone / votersInvited) * 100) : 0;

  const data = {
    days,
    revenueCents: snapshot.ordersOk ? revenue : null,
    currency,
    orders: snapshot.ordersOk ? orders.length : null,
    aovCents: snapshot.ordersOk ? aov : null,
    wholeValueCents: snapshot.ordersOk ? shopOrders.reduce((n, o) => n + (o.orderValueCents ?? o.valueCents), 0) : null,
    oldMethodOrders: snapshot.ordersOk ? orders.filter((o) => o.attribution !== "lines").length : null,
    voteRatePct: voteRate,
    votersDone,
    votersInvited,
    sharedBoards: boards.length,
    funnel: {
      buttonSeen: null,
      saved: null,
      shared: boards.length,
      opened: boardsOpened,
      voted: boardsVoted,
      addedToCart: null,
      ordered: snapshot.ordersOk ? orders.length : null,
    },
    funnelNote: `Button seen, Saved and Added to cart: ${EVENTS_NOT_CONNECTED} Opened = boards with at least one voter who opened; Voted = boards with at least one voter done.`,
    note: "Vote rate = people who finished voting / people invited. Revenue is the value of order lines added from a board (wholeValueCents is the full value of those orders). Orders marked old method count the whole order because their lines carry no board tag. Last 60 days at most.",
  };

  setCache(key, data);
  return data;
}

async function productTitles(admin, ids) {
  const titleMap = new Map();
  if (!ids.length) return titleMap;
  try {
    const response = await admin.graphql(
      `query GetProductTitles($ids: [ID!]!) { nodes(ids: $ids) { ... on Product { id title } } }`,
      { variables: { ids } }
    );
    const json = await response.json();
    for (const node of json.data?.nodes || []) {
      if (node?.id && node?.title) titleMap.set(node.id, node.title);
    }
  } catch {
    // Titles unavailable
  }
  return titleMap;
}

/**
 * top_shared_products: product title, GID, boards count, % loved
 */
export async function topSharedProducts(shop, admin, params) {
  const days = parseDays(params.days);
  const limit = parseLimit(params.limit);
  const key = cacheKey(shop, "top_shared_products", { days, limit });
  const cached = getCached(key);
  if (cached) return cached;

  const { boards } = await windowed(shop, days);
  const productStats = new Map();
  for (const b of boards) {
    for (const item of b.items) {
      if (!productStats.has(item.productId)) productStats.set(item.productId, { boards: new Set(), love: 0, total: 0 });
      const p = productStats.get(item.productId);
      p.boards.add(b.id);
      // First voter's verdict per piece (as before)
      if (item.votes[0]) {
        p.total++;
        if (item.votes[0].verdict === "LOVE") p.love++;
      }
    }
  }

  const sorted = [...productStats.entries()]
    .map(([productId, stats]) => ({
      productId,
      boardCount: stats.boards.size,
      lovePct: stats.total >= 5 ? Math.round((stats.love / stats.total) * 100) : null,
    }))
    .sort((a, b) => b.boardCount - a.boardCount)
    .slice(0, limit);

  const titleMap = await productTitles(admin, sorted.map((p) => p.productId));
  const products = sorted.map((p) => ({
    productId: p.productId,
    title: titleMap.get(p.productId) || "Product",
    boardCount: p.boardCount,
    lovePct: p.lovePct,
    adminUrl: `shopify:admin/products/${String(p.productId).split("/").pop()}`,
  }));

  const data = { days, products };
  setCache(key, data);
  return data;
}

/**
 * product_partner_feedback: votes for a specific product (all boards).
 * Finds the product by title (Admin search, max 5) among products on boards.
 */
export async function productPartnerFeedback(shop, admin, params) {
  const { product_title, product_id } = params;
  const snapshot = await getBoardSnapshot(shop);
  const onBoards = new Set(snapshot.boards.flatMap((b) => b.items.map((i) => i.productId)));

  let productId = product_id;
  let productTitle = null;

  if (!productId && product_title) {
    const searchText = String(product_title).slice(0, 100).replace(/"/g, '\\"');
    try {
      const response = await admin.graphql(
        `query SearchProducts($query: String!) {
          products(first: 5, query: $query) {
            nodes { id title }
          }
        }`,
        { variables: { query: `title:*${searchText}*` } }
      );
      const json = await response.json();
      for (const c of json.data?.products?.nodes || []) {
        if (onBoards.has(c.id)) {
          productId = c.id;
          productTitle = c.title;
          break;
        }
      }
    } catch {
      // Search failed, fall through to error
    }
    if (!productId) {
      return { error: "Product not found on any board. Try a different search term." };
    }
  }

  if (!productId) {
    return { error: "Provide a product title or ID." };
  }

  if (!productTitle) {
    productTitle = (await productTitles(admin, [productId])).get(productId) || "Product";
  }

  // Every voter's vote on this product
  let love = 0, maybe = 0, pass = 0;
  for (const b of snapshot.boards) {
    for (const item of b.items) {
      if (item.productId !== productId) continue;
      for (const vote of item.votes) {
        if (vote.verdict === "LOVE") love++;
        else if (vote.verdict === "MAYBE") maybe++;
        else if (vote.verdict === "PASS") pass++;
      }
    }
  }

  const total = love + maybe + pass;
  if (total < 5) {
    return { productId, title: productTitle, message: "Not enough votes yet (need 5+)", totalVotes: total };
  }

  return {
    productId,
    title: productTitle,
    loved: love,
    maybe,
    notForUs: pass,
    totalVotes: total,
    lovePct: Math.round((love / total) * 100),
    adminUrl: `shopify:admin/products/${String(productId).split("/").pop()}`,
  };
}

/**
 * orders_from_boards: recent orders (NO customer info)
 */
export async function ordersFromBoards(shop, params) {
  const days = parseDays(params.days);
  const limit = parseLimit(params.limit);
  const key = cacheKey(shop, "orders_from_boards", { days, limit });
  const cached = getCached(key);
  if (cached) return cached;

  const { snapshot, orders } = await windowed(shop, days);
  const byRef = new Map(snapshot.boards.map((b) => [b.id, b]));
  const results = orders.slice(0, limit).map((o) => {
    const board = byRef.get(o.boardRef);
    const numericId = o.orderId?.match(/Order\/(\d+)$/)?.[1];
    return {
      orderName: o.orderName || "Order",
      date: o.createdAt.toISOString().slice(0, 10),
      amountCents: o.valueCents,
      orderTotalCents: o.orderValueCents ?? o.valueCents,
      attribution: o.attribution === "lines" ? "board lines only" : "whole order (old method)",
      currency: o.currencyCode || "USD",
      pieces: board?.items.length || 0,
      loved: board?.items.filter((i) => i.votes[0]?.verdict === "LOVE").length || 0,
      adminUrl: numericId ? `shopify:admin/orders/${numericId}` : null,
    };
  });

  const data = snapshot.ordersOk
    ? { days, orders: results }
    : { days, orders: [], message: "Orders can't be read right now." };
  setCache(key, data);
  return data;
}

/**
 * shares_by_channel: share channels are tracking events, not connected yet (H14)
 */
export async function sharesByChannel(shop, params) {
  const days = parseDays(params.days);
  return { days, channels: [], available: false, message: EVENTS_NOT_CONNECTED };
}

/**
 * notification_health: email stats and Klaviyo status
 */
export async function notificationHealth(shop) {
  const key = cacheKey(shop, "notification_health", {});
  const cached = getCached(key);
  if (cached) return cached;

  const [stats, settings] = await Promise.all([
    getNotificationStats(shop),
    getSettings(shop),
  ]);

  const data = {
    sent: stats.sent,
    pending: stats.pending,
    failed: stats.failed,
    klaviyoConnected: !!settings.klaviyoKeyEncrypted,
    note: "Counts are for the last 30 days of voting-done emails.",
  };

  setCache(key, data);
  return data;
}

/**
 * top_board_customers: customer names, orders, revenue (only when merchant asks)
 * PRIVACY: names only, never emails/phones/addresses/notes/partner names
 */
export async function topBoardCustomers(shop, admin, params) {
  const days = parseDays(params.days);
  const limit = parseLimit(params.limit);
  const repeatOnly = params.repeat_only === true || params.repeat_only === "true";
  const key = cacheKey(shop, "top_board_customers", { days, limit, repeatOnly });
  const cached = getCached(key);
  if (cached) return cached;

  const [{ customers, guestCount }, snapshot] = await Promise.all([
    getTopBoardCustomers(shop, days, limit * 2),
    getBoardSnapshot(shop),
  ]);
  const currency = snapshot.shopCurrency || "USD";

  let filtered = repeatOnly ? customers.filter((c) => c.isRepeat) : customers;
  filtered = filtered.slice(0, limit);

  if (filtered.length === 0) {
    const data = { days, customers: [], guestCheckouts: guestCount };
    setCache(key, data);
    return data;
  }

  const { map: nameMap } = await fetchCustomerNames(admin, filtered.map((c) => c.customerId));
  const result = filtered.map((c) => {
    const numericId = c.customerId.match(/Customer\/(\d+)$/)?.[1];
    return {
      name: nameMap.get(c.customerId) || "Customer",
      boardsShared: c.boards,
      boardOrders: c.orders,
      revenueCents: c.revenue,
      status: c.isRepeat ? "repeat" : "first",
      adminUrl: numericId ? `shopify:admin/customers/${numericId}` : null,
    };
  });

  const data = { days, currency, customers: result, guestCheckouts: guestCount };
  setCache(key, data);
  return data;
}

/**
 * partner_reasons: why partners chose Maybe or Pass
 * Includes up to 10 latest "other" texts per product for Sidekick summarization.
 */
export async function partnerReasons(shop, params) {
  const days = parseDays(params.days);
  const key = cacheKey(shop, "partner_reasons", { days });
  const cached = getCached(key);
  if (cached) return cached;

  const { boards } = await windowed(shop, days);
  const reasonChips = (await getSettings(shop)).reasonChips;

  const passCounts = {};
  const maybeCounts = {};
  let total = 0;
  const otherByProduct = new Map();

  for (const b of boards) {
    for (const item of b.items) {
      for (const vote of item.votes) {
        if (!vote.reason) continue;
        total++;
        if (vote.verdict === "PASS") passCounts[vote.reason] = (passCounts[vote.reason] || 0) + 1;
        else if (vote.verdict === "MAYBE") maybeCounts[vote.reason] = (maybeCounts[vote.reason] || 0) + 1;
        // Collect "other" texts by product (no names, no board/customer ids)
        if (vote.reason === "other" && vote.reasonText) {
          if (!otherByProduct.has(item.productId)) otherByProduct.set(item.productId, []);
          otherByProduct.get(item.productId).push({ text: vote.reasonText, verdict: vote.verdict, at: vote.at?.getTime() || 0 });
        }
      }
    }
  }

  const passReasons = Object.entries(passCounts)
    .map(([reason, count]) => ({ reason: getReasonLabel("PASS", reason, reasonChips), count }))
    .sort((a, b) => b.count - a.count);
  const maybeReasons = Object.entries(maybeCounts)
    .map(([reason, count]) => ({ reason: getReasonLabel("MAYBE", reason, reasonChips), count }))
    .sort((a, b) => b.count - a.count);

  const otherTextsByProduct = [...otherByProduct].map(([productId, texts]) => ({
    productId,
    texts: texts.sort((a, b) => b.at - a.at).slice(0, 10).map((t) => ({ text: t.text, verdict: t.verdict })),
  }));

  const data = {
    days,
    passReasons,
    maybeReasons,
    totalReasons: total,
    otherTextsByProduct,
    note: "otherTextsByProduct contains up to 10 latest free-text responses per product for summarizing themes. No names or board/customer IDs included.",
  };
  setCache(key, data);
  return data;
}

/**
 * group_voting_stats: boards by voter count, avg voters, vote rate by group size,
 * % prices hidden, group links used.
 * PRIVACY: Numbers only - no voter names, notes, emails, phones.
 */
export async function groupVotingStats(shop, params) {
  const days = parseDays(params.days);
  const key = cacheKey(shop, "group_voting_stats", { days });
  const cached = getCached(key);
  if (cached) return cached;

  const { boards } = await windowed(shop, days);
  if (boards.length === 0) {
    const data = {
      days,
      totalBoards: 0,
      byVoterCount: { solo: 0, small: 0, large: 0 },
      pctGroupBoards: 0,
      avgVotersPerBoard: 0,
      voteRateByGroupSize: { solo: null, small: null, large: null },
      pctHidePrices: 0,
      pctGroupLink: 0,
    };
    setCache(key, data);
    return data;
  }

  // Boards by voter count: 1 (solo), 2-3 (small), 4-5 (large)
  const size = { solo: { boards: 0, invited: 0, voted: 0 }, small: { boards: 0, invited: 0, voted: 0 }, large: { boards: 0, invited: 0, voted: 0 } };
  let totalVoters = 0;
  let hidePricesCount = 0;
  let groupLinkCount = 0;
  for (const b of boards) {
    const vc = b.voters.length;
    const done = b.voters.filter((v) => v.completedAt).length;
    totalVoters += vc;
    const bucket = vc <= 1 ? size.solo : vc <= 3 ? size.small : size.large;
    bucket.boards++;
    bucket.invited += vc;
    bucket.voted += done;
    if (b.hidePrices) hidePricesCount++;
    if (b.hasGroupLink) groupLinkCount++;
  }

  const totalBoards = boards.length;
  const rate = (s) => (s.invited >= 5 ? Math.round((s.voted / s.invited) * 100) : null);
  const data = {
    days,
    totalBoards,
    byVoterCount: { solo: size.solo.boards, small: size.small.boards, large: size.large.boards },
    pctGroupBoards: Math.round(((size.small.boards + size.large.boards) / totalBoards) * 100),
    avgVotersPerBoard: Math.round((totalVoters / totalBoards) * 10) / 10,
    voteRateByGroupSize: { solo: rate(size.solo), small: rate(size.small), large: rate(size.large) },
    pctHidePrices: Math.round((hidePricesCount / totalBoards) * 100),
    pctGroupLink: Math.round((groupLinkCount / totalBoards) * 100),
    note: "Vote rate by group size: solo=1 voter, small=2-3 voters, large=4-5 voters. Null if <5 people in that group.",
  };

  setCache(key, data);
  return data;
}

/**
 * Execute a tool by name
 */
export async function executeTool(shop, admin, tool, params) {
  const start = Date.now();

  let data;
  switch (tool) {
    case "board_performance":
      data = await boardPerformance(shop, params);
      break;
    case "top_shared_products":
      data = await topSharedProducts(shop, admin, params);
      break;
    case "product_partner_feedback":
      data = await productPartnerFeedback(shop, admin, params);
      break;
    case "orders_from_boards":
      data = await ordersFromBoards(shop, params);
      break;
    case "shares_by_channel":
      data = await sharesByChannel(shop, params);
      break;
    case "notification_health":
      data = await notificationHealth(shop);
      break;
    case "top_board_customers":
      data = await topBoardCustomers(shop, admin, params);
      break;
    case "partner_reasons":
      data = await partnerReasons(shop, params);
      break;
    case "group_voting_stats":
      data = await groupVotingStats(shop, params);
      break;
    default:
      return null;
  }

  const ms = Date.now() - start;
  log.info("sidekick.tool", { shop, tool, ms });

  return data;
}
