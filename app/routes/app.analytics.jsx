import { useState, useEffect } from "react";
import { Link, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { getSettings } from "../models/settings.server.js";
import {
  getDashboardData,
  parseRange,
  fetchProductTitles,
} from "../services/dashboard.server.js";
import { getReasonLabel } from "../models/reasons.shared.js";

export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;

  const url = new URL(request.url);
  const days = parseRange(url.searchParams.get("days"));

  const [dashboard, settings] = await Promise.all([
    getDashboardData(shop, days),
    getSettings(shop),
  ]);

  // Fetch product titles for top products and feedback
  const productIds = [
    ...dashboard.topProducts.map((p) => p.productId),
    ...dashboard.productFeedback.map((p) => p.productId),
  ];
  const uniqueIds = [...new Set(productIds)];
  const { map: titleMap, ok: titlesOk } = await fetchProductTitles(admin, uniqueIds);

  for (const p of dashboard.topProducts) {
    const title = titleMap.get(p.productId);
    p.title = title || (titlesOk ? "Removed product" : "Product");
  }
  for (const p of dashboard.productFeedback) {
    const title = titleMap.get(p.productId);
    p.title = title || (titlesOk ? "Removed product" : "Product");
  }

  return {
    dashboard,
    reasonChips: settings.reasonChips,
  };
};

// Format currency from cents
function formatCurrency(cents, currencyCode = "USD") {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currencyCode,
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(cents / 100);
}

// Format date for display
function formatDate(date) {
  return new Date(date).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

// Calculate percentage change
function calcChange(current, previous) {
  // null: the prior period is outside the order window
  if (previous === 0 || previous === null || previous === undefined) return null;
  return Math.round(((current - previous) / previous) * 100);
}

/* eslint-disable react/prop-types */
// Revenue chart SVG component
function RevenueChart({ data, days }) {
  if (!data.length) return null;

  const maxCents = Math.max(...data.map((d) => d.cents));
  if (maxCents === 0) return null;

  const width = 400;
  const height = 100;
  const padding = 20;

  const points = data.map((d, i) => {
    const x = padding + (i / (data.length - 1 || 1)) * (width - 2 * padding);
    const y = height - padding - (d.cents / maxCents) * (height - 2 * padding);
    return { x, y, date: d.date };
  });

  const linePath = points.map((p, i) => (i === 0 ? `M${p.x},${p.y}` : `L${p.x},${p.y}`)).join(" ");
  const fillPath =
    linePath +
    ` L${points[points.length - 1].x},${height - padding} L${points[0].x},${height - padding} Z`;

  const minGap = (width - 2 * padding) * 0.15;
  const candidateIndices = [0];
  if (data.length > 2) {
    const steps = Math.min(3, data.length - 2);
    for (let s = 1; s <= steps; s++) {
      candidateIndices.push(Math.round((s / (steps + 1)) * (data.length - 1)));
    }
  }
  candidateIndices.push(data.length - 1);

  const labelIndices = [];
  let lastX = -Infinity;
  for (const idx of [...new Set(candidateIndices)]) {
    const x = points[idx].x;
    if (x - lastX >= minGap || labelIndices.length === 0) {
      labelIndices.push(idx);
      lastX = x;
    }
  }

  return (
    <svg
      viewBox={`0 0 ${width} ${height + 20}`}
      className="pvb-ana-chart"
      aria-label={`Revenue chart for ${days} days`}
    >
      <path d={fillPath} className="pvb-ana-chart-area" />
      <path d={linePath} className="pvb-ana-chart-line" />
      {labelIndices.map((idx) => (
        <text
          key={idx}
          x={points[idx].x}
          y={height + 12}
          textAnchor="middle"
          className="pvb-ana-chart-label"
        >
          {formatDate(data[idx].date)}
        </text>
      ))}
    </svg>
  );
}

// Funnel bar component
function FunnelBar({ label, count, percent, last }) {
  return (
    <div
      className={`pvb-ana-step${count === null ? " pvb-ana-step-off" : ""}${last ? " pvb-ana-step-last" : ""}`}
    >
      <span className="pvb-ana-step-label">{label}</span>
      <span className="pvb-ana-step-count">{count === null ? "—" : count.toLocaleString()}</span>
      <div className="pvb-ana-step-track">
        <div className="pvb-ana-step-bar" style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

// Stacked bar for product feedback
function FeedbackBar({ love, maybe, pass, total }) {
  const loveWidth = (love / total) * 100;
  const maybeWidth = (maybe / total) * 100;
  const passWidth = (pass / total) * 100;

  return (
    <div className="pvb-ana-fbar">
      <div className="pvb-ana-seg-love" style={{ width: `${loveWidth}%` }} />
      <div className="pvb-ana-seg-maybe" style={{ width: `${maybeWidth}%` }} />
      <div className="pvb-ana-seg-pass" style={{ width: `${passWidth}%` }} />
    </div>
  );
}
/* eslint-enable react/prop-types */

export default function AnalyticsPage() {
  const { dashboard, reasonChips } = useLoaderData();
  const shopify = useAppBridge();

  const currentDays = dashboard.range;

  // Check if Sidekick is available
  const [sidekickEnabled, setSidekickEnabled] = useState(false);
  useEffect(() => {
    shopify.sidekick?.isEnabled().then(setSidekickEnabled).catch(() => {});
  }, [shopify]);

  const handleAskSidekick = async () => {
    try {
      await shopify.sidekick.launch({
        message: `Summarize my partner board results for the last ${currentDays} days and point out products with low partner approval.`,
      });
    } catch (err) {
      if (err?.message?.startsWith("sidekick.launch:")) {
        shopify.toast.show("Sidekick is unavailable right now");
      }
    }
  };

  // Revenue change
  const revenueChange = calcChange(
    dashboard.revenue.valueCents,
    dashboard.revenue.previousValueCents
  );

  // Funnel (uses voter-based counts: Opened = boards with ≥1 voter.openedAt)
  const funnelSteps = [
    { label: "Button seen", count: dashboard.funnel.buttonSeen },
    { label: "Saved to board", count: dashboard.funnel.saved },
    { label: "Shared", count: dashboard.funnel.shared },
    { label: "Opened", count: dashboard.funnel.opened },
    { label: "Voted", count: dashboard.funnel.votingDone },
    { label: "Added to cart", count: dashboard.funnel.addedToCart },
    { label: "Ordered", count: dashboard.funnel.ordered },
  ];
  const funnelMax = Math.max(...funnelSteps.map((s) => s.count), 1);

  const { since } = { since: new Date(Date.now() - currentDays * 24 * 60 * 60 * 1000) };
  const showTrackingNote = dashboard.firstEventDate && new Date(dashboard.firstEventDate) >= since;

  // Handle page action events (for Sidekick button click)
  const handleSidekickClick = () => {
    handleAskSidekick();
  };

  return (
    <s-page heading="Analytics">
      {/* Secondary actions in title bar */}
      {sidekickEnabled && (
        <s-button slot="secondary-actions" onClick={handleSidekickClick}>
          Ask Sidekick
        </s-button>
      )}
      <style>{`
        .pvb-ana-range { display: block; margin-bottom: var(--pvb-space-4); }
        .pvb-ana-card { background: var(--pvb-glass-regular-bg); -webkit-backdrop-filter: var(--pvb-glass-regular-blur); backdrop-filter: var(--pvb-glass-regular-blur); border: 1px solid var(--pvb-glass-regular-border); box-shadow: var(--pvb-shadow-card), 0 0 0 1px var(--pvb-hairline); border-radius: var(--pvb-radius-lg); padding: var(--pvb-space-5); font-family: var(--pvb-font-body); }
        .pvb-ana-card-flush { padding: 0; overflow: hidden; }
        .pvb-ana-mt { margin-top: var(--pvb-space-4); }
        .pvb-ana-help { margin: 0 0 var(--pvb-space-3); font-size: var(--pvb-fs-caption); line-height: 16px; color: var(--pvb-text-muted); }
        .pvb-ana-hero-top { display: flex; flex-direction: column; gap: var(--pvb-space-2); }
        .pvb-ana-hero-main { display: flex; flex-direction: column; gap: 4px; }
        .pvb-ana-hero-notes { display: flex; flex-direction: column; }
        .pvb-ana-value { display: block; font-family: var(--pvb-font-heading); font-size: var(--pvb-fs-kpi); font-weight: var(--pvb-fw-kpi); line-height: var(--pvb-lh-kpi); color: var(--pvb-text); font-variant-numeric: tabular-nums; }
        .pvb-ana-label { font-size: var(--pvb-fs-label); line-height: 18px; font-weight: var(--pvb-fw-label); color: var(--pvb-text); margin-bottom: 4px; }
        .pvb-ana-sub { font-size: var(--pvb-fs-caption); line-height: 16px; color: var(--pvb-text-muted); margin-top: 4px; }
        .pvb-ana-change { font-size: var(--pvb-fs-caption); line-height: 16px; }
        .pvb-ana-up { color: var(--pvb-love); }
        .pvb-ana-down { color: var(--pvb-error); }
        .pvb-ana-chart { display: block; width: 100%; height: auto; margin-top: var(--pvb-space-4); }
        .pvb-ana-chart-line { fill: none; stroke: var(--pvb-accent); stroke-width: 2; stroke-linejoin: round; }
        .pvb-ana-chart-area { fill: var(--pvb-accent); fill-opacity: 0.1; }
        .pvb-ana-chart-label { fill: var(--pvb-text-muted); font-size: 10px; }
        .pvb-ana-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: var(--pvb-space-4); margin: var(--pvb-space-4) 0; }
        .pvb-ana-funnel { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 8px; }
        .pvb-ana-step { display: flex; flex-direction: column; gap: 4px; padding: 12px; background: var(--pvb-glass-subtle-bg); border: 1px solid var(--pvb-glass-subtle-border); border-radius: var(--pvb-radius-sm); }
        .pvb-ana-step-label { font-size: var(--pvb-fs-label); line-height: 18px; font-weight: var(--pvb-fw-label); color: var(--pvb-text); }
        .pvb-ana-step-count { font-family: var(--pvb-font-heading); font-size: var(--pvb-fs-h3); line-height: 1.2; color: var(--pvb-text); font-variant-numeric: tabular-nums; }
        .pvb-ana-step-track { height: 6px; background: var(--pvb-divider); border-radius: var(--pvb-radius-pill); overflow: hidden; margin-top: 4px; }
        .pvb-ana-step-bar { height: 100%; background: var(--pvb-accent); border-radius: var(--pvb-radius-pill); }
        .pvb-ana-step-off { background: transparent; border: 1px dashed var(--pvb-text-muted); }
        .pvb-ana-step-off .pvb-ana-step-count { color: var(--pvb-text-muted); }
        .pvb-ana-step-last { background: var(--pvb-love-tint); }
        .pvb-ana-step-last .pvb-ana-step-count { color: var(--pvb-love-on-tint); }
        .pvb-ana-note { margin: var(--pvb-space-3) 0 0; font-size: var(--pvb-fs-caption); line-height: 16px; color: var(--pvb-text-muted); }
        .pvb-ana-scroll { overflow-x: auto; }
        .pvb-ana-table { width: 100%; border-collapse: collapse; font-family: var(--pvb-font-body); }
        .pvb-ana-table th { text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--pvb-divider); color: var(--pvb-text-2); font-size: 13px; line-height: 18px; font-weight: 700; }
        .pvb-ana-table td { height: 48px; padding: 14px 12px; border-bottom: 1px solid var(--pvb-divider); color: var(--pvb-text); font-size: 13px; line-height: 19px; font-variant-numeric: tabular-nums; }
        .pvb-ana-table th:first-child, .pvb-ana-table td:first-child { padding-left: 16px; }
        .pvb-ana-table th:last-child, .pvb-ana-table td:last-child { padding-right: 16px; text-align: right; }
        .pvb-ana-table td:last-child { font-weight: 700; }
        .pvb-ana-table tbody tr { transition: background var(--pvb-dur-state) var(--pvb-ease-state); }
        .pvb-ana-table tbody tr:hover { background: var(--pvb-ghost-hover); }
        .pvb-ana-table tbody tr:last-child td { border-bottom: none; }
        .pvb-ana-table a { color: var(--pvb-text); font-weight: 700; text-decoration: none; border-radius: 4px; transition: color var(--pvb-dur-state) var(--pvb-ease-state); }
        .pvb-ana-table a:hover { color: var(--pvb-accent); text-decoration: underline; }
        .pvb-ana-table a:focus-visible, .pvb-ana-link:focus-visible { outline: var(--pvb-focus); outline-offset: 2px; }
        .pvb-ana-muted { color: var(--pvb-text-muted); font-weight: 400; }
        .pvb-ana-row2 { display: grid; grid-template-columns: 1fr 1fr; gap: var(--pvb-space-4); }
        .pvb-ana-head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 4px; }
        .pvb-ana-title { font-size: var(--pvb-fs-label); line-height: 18px; font-weight: var(--pvb-fw-label); color: var(--pvb-text); margin-bottom: 4px; }
        .pvb-ana-head .pvb-ana-title { margin-bottom: 0; }
        .pvb-ana-legend { display: flex; gap: 12px; font-size: var(--pvb-fs-caption); line-height: 16px; color: var(--pvb-text-2); }
        .pvb-ana-legend-item { display: flex; align-items: center; gap: 4px; }
        .pvb-ana-dot { width: 8px; height: 8px; border-radius: 2px; }
        .pvb-ana-seg-love { background: var(--pvb-love); }
        .pvb-ana-seg-maybe { background: var(--pvb-maybe); }
        .pvb-ana-seg-pass { background: var(--pvb-not-for-us); }
        .pvb-ana-line { display: flex; justify-content: space-between; gap: 12px; padding: 12px 0; border-bottom: 1px solid var(--pvb-divider); font-size: 13px; line-height: 19px; color: var(--pvb-text); }
        .pvb-ana-line:last-child { border-bottom: none; }
        .pvb-ana-line-title { min-width: 0; max-width: 180px; font-weight: 700; color: var(--pvb-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .pvb-ana-count { color: var(--pvb-text-muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
        .pvb-ana-fb { display: flex; align-items: center; gap: 8px; padding: 12px 0; border-bottom: 1px solid var(--pvb-divider); font-size: 13px; line-height: 19px; }
        .pvb-ana-fb:last-child { border-bottom: none; }
        .pvb-ana-fb-title { width: 260px; min-width: 120px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--pvb-text); }
        .pvb-ana-fbar { display: flex; flex: 1; height: 12px; border-radius: var(--pvb-radius-pill); overflow: hidden; }
        .pvb-ana-fb-pct { width: 70px; text-align: right; font-size: var(--pvb-fs-caption); color: var(--pvb-text-muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
        .pvb-ana-empty { margin: 0; padding: 24px 16px; text-align: center; font-size: var(--pvb-fs-body-md); line-height: 22px; color: var(--pvb-text-2); background: var(--pvb-glass-subtle-bg); -webkit-backdrop-filter: var(--pvb-glass-subtle-blur); backdrop-filter: var(--pvb-glass-subtle-blur); border: 1px dashed var(--pvb-text-muted); border-radius: var(--pvb-radius-lg); }
        .pvb-ana-card .pvb-ana-empty { padding: 16px; border-radius: var(--pvb-radius-sm); }
        .pvb-ana-link { display: inline-block; margin-top: 16px; padding: 4px 0; font-size: var(--pvb-fs-label); line-height: 18px; font-weight: var(--pvb-fw-label); color: var(--pvb-accent); text-decoration: none; border-radius: 8px; transition: color var(--pvb-dur-state) var(--pvb-ease-state); }
        .pvb-ana-link:hover { color: var(--pvb-accent-hover); text-decoration: underline; }
        .pvb-ana-link:active { color: var(--pvb-accent-pressed); }
        @media (min-width: 640px) {
          .pvb-ana-hero-top { flex-direction: row; justify-content: space-between; align-items: flex-start; }
          .pvb-ana-hero-main { align-items: flex-end; }
          .pvb-ana-hero-notes { order: -1; }
          .pvb-ana-funnel { grid-template-columns: repeat(7, 1fr); }
        }
        @media (max-width: 700px) {
          .pvb-ana-row2 { grid-template-columns: 1fr; }
        }
        @media (max-width: 639px) {
          .pvb-ana-card { padding: var(--pvb-space-4); }
          .pvb-ana-card-flush { padding: 0; }
          .pvb-ana-funnel { grid-template-columns: repeat(2, 1fr); }
          .pvb-ana-grid { grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); }
          .pvb-ana-table { min-width: 520px; }
          .pvb-ana-table th, .pvb-ana-table td { padding-top: 12px; padding-bottom: 12px; }
          .pvb-ana-line-title { flex: 1; max-width: none; }
          .pvb-ana-fb { flex-wrap: wrap; }
          .pvb-ana-fb-title { width: auto; flex: 1 1 100%; }
          .pvb-ana-fbar { flex: 1; }
          .pvb-ana-link { padding: 12px 0; }
        }
      `}</style>

      {/* Range selector */}
      <s-button-group variant="segmented" class="pvb-ana-range">
        {[7, 14, 30, 60].map((d) => (
          <s-button
            key={d}
            variant={currentDays === d ? "primary" : undefined}
            onClick={() => window.location.href = `?days=${d}`}
          >
            {d} days
          </s-button>
        ))}
      </s-button-group>

      {/* Revenue and funnel */}
      <s-section heading="Revenue and Funnel">
        <p className="pvb-ana-help">
          Revenue from the lines added from a board on the results page. Older orders count the whole order.
        </p>
        <div className="pvb-ana-card pvb-ana-hero">
          <div className="pvb-ana-hero-top">
          <div className="pvb-ana-hero-main">
          <span className="pvb-ana-value">
            {dashboard.revenueOk
              ? formatCurrency(dashboard.revenue.valueCents, dashboard.revenue.currencyCode)
              : "—"}
          </span>
          {revenueChange !== null && (
            <div className={`pvb-ana-change ${revenueChange >= 0 ? "pvb-ana-up" : "pvb-ana-down"}`}>
              {revenueChange >= 0 ? "+" : ""}
              {revenueChange}% vs prior period
            </div>
          )}
          </div>
          <div className="pvb-ana-hero-notes">
          {dashboard.revenueOk && dashboard.revenue.orderTotalCents > dashboard.revenue.valueCents && (
            <div className="pvb-ana-sub">
              {formatCurrency(dashboard.revenue.valueCents, dashboard.revenue.currencyCode)} of {formatCurrency(dashboard.revenue.orderTotalCents, dashboard.revenue.currencyCode)} in these orders came from boards
            </div>
          )}
          {dashboard.revenueOk && dashboard.revenue.oldMethodCount > 0 && (
            <div className="pvb-ana-sub">
              {dashboard.revenue.oldMethodCount} {dashboard.revenue.oldMethodCount === 1 ? "order uses" : "orders use"} the old method (whole order counted)
            </div>
          )}
          {!dashboard.revenueOk && (
            <div className="pvb-ana-sub">Orders can&apos;t be read right now. Reload in a minute.</div>
          )}
          {dashboard.revenue.hasMultipleCurrencies && (
            <div className="pvb-ana-sub">
              Showing {dashboard.revenue.currencyCode}; other currencies exist
            </div>
          )}
          </div>
          </div>
          <RevenueChart data={dashboard.dailyRevenue} days={currentDays} />
        </div>

        {/* KPI cards */}
        <div className="pvb-ana-grid">
          <div className="pvb-ana-card">
            <div className="pvb-ana-label">Orders from boards</div>
            <div className="pvb-ana-value">{dashboard.revenue.orderCount}</div>
            <div className="pvb-ana-sub">of {dashboard.boardsShared} boards shared</div>
          </div>
          <div className="pvb-ana-card">
            <div className="pvb-ana-label">Average order value</div>
            <div className="pvb-ana-value">
              {dashboard.aov > 0 ? formatCurrency(dashboard.aov, dashboard.revenue.currencyCode) : "—"}
            </div>
          </div>
          <div className="pvb-ana-card">
            <div className="pvb-ana-label">Vote rate</div>
            <div className="pvb-ana-value">
              {dashboard.voteRate.total > 0
                ? `${Math.round((dashboard.voteRate.voted / dashboard.voteRate.total) * 100)}%`
                : "—"}
            </div>
            <div className="pvb-ana-sub" title="Share of invited people who finished voting.">
              {dashboard.voteRate.voted} of {dashboard.voteRate.total} people voted
            </div>
          </div>
          <div className="pvb-ana-card">
            <div className="pvb-ana-label">&quot;Voting done&quot; emails</div>
            <div className="pvb-ana-value">{dashboard.notifyStats.sent}</div>
            <div className="pvb-ana-sub">
              Pending: {dashboard.notifyStats.pending} · Failed: {dashboard.notifyStats.failed}
            </div>
          </div>
        </div>

        {/* Funnel */}
        {funnelMax > 0 ? (
          <>
            <div className="pvb-ana-card"><div className="pvb-ana-funnel">{funnelSteps.map((step, i) => (
              <FunnelBar
                key={step.label}
                label={step.label}
                count={step.count}
                percent={((step.count ?? 0) / funnelMax) * 100}
                last={i === funnelSteps.length - 1}
              />
            ))}</div>
            {!dashboard.eventsConnected && (
              <p className="pvb-ana-note">
                Button seen, Saved to board and Added to cart: event data appears here once BigQuery is connected.
              </p>
            )}
            {showTrackingNote && (
              <p className="pvb-ana-note">
                Button seen and Saved to board are counted from tracking events, which
                started on {formatDate(dashboard.firstEventDate)}.
              </p>
            )}
          </div></>
        ) : (
          <p className="pvb-ana-empty">No activity yet in this period.</p>
        )}
      </s-section>

      {/* Launch */}
      <s-section heading="Second Opinion Launch">
        <p className="pvb-ana-help">
          How shoppers move from the intro to a shared wishlist.
        </p>
        <div className="pvb-ana-card"><div className="pvb-ana-funnel">{[
          { label: "Intro shown", count: null },
          { label: "Tried it", count: null },
          { label: "Shared", count: dashboard.funnel.shared },
        ].map((step, i, all) => (
          <FunnelBar
            key={step.label}
            label={step.label}
            count={step.count}
            percent={step.count === null ? 0 : 100}
            last={i === all.length - 1}
          />
        ))}</div>
        <p className="pvb-ana-note">
          Intro shown and Tried it are counted from tracking events
          (second_opinion_intro_shown, second_opinion_intro_try). They appear here once
          BigQuery is connected.
        </p></div>
      </s-section>

      {/* Orders */}
      <s-section heading="Orders from Second Opinions">
        <p className="pvb-ana-help">
          Recent orders where the cart was filled from the board results page.
        </p>
        {dashboard.latestOrders.length > 0 ? (
          <div className="pvb-ana-card pvb-ana-card-flush"><div className="pvb-ana-scroll"><table className="pvb-ana-table">
            <thead>
              <tr>
                <th>Order</th>
                <th>Date</th>
                <th>Pieces</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>
              {dashboard.latestOrders.map((order, idx) => (
                <tr key={idx}>
                  <td>
                    {order.numericOrderId ? (
                      <a
                        href={`shopify:admin/orders/${order.numericOrderId}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {order.orderName}
                      </a>
                    ) : (
                      order.orderName
                    )}
                  </td>
                  <td>{formatDate(order.createdAt)}</td>
                  <td>
                    {order.itemCount} piece{order.itemCount !== 1 ? "s" : ""} · loved{" "}
                    {order.lovedCount}
                  </td>
                  <td>
                    {order.attribution === "lines" ? (
                      `${formatCurrency(order.valueCents, order.currencyCode)} of ${formatCurrency(order.orderValueCents, order.currencyCode)}`
                    ) : (
                      <>
                        {formatCurrency(order.valueCents, order.currencyCode)}
                        <span className="pvb-ana-muted"> · whole order (old method)</span>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div></div>
        ) : (
          <p className="pvb-ana-empty">No orders from boards yet in this period.</p>
        )}
      </s-section>

      {/* Products */}
      <s-section heading="Products">
        <p className="pvb-ana-help">
          Which products get shared most, and how people react to them.
        </p>
        <div className="pvb-ana-row2">
          {/* Top shared */}
          <div className="pvb-ana-card">
            <div className="pvb-ana-title">Top shared products</div>
            {dashboard.topProducts.length > 0 ? (
              dashboard.topProducts.map((p, idx) => (
                <div key={idx} className="pvb-ana-line">
                  <span className="pvb-ana-line-title" title={p.title}>
                    {p.title}
                  </span>
                  <span className="pvb-ana-count">{p.count} boards</span>
                </div>
              ))
            ) : (
              <p className="pvb-ana-empty">No shared boards yet.</p>
            )}
          </div>

          {/* Partner feedback */}
          <div className="pvb-ana-card">
            <div className="pvb-ana-head">
              <div className="pvb-ana-title">What people think</div>
              <div className="pvb-ana-legend">
                <span className="pvb-ana-legend-item">
                  <span className="pvb-ana-dot pvb-ana-seg-love" />
                  Loved
                </span>
                <span className="pvb-ana-legend-item">
                  <span className="pvb-ana-dot pvb-ana-seg-maybe" />
                  Maybe
                </span>
                <span className="pvb-ana-legend-item">
                  <span className="pvb-ana-dot pvb-ana-seg-pass" />
                  Not for us
                </span>
              </div>
            </div>
            {dashboard.productFeedback.length > 0 ? (
              dashboard.productFeedback.map((p, idx) => (
                <div key={idx} className="pvb-ana-fb">
                  <span className="pvb-ana-fb-title" title={p.title}>
                    {p.title}
                  </span>
                  <FeedbackBar
                    love={p.love}
                    maybe={p.maybe}
                    pass={p.pass}
                    total={p.total}
                  />
                  <span className="pvb-ana-fb-pct">{p.lovePercent}% loved</span>
                </div>
              ))
            ) : (
              <p className="pvb-ana-empty">Need 5+ votes per product.</p>
            )}
          </div>
        </div>
      </s-section>

      {/* Group voting */}
      <s-section heading="Group voting">
        <p className="pvb-ana-help">
          How shoppers use group boards (multiple voters per board).
        </p>
        <div className="pvb-ana-grid">
          <div className="pvb-ana-card">
            <div className="pvb-ana-label">Avg people per board</div>
            <div className="pvb-ana-value">{dashboard.groupVotingStats.avgVotersPerBoard}</div>
          </div>
          <div className="pvb-ana-card">
            <div className="pvb-ana-label">Hide prices</div>
            <div className="pvb-ana-value">{dashboard.groupVotingStats.pctHidePrices}%</div>
          </div>
          <div className="pvb-ana-card">
            <div className="pvb-ana-label">Group link enabled</div>
            <div className="pvb-ana-value">{dashboard.groupVotingStats.pctGroupLink}%</div>
          </div>
        </div>
        <div className="pvb-ana-card pvb-ana-mt">
          <div className="pvb-ana-title">Second Opinions by voter count</div>
          <div className="pvb-ana-line">
            <span>1 voter (solo)</span>
            <span className="pvb-ana-count">{dashboard.groupVotingStats.byVoterCount.solo}</span>
          </div>
          <div className="pvb-ana-line">
            <span>2–3 voters</span>
            <span className="pvb-ana-count">{dashboard.groupVotingStats.byVoterCount.small}</span>
          </div>
          <div className="pvb-ana-line">
            <span>4–5 voters</span>
            <span className="pvb-ana-count">{dashboard.groupVotingStats.byVoterCount.large}</span>
          </div>
        </div>
      </s-section>

      {/* Partner reasons */}
      {dashboard.partnerReasons.total > 0 && (
        <s-section heading="Partner Reasons">
          <p className="pvb-ana-help">
            Why partners chose Maybe or Not For Us. Use these insights to adjust
            your reason chips.
          </p>
          <div className="pvb-ana-row2">
            <div className="pvb-ana-card">
              <div className="pvb-ana-title">Why partners pass</div>
              {dashboard.partnerReasons.pass.length > 0 ? (
                dashboard.partnerReasons.pass.map((r, idx) => (
                  <div key={idx} className="pvb-ana-line">
                    <span>{getReasonLabel("PASS", r.reason, reasonChips)}</span>
                    <span className="pvb-ana-count">{r.count}</span>
                  </div>
                ))
              ) : (
                <p className="pvb-ana-empty">No pass reasons yet.</p>
              )}
              <Link to="/app/settings/reason-chips" className="pvb-ana-link">
                Turn an answer into a chip
              </Link>
            </div>
            <div className="pvb-ana-card">
              <div className="pvb-ana-title">Why partners say maybe</div>
              {dashboard.partnerReasons.maybe.length > 0 ? (
                dashboard.partnerReasons.maybe.map((r, idx) => (
                  <div key={idx} className="pvb-ana-line">
                    <span>{getReasonLabel("MAYBE", r.reason, reasonChips)}</span>
                    <span className="pvb-ana-count">{r.count}</span>
                  </div>
                ))
              ) : (
                <p className="pvb-ana-empty">No maybe reasons yet.</p>
              )}
              <Link to="/app/settings/reason-chips" className="pvb-ana-link">
                Turn an answer into a chip
              </Link>
            </div>
          </div>
        </s-section>
      )}

      {/* Sharing */}
      <s-section heading="Sharing">
        <p className="pvb-ana-help">
          How shoppers share their boards and which channels get the best
          response.
        </p>
        <div className="pvb-ana-row2">
          <div className="pvb-ana-card">
            <div className="pvb-ana-title">Shares by channel</div>
            {dashboard.sharesByChannel.length > 0 ? (
              dashboard.sharesByChannel.map((ch, idx) => (
                <div key={idx} className="pvb-ana-line">
                  <span>{ch.label}</span>
                  <span className="pvb-ana-count">{ch.count}</span>
                </div>
              ))
            ) : (
              <p className="pvb-ana-empty">
                {dashboard.eventsConnected ? "No shares yet." : "Event data appears here once BigQuery is connected."}
              </p>
            )}
          </div>
          <div className="pvb-ana-card">
            <div className="pvb-ana-title">Vote rate by channel</div>
            {dashboard.voteRateByChannel.length > 0 ? (
              dashboard.voteRateByChannel.map((ch, idx) => (
                <div key={idx} className="pvb-ana-line">
                  <span>{ch.label}</span>
                  <span className="pvb-ana-count">{ch.rate}%</span>
                </div>
              ))
            ) : (
              <p className="pvb-ana-empty">
                {dashboard.eventsConnected ? "Need 5+ boards per channel." : "Event data appears here once BigQuery is connected."}
              </p>
            )}
          </div>
        </div>
      </s-section>
    </s-page>
  );
}

export const headers = (headersArgs) => {
  return boundary.headers(headersArgs);
};
