import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import {
  getBoardDetail,
  fetchCustomerNames,
  fetchVariantData,
} from "../services/audit.server.js";
import { getBoardSnapshot } from "../services/board-snapshot.server.js";
import { getSettings } from "../models/settings.server.js";
import { getReasonLabel } from "../models/reasons.shared.js";
import { AVATAR_SPRITE, AVATAR_BG } from "../models/avatars.shared.js";

export const loader = async ({ request, params }) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;
  const boardId = params.id;

  const [board, settings] = await Promise.all([
    getBoardDetail(shop, boardId),
    getSettings(shop),
  ]);

  // 404 for boards not found or from other shops
  if (!board) {
    throw new Response("Board not found", { status: 404 });
  }

  // Collect IDs for live lookups
  const customerIds = new Set();
  const variantIds = new Set();

  if (board.shopperCustomerId) customerIds.add(board.shopperCustomerId);
  const snapEarly = await getBoardSnapshot(shop);
  for (const o of snapEarly.boards.find((b) => b.id === board.id)?.orders || []) {
    if (o.customerId) customerIds.add(o.customerId);
  }
  for (const item of board.items) {
    if (item.variantId) variantIds.add(item.variantId);
  }

  // Fetch names and variant data in parallel
  const [customerResult, variantResult] = await Promise.all([
    fetchCustomerNames(admin, Array.from(customerIds)),
    fetchVariantData(admin, Array.from(variantIds)),
  ]);

  // Attach shopper name
  board.shopperName = board.shopperCustomerId
    ? customerResult.map.get(board.shopperCustomerId) || "Customer"
    : board.shopperFirstName || "Guest";
  board.isGuest = !board.shopperCustomerId;

  // Every order on this board (newest first), with the line split, from the cached snapshot
  const snapBoard = snapEarly.boards.find((b) => b.id === board.id);
  board.orders = (snapBoard?.orders || []).map((o) => ({
    ...o,
    customerName: o.customerId ? customerResult.map.get(o.customerId) || "Customer" : "Guest checkout",
  }));
  board.order = board.orders[0] || null;
  // Attach variant data to items
  for (const item of board.items) {
    const data = variantResult.map.get(item.variantId);
    item.productTitle = data?.productTitle || "Product";
    item.variantTitle = data?.variantTitle !== "Default Title" ? data?.variantTitle : null;
    item.imageUrl = data?.imageUrl || null;
  }

  // Get back URL from query string - validate it starts with "?" to prevent open redirect
  const url = new URL(request.url);
  const backParam = url.searchParams.get("back") || "";
  const backUrl = backParam.startsWith("?") ? `/app/boards${backParam}` : "/app/boards";

  return { board, reasonChips: settings.reasonChips, backUrl };
};

// Format currency
function formatCurrency(cents, currencyCode = "USD") {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currencyCode,
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(cents / 100);
}

// Format date for display
function formatDate(dateString) {
  if (!dateString) return "";
  return new Date(dateString).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

// Format datetime for timeline
function formatDateTime(dateString) {
  if (!dateString) return "";
  const date = new Date(dateString);
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

// Extract numeric ID from GID for admin links
function numericId(gid) {
  if (!gid) return null;
  const match = gid.match(/\/(\d+)$/);
  return match ? match[1] : null;
}

/* eslint-disable react/prop-types */
// Status badge component
function StatusBadge({ status, tone }) {
  return (
    <span className="pvb-bdt-badge" data-tone={tone || "neutral"}>
      {status}
    </span>
  );
}
/* eslint-enable react/prop-types */

export default function BoardDetailPage() {
  const { board, reasonChips, backUrl } = useLoaderData();

  return (
    <s-page heading={`${board.name || "Second Opinion"} · ${formatDate(board.sharedAt)}`}>
      <s-link slot="breadcrumb-actions" href={backUrl}>
        Boards
      </s-link>

      <style>{`
        .pvb-bdt-card { background: var(--pvb-glass-regular-bg); -webkit-backdrop-filter: var(--pvb-glass-regular-blur); backdrop-filter: var(--pvb-glass-regular-blur); border: 1px solid var(--pvb-glass-regular-border); box-shadow: var(--pvb-shadow-card), 0 0 0 1px var(--pvb-hairline); border-radius: var(--pvb-radius); overflow: hidden; font-family: var(--pvb-font-body); color: var(--pvb-text); }
        .pvb-bdt-pad { padding: var(--pvb-space-4); }
        .pvb-bdt-stack { display: flex; flex-direction: column; gap: var(--pvb-space-4); min-width: 0; }
        .pvb-bdt-layout { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: var(--pvb-space-4); align-items: start; margin-top: var(--pvb-space-4); }
        .pvb-bdt-title { margin: 0; font-size: var(--pvb-fs-label); line-height: var(--pvb-lh-label); font-weight: var(--pvb-fw-label); color: var(--pvb-text); }
        .pvb-bdt-head { display: flex; flex-direction: column; gap: var(--pvb-space-3); }
        .pvb-bdt-badge { display: inline-block; align-self: flex-start; padding: 4px 12px; border-radius: var(--pvb-radius-pill); font-size: var(--pvb-fs-body-sm); line-height: var(--pvb-lh-caption); background: var(--pvb-surface-low); color: var(--pvb-text-2); }
        .pvb-bdt-badge[data-tone="success"] { background: var(--pvb-love-tint); color: var(--pvb-love-on-tint); }
        .pvb-bdt-badge[data-tone="attention"] { background: var(--pvb-maybe-tint); color: var(--pvb-maybe-on-tint); }
        .pvb-bdt-badge[data-tone="info"] { background: var(--pvb-info-tint); color: var(--pvb-text); }
        .pvb-summary-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: var(--pvb-space-4); }
        .pvb-summary-label { font-size: var(--pvb-fs-caption); line-height: var(--pvb-lh-caption); color: var(--pvb-text-muted); margin-bottom: 4px; }
        .pvb-summary-value { font-size: var(--pvb-fs-body-sm); line-height: var(--pvb-lh-body-sm); color: var(--pvb-text); }
        .pvb-bdt-card a { color: var(--pvb-text); font-weight: 700; text-decoration: none; border-radius: 4px; transition: color var(--pvb-dur-state) var(--pvb-ease-state); }
        .pvb-bdt-card a:hover { color: var(--pvb-accent); text-decoration: underline; }
        .pvb-bdt-card a:focus-visible { outline: none; box-shadow: var(--pvb-focus); }
        .pvb-detail-voters { display: flex; flex-direction: column; gap: 4px; }
        .pvb-detail-voter-faces { display: flex; }
        .pvb-detail-voter-face { width: 24px; height: 24px; border-radius: 50%; border: 2px solid var(--pvb-surface-high); margin-left: -6px; overflow: hidden; box-sizing: border-box; }
        .pvb-detail-voter-face:first-child { margin-left: 0; }
        .pvb-detail-voter-face[data-done="true"] { box-shadow: 0 0 0 2px var(--pvb-love); }
        .pvb-detail-voter-face[data-done="false"] { opacity: 0.5; }
        .pvb-detail-voter-names { font-size: var(--pvb-fs-caption); line-height: var(--pvb-lh-caption); color: var(--pvb-text-muted); }
        .pvb-guest { color: var(--pvb-text-muted); font-style: italic; }
        .pvb-bdt-muted { color: var(--pvb-text-muted); }
        .pvb-pieces-header { display: flex; justify-content: space-between; align-items: center; gap: var(--pvb-space-3); flex-wrap: wrap; padding: 12px 16px; border-bottom: 1px solid var(--pvb-divider); }
        .pvb-pieces-counts { display: flex; gap: var(--pvb-space-4); font-size: var(--pvb-fs-caption); line-height: var(--pvb-lh-caption); color: var(--pvb-text-2); font-variant-numeric: tabular-nums; }
        .pvb-pieces-count { display: flex; align-items: center; gap: 4px; }
        .pvb-count-dot { width: 8px; height: 8px; border-radius: 2px; }
        .pvb-count-dot[data-kind="love"] { background: var(--pvb-love); }
        .pvb-count-dot[data-kind="maybe"] { background: var(--pvb-maybe); }
        .pvb-count-dot[data-kind="pass"] { background: var(--pvb-not-for-us); }
        .pvb-bdt-pieces { display: flex; flex-direction: column; }
        .pvb-piece-card { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--pvb-space-4); padding: var(--pvb-space-4); border-bottom: 1px solid var(--pvb-divider); }
        .pvb-piece-card:last-child { border-bottom: none; }
        .pvb-piece-main { display: flex; gap: var(--pvb-space-3); min-width: 0; flex: 1; }
        .pvb-piece-image { width: 48px; height: 48px; border-radius: var(--pvb-radius-sm); object-fit: cover; background: var(--pvb-surface-low); flex-shrink: 0; }
        .pvb-piece-info { min-width: 0; }
        .pvb-piece-title { font-size: var(--pvb-fs-label); line-height: var(--pvb-lh-label); font-weight: var(--pvb-fw-label); color: var(--pvb-text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .pvb-piece-variant { font-size: var(--pvb-fs-caption); line-height: var(--pvb-lh-caption); color: var(--pvb-text-muted); }
        .pvb-piece-verdict { display: inline-block; padding: 2px 10px; border-radius: var(--pvb-radius-pill); font-size: var(--pvb-fs-caption); line-height: var(--pvb-lh-caption); background: var(--pvb-surface-low); color: var(--pvb-text-2); }
        .pvb-piece-votes { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; }
        .pvb-piece-vote-row { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; max-width: 220px; }
        .pvb-piece-vote-line { display: flex; align-items: center; gap: 6px; white-space: nowrap; flex-shrink: 0; }
        .pvb-piece-vote-face { width: 16px; height: 16px; border-radius: 50%; overflow: hidden; flex-shrink: 0; }
        .pvb-piece-vote-badge { display: inline-block; padding: 2px 10px; border-radius: var(--pvb-radius-pill); font-size: var(--pvb-fs-caption); line-height: var(--pvb-lh-caption); }
        .pvb-piece-vote-badge--success { background: var(--pvb-love-tint); color: var(--pvb-love-on-tint); }
        .pvb-piece-vote-badge--info { background: var(--pvb-maybe-tint); color: var(--pvb-maybe-on-tint); }
        .pvb-piece-vote-badge--critical { background: var(--pvb-not-for-us-tint); color: var(--pvb-not-for-us-on-tint); }
        .pvb-piece-vote-badge--neutral { background: var(--pvb-surface-low); color: var(--pvb-text-2); }
        .pvb-piece-vote-reason { font-size: var(--pvb-fs-caption); line-height: var(--pvb-lh-caption); color: var(--pvb-text-muted); padding-left: 22px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; text-align: right; }
        .pvb-bdt-order { padding: 12px; margin-top: var(--pvb-space-3); border-radius: var(--pvb-radius-sm); background: var(--pvb-glass-subtle-bg); border: 1px solid var(--pvb-glass-subtle-border); font-size: var(--pvb-fs-body-sm); line-height: var(--pvb-lh-body-sm); font-variant-numeric: tabular-nums; }
        .pvb-bdt-order-head { display: flex; justify-content: space-between; align-items: baseline; flex-wrap: wrap; gap: 4px var(--pvb-space-3); padding-bottom: var(--pvb-space-2); border-bottom: 1px solid var(--pvb-divider); }
        .pvb-bdt-card a.pvb-bdt-order-link { color: var(--pvb-accent); }
        .pvb-bdt-order-attr { font-weight: 700; color: var(--pvb-accent); }
        .pvb-bdt-order-attr[data-old="true"] { font-weight: 400; color: var(--pvb-text-muted); }
        .pvb-bdt-lines { list-style: none; margin: 0; padding: 0; }
        .pvb-bdt-line { display: flex; align-items: center; gap: var(--pvb-space-2); padding: 6px 0; }
        .pvb-bdt-line-title { flex: 1; min-width: 0; color: var(--pvb-text); }
        .pvb-bdt-line-chip { display: inline-block; padding: 2px 10px; border-radius: var(--pvb-radius-pill); font-size: var(--pvb-fs-caption); line-height: var(--pvb-lh-caption); background: var(--pvb-surface-low); color: var(--pvb-text-2); white-space: nowrap; }
        .pvb-bdt-line-chip[data-board="true"] { background: var(--pvb-love-tint); color: var(--pvb-love-on-tint); }
        .pvb-bdt-line-amount { text-align: right; color: var(--pvb-text); white-space: nowrap; }
        .pvb-bdt-order-by { font-size: var(--pvb-fs-caption); line-height: var(--pvb-lh-caption); font-weight: 400; color: var(--pvb-text-muted); margin-top: var(--pvb-space-2); }
        .pvb-timeline { display: flex; flex-direction: column; margin-top: var(--pvb-space-3); }
        .pvb-timeline-item { display: flex; gap: 10px; padding: 10px 0; border-bottom: 1px solid var(--pvb-divider); }
        .pvb-timeline-item:last-child { border-bottom: none; }
        .pvb-timeline-dot { width: 10px; height: 10px; border-radius: 50%; background: var(--pvb-accent); margin-top: 4px; flex-shrink: 0; }
        .pvb-timeline-content { flex: 1; min-width: 0; }
        .pvb-timeline-event { font-size: var(--pvb-fs-label); line-height: var(--pvb-lh-label); font-weight: var(--pvb-fw-label); color: var(--pvb-text); }
        .pvb-timeline-detail { font-size: var(--pvb-fs-caption); line-height: var(--pvb-lh-caption); color: var(--pvb-text-muted); }
        .pvb-timeline-time { font-size: var(--pvb-fs-caption); line-height: var(--pvb-lh-caption); color: var(--pvb-text-muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
        @media (max-width: 899px) {
          .pvb-bdt-layout { grid-template-columns: minmax(0, 1fr); }
        }
        @media (max-width: 600px) {
          .pvb-piece-card { flex-direction: column; }
          .pvb-piece-votes, .pvb-piece-vote-row { align-items: flex-start; }
          .pvb-piece-vote-reason { text-align: left; }
          .pvb-timeline-item { flex-wrap: wrap; }
          .pvb-timeline-time { flex-basis: 100%; padding-left: 20px; white-space: normal; }
        }
      `}</style>

      {/* Avatar sprite (hidden) */}
      <div dangerouslySetInnerHTML={{ __html: AVATAR_SPRITE }} />

      {/* Header card: status and summary facts */}
      <div className="pvb-bdt-card pvb-bdt-pad pvb-bdt-head">
        <StatusBadge status={board.status} tone={board.statusTone} />
        <h3 className="pvb-bdt-title">Summary</h3>
        <div className="pvb-summary-grid">
          <div className="pvb-summary-item">
            <div className="pvb-summary-label">Shopper</div>
            <div className="pvb-summary-value">
              {board.shopperCustomerId ? (
                <a href={`shopify:admin/customers/${numericId(board.shopperCustomerId)}`}>
                  {board.shopperName}
                </a>
              ) : (
                <span className="pvb-guest">{board.shopperName} (guest)</span>
              )}
            </div>
          </div>
          <div className="pvb-summary-item">
            <div className="pvb-summary-label">Voters</div>
            <div className="pvb-summary-value">
              <div className="pvb-detail-voters">
                {board.voters && board.voters.length > 0 ? (
                  <>
                    <div className="pvb-detail-voter-faces">
                      {board.voters.map((v, i) => {
                        const bg = AVATAR_BG[v.avatarKey] || "var(--pvb-surface-low)";
                        return (
                          <span
                            key={i}
                            className="pvb-detail-voter-face"
                            data-done={v.done}
                            style={{ backgroundColor: bg }}
                          >
                            <svg viewBox="0 0 96 96" style={{ width: "100%", height: "100%" }}>
                              <use href={`#pvb-av-${v.avatarKey || "sam"}`} />
                            </svg>
                          </span>
                        );
                      })}
                    </div>
                    <span className="pvb-detail-voter-names">
                      {board.voters.map((v) =>
                        `${v.firstName} (${v.done ? "voted" : "waiting"})`
                      ).join(" · ")}
                    </span>
                  </>
                ) : (
                  <span className="pvb-bdt-muted">—</span>
                )}
              </div>
            </div>
          </div>
          <div className="pvb-summary-item">
            <div className="pvb-summary-label">Group link</div>
            <div className="pvb-summary-value">
              {board.hasGroupLink
                ? `On · ${board.groupJoins} joined`
                : "Off"}
            </div>
          </div>
          <div className="pvb-summary-item">
            <div className="pvb-summary-label">Prices hidden</div>
            <div className="pvb-summary-value">{board.hidePrices ? "Yes" : "No"}</div>
          </div>
          <div className="pvb-summary-item">
            <div className="pvb-summary-label">Started from</div>
            <div className="pvb-summary-value">
              {board.source === "list" ? "A wishlist list" : "The board"}
            </div>
          </div>
          <div className="pvb-summary-item">
            <div className="pvb-summary-label">Expires</div>
            <div className="pvb-summary-value">{formatDate(board.expiresAt)}</div>
          </div>
        </div>
      </div>

      <div className="pvb-bdt-layout">
      <div className="pvb-bdt-stack">
      {/* Pieces card */}
      <div className="pvb-bdt-card">
        <div className="pvb-pieces-header">
          <h3 className="pvb-bdt-title">Pieces ({board.pieceCount})</h3>
          <div className="pvb-pieces-counts">
            <span className="pvb-pieces-count">
              <span className="pvb-count-dot" data-kind="love" />
              {board.loveCount} loved
            </span>
            <span className="pvb-pieces-count">
              <span className="pvb-count-dot" data-kind="maybe" />
              {board.maybeCount} maybe
            </span>
            <span className="pvb-pieces-count">
              <span className="pvb-count-dot" data-kind="pass" />
              {board.passCount} no
            </span>
          </div>
        </div>
        <div className="pvb-bdt-pieces">
          {board.items.map((item) => {
            return (
              <div key={item.id} className="pvb-piece-card">
                <div className="pvb-piece-main">
                {item.imageUrl ? (
                  <img src={item.imageUrl} alt="" className="pvb-piece-image" />
                ) : (
                  <div className="pvb-piece-image" />
                )}
                <div className="pvb-piece-info">
                  <div className="pvb-piece-title" title={item.productTitle}>
                    {item.productTitle}
                  </div>
                  {item.variantTitle && (
                    <div className="pvb-piece-variant">{item.variantTitle}</div>
                  )}
                </div>
                </div>
                {/* Per-voter verdict chips */}
                {item.votes && item.votes.length > 0 ? (
                    <div className="pvb-piece-votes">
                      {item.votes.map((vote, vi) => {
                        const bg = AVATAR_BG[vote.voterAvatarKey] || "var(--pvb-surface-low)";
                        const verdictLabel = vote.verdict === "LOVE" ? "Loved"
                          : vote.verdict === "MAYBE" ? "Maybe"
                          : vote.verdict === "PASS" ? "Not For Us"
                          : "—";
                        const badgeTone = vote.verdict === "LOVE" ? "success"
                          : vote.verdict === "MAYBE" ? "info"
                          : vote.verdict === "PASS" ? "critical"
                          : "neutral";
                        const reasonLabel = vote.reason
                          ? getReasonLabel(vote.verdict, vote.reason, reasonChips)
                          : null;
                        const reasonTextDisplay = vote.reason === "other" && vote.reasonText
                          ? vote.reasonText
                          : null;
                        return (
                          <div key={vi} className="pvb-piece-vote-row">
                            <div className="pvb-piece-vote-line">
                              <span
                                className="pvb-piece-vote-face"
                                style={{ backgroundColor: bg }}
                              >
                                <svg viewBox="0 0 96 96" style={{ width: "100%", height: "100%" }}>
                                  <use href={`#pvb-av-${vote.voterAvatarKey || "sam"}`} />
                                </svg>
                              </span>
                              <span className={`pvb-piece-vote-badge pvb-piece-vote-badge--${badgeTone}`}>
                                {verdictLabel}
                              </span>
                            </div>
                            {reasonLabel && (
                              <span
                                className="pvb-piece-vote-reason"
                                title={reasonTextDisplay ? `${reasonLabel}: ${reasonTextDisplay}` : reasonLabel}
                              >
                                {reasonLabel}{reasonTextDisplay ? `: ${reasonTextDisplay}` : ""}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                  <span className="pvb-piece-verdict">
                    No votes
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Orders card */}
      <div className="pvb-bdt-card pvb-bdt-pad">
        <h3 className="pvb-bdt-title">{board.orders.length > 1 ? "Orders" : "Order"}</h3>
        {board.orders.length > 0 ? (
          board.orders.map((o) => (
            <div key={o.orderId} className="pvb-bdt-order">
              <div className="pvb-bdt-order-head">
                <a className="pvb-bdt-order-link" href={`shopify:admin/orders/${numericId(o.orderId)}`}>{o.orderName}</a>
                {o.orderValueCents > 0 && (
                  <span className="pvb-bdt-order-attr" data-old={o.attribution === "lines" ? undefined : "true"}>
                    {o.attribution === "lines"
                      ? `${formatCurrency(o.boardValueCents, o.currencyCode)} of ${formatCurrency(o.orderValueCents, o.currencyCode)} from the board`
                      : `Whole order (old method): ${formatCurrency(o.orderValueCents, o.currencyCode)}`}
                  </span>
                )}
              </div>
              {o.attribution === "lines" && o.lines.length > 0 && (
                <ul className="pvb-bdt-lines">
                  {o.lines.map((l, i) => (
                    <li key={i} className="pvb-bdt-line">
                      <span className="pvb-bdt-line-title">{l.title}{l.quantity > 1 ? ` x${l.quantity}` : ""}</span>
                      <span className="pvb-bdt-line-chip" data-board={l.fromBoard ? "true" : undefined}>
                        {l.fromBoard ? "From board" : "Added separately"}
                      </span>
                      <span className="pvb-bdt-line-amount">{formatCurrency(l.cents, o.currencyCode)}</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="pvb-bdt-order-by">
                Ordered by{" "}
                {o.customerId ? (
                  <a href={`shopify:admin/customers/${numericId(o.customerId)}`}>{o.customerName}</a>
                ) : (
                  "Guest checkout"
                )}
              </div>
            </div>
          ))
        ) : (
          <div className="pvb-bdt-muted">{"\u2014"}</div>
        )}
      </div>
      </div>

      {/* Timeline card */}
      <div className="pvb-bdt-card pvb-bdt-pad">
        <h3 className="pvb-bdt-title">Timeline</h3>
        <div className="pvb-timeline">
          {board.timeline.map((event, idx) => (
            <div key={idx} className="pvb-timeline-item">
              <span className="pvb-timeline-dot" />
              <div className="pvb-timeline-content">
                <div className="pvb-timeline-event">{event.event}</div>
                {event.detail && <div className="pvb-timeline-detail">{event.detail}</div>}
              </div>
              <div className="pvb-timeline-time">{formatDateTime(event.at)}</div>
            </div>
          ))}
        </div>
      </div>
      </div>

      {/* Footer note */}
      <s-text tone="subdued" variant="bodySm">
        Names and images come from Shopify when this page loads.
      </s-text>
    </s-page>
  );
}

export const headers = (headersArgs) => {
  return boundary.headers(headersArgs);
};
