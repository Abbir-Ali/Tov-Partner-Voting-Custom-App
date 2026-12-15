import { useRef, useEffect } from "react";
import { useLoaderData, useNavigate, Link, Form, useNavigation } from "react-router";

const SEARCH_DEBOUNCE_MS = 300;
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import {
  getAuditBoards,
  getBoardSummaryCounts,
  fetchCustomerNames,
  fetchVariantData,
} from "../services/audit.server.js";
import { clearBoardSnapshot, getBoardSnapshot } from "../services/board-snapshot.server.js";
import { SAVED_VIEWS, SORT_OPTIONS } from "../models/boards-list.shared.js";
import { getSettings } from "../models/settings.server.js";
import { AVATAR_SPRITE } from "../models/avatars.shared.js";

export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;
  const url = new URL(request.url);

  // Parse all URL params
  const params = {
    view: url.searchParams.get("view") || "all",
    q: url.searchParams.get("q") || "",
    status: url.searchParams.get("status") || undefined,
    from: url.searchParams.get("from") || undefined,
    to: url.searchParams.get("to") || undefined,
    dateRange: url.searchParams.get("dateRange") || undefined,
    hasOrder: url.searchParams.get("order") || undefined,
    shopperType: url.searchParams.get("type") || undefined,
    source: url.searchParams.get("source") || undefined,
    productId: url.searchParams.get("product") || undefined,
    reason: url.searchParams.get("reason") || undefined,
    pieces: url.searchParams.get("pieces") || undefined,
    voterCount: url.searchParams.get("voters") || undefined,
    hidePrices: url.searchParams.get("hidePrices") || undefined,
    sort: url.searchParams.get("sort") || "newest",
    page: parseInt(url.searchParams.get("page") || "1", 10),
  };

  const start = Date.now();
  const [{ boards, total, page, pageCount }, counts, settings] = await Promise.all([
    getAuditBoards(shop, params, admin),
    getBoardSummaryCounts(shop, { from: params.from, to: params.to }),
    getSettings(shop),
  ]);
  const loaderMs = Date.now() - start;

  // Every order per board comes from the cached snapshot (newest first)
  const snap = await getBoardSnapshot(shop);
  const snapById = new Map(snap.boards.map((sb) => [sb.id, sb]));
  for (const b of boards) {
    const sb = snapById.get(b.id);
    b.orders = (sb?.orders || []).map((o) => ({ orderId: o.orderId, orderName: o.orderName, customerId: o.customerId, boardValueCents: o.boardValueCents, orderValueCents: o.orderValueCents, currencyCode: o.currencyCode, attribution: o.attribution }));
    b.order = b.orders[0] || null;
    b.revenueCents = sb?.revenueCents || 0;
  }

  // Collect IDs for live lookups
  const customerIds = new Set();
  const variantIds = new Set();

  for (const b of boards) {
    if (b.shopperCustomerId) customerIds.add(b.shopperCustomerId);
    if (b.order?.customerId) customerIds.add(b.order.customerId);
    for (const item of b.items.slice(0, 3)) {
      if (item.variantId) variantIds.add(item.variantId);
    }
  }

  // Fetch names and thumbnails in parallel
  const [customerResult, variantResult] = await Promise.all([
    fetchCustomerNames(admin, Array.from(customerIds)),
    fetchVariantData(admin, Array.from(variantIds)),
  ]);

  // Attach data
  for (const b of boards) {
    b.shopperName = b.shopperCustomerId
      ? customerResult.map.get(b.shopperCustomerId) || "Customer"
      : b.shopperFirstName || "Guest";
    b.isGuest = !b.shopperCustomerId;

    if (b.order?.customerId) {
      b.order.customerName = customerResult.map.get(b.order.customerId) || "Customer";
    } else if (b.order) {
      b.order.customerName = "Guest checkout";
    }

    // Add thumbnails for first 3 items
    b.thumbnails = [];
    for (const item of b.items.slice(0, 3)) {
      const data = variantResult.map.get(item.variantId);
      if (data?.imageUrl) {
        b.thumbnails.push(data.imageUrl);
      }
    }
  }

  return {
    boards,
    total,
    page,
    pageCount,
    counts,
    params,
    loaderMs,
    reasonChips: settings.reasonChips,
  };
};

// Refresh: drop the cached board data so the next load reads metaobjects again
export const action = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const formData = await request.formData();
  if (formData.get("intent") === "refresh") clearBoardSnapshot(session.shop);
  return { ok: true };
};

// "Updated N min ago"
function formatAge(ts) {
  if (!ts) return "";
  const min = Math.floor((Date.now() - ts) / 60000);
  if (min < 1) return "Updated just now";
  return `Updated ${min} min ago`;
}

// Format currency
function formatCurrency(cents, currencyCode = "USD") {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currencyCode,
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(cents / 100);
}

// Format date with relative time
function formatDate(dateString) {
  if (!dateString) return "";
  const date = new Date(dateString);
  const now = new Date();
  const diffMs = now - date;
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

  const formatted = date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });

  if (diffHours < 24) {
    return `${formatted} · ${diffHours}h ago`;
  } else if (diffDays < 7) {
    return `${formatted} · ${diffDays}d ago`;
  }
  return formatted;
}

// Format expiry with urgency
function formatExpiry(expiresAt, isVoted) {
  if (!expiresAt || isVoted) return null;
  const date = new Date(expiresAt);
  const now = new Date();
  const diffMs = date - now;
  const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));

  if (diffDays < 0) return null; // Expired, shown in status
  if (diffDays <= 3) {
    return { text: `in ${diffDays}d`, urgent: true };
  }
  return {
    text: date.toLocaleDateString("en-US", { month: "short", day: "numeric" }),
    urgent: false,
  };
}

// Extract numeric ID from GID for admin links
function numericId(gid) {
  if (!gid) return null;
  const match = gid.match(/\/(\d+)$/);
  return match ? match[1] : null;
}

// Build URL with updated params
function buildUrl(baseParams, updates) {
  const params = new URLSearchParams();
  const merged = { ...baseParams, ...updates };

  // Only include non-empty values
  for (const [key, value] of Object.entries(merged)) {
    if (value && value !== "all" && value !== "newest" && key !== "page") {
      params.set(key, value);
    }
  }
  // Always include page if > 1
  if (merged.page && merged.page > 1) {
    params.set("page", merged.page);
  }

  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

// Date range options
const DATE_RANGE_OPTIONS = [
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "90", label: "Last 90 days" },
  { value: "all", label: "All time" },
];

// Status options
const STATUS_OPTIONS = [
  { value: "waiting", label: "Waiting for votes" },
  { value: "partly", label: "Partly voted" },
  { value: "voted", label: "Voted" },
  { value: "expired", label: "Expired" },
];

// Order options
const ORDER_OPTIONS = [
  { value: "yes", label: "Has order" },
  { value: "no", label: "No order" },
];

// Shopper type options
const SHOPPER_OPTIONS = [
  { value: "customer", label: "Logged-in" },
  { value: "guest", label: "Guest" },
];

// Where the share started
const SOURCE_OPTIONS = [
  { value: "drawer", label: "From the board" },
  { value: "list", label: "From a wishlist list" },
];

// Pieces options
const PIECES_OPTIONS = [
  { value: "1-2", label: "1–2 pieces" },
  { value: "3-5", label: "3–5 pieces" },
  { value: "6+", label: "6+ pieces" },
];

// Voter count options
const VOTER_COUNT_OPTIONS = [
  { value: "1", label: "1 voter" },
  { value: "2-3", label: "2–3 voters" },
  { value: "4-5", label: "4–5 voters" },
];

// Hide prices options
const HIDE_PRICES_OPTIONS = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
];

// Build reason options from per-verdict chips
function buildReasonOptions(reasonChips) {
  const options = [];
  // PASS chips = "Not For Us"
  const passChips = reasonChips?.pass || [];
  const maybeChips = reasonChips?.maybe || [];
  if (passChips.length > 0) {
    options.push({ group: "Not For Us", items: passChips.map(c => ({
      value: c.code,
      label: c.active ? c.label : `${c.label} (retired)`,
    })) });
  }
  if (maybeChips.length > 0) {
    options.push({ group: "Maybe", items: maybeChips.map(c => ({
      value: c.code,
      label: c.active ? c.label : `${c.label} (retired)`,
    })) });
  }
  options.push({ group: null, items: [{ value: "other", label: "Other" }] });
  return options;
}

/* eslint-disable react/prop-types */
// Status badge component
function StatusBadge({ status, tone }) {
  return (
    <span className="pvb-brd-badge" data-tone={tone || "neutral"}>
      {status}
    </span>
  );
}

// Voter faces: now uses shared component
import { VoterFaces } from "../components/VoterFaces.jsx";
/* eslint-enable react/prop-types */

export default function BoardsPage() {
  const { boards, total, page, pageCount, counts, params, loaderMs, reasonChips } = useLoaderData();
  const navigate = useNavigate();
  const navigation = useNavigation();
  const reasonOptions = buildReasonOptions(reasonChips);

  const handleSearch = (e) => {
    e.preventDefault();
    clearTimeout(searchTimer.current);
    const form = e.target;
    const q = form.q.value.trim();
    navigate(buildUrl(params, { q, page: 1 }));
  };

  // Filter as you type (300 ms after the last key); Enter still searches at once
  const searchTimer = useRef(null);
  const searchInput = useRef(null);
  useEffect(() => () => clearTimeout(searchTimer.current), []);
  const handleSearchInput = (e) => {
    const q = e.target.value.trim();
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      if (q !== (params.q || "")) navigate(buildUrl(params, { q, page: 1 }), { replace: true });
    }, SEARCH_DEBOUNCE_MS);
  };

  const handleClearSearch = () => {
    clearTimeout(searchTimer.current);
    if (searchInput.current) searchInput.current.value = "";
    navigate(buildUrl(params, { q: "", page: 1 }));
  };

  const handleViewChange = (view) => {
    navigate(buildUrl({ view }, { page: 1 }));
  };

  const handleSortChange = (sort) => {
    navigate(buildUrl(params, { sort, page: 1 }));
  };

  const handlePageChange = (newPage) => {
    navigate(buildUrl(params, { page: newPage }));
  };

  const handleRowClick = (boardId) => {
    // Preserve current filters in the URL for back navigation
    const currentUrl = buildUrl(params, {});
    navigate(`/app/boards/${boardId}${currentUrl ? `?back=${encodeURIComponent(currentUrl)}` : ""}`);
  };

  // Filter handlers
  const handleFilterChange = (key, value) => {
    navigate(buildUrl(params, { [key]: value || undefined, page: 1 }));
  };

  // Active filters for display
  const activeFilters = [];
  if (params.dateRange && params.dateRange !== "all") {
    const label = DATE_RANGE_OPTIONS.find((o) => o.value === params.dateRange)?.label || params.dateRange;
    activeFilters.push({
      key: "dateRange",
      label,
      clear: () => navigate(buildUrl(params, { dateRange: undefined, page: 1 })),
    });
  } else if (params.from || params.to) {
    activeFilters.push({
      key: "date",
      label: params.from && params.to ? `${params.from} – ${params.to}` : params.from || params.to,
      clear: () => navigate(buildUrl(params, { from: undefined, to: undefined, page: 1 })),
    });
  }
  if (params.status) {
    const label = STATUS_OPTIONS.find((o) => o.value === params.status)?.label || params.status;
    activeFilters.push({
      key: "status",
      label: `Status: ${label}`,
      clear: () => navigate(buildUrl(params, { status: undefined, page: 1 })),
    });
  }
  if (params.hasOrder) {
    activeFilters.push({
      key: "order",
      label: params.hasOrder === "yes" ? "Has order" : "No order",
      clear: () => navigate(buildUrl(params, { hasOrder: undefined, page: 1 })),
    });
  }
  if (params.shopperType) {
    activeFilters.push({
      key: "type",
      label: params.shopperType === "customer" ? "Logged-in" : "Guest",
      clear: () => navigate(buildUrl(params, { shopperType: undefined, page: 1 })),
    });
  }
  if (params.source) {
    const label = SOURCE_OPTIONS.find((o) => o.value === params.source)?.label || params.source;
    activeFilters.push({
      key: "source",
      label: label,
      clear: () => navigate(buildUrl(params, { source: undefined, page: 1 })),
    });
  }
  if (params.pieces) {
    const label = PIECES_OPTIONS.find((o) => o.value === params.pieces)?.label || params.pieces;
    activeFilters.push({
      key: "pieces",
      label,
      clear: () => navigate(buildUrl(params, { pieces: undefined, page: 1 })),
    });
  }
  if (params.voterCount) {
    const label = VOTER_COUNT_OPTIONS.find((o) => o.value === params.voterCount)?.label || params.voterCount;
    activeFilters.push({
      key: "voters",
      label,
      clear: () => navigate(buildUrl(params, { voterCount: undefined, page: 1 })),
    });
  }
  if (params.hidePrices) {
    activeFilters.push({
      key: "hidePrices",
      label: `Prices hidden: ${params.hidePrices}`,
      clear: () => navigate(buildUrl(params, { hidePrices: undefined, page: 1 })),
    });
  }
  if (params.reason) {
    activeFilters.push({
      key: "reason",
      label: `Reason: ${params.reason}`,
      clear: () => navigate(buildUrl(params, { reason: undefined, page: 1 })),
    });
  }
  if (params.productId) {
    activeFilters.push({
      key: "product",
      label: "Product filter active",
      clear: () => navigate(buildUrl(params, { productId: undefined, page: 1 })),
    });
  }

  const clearAllFilters = () => {
    navigate(buildUrl({ view: params.view, q: params.q, sort: params.sort }, {}));
  };

  // Pagination info
  const startItem = (page - 1) * 25 + 1;
  const endItem = Math.min(page * 25, total);

  return (
    <s-page heading="Second Opinions">
      <s-button slot="secondary-actions" variant="plain">
        <Link to="/app/analytics" style={{ textDecoration: "none", color: "inherit" }}>
          Analytics
        </Link>
      </s-button>

      <style>{`
        .pvb-brd-card { background: var(--pvb-glass-regular-bg); -webkit-backdrop-filter: var(--pvb-glass-regular-blur); backdrop-filter: var(--pvb-glass-regular-blur); border: 1px solid var(--pvb-glass-regular-border); box-shadow: var(--pvb-shadow-card), 0 0 0 1px var(--pvb-hairline); border-radius: var(--pvb-radius); }
        .pvb-brd-page { font-family: var(--pvb-font-body); color: var(--pvb-text); }
        .pvb-summary-strip { display: grid; grid-template-columns: repeat(6, 1fr); gap: var(--pvb-space-3); margin-bottom: var(--pvb-space-2); }
        .pvb-brd-tile { padding: 12px 16px; display: flex; flex-direction: column; gap: 2px; text-align: left; min-width: 0; }
        .pvb-brd-tile-label { font-size: var(--pvb-fs-caption); line-height: var(--pvb-lh-caption); color: var(--pvb-text-2); }
        .pvb-brd-tile-value { font-family: var(--pvb-font-heading); font-size: var(--pvb-fs-h3); line-height: var(--pvb-lh-h3); font-weight: var(--pvb-fw-kpi); color: var(--pvb-text); font-variant-numeric: tabular-nums; }
        .pvb-brd-tile-value[data-tone="voted"] { color: var(--pvb-love-on-tint); }
        .pvb-brd-tile-value[data-tone="order"] { color: var(--pvb-accent); }
        .pvb-brd-tile-value[data-tone="expired"] { color: var(--pvb-text-2); }
        .pvb-brd-tile-range { font-size: var(--pvb-fs-caption); line-height: var(--pvb-lh-caption); color: var(--pvb-text-muted); }
        .pvb-data-age { display: flex; justify-content: flex-end; align-items: center; gap: var(--pvb-space-2); font-size: var(--pvb-fs-caption); line-height: var(--pvb-lh-caption); color: var(--pvb-text-muted); margin-bottom: var(--pvb-space-4); }
        .pvb-board-name { font-size: var(--pvb-fs-caption); line-height: var(--pvb-lh-caption); color: var(--pvb-text-muted); margin-top: 2px; }
        .pvb-tabs { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: var(--pvb-space-4); }
        .pvb-tab { min-height: 32px; padding: 6px 12px; font-family: var(--pvb-font-body); font-size: var(--pvb-fs-label); line-height: var(--pvb-lh-label); font-weight: var(--pvb-fw-label); color: var(--pvb-text-2); cursor: pointer; white-space: nowrap; border-radius: var(--pvb-radius-pill); background: var(--pvb-glass-regular-bg); -webkit-backdrop-filter: var(--pvb-glass-regular-blur); backdrop-filter: var(--pvb-glass-regular-blur); border: 1px solid var(--pvb-glass-regular-border); transition: color var(--pvb-dur-state) var(--pvb-ease-state), background-color var(--pvb-dur-state) var(--pvb-ease-state); }
        .pvb-tab:hover { color: var(--pvb-text); background-image: linear-gradient(var(--pvb-ghost-hover), var(--pvb-ghost-hover)); }
        .pvb-tab:focus-visible { outline: none; box-shadow: var(--pvb-focus); }
        .pvb-tab[data-active="true"] { background: var(--pvb-accent); background-image: none; color: var(--pvb-on-accent); border-color: transparent; box-shadow: var(--pvb-shadow-subtle); }
        .pvb-brd-controls { padding: 12px; display: flex; flex-direction: column; gap: 10px; margin-bottom: var(--pvb-space-3); }
        .pvb-controls-row1 { display: flex; gap: var(--pvb-space-3); align-items: center; flex-wrap: wrap; }
        .pvb-search { flex: 1; min-width: 200px; position: relative; margin: 0; }
        .pvb-search::before { content: ""; position: absolute; left: 12px; top: 50%; width: 16px; height: 16px; margin-top: -8px; background-color: var(--pvb-text-muted); pointer-events: none; -webkit-mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16'%3E%3Cpath d='M11.5 11.5L15 15M7 13A6 6 0 107 1a6 6 0 000 12z' stroke='black' stroke-width='1.5' fill='none'/%3E%3C/svg%3E") center / contain no-repeat; mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16'%3E%3Cpath d='M11.5 11.5L15 15M7 13A6 6 0 107 1a6 6 0 000 12z' stroke='black' stroke-width='1.5' fill='none'/%3E%3C/svg%3E") center / contain no-repeat; }
        .pvb-search-input { width: 100%; box-sizing: border-box; height: 36px; padding: 8px 12px 8px 36px; font-family: var(--pvb-font-body); font-size: var(--pvb-fs-body-sm); line-height: var(--pvb-lh-body-sm); color: var(--pvb-text); background: var(--pvb-input-bg); border: 1px solid var(--pvb-divider); border-radius: var(--pvb-radius-sm); }
        .pvb-search-input::placeholder { color: var(--pvb-text-muted); }
        .pvb-search-input:focus { outline: none; border-color: var(--pvb-accent); box-shadow: var(--pvb-focus); }
        .pvb-controls-row2 { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
        .pvb-sort-wrapper { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
        .pvb-sort-label { font-size: var(--pvb-fs-caption); line-height: var(--pvb-lh-caption); color: var(--pvb-text-2); }
        .pvb-sort-select, .pvb-filter-select { appearance: none; -webkit-appearance: none; color-scheme: light dark; box-sizing: border-box; font-family: var(--pvb-font-body); color: var(--pvb-text); background-color: var(--pvb-input-bg); border: 1px solid var(--pvb-divider); border-radius: var(--pvb-radius-pill); cursor: pointer; background-image: linear-gradient(45deg, transparent 50%, var(--pvb-text-muted) 50%), linear-gradient(135deg, var(--pvb-text-muted) 50%, transparent 50%); background-position: calc(100% - 15px) 50%, calc(100% - 10px) 50%; background-size: 5px 5px, 5px 5px; background-repeat: no-repeat; transition: border-color var(--pvb-dur-state) var(--pvb-ease-state); }
        .pvb-sort-select:hover, .pvb-filter-select:hover { border-color: var(--pvb-text-muted); }
        .pvb-sort-select:focus-visible, .pvb-filter-select:focus-visible { outline: none; box-shadow: var(--pvb-focus); border-color: var(--pvb-accent); }
        .pvb-sort-select { height: 36px; min-width: 140px; padding: 4px 28px 4px 12px; font-size: var(--pvb-fs-body-sm); line-height: var(--pvb-lh-body-sm); }
        .pvb-filter-select { height: 32px; min-width: 90px; padding: 4px 28px 4px 12px; font-size: var(--pvb-fs-caption); line-height: var(--pvb-lh-caption); }
        .pvb-filter-select[data-active="true"] { border-color: var(--pvb-accent); color: var(--pvb-accent); }
        .pvb-filters { display: flex; gap: var(--pvb-space-2); flex-wrap: wrap; align-items: center; margin-bottom: var(--pvb-space-3); }
        .pvb-filter-pill { display: inline-flex; align-items: center; gap: 4px; padding: 4px 10px; border: none; border-radius: var(--pvb-radius-pill); font-size: var(--pvb-fs-caption); line-height: var(--pvb-lh-caption); color: var(--pvb-on-accent-tint); background: var(--pvb-accent-tint); }
        .pvb-filter-clear { min-width: 24px; min-height: 24px; background: none; border: none; border-radius: var(--pvb-radius-pill); cursor: pointer; font-size: 14px; color: var(--pvb-on-accent-tint); padding: 0 2px; transition: color var(--pvb-dur-state) var(--pvb-ease-state); }
        .pvb-filter-clear:hover { color: var(--pvb-accent); }
        .pvb-filter-clear:focus-visible, .pvb-clear-all:focus-visible { outline: none; box-shadow: var(--pvb-focus); }
        .pvb-clear-all { font-family: var(--pvb-font-body); font-size: var(--pvb-fs-label); line-height: var(--pvb-lh-label); font-weight: var(--pvb-fw-label); color: var(--pvb-accent); cursor: pointer; background: none; border: none; border-radius: 4px; padding: 2px 4px; }
        .pvb-clear-all:hover { color: var(--pvb-accent-hover); text-decoration: underline; }
        .pvb-clear-all:active { color: var(--pvb-accent-pressed); }
        .pvb-brd-scroll { overflow-x: auto; border-radius: var(--pvb-radius); }
        .pvb-brd-tablecard { overflow: hidden; }
        .pvb-table { width: 100%; border-collapse: collapse; font-family: var(--pvb-font-body); font-size: var(--pvb-fs-body-sm); line-height: var(--pvb-lh-body-sm); font-variant-numeric: tabular-nums; }
        .pvb-table thead { background: var(--pvb-glass-subtle-bg); }
        .pvb-table th { text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--pvb-divider); color: var(--pvb-text-2); font-size: var(--pvb-fs-label); line-height: var(--pvb-lh-label); font-weight: var(--pvb-fw-label); }
        .pvb-table td { padding: 12px; border-bottom: 1px solid var(--pvb-divider); color: var(--pvb-text); vertical-align: middle; height: 56px; box-sizing: border-box; }
        .pvb-table th:first-child, .pvb-table td:first-child, .pvb-table th:last-child, .pvb-table td:last-child { padding-left: 16px; padding-right: 16px; }
        .pvb-table tbody tr:last-child td { border-bottom: none; }
        .pvb-table tbody tr { transition: background-color var(--pvb-dur-state) var(--pvb-ease-state); }
        .pvb-table tbody tr:hover { background: var(--pvb-ghost-hover); cursor: pointer; }
        .pvb-table th.pvb-col-end, .pvb-table td.pvb-col-end { text-align: right; }
        .pvb-table a { color: var(--pvb-text); text-decoration: none; border-radius: 4px; }
        .pvb-table a:hover { color: var(--pvb-accent); text-decoration: underline; }
        .pvb-table a:focus-visible { outline: none; box-shadow: var(--pvb-focus); }
        .pvb-table a.pvb-order-link { color: var(--pvb-accent); font-weight: 700; }
        .pvb-date-link { font-weight: 700; }
        .pvb-order-sub { color: var(--pvb-text-muted); font-size: var(--pvb-fs-caption); line-height: var(--pvb-lh-caption); font-weight: 400; }
        .pvb-pieces-cell { display: flex; align-items: center; gap: var(--pvb-space-2); }
        .pvb-thumbnails { display: flex; gap: 4px; }
        .pvb-thumb { width: 28px; height: 28px; border-radius: var(--pvb-radius-sm); object-fit: cover; border: 1px solid var(--pvb-divider); }
        .pvb-thumb-more { width: 28px; height: 28px; border-radius: var(--pvb-radius-sm); background: var(--pvb-surface-low); display: flex; align-items: center; justify-content: center; font-size: 11px; color: var(--pvb-text-muted); }
        .pvb-votes { display: flex; flex-direction: column; gap: 2px; }
        .pvb-votes-loved { color: var(--pvb-love); font-weight: 700; }
        .pvb-votes-other { color: var(--pvb-text-muted); font-size: var(--pvb-fs-caption); line-height: var(--pvb-lh-caption); }
        .pvb-votes-none { color: var(--pvb-text-muted); }
        .pvb-expiry-urgent { color: var(--pvb-maybe); font-weight: 700; }
        .pvb-expiry { color: var(--pvb-text-muted); font-size: var(--pvb-fs-caption); line-height: var(--pvb-lh-caption); }
        .pvb-guest { color: var(--pvb-text-muted); font-style: italic; }
        .pvb-voters { display: flex; align-items: center; gap: var(--pvb-space-2); }
        .pvb-voter-faces { display: flex; }
        .pvb-voter-face { width: 24px; height: 24px; border-radius: 50%; border: 2px solid var(--pvb-surface-high); margin-left: -6px; overflow: hidden; box-sizing: border-box; }
        .pvb-voter-face:first-child { margin-left: 0; }
        .pvb-voter-face[data-done="true"] { box-shadow: 0 0 0 2px var(--pvb-love); }
        .pvb-voter-face[data-done="false"] { opacity: 0.5; }
        .pvb-voter-summary { font-size: var(--pvb-fs-caption); line-height: var(--pvb-lh-caption); color: var(--pvb-text-muted); white-space: nowrap; }
        .pvb-brd-badge { display: inline-block; padding: 2px 10px; border-radius: var(--pvb-radius-pill); font-size: var(--pvb-fs-caption); line-height: var(--pvb-lh-caption); background: var(--pvb-surface-low); color: var(--pvb-text-2); }
        .pvb-brd-badge[data-tone="success"] { background: var(--pvb-love-tint); color: var(--pvb-love-on-tint); }
        .pvb-brd-badge[data-tone="attention"] { background: var(--pvb-maybe-tint); color: var(--pvb-maybe-on-tint); }
        .pvb-brd-badge[data-tone="info"] { background: var(--pvb-info-tint); color: var(--pvb-text); }
        .pvb-badge-prices-hidden { display: inline-block; margin-left: 6px; padding: 2px 8px; border-radius: var(--pvb-radius-pill); font-size: var(--pvb-fs-caption); line-height: var(--pvb-lh-caption); background: var(--pvb-surface-low); color: var(--pvb-text-2); }
        .pvb-pagination { display: flex; justify-content: space-between; align-items: center; gap: var(--pvb-space-3); padding: 12px 16px; border-top: 1px solid var(--pvb-divider); }
        .pvb-pagination-info { font-size: var(--pvb-fs-caption); line-height: var(--pvb-lh-caption); color: var(--pvb-text-muted); }
        .pvb-pagination-btns { display: flex; gap: var(--pvb-space-2); }
        .pvb-empty { text-align: center; padding: 32px 16px; color: var(--pvb-text-2); background: var(--pvb-glass-subtle-bg); -webkit-backdrop-filter: var(--pvb-glass-subtle-blur); backdrop-filter: var(--pvb-glass-subtle-blur); border: 1px dashed var(--pvb-text-muted); border-radius: var(--pvb-radius-lg); }
        .pvb-empty-title { font-size: var(--pvb-fs-body-md); line-height: var(--pvb-lh-body-md); color: var(--pvb-text-2); margin-bottom: var(--pvb-space-2); }
        @media (max-width: 900px) {
          .pvb-summary-strip { grid-template-columns: repeat(3, 1fr); }
        }
        @media (max-width: 600px) {
          .pvb-summary-strip { grid-template-columns: repeat(2, 1fr); }
          .pvb-tab { padding: 10px 14px; }
          .pvb-filter-clear { min-width: 44px; min-height: 44px; }
          .pvb-table { min-width: 760px; }
          .pvb-table th, .pvb-table td { padding: 10px 12px; }
          .pvb-pagination { flex-direction: column; align-items: stretch; }
          .pvb-pagination-btns { justify-content: space-between; }
        }
      `}</style>

      {/* Avatar sprite (hidden) */}
      <div dangerouslySetInnerHTML={{ __html: AVATAR_SPRITE }} />

      {/* Summary strip - 5 cards */}
      <div className="pvb-summary-strip">
        <div className="pvb-brd-card pvb-brd-tile">
          <div className="pvb-brd-tile-label">Shared</div>
          <div className="pvb-brd-tile-value">{counts.shared}</div>
          <div className="pvb-brd-tile-range">{params.dateRange ? DATE_RANGE_OPTIONS.find(o => o.value === params.dateRange)?.label : "All time"}</div>
        </div>
        <div className="pvb-brd-card pvb-brd-tile">
          <div className="pvb-brd-tile-label">Waiting</div>
          <div className="pvb-brd-tile-value">{counts.waiting}</div>
        </div>
        <div className="pvb-brd-card pvb-brd-tile">
          <div className="pvb-brd-tile-label">Partly voted</div>
          <div className="pvb-brd-tile-value">{counts.partlyVoted}</div>
        </div>
        <div className="pvb-brd-card pvb-brd-tile">
          <div className="pvb-brd-tile-label">Voted</div>
          <div className="pvb-brd-tile-value" data-tone="voted">{counts.voted}</div>
        </div>
        <div className="pvb-brd-card pvb-brd-tile">
          <div className="pvb-brd-tile-label">Expired</div>
          <div className="pvb-brd-tile-value" data-tone="expired">{counts.expired}</div>
        </div>
        <div className="pvb-brd-card pvb-brd-tile">
          <div className="pvb-brd-tile-label">With an order</div>
          <div className="pvb-brd-tile-value" data-tone="order">{counts.ordered}</div>
          <div className="pvb-brd-tile-range">{counts.ordersOk ? `${counts.conversionPct}% of shared` : "Orders unavailable"}</div>
        </div>
      </div>

      {/* Data age + Refresh (board data is cached for 10 minutes) */}
      <div className="pvb-data-age">
        <span>{formatAge(counts.updatedAt)}</span>
        <Form method="post">
          <input type="hidden" name="intent" value="refresh" />
          <s-button type="submit" variant="plain" disabled={navigation.state !== "idle" || undefined}>
            {navigation.state !== "idle" ? "Refreshing…" : "Refresh"}
          </s-button>
        </Form>
      </div>

      {/* Saved view tabs */}
      <div className="pvb-tabs">
        {Object.entries(SAVED_VIEWS).map(([key, { label }]) => (
          <button
            key={key}
            className="pvb-tab"
            data-active={params.view === key}
            onClick={() => handleViewChange(key)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="pvb-brd-card pvb-brd-controls">
      {/* Row 1: Search + Sort */}
      <div className="pvb-controls-row1">
        <form onSubmit={handleSearch} className="pvb-search">
          <input
            type="text"
            name="q"
            className="pvb-search-input"
            placeholder="Search board, voter, shopper, order #, product…"
            defaultValue={params.q}
            onChange={handleSearchInput}
            ref={searchInput}
          />
        </form>
        <div className="pvb-sort-wrapper">
          <span className="pvb-sort-label">Sort:</span>
          <select
            className="pvb-sort-select"
            value={params.sort}
            onChange={(e) => handleSortChange(e.target.value)}
            aria-label="Sort boards"
          >
            {Object.entries(SORT_OPTIONS).map(([key, { label }]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Row 2: Filter selects */}
      <div className="pvb-controls-row2">
        <select
          className="pvb-filter-select"
          data-active={params.dateRange ? "true" : undefined}
          value={params.dateRange || ""}
          onChange={(e) => handleFilterChange("dateRange", e.target.value)}
        >
          <option value="">Date range</option>
          {DATE_RANGE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>

        <select
          className="pvb-filter-select"
          data-active={params.status ? "true" : undefined}
          value={params.status || ""}
          onChange={(e) => handleFilterChange("status", e.target.value)}
        >
          <option value="">Status</option>
          {STATUS_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>

        <select
          className="pvb-filter-select"
          data-active={params.hasOrder ? "true" : undefined}
          value={params.hasOrder || ""}
          onChange={(e) => handleFilterChange("hasOrder", e.target.value)}
        >
          <option value="">Order</option>
          {ORDER_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>

        <select
          className="pvb-filter-select"
          data-active={params.shopperType ? "true" : undefined}
          value={params.shopperType || ""}
          onChange={(e) => handleFilterChange("shopperType", e.target.value)}
        >
          <option value="">Shopper</option>
          {SHOPPER_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>

        <select
          className="pvb-filter-select"
          data-active={params.source ? "true" : undefined}
          value={params.source || ""}
          onChange={(e) => handleFilterChange("source", e.target.value)}
        >
          <option value="">Started from</option>
          {SOURCE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>

        <select
          className="pvb-filter-select"
          data-active={params.pieces ? "true" : undefined}
          value={params.pieces || ""}
          onChange={(e) => handleFilterChange("pieces", e.target.value)}
        >
          <option value="">Pieces</option>
          {PIECES_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>

        <select
          className="pvb-filter-select"
          data-active={params.voterCount ? "true" : undefined}
          value={params.voterCount || ""}
          onChange={(e) => handleFilterChange("voterCount", e.target.value)}
        >
          <option value="">Voters</option>
          {VOTER_COUNT_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>

        <select
          className="pvb-filter-select"
          data-active={params.hidePrices ? "true" : undefined}
          value={params.hidePrices || ""}
          onChange={(e) => handleFilterChange("hidePrices", e.target.value)}
        >
          <option value="">Prices hidden</option>
          {HIDE_PRICES_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>{opt.label}</option>
          ))}
        </select>

        {/* Reason filter with optgroups */}
        <select
          className="pvb-filter-select"
          data-active={params.reason ? "true" : undefined}
          value={params.reason || ""}
          onChange={(e) => handleFilterChange("reason", e.target.value)}
        >
          <option value="">Reason</option>
          {reasonOptions.map((group, gi) =>
            group.group ? (
              <optgroup key={gi} label={group.group}>
                {group.items.map((item) => (
                  <option key={item.value} value={item.value}>{item.label}</option>
                ))}
              </optgroup>
            ) : (
              group.items.map((item) => (
                <option key={item.value} value={item.value}>{item.label}</option>
              ))
            )
          )}
        </select>
      </div>
      </div>

      {/* Active filter pills */}
      {(activeFilters.length > 0 || params.q) && (
        <div className="pvb-filters">
          {params.q && (
            <span className="pvb-filter-pill">
              Search: {params.q}
              <button className="pvb-filter-clear" onClick={handleClearSearch}>
                ✕
              </button>
            </span>
          )}
          {activeFilters.map((f) => (
            <span key={f.key} className="pvb-filter-pill">
              {f.label}
              <button className="pvb-filter-clear" onClick={f.clear}>
                ✕
              </button>
            </span>
          ))}
          {(activeFilters.length > 0 || params.q) && (
            <button className="pvb-clear-all" onClick={clearAllFilters}>
              Clear all
            </button>
          )}
        </div>
      )}

      {/* Boards table */}
      {boards.length === 0 ? (
        <s-card>
          <div className="pvb-empty">
            <div className="pvb-empty-title">No boards match these filters</div>
            {(activeFilters.length > 0 || params.q || params.view !== "all") && (
              <s-button variant="plain" onClick={clearAllFilters}>
                Clear filters
              </s-button>
            )}
          </div>
        </s-card>
      ) : (
        <s-card>
          <div className="pvb-brd-tablecard">
          <div className="pvb-brd-scroll">
          <table className="pvb-table">
            <thead>
              <tr>
                <th>Board</th>
                <th>Shopper</th>
                <th>Voters</th>
                <th>Pieces</th>
                <th>Votes</th>
                <th>Status</th>
                <th>Order</th>
                <th className="pvb-col-end">Expires</th>
              </tr>
            </thead>
            <tbody>
              {boards.map((b) => {
                const expiry = formatExpiry(b.expiresAt, b.status === "Voted" || b.status === "Ordered");
                const detailUrl = `/app/boards/${b.id}${buildUrl(params, {}) ? `?back=${encodeURIComponent(buildUrl(params, {}))}` : ""}`;
                return (
                  <tr key={b.id} onClick={() => handleRowClick(b.id)}>
                    <td>
                      <Link to={detailUrl} className="pvb-date-link" onClick={(e) => e.stopPropagation()}>
                        {formatDate(b.sharedAt)}
                      </Link>
                      <div className="pvb-board-name">
                        {b.name || "My Board"}
                        {b.source === "list" && <span className="pvb-badge-prices-hidden">From a list</span>}
                      </div>
                    </td>
                    <td>
                      {b.shopperCustomerId ? (
                        <a
                          href={`shopify:admin/customers/${numericId(b.shopperCustomerId)}`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {b.shopperName}
                        </a>
                      ) : (
                        <span className="pvb-guest">{b.shopperName}</span>
                      )}
                    </td>
                    <td>
                      <VoterFaces voters={b.voters} summary={b.voterSummary} />
                    </td>
                    <td>
                      <div className="pvb-pieces-cell">
                        {b.thumbnails.length > 0 && (
                          <div className="pvb-thumbnails">
                            {b.thumbnails.map((url, i) => (
                              <img key={i} src={url} alt="" className="pvb-thumb" />
                            ))}
                            {b.pieceCount > 3 && (
                              <span className="pvb-thumb-more">+{b.pieceCount - 3}</span>
                            )}
                          </div>
                        )}
                        {b.thumbnails.length === 0 && <span>{b.pieceCount}</span>}
                      </div>
                    </td>
                    <td>
                      {b.loveCount + b.maybeCount + b.passCount > 0 ? (
                        <div className="pvb-votes">
                          {b.loveCount > 0 && (
                            <span className="pvb-votes-loved">{b.loveCount} loved</span>
                          )}
                          {(b.maybeCount > 0 || b.passCount > 0) && (
                            <span className="pvb-votes-other">
                              {[
                                b.maybeCount > 0 ? `${b.maybeCount} maybe` : null,
                                b.passCount > 0 ? `${b.passCount} no` : null,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="pvb-votes-none">No votes yet</span>
                      )}
                    </td>
                    <td>
                      <StatusBadge status={b.status} tone={b.statusTone} />
                      {b.hidePrices && (
                        <span className="pvb-badge-prices-hidden">Prices hidden</span>
                      )}
                    </td>
                    <td>
                      {b.order ? (
                        <a
                          className="pvb-order-link"
                          href={`shopify:admin/orders/${numericId(b.order.orderId)}`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {b.order.orderName}
                          {b.orders.length > 1 && (
                            <span className="pvb-order-sub"> +{b.orders.length - 1} more</span>
                          )}
                          <br />
                          <span className="pvb-order-sub">
                            {formatCurrency(b.revenueCents, b.order.currencyCode)}
                          </span>
                        </a>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="pvb-col-end">
                      {expiry ? (
                        <span className={expiry.urgent ? "pvb-expiry-urgent" : "pvb-expiry"}>
                          {expiry.text}
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>

          {/* Pagination */}
          <div className="pvb-pagination">
            <div className="pvb-pagination-info">
              Showing {startItem}–{endItem} of {total} boards
              {loaderMs > 0 ? <span style={{ marginLeft: 8 }}>({loaderMs}ms)</span> : null}
            </div>
            <div className="pvb-pagination-btns">
              <s-button
                variant="secondary"
                disabled={page <= 1 || undefined}
                onClick={() => handlePageChange(page - 1)}
              >
                Previous
              </s-button>
              <s-button
                variant="secondary"
                disabled={page >= pageCount || undefined}
                onClick={() => handlePageChange(page + 1)}
              >
                Next
              </s-button>
            </div>
          </div>
          </div>
        </s-card>
      )}

      {/* Footer note */}
      <s-text tone="subdued" variant="bodySm">
        Names and images come from Shopify when this page loads. The app stores only Shopify IDs.
      </s-text>
    </s-page>
  );
}

export const headers = (headersArgs) => {
  return boundary.headers(headersArgs);
};
