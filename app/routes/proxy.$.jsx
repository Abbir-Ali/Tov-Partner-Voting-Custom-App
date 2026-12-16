/**
 * Splat route: handles /proxy and /proxy/* via the App Proxy at /apps/board.
 *
 * Routes:
 * - /<voterToken> -> Vote page (personal voter link)
 * - /<handle>/group/<groupToken> -> Vote page (group mode, new format)
 * - /<groupToken> -> Vote page (group mode, old format fallback)
 * - /<shareToken> -> Vote page (legacy/backfill - voter.token = board.shareToken)
 * - /results/<handle>/<ownerToken> -> Results page (new format)
 * - /results/<ownerToken> -> Results page (old format fallback)
 * - empty or unknown -> Not found page
 *
 * authenticate.public.appProxy throws a Response automatically when the
 * Shopify HMAC signature is missing or invalid.
 */

import { authenticate } from "../shopify.server.js";
import { getAdminClient } from "../services/admin-token.server.js";
import { getSettings } from "../models/settings.server.js";
import { getExcluded } from "../services/excluded.server.js";
import { getActiveChips } from "../models/reasons.shared.js";
import {
  getBoardByShareToken,
  getBoardByOwnerToken,
  getBoardByGroupToken,
} from "../models/board.server.js";
import { getVotesForVoter, getVotesForBoard } from "../models/vote.server.js";
import {
  getVoterByTokenFull,
  setVoterOpenedAt,
  buildGroupSummary,
  backfillBoardAvatars,
} from "../models/voter.server.js";
import { fetchVariants, fetchBoardVariants } from "../services/products.server.js";
import { VOTE_JS, VOTE_CSS } from "../vote-page/dist/vote-assets.server.js";
import { RESULTS_JS, RESULTS_CSS } from "../results-page/dist/results-assets.server.js";
import { wlShell, mbShell } from "../shared/skeleton.js";
import { WISHLIST_JS, WISHLIST_CSS } from "../wishlist-page/dist/wishlist-assets.server.js";
import { WISHLIST_EXTRA_JS, WISHLIST_EXTRA_VERSION } from "../wishlist-page/dist/wishlist-extra-assets.server.js";
import { WISHLIST_SHARE_JS, WISHLIST_SHARE_VERSION } from "../wishlist-page/dist/wishlist-share-assets.server.js";
import { WISHLIST_RECS_JS, WISHLIST_RECS_VERSION } from "../wishlist-page/dist/wishlist-recs-assets.server.js";
import { MYBOARDS_JS, MYBOARDS_CSS } from "../my-boards-page/dist/myboards-assets.server.js";
import { getWishlist } from "../models/wishlist.server.js";
import { SAVED_FOR_YOU_ID } from "../lib/validation.shared.js";
import { fetchCards } from "../services/cards.server.js";
import { listCustomerBoards } from "../models/board.server.js";
import { getPublicList } from "../models/public-list.server.js";
import { cachedPublicPage } from "../lib/public-page-cache.server.js";
import { clientIp, checkPublicPage } from "../lib/rate-limit.server.js";
import { buildPublicListPage, buildPublicListNotFound } from "../wishlist-page/public-list-page.server.js";
import { tokenRef } from "../utils/tokens.server.js";
import { AVATAR_SPRITE, AVATAR_BG } from "../models/avatars.shared.js";
import { checkEligibility } from "../services/products.server.js";
import { track } from "../lib/analytics.server.js";
import { createHash } from "crypto";
import { log } from "../utils/log.server.js";
import { withTiming } from "../lib/timing.server.js";

// Response headers
const NO_STORE = { "Cache-Control": "no-store" };

// Wishlist lazy chunks by path
const LAZY_CHUNKS = {
  "wishlist/extra.js": { js: WISHLIST_EXTRA_JS, version: WISHLIST_EXTRA_VERSION },
  "wishlist/share.js": { js: WISHLIST_SHARE_JS, version: WISHLIST_SHARE_VERSION },
  "wishlist/recs.js": { js: WISHLIST_RECS_JS, version: WISHLIST_RECS_VERSION },
};

/**
 * Escape for Liquid: prevent HTML and Liquid injection.
 * Used for values inserted into the HTML template.
 */
function escapeForLiquid(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/\{/g, "&#123;")
    .replace(/\}/g, "&#125;");
}

/**
 * Encode data object as base64 for safe HTML/Liquid embedding.
 * Base64 contains only A-Z a-z 0-9 + / = so no escaping needed.
 */
function encodeDataAsBase64(dataObj) {
  const jsonStr = JSON.stringify(dataObj);
  // Buffer is a Node.js global
  // eslint-disable-next-line no-undef
  return Buffer.from(jsonStr, "utf8").toString("base64");
}

/**
 * Format price with currency.
 */
function formatPrice(price, currencyCode) {
  const num = parseFloat(price);
  if (isNaN(num)) return "";
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currencyCode || "USD",
    }).format(num);
  } catch {
    return `$${num.toFixed(2)}`;
  }
}

/**
 * Replace copy placeholders: {shopper}, {partner}, {count}
 */
function replacePlaceholders(text, { shopper, partner, count }) {
  return String(text ?? "")
    .replace(/\{shopper\}/gi, shopper ?? "")
    .replace(/\{partner\}/gi, partner ?? "")
    .replace(/\{count\}/gi, String(count ?? ""));
}

/**
 * Get SHA-256 hash, first 16 hex chars (for localStorage key).
 */
function hashToken(token) {
  return createHash("sha256").update(token).digest("hex").slice(0, 16);
}

/**
 * Build the vote page HTML.
 * The JS renders welcome screen then voting UI dynamically.
 * Supports: personal voter link (knows voter), group mode (asks name first), hide prices.
 */
function buildVotePage({
  board,
  items,
  votes,
  copy,
  askReasons,
  reasonChips,
  shopName,
  shopUrl,
  proxyPath,
  storageKey,
  voterToken,
  voterFirstName,
  voterAvatarKey,
  groupMode,
  groupToken,
  hidePrices,
  groupSummary,
  voterCount,
}) {
  const placeholders = {
    shopper: board.ownerFirstName,
    partner: voterFirstName || board.partnerFirstName,
    count: items.length,
  };

  // OG image: first item image (https)
  const firstItem = items[0];
  let ogImage = firstItem?.image || "";
  if (ogImage && !ogImage.startsWith("https://")) {
    ogImage = ogImage.replace(/^http:/, "https:");
  }

  // Build data JSON
  // H05c: Never include shareToken - voterToken is always available when needed
  const dataObj = {
    board: {
      ownerFirstName: board.ownerFirstName,
      partnerFirstName: voterFirstName || board.partnerFirstName,
      name: board.name,
      note: board.note,
      status: board.status,
    },
    // Multi-voter board (show privacy line)
    voterCount: voterCount || 1,
    // Group mode: needs name form first
    groupMode: groupMode || false,
    groupToken: groupToken || null,
    // Voter info (null in group mode until joined)
    voterToken: voterToken || null,
    voterFirstName: voterFirstName || null,
    voterAvatarKey: voterAvatarKey || null,
    avatarBg: AVATAR_BG,
    // Hide prices: items have no price field when true
    hidePrices: hidePrices || false,
    items: items.map((item) => {
      const itemData = {
        id: item.id,
        title: item.title,
        image: item.image,
        url: item.url,
        available: item.available,
      };
      // Only include price when not hidden
      if (!hidePrices) {
        itemData.price = item.price;
      }
      return itemData;
    }),
    votes: votes.map((v) => ({
      boardItemId: v.boardItemId,
      verdict: v.verdict,
    })),
    // Group summary for thank-you screen (null until voter completes)
    groupSummary: groupSummary || null,
    askReasons,
    reasonChips,
    copy: {
      stampLove: copy.loveLabel,
      stampMaybe: copy.maybeLabel,
      stampPass: copy.passLabel,
      thanksHeadline: replacePlaceholders(copy.thanksHeadline, placeholders),
      thanksBody: replacePlaceholders(copy.thanksBody, placeholders),
      passReasonTitle: copy.passReasonTitle,
      maybeReasonTitle: copy.maybeReasonTitle,
      reasonHint: replacePlaceholders(copy.reasonHint, placeholders),
    },
    shopName,
    shopUrl,
    proxyPath,
    storageKey,
  };

  const dataBase64 = encodeDataAsBase64(dataObj);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeForLiquid(board.ownerFirstName)} wants your opinion</title>
  <meta name="robots" content="noindex,nofollow">
  <meta name="referrer" content="no-referrer">
  <meta property="og:title" content="${escapeForLiquid(board.ownerFirstName)} wants your opinion">
  <meta property="og:description" content="${items.length} pieces from ${escapeForLiquid(shopName)}. It only takes a minute.">
  <meta property="og:image" content="${escapeForLiquid(ogImage)}">
  <meta property="og:type" content="website">
{% raw %}
  <style>
${VOTE_CSS}
  </style>
{% endraw %}
</head>
<body>
  ${AVATAR_SPRITE}
  <div class="pvb-vote-page"></div>
  <script type="application/json" id="pvb-data" data-encoding="base64">${dataBase64}</script>
{% raw %}
  <script>
${VOTE_JS}
  </script>
{% endraw %}
</body>
</html>`;
}

/**
 * Build the results page HTML.
 * The JS renders State A (voted) or State B (voting) dynamically.
 * Supports single-voter (legacy) and multi-voter (group) boards.
 */
function buildResultsPage({
  board,
  items,
  votes,
  voters,
  settings,
  shopName,
  shopUrl,
  proxyPath,
}) {
  const isGroup = voters.length > 1;
  const completedVoters = voters.filter((v) => v.completedAt);

  // Build per-voter vote maps: itemId -> { voterId -> { verdict, reason, reasonText } }
  const votesByItem = new Map();
  for (const v of votes) {
    if (!votesByItem.has(v.boardItemId)) {
      votesByItem.set(v.boardItemId, new Map());
    }
    votesByItem.get(v.boardItemId).set(v.voter.id, {
      verdict: v.verdict,
      reason: v.reason || null,
      reasonText: v.reasonText || null,
      voterFirstName: v.voter.firstName,
    });
  }

  // Calculate "loved by most" total (LOVE from > half of completed voters)
  const halfVoters = completedVoters.length / 2;
  let lovedByMostTotal = 0;
  let currencyCode = null;
  for (const item of items) {
    const itemVotes = votesByItem.get(item.id);
    if (!itemVotes) continue;
    let loveCount = 0;
    for (const [, vote] of itemVotes) {
      if (vote.verdict === "LOVE") loveCount++;
    }
    // Single voter: loveCount > 0; Multi: loveCount > half
    const isLovedByMost = isGroup ? loveCount > halfVoters : loveCount > 0;
    if (isLovedByMost && item.available) {
      lovedByMostTotal += item.priceCents || 0;
      if (!currencyCode && item.currencyCode) {
        currencyCode = item.currencyCode;
      }
    }
  }
  const lovedTotalFormatted = formatPrice(lovedByMostTotal / 100, currencyCode || "USD");

  // Build absolute events URL
  const eventsUrl = `${proxyPath}/api/e`;

  // Build voters array for client (id, firstName, avatarKey, done, shareUrl)
  const votersData = voters.map((v) => ({
    id: v.id,
    firstName: v.firstName,
    avatarKey: v.avatarKey,
    done: !!v.completedAt,
    shareUrl: `${shopUrl}${proxyPath}/${v.token}`,
  }));

  // Build items with per-voter votes
  const itemsData = items.map((item) => {
    const itemVotes = votesByItem.get(item.id) || new Map();
    // Per-voter votes: { voterId: { verdict, reason, reasonText } }
    const perVoter = {};
    for (const [voterId, vote] of itemVotes) {
      perVoter[voterId] = {
        verdict: vote.verdict,
        reason: vote.reason,
        reasonText: vote.reasonText,
        voterFirstName: vote.voterFirstName,
      };
    }
    return {
      id: item.id,
      variantId: item.variantId,
      title: item.title,
      variantTitle: item.variantTitle,
      price: item.price,
      priceCents: item.priceCents,
      image: item.image,
      url: item.url,
      available: item.available,
      votes: perVoter,
    };
  });

  // Build data JSON
  const dataObj = {
    shopName,
    boardId: board.boardRef,
    status: board.status,
    total: items.length,
    eventsUrl,
    lovedTotalFormatted,
    avatarBg: AVATAR_BG,
    // Single-voter compat: partnerFirstName from first voter
    partnerFirstName: voters[0]?.firstName || board.partnerFirstName,
    shareUrl: voters[0] ? `${shopUrl}${proxyPath}/${voters[0].token}` : "",
    // Multi-voter data
    isGroup,
    voters: votersData,
    votersDone: completedVoters.length,
    votersTotal: voters.length,
    items: itemsData,
    copy: {
      resultsHeadline: settings.copy.resultsHeadline,
      resultsNoneLoved: settings.copy.resultsNoneLoved,
      resultsWaitingHeadline: settings.copy.resultsWaitingHeadline,
      resultsCta: settings.copy.resultsCta,
    },
  };

  const dataBase64 = encodeDataAsBase64(dataObj);

  // Routes use Liquid outside {% raw %} for Markets URLs
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Results - ${escapeForLiquid(shopName)}</title>
  <meta name="robots" content="noindex,nofollow">
  <meta name="referrer" content="no-referrer">
{% raw %}
  <style>
${RESULTS_CSS}
  </style>
{% endraw %}
</head>
<body>
  ${AVATAR_SPRITE}
  <div class="pvb-results-page" data-root="{{ routes.root_url }}" data-cart="{{ routes.cart_url }}"></div>
  <script type="application/json" id="pvb-data" data-encoding="base64">${dataBase64}</script>
{% raw %}
  <script>
(function(){
var p=document.querySelector('.pvb-results-page');
if(!p)return;
var cartUrl=p.getAttribute('data-cart')||'/cart';
window.__PVB_ROUTES={
root:p.getAttribute('data-root')||'/',
cart:cartUrl+'.js',
cartAdd:cartUrl+'/add.js',
cartUpdate:cartUrl+'/update.js',
cartPage:cartUrl
};
})();
${RESULTS_JS}
  </script>
{% endraw %}
</body>
</html>`;
}

/**
 * Build an error/state page (expired, not found, disabled).
 */
function buildErrorPage({ headline, body, shopName, shopUrl }) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeForLiquid(headline)} - ${escapeForLiquid(shopName)}</title>
  <meta name="robots" content="noindex,nofollow">
  <meta name="referrer" content="no-referrer">
{% raw %}
  <style>
${VOTE_CSS}
  </style>
{% endraw %}
</head>
<body>
  <div class="pvb-vote-page">
    <header class="pvb-top-bar">
      <p class="pvb-shop-name">${escapeForLiquid(shopName)}</p>
    </header>
    <div class="pvb-error-page">
      <h1 class="pvb-error-headline">${escapeForLiquid(headline)}</h1>
      <p class="pvb-error-body">${escapeForLiquid(body)}</p>
      <a href="${escapeForLiquid(shopUrl)}" class="pvb-btn-primary">Shop ${escapeForLiquid(shopName)}</a>
    </div>
  </div>
</body>
</html>`;
}

/**
 * Build the wishlist page body (rendered inside the theme layout).
 * Lists come from the customer metafield; guests read localStorage on the client.
 * First name comes from Liquid, outside the JSON block.
 */
async function buildWishlistPage({ url, admin, shopName, maxLists, browse, exclude }) {
  const customerId = url.searchParams.get("logged_in_customer_id") || "";
  let lists = [];
  // Second Opinion status for the header button (newest 3 boards, first names only), read in parallel. Null means unknown.
  const soP = customerId && admin
    ? listCustomerBoards({ admin, customerId, pathPrefix: url.searchParams.get("path_prefix") || "/apps/board", limit: 3, withVotes: true })
      .then(({ boards }) => boards.map((b) => ({ vs: b.vs.map((v) => ({ ...v, t: b.itemCount })), at: b.sharedAt })))
      .catch((err) => { log.error("proxy.wishlist_status", { code: err.code || "unknown" }); return null; })
    : Promise.resolve(null);
  if (customerId && admin) {
    try {
      const wishlist = await getWishlist(admin, `gid://shopify/Customer/${customerId}`, exclude);
      lists = wishlist.lists.map((l) => ({
        id: l.id,
        name: l.name,
        // System list (Saved for You): no sharing, rename or delete
        ...(l.id === SAVED_FOR_YOU_ID ? { sys: 1 } : {}),
        // Owner only: the share token lets the page build the public link
        pub: l.visibility === "public" && l.shareHandle ? l.shareHandle : null,
        // Public list ref, sent with "Get a Second Opinion" for analytics
        ref: l.listRef || null,
        // saveType only for Smart Save items ("Saved for you" caption)
        items: l.items.map((i) => ({
          variantId: i.variantId, productId: i.productId, handle: i.handle,
          ...(i.saveType === "smart" ? { saveType: "smart" } : {}),
          ...(i.u ? { u: 1 } : {}),
        })),
      }));
      // Saved for You sits right after My Wishlist
      const sfy = lists.findIndex((l) => l.sys);
      if (sfy > 1) lists.splice(1, 0, lists.splice(sfy, 1)[0]);
    } catch (err) {
      log.error("proxy.wishlist_page", { code: err.code || "unknown" });
    }
  }
  if (customerId && !lists.length) {
    lists = [{ id: "default", name: "My Wishlist", items: [] }];
  }

  const so = await soP;

  // Cards for the newest 24 pieces of the open list (or collage images for the home) ride in the page (no extra round trip).
  // Priced without a country (shop base price); the page refreshes only when the shopper currency differs from the shop currency.
  // The home (2+ lists, no ?list=) needs only the collage images: newest 6 pieces per list, one query.
  let cards = [];
  const img = {};
  const param = url.searchParams.get("list");
  const open = lists.find((l) => l.id === param) || (lists.length === 1 ? lists[0] : null);
  const want = new Set();
  if (open) open.items.slice(-24).forEach((i) => want.add(String(i.variantId)));
  else if (lists.length > 1) lists.forEach((l) => l.items.slice(-6).forEach((i) => want.add(String(i.variantId))));
  if (admin && want.size) {
    try {
      const got = (await fetchCards(admin, [...want], "")).filter((c) => c && c.v);
      if (open) cards = got;
      else got.forEach((c) => { img[c.v] = c.gone ? 0 : c.i || 0; });
    } catch {
      log.warn("proxy.wishlist_cards", { code: "UPSTREAM" });
    }
  }

  const dataBase64 = encodeDataAsBase64({ loggedIn: !!customerId, shopName, lists, cards, img, so, maxLists, browse, extraV: WISHLIST_EXTRA_VERSION, shareV: WISHLIST_SHARE_VERSION, recsV: WISHLIST_RECS_VERSION });

  return `<meta name="robots" content="noindex,nofollow">
{% raw %}<style>${WISHLIST_CSS}</style>{% endraw %}
<div class="pvb-wl" data-first-name="{{ customer.first_name | escape }}" data-shop="{{ shop.name | escape }}" data-country="{{ localization.country.iso_code | escape }}" data-multi="{% if cart.currency.iso_code != shop.currency %}1{% endif %}">${wlShell(lists.length > 1 && !url.searchParams.get("list"))}</div>
<script type="application/json" id="pvb-wl-data" data-encoding="base64">${dataBase64}</script>
{% raw %}<script>${WISHLIST_JS}</script>{% endraw %}`;
}

/**
 * Build the My Boards page body (rendered inside the theme layout).
 * Boards are loaded for the logged-in customer only (App Proxy signature plus
 * logged_in_customer_id); guests get the login card. Share and results links stay on this response.
 */
async function buildMyBoardsPage({ url, admin, shop, browse }) {
  const customerId = url.searchParams.get("logged_in_customer_id") || "";
  const pathPrefix = url.searchParams.get("path_prefix") || "/apps/board";
  let boards = [];
  let failed = !!customerId && !admin;
  if (customerId && admin) {
    try {
      ({ boards } = await listCustomerBoards({ admin, customerId, pathPrefix, limit: 50, extended: true, shop }));
    } catch (err) {
      failed = true;
      log.error("proxy.my_boards_page", { code: err.code || "unknown" });
    }
  }

  const dataBase64 = encodeDataAsBase64({ loggedIn: !!customerId, boards, failed, browse, avatarBg: AVATAR_BG });

  return `<meta name="robots" content="noindex,nofollow">
{% raw %}<style>${MYBOARDS_CSS}</style>{% endraw %}
${AVATAR_SPRITE}
<div class="pvb-mb" data-shop="{{ shop.name | escape }}">${mbShell()}</div>
<script type="application/json" id="pvb-mb-data" data-encoding="base64">${dataBase64}</script>
{% raw %}<script>${MYBOARDS_JS}</script>{% endraw %}`;
}

/**
 * Public list page. Unknown, private or rotated handles get the friendly 404.
 * No customer id, email or other lists reach the page.
 */
async function loadPublicListData(admin, handle) {
  const list = await getPublicList(admin, handle);
  if (!list) return null;
  const gids = list.items.map((i) => `gid://shopify/ProductVariant/${i.variantId}`);
  const found = await fetchVariants(admin, gids);
  // List order; drafts and deleted products become null (fallback card)
  const variants = gids.map((g) => found.get(g)).map((v) => (v && v.productStatus === "ACTIVE" ? v : null));
  return { list, variants };
}

async function publicListPage({ handle, admin, liquid, request, browse }) {
  // Plain HTML so the status codes reach the browser
  const plain = (body, status) => new Response(body, {
    status,
    headers: { ...NO_STORE, "Content-Type": "text/html; charset=utf-8" },
  });
  const notFound = () => plain(buildPublicListNotFound(browse), 404);

  const { ip, from } = clientIp(request);
  if (!checkPublicPage(ip)) {
    log.warn("proxy.public_list_rate_limited", { ipFrom: from });
    return plain("<!doctype html><meta charset=\"utf-8\"><title>Too many requests</title><p>Too many requests. Try again in a minute.</p>", 429);
  }
  if (!admin) return notFound();

  try {
    const { data, hit } = await cachedPublicPage(handle, () => loadPublicListData(admin, handle));
    if (!data) {
      log.info("proxy.public_list", { ref: tokenRef(handle), status: "not_found", ipFrom: from });
      return notFound();
    }
    log.info("proxy.public_list", { ref: tokenRef(handle), status: "ok", items: data.variants.length, cache: hit ? "hit" : "miss", ipFrom: from });
    return liquid(buildPublicListPage(data), { layout: true, headers: NO_STORE });
  } catch (err) {
    log.error("proxy.public_list", { ref: tokenRef(handle), code: err?.code || "unknown" });
    return notFound();
  }
}

export const loader = async ({ request, params }) => {
  return withTiming("proxy.loader", async () => {
  const { liquid } = await authenticate.public.appProxy(request);

  const url = new URL(request.url);
  const shop = url.searchParams.get("shop") || "";
  const pathPrefix = url.searchParams.get("path_prefix") || "/apps/board";
  const splat = params["*"] || "";

  // Get admin client via client credentials token
  let admin = null;
  if (shop) {
    try {
      admin = await getAdminClient(shop);
    } catch {
      // Admin unavailable, degrade gracefully
    }
  }

  // Extract shop name from domain (remove .myshopify.com)
  const shopName = shop.replace(/\.myshopify\.com$/, "").replace(/-/g, " ");
  const shopUrl = `https://${shop}`;

  // Get settings
  const settings = await getSettings(shop);

  // Helper to return error page
  const errorPage = (headline, body) => {
    return liquid(buildErrorPage({ headline, body, shopName, shopUrl }), {
      layout: false,
      headers: NO_STORE,
    });
  };

  // Route: wishlist lazy chunks (Select Variant/product view, share). Versioned URL, so cache long.
  const chunk = LAZY_CHUNKS[splat];
  if (chunk) {
    // Only the current version, so a stale instance never caches old code under a new URL
    if (url.searchParams.get("v") !== chunk.version) {
      return new Response("Not found", { status: 404, headers: NO_STORE });
    }
    return new Response(chunk.js, {
      headers: {
        "Content-Type": "application/javascript; charset=utf-8",
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  }

  // Route: wishlist -> wishlist page inside the theme layout
  if (splat === "wishlist" || splat === "wishlist/") {
    if (!settings.enabled) {
      return errorPage("This page is not available", "Check back soon.");
    }
    const html = await buildWishlistPage({ url, admin, shopName, maxLists: settings.wishlistMaxLists || 10, browse: settings.browseLink, exclude: admin ? await getExcluded(admin, shop, settings) : null });
    return liquid(html, { layout: true, headers: NO_STORE });
  }

  // Route: my-boards -> My Boards page inside the theme layout
  if (splat === "my-boards" || splat === "my-boards/") {
    if (!settings.enabled) {
      return errorPage("This page is not available", "Check back soon.");
    }
    const html = await buildMyBoardsPage({ url, admin, shop, browse: settings.browseLink });
    return liquid(html, { layout: true, headers: NO_STORE });
  }

  // Route: list/<handle> -> public list page inside the theme layout
  if (splat.startsWith("list/")) {
    if (!settings.enabled) {
      return errorPage("This page is not available", "Check back soon.");
    }
    return publicListPage({ handle: splat.slice(5).replace(/\/$/, ""), admin, liquid, request, browse: settings.browseLink });
  }

  // Route: empty or root -> not found
  if (!splat || splat === "/") {
    log.info("proxy.vote_page", { shop, status: "not_found" });
    return errorPage("This link doesn't work", "Check the URL and try again.");
  }

  // Route: results/<handle>/<ownerToken> (new) or results/<ownerToken> (old)
  if (splat.startsWith("results/")) {
    const resultsPart = splat.slice(8); // "results/".length = 8
    if (!resultsPart) {
      log.info("proxy.results_page", { shop, status: "not_found" });
      return errorPage("This link doesn't work", "Check the URL and try again.");
    }

    // Parse: new format = handle/ownerToken, old format = ownerToken only
    const slashIdx = resultsPart.indexOf("/");
    let handle = null;
    let ownerToken;
    if (slashIdx > 0) {
      // New format: /results/{handle}/{ownerToken}
      handle = resultsPart.slice(0, slashIdx);
      ownerToken = resultsPart.slice(slashIdx + 1);
    } else {
      // Old format: /results/{ownerToken}
      ownerToken = resultsPart;
    }

    if (!ownerToken) {
      log.info("proxy.results_page", { shop, status: "not_found" });
      return errorPage("This link doesn't work", "Check the URL and try again.");
    }

    const board = await getBoardByOwnerToken(shop, ownerToken, handle);
    if (!board) {
      log.info("proxy.results_page", { shop, status: "not_found" });
      return errorPage("This link doesn't work", "Check the URL and try again.");
    }

    // Check if feature is enabled
    if (!settings.enabled) {
      log.info("proxy.results_page", { shop, status: "disabled" });
      return errorPage("This wishlist isn't available", "Check back later.");
    }

    // Check expiry
    if (board.expiresAt < new Date()) {
      const expiredHeadline = settings.copy.expiredHeadline || "This wishlist has closed";
      const expiredBody = replacePlaceholders(
        settings.copy.expiredBody || "Ask {shopper} to share a new link.",
        { shopper: board.ownerFirstName, partner: board.partnerFirstName, count: 0 }
      );
      log.info("proxy.results_page", { shop, status: "expired" });
      return errorPage(expiredHeadline, expiredBody);
    }

    // Backfill avatars for legacy voters
    await backfillBoardAvatars(shop, board.shareToken, board.voterHandles || []);

    // Get votes for the board (H05c: from metaobjects)
    const votes = await getVotesForBoard(shop, board.shareToken, board.voterHandles || []);

    // Fetch live product data
    const variantGids = board.items.map((item) => item.variantId);
    let variants = new Map();
    if (admin) {
      try {
        variants = await fetchVariants(admin, variantGids);
      } catch (err) {
        log.error("proxy.results_page_variants", { code: err.code || "unknown" });
      }
    }

    // Build items array with product data and availability
    const items = board.items.map((item) => {
      const variant = variants.get(item.variantId);
      const productTitle = variant?.productTitle || "Item";
      const variantTitle =
        variant?.variantTitle && variant.variantTitle !== "Default Title"
          ? variant.variantTitle
          : "";
      const title = variantTitle
        ? `${productTitle} - ${variantTitle}`
        : productTitle;
      const priceNum = parseFloat(variant?.price || 0);
      const price = variant ? formatPrice(variant.price, variant.currencyCode) : "";
      const priceCents = Math.round(priceNum * 100);
      const image = variant?.imageUrl || "";
      const handle = variant?.handle || "";
      const productUrl = handle ? `${shopUrl}/products/${handle}` : shopUrl;

      // Check eligibility: availableForSale AND product ACTIVE AND not gift card AND not excluded
      const eligibility = checkEligibility(variant, settings);
      const available = eligibility === null;

      // Extract numeric variant ID for cart API
      const variantId = parseInt(item.variantId.replace(/\D/g, ""), 10);

      return {
        id: item.id,
        variantId,
        title,
        variantTitle,
        price,
        priceCents,
        currencyCode: variant?.currencyCode || "USD",
        image,
        url: productUrl,
        available,
      };
    });

    // Log with vote breakdown
    const lovedCount = votes.filter((v) => v.verdict === "LOVE").length;
    const maybeCount = votes.filter((v) => v.verdict === "MAYBE").length;
    const passCount = votes.filter((v) => v.verdict === "PASS").length;
    log.info("proxy.results_page", {
      shop,
      status: board.status,
      loved: lovedCount,
      maybe: maybeCount,
      pass: passCount,
    });

    // Record results_opened event (every view)
    track(shop, {
      type: "results_opened",
      boardRef: board.boardRef,
      meta: { status: board.status },
    });

    return liquid(
      buildResultsPage({
        board,
        items,
        votes,
        voters: board.voters || [],
        settings,
        shopName,
        shopUrl,
        proxyPath: pathPrefix,
      }),
      { layout: false, headers: NO_STORE }
    );
  }

  // Route: <handle>/group/<groupToken> (new format for group links)
  // Must come before single-token handling
  if (splat.includes("/group/")) {
    const groupMatch = splat.match(/^([a-zA-Z0-9_-]+)\/group\/([a-zA-Z0-9_-]+)$/);
    if (groupMatch) {
      const [, handle, groupToken] = groupMatch;

      // Check if feature is enabled first
      if (!settings.enabled) {
        log.info("proxy.vote_page", { shop, status: "disabled", mode: "group" });
        return errorPage("This wishlist isn't available", "Check back later.");
      }

      const groupBoard = await getBoardByGroupToken(shop, groupToken, handle);
      if (groupBoard && groupBoard.shop === shop) {
        const board = groupBoard;

        // Check expiry
        if (board.expiresAt < new Date()) {
          const expiredHeadline = settings.copy.expiredHeadline || "This wishlist has closed";
          const expiredBody = replacePlaceholders(
            settings.copy.expiredBody || "Ask {shopper} to share a new link.",
            { shopper: board.ownerFirstName, partner: "", count: 0 }
          );
          log.info("proxy.vote_page", { shop, status: "expired", mode: "group" });
          return errorPage(expiredHeadline, expiredBody);
        }

        // Check board status (must be SHARED or VOTED to join)
        if (board.status !== "SHARED" && board.status !== "VOTED") {
          log.info("proxy.vote_page", { shop, status: "not_shared", mode: "group" });
          return errorPage("This link doesn't work", "Check the URL and try again.");
        }

        // Check if board is full
        const voterCount = board._count?.voters ?? (board.voterHandles?.length || 0);
        if (voterCount >= board.maxVoters) {
          log.info("proxy.vote_page", { shop, status: "full", mode: "group" });
          return errorPage(
            "This wishlist is full",
            `${board.ownerFirstName}'s board already has ${board.maxVoters} voters.`
          );
        }

        // Fetch live product data for the group join page
        const fullBoard = await getBoardByShareToken(shop, board.shareToken);
        const variantGids = fullBoard?.items.map((item) => item.variantId) || [];
        let variants = new Map();
        if (admin && variantGids.length > 0) {
          try {
            variants = await fetchBoardVariants(admin, variantGids);
          } catch (err) {
            log.error("proxy.vote_page_variants", { query: "group_join", code: err.code || "unknown" });
          }
        }

        // Build items array
        const items = (fullBoard?.items || []).map((item) => {
          const variant = variants.get(item.variantId);
          const title = variant
            ? variant.variantTitle && variant.variantTitle !== "Default Title"
              ? `${variant.productTitle} - ${variant.variantTitle}`
              : variant.productTitle
            : "Item";
          const price = variant ? formatPrice(variant.price, variant.currencyCode) : "";
          const image = variant?.imageUrl || "";
          const productHandle = variant?.handle || "";
          const productUrl = productHandle ? `${shopUrl}/products/${productHandle}` : shopUrl;

          return {
            id: item.id,
            title: title || "Item",
            price,
            image,
            url: productUrl,
            available: variant?.availableForSale ?? true,
          };
        });

        const storageKey = hashToken(groupToken);
        const reasonChips = {
          pass: getActiveChips(settings.reasonChips, "PASS"),
          maybe: getActiveChips(settings.reasonChips, "MAYBE"),
        };

        const html = buildVotePage({
          board: {
            shareToken: board.shareToken,
            ownerFirstName: board.ownerFirstName,
            partnerFirstName: "",
            name: fullBoard?.name || "",
            note: fullBoard?.note || null,
            status: board.status,
          },
          items,
          votes: [],
          copy: settings.copy,
          askReasons: settings.askReasons,
          reasonChips,
          shopName,
          shopUrl,
          proxyPath: pathPrefix,
          storageKey,
          voterToken: null,
          voterFirstName: null,
          voterAvatarKey: null,
          groupMode: true,
          groupToken: groupToken,
          hidePrices: board.hidePrices,
          groupSummary: null,
          voterCount: voterCount || 1,
        });

        log.info("proxy.vote_page", { shop, status: board.status, mode: "group" });

        return liquid(html, { layout: false, headers: NO_STORE });
      }
      // If getBoardByGroupToken with handle failed, fall through to old format below
    }
  }

  // Route: <token> -> vote page
  // Try resolving in order: Voter.token, Board.groupToken, Board.shareToken (legacy backfill)
  const token = splat;

  // Validate token format (basic sanity check - cuid is 25 chars)
  if (token.length < 20 || token.length > 40 || /[^a-zA-Z0-9_-]/.test(token)) {
    log.info("proxy.vote_page", { shop, status: "not_found" });
    return errorPage("This link doesn't work", "Check the URL and try again.");
  }

  // Check if feature is enabled first (saves DB lookups if disabled)
  if (!settings.enabled) {
    log.info("proxy.vote_page", { shop, status: "disabled" });
    return errorPage("This wishlist isn't available", "Check back later.");
  }

  // Try 1: Voter token (personal link)
  const voter = await getVoterByTokenFull(shop, token);
  if (voter && voter.board.shop === shop) {
    const board = voter.board;

    // Check expiry
    if (board.expiresAt < new Date()) {
      const expiredHeadline = settings.copy.expiredHeadline || "This wishlist has closed";
      const expiredBody = replacePlaceholders(
        settings.copy.expiredBody || "Ask {shopper} to share a new link.",
        { shopper: board.ownerFirstName, partner: voter.firstName, count: board.items.length }
      );
      log.info("proxy.vote_page", { shop, status: "expired", mode: "voter" });
      return errorPage(expiredHeadline, expiredBody);
    }

    // Fire side effects without blocking (first visit + backfill)
    if (!voter.openedAt) {
      setVoterOpenedAt(shop, token).catch((e) => log.error("side_effect", { op: "openedAt", code: e?.code || "err" }));
      track(shop, { type: "partner_opened", boardRef: board.boardRef });
    }

    // Backfill avatars for legacy voters (don't block)
    backfillBoardAvatars(shop, board.shareToken, board.voterHandles || []).catch(() => {});

    // Use voter data we already have (don't re-fetch)
    const freshVoter = voter;

    // Get existing votes for this voter (H05c: from metaobjects)
    const votes = await getVotesForVoter(shop, token);

    // Fetch live product data
    const variantGids = board.items.map((item) => item.variantId);
    let variants = new Map();
    if (admin) {
      try {
        variants = await fetchBoardVariants(admin, variantGids);
      } catch (err) {
        log.error("proxy.vote_page_variants", { query: "board_items", code: err.code || "unknown" });
      }
    }

    // Build items array with product data
    const items = board.items.map((item) => {
      const variant = variants.get(item.variantId);
      const title = variant
        ? variant.variantTitle && variant.variantTitle !== "Default Title"
          ? `${variant.productTitle} - ${variant.variantTitle}`
          : variant.productTitle
        : "Item";
      const price = variant ? formatPrice(variant.price, variant.currencyCode) : "";
      const image = variant?.imageUrl || "";
      const handle = variant?.handle || "";
      const productUrl = handle ? `${shopUrl}/products/${handle}` : shopUrl;

      return {
        id: item.id,
        title: title || "Untitled Item",
        price,
        image,
        url: productUrl,
        available: variant?.availableForSale ?? true,
      };
    });

    // Build storage key (hash of voter token)
    const storageKey = hashToken(token);

    // Get active chips for vote page
    const reasonChips = {
      pass: getActiveChips(settings.reasonChips, "PASS"),
      maybe: getActiveChips(settings.reasonChips, "MAYBE"),
    };

    // Get group summary if voter completed (for thank-you screen)
    let groupSummary = null;
    if (voter.completedAt) {
      groupSummary = await buildGroupSummary(
        shop,
        board.shareToken,
        token,
        items,
        board.ownerFirstName,
        board.voterHandles || []
      );
    }

    const html = buildVotePage({
      board,
      items,
      votes,
      copy: settings.copy,
      askReasons: settings.askReasons,
      reasonChips,
      shopName,
      shopUrl,
      proxyPath: pathPrefix,
      storageKey,
      voterToken: token,
      voterFirstName: freshVoter.firstName,
      voterAvatarKey: freshVoter.avatarKey,
      groupMode: false,
      groupToken: null,
      hidePrices: board.hidePrices,
      groupSummary,
      voterCount: board._count?.voters || 1,
    });

    log.info("proxy.vote_page", { shop, status: board.status, mode: "voter" });

    return liquid(html, { layout: false, headers: NO_STORE });
  }

  // Try 2: Group token (asks for first name first) - old format fallback
  const groupBoard = await getBoardByGroupToken(shop, token);
  if (groupBoard && groupBoard.shop === shop) {
    const board = groupBoard;

    // Check expiry
    if (board.expiresAt < new Date()) {
      const expiredHeadline = settings.copy.expiredHeadline || "This wishlist has closed";
      const expiredBody = replacePlaceholders(
        settings.copy.expiredBody || "Ask {shopper} to share a new link.",
        { shopper: board.ownerFirstName, partner: "", count: 0 }
      );
      log.info("proxy.vote_page", { shop, status: "expired", mode: "group" });
      return errorPage(expiredHeadline, expiredBody);
    }

    // Check board status (must be SHARED or VOTED to join)
    if (board.status !== "SHARED" && board.status !== "VOTED") {
      log.info("proxy.vote_page", { shop, status: "not_shared", mode: "group" });
      return errorPage("This link doesn't work", "Check the URL and try again.");
    }

    // Check if board is full
    const voterCount = board._count?.voters ?? (board.voterHandles?.length || 0);
    if (voterCount >= board.maxVoters) {
      log.info("proxy.vote_page", { shop, status: "full", mode: "group" });
      return errorPage(
        "This wishlist is full",
        `${board.ownerFirstName}'s board already has ${board.maxVoters} voters.`
      );
    }

    // Fetch live product data for the group join page (shows items preview)
    const fullBoard = await getBoardByShareToken(shop, board.shareToken);
    const variantGids = fullBoard?.items.map((item) => item.variantId) || [];
    let variants = new Map();
    if (admin && variantGids.length > 0) {
      try {
        variants = await fetchBoardVariants(admin, variantGids);
      } catch (err) {
        log.error("proxy.vote_page_variants", { query: "group_preview", code: err.code || "unknown" });
      }
    }

    // Build items array
    const items = (fullBoard?.items || []).map((item) => {
      const variant = variants.get(item.variantId);
      const title = variant
        ? variant.variantTitle && variant.variantTitle !== "Default Title"
          ? `${variant.productTitle} - ${variant.variantTitle}`
          : variant.productTitle
        : "Item";
      const price = variant ? formatPrice(variant.price, variant.currencyCode) : "";
      const image = variant?.imageUrl || "";
      const handle = variant?.handle || "";
      const productUrl = handle ? `${shopUrl}/products/${handle}` : shopUrl;

      return {
        id: item.id,
        title: title || "Item",
        price,
        image,
        url: productUrl,
        available: variant?.availableForSale ?? true,
      };
    });

    const storageKey = hashToken(token);
    const reasonChips = {
      pass: getActiveChips(settings.reasonChips, "PASS"),
      maybe: getActiveChips(settings.reasonChips, "MAYBE"),
    };

    const html = buildVotePage({
      board: {
        shareToken: board.shareToken,
        ownerFirstName: board.ownerFirstName,
        partnerFirstName: "",
        name: fullBoard?.name || "",
        note: fullBoard?.note || null,
        status: board.status,
      },
      items,
      votes: [],
      copy: settings.copy,
      askReasons: settings.askReasons,
      reasonChips,
      shopName,
      shopUrl,
      proxyPath: pathPrefix,
      storageKey,
      voterToken: null,
      voterFirstName: null,
      voterAvatarKey: null,
      groupMode: true,
      groupToken: token,
      hidePrices: board.hidePrices,
      groupSummary: null,
      voterCount: board._count?.voters || 1,
    });

    log.info("proxy.vote_page", { shop, status: board.status, mode: "group" });

    return liquid(html, { layout: false, headers: NO_STORE });
  }

  // Try 3: Board shareToken (legacy backfill - voter.token = board.shareToken)
  const board = await getBoardByShareToken(shop, token);
  if (!board) {
    log.info("proxy.vote_page", { shop, status: "not_found" });
    return errorPage("This link doesn't work", "Check the URL and try again.");
  }

  // Check expiry
  if (board.expiresAt < new Date()) {
    const expiredHeadline = settings.copy.expiredHeadline || "This wishlist has closed";
    const expiredBody = replacePlaceholders(
      settings.copy.expiredBody || "Ask {shopper} to share a new link.",
      { shopper: board.ownerFirstName, partner: board.partnerFirstName, count: board.items.length }
    );
    log.info("proxy.vote_page", { shop, status: "expired", mode: "legacy" });
    return errorPage(expiredHeadline, expiredBody);
  }

  // For legacy boards, find the voter with matching token (backfill created it)
  const legacyVoter = await getVoterByTokenFull(shop, token);
  if (!legacyVoter) {
    // Board exists but no voter - should not happen after migration, treat as not found
    log.info("proxy.vote_page", { shop, status: "no_voter", mode: "legacy" });
    return errorPage("This link doesn't work", "Check the URL and try again.");
  }

  // Fire side effects without blocking
  backfillBoardAvatars(shop, board.shareToken, board.voterHandles || []).catch(() => {});

  // Use voter data we already have (don't re-fetch)
  const freshLegacyVoter = legacyVoter;

  // Fire openedAt update without blocking
  if (!freshLegacyVoter.openedAt) {
    setVoterOpenedAt(shop, token).catch((e) => log.error("side_effect", { op: "openedAt", code: e?.code || "err" }));
    track(shop, { type: "partner_opened", boardRef: board.boardRef });
  }

  // Get existing votes for this voter (H05c: from metaobjects)
  const votes = await getVotesForVoter(shop, token);

  // Fetch live product data
  const variantGids = board.items.map((item) => item.variantId);
  let variants = new Map();
  if (admin) {
    try {
      variants = await fetchBoardVariants(admin, variantGids);
    } catch (err) {
      log.error("proxy.vote_page_variants", { query: "board_items_legacy", code: err.code || "unknown" });
    }
  }

  // Build items array with product data
  const items = board.items.map((item) => {
    const variant = variants.get(item.variantId);
    const title = variant
      ? variant.variantTitle && variant.variantTitle !== "Default Title"
        ? `${variant.productTitle} - ${variant.variantTitle}`
        : variant.productTitle
      : "Item";
    const price = variant ? formatPrice(variant.price, variant.currencyCode) : "";
    const image = variant?.imageUrl || "";
    const handle = variant?.handle || "";
    const productUrl = handle ? `${shopUrl}/products/${handle}` : shopUrl;

    return {
      id: item.id,
      title: title || "Item",
      price,
      image,
      url: productUrl,
      available: variant?.availableForSale ?? true,
    };
  });

  // Build storage key (hash of token)
  const storageKey = hashToken(token);

  // Get active chips for vote page
  const reasonChips = {
    pass: getActiveChips(settings.reasonChips, "PASS"),
    maybe: getActiveChips(settings.reasonChips, "MAYBE"),
  };

  // Get group summary if voter completed (for thank-you screen)
  let groupSummary = null;
  if (legacyVoter.completedAt) {
    groupSummary = await buildGroupSummary(
      shop,
      board.shareToken,
      token,
      items,
      board.ownerFirstName,
      board.voterHandles || []
    );
  }

  const html = buildVotePage({
    board,
    items,
    votes,
    copy: settings.copy,
    askReasons: settings.askReasons,
    reasonChips,
    shopName,
    shopUrl,
    proxyPath: pathPrefix,
    storageKey,
    voterToken: token,
    voterFirstName: freshLegacyVoter.firstName,
    voterAvatarKey: freshLegacyVoter.avatarKey,
    groupMode: false,
    groupToken: null,
    hidePrices: board.hidePrices,
    groupSummary,
    voterCount: board._count?.voters || 1,
  });

  log.info("proxy.vote_page", { shop, status: board.status, mode: "legacy" });

  return liquid(html, { layout: false, headers: NO_STORE });
  }); // withTiming
};
