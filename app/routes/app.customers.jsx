import { Link, useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import {
  getTopBoardCustomers,
  fetchCustomerNames,
} from "../services/audit.server.js";
import { parseRange } from "../services/dashboard.server.js";

export const loader = async ({ request }) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;

  const url = new URL(request.url);
  const days = parseRange(url.searchParams.get("days"));
  const repeatOnly = url.searchParams.get("repeat") === "true";

  // Get top customers (larger limit for the dedicated page)
  const topCustomers = await getTopBoardCustomers(shop, days, 25);

  // Filter to repeat only if requested
  let customers = topCustomers.customers;
  if (repeatOnly) {
    customers = customers.filter((c) => c.isRepeat);
  }

  // Fetch names
  const customerIds = customers.map((c) => c.customerId);
  const { map: customerNameMap, ok: customerNamesOk } = await fetchCustomerNames(
    admin,
    customerIds
  );

  // Attach names
  for (const c of customers) {
    const name = customerNameMap.get(c.customerId);
    if (name) {
      c.displayName = name;
    } else if (customerNamesOk) {
      const idNum = c.customerId.split("/").pop();
      c.displayName = `Customer #${idNum}`;
    } else {
      c.displayName = "Customer";
    }
  }

  return {
    customers,
    guestCount: topCustomers.guestCount,
    guestBoards: topCustomers.guestBoards,
    days,
    repeatOnly,
  };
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

export default function CustomersPage() {
  const { customers, guestCount, guestBoards, days, repeatOnly } = useLoaderData();

  return (
    <s-page heading="Customers">
      <style>{`
        .pvb-filter-groups { display: flex; flex-wrap: wrap; align-items: center; gap: var(--pvb-space-3); margin-bottom: var(--pvb-space-4); }
        .pvb-cust-scroll { overflow-x: auto; }
        .pvb-customer-table { width: 100%; min-width: 520px; border-collapse: collapse; font-family: var(--pvb-font-body); }
        .pvb-customer-table th { text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--pvb-divider); color: var(--pvb-text-2); font-size: 13px; line-height: 18px; font-weight: 700; letter-spacing: 0.1px; }
        .pvb-customer-table td { height: 48px; padding: 14px 12px; border-bottom: 1px solid var(--pvb-divider); color: var(--pvb-text); font-size: 13px; line-height: 19px; font-variant-numeric: tabular-nums; }
        .pvb-customer-table th:first-child, .pvb-customer-table td:first-child { padding-left: 16px; }
        .pvb-customer-table th:last-child, .pvb-customer-table td:last-child { padding-right: 16px; }
        .pvb-customer-table th.pvb-cust-num, .pvb-customer-table td.pvb-cust-num { text-align: right; }
        .pvb-customer-table td.pvb-cust-rev { font-weight: 700; }
        .pvb-customer-table tbody tr { transition: background var(--pvb-dur-state) var(--pvb-ease-state); }
        .pvb-customer-table tbody tr:hover { background: var(--pvb-ghost-hover); }
        .pvb-customer-table tbody tr:last-child td { border-bottom: none; }
        .pvb-customer-table a { color: var(--pvb-text); font-weight: 700; text-decoration: none; border-radius: 4px; transition: color var(--pvb-dur-state) var(--pvb-ease-state); }
        .pvb-customer-table a:hover { color: var(--pvb-accent); text-decoration: underline; }
        .pvb-customer-table a:focus-visible, .pvb-settings-link:focus-visible { outline: var(--pvb-focus); outline-offset: 2px; }
        .pvb-repeat-badge { display: inline-block; background: var(--pvb-accent-tint); color: var(--pvb-on-accent-tint); font-size: 12px; line-height: 16px; font-weight: 700; padding: 2px 10px; border-radius: var(--pvb-radius-pill); margin-left: 8px; white-space: nowrap; }
        .pvb-cust-guest { font-style: italic; color: var(--pvb-text-muted); }
        .pvb-customer-table td.pvb-cust-dash { color: var(--pvb-text-muted); }
        .pvb-guest-note { margin: 0; padding: 12px 16px; font-size: 12px; line-height: 16px; color: var(--pvb-text-muted); border-top: 1px solid var(--pvb-divider); }
        .pvb-empty { margin: 0; padding: 32px 16px; text-align: center; font-size: 15px; line-height: 22px; color: var(--pvb-text-2); background: var(--pvb-glass-subtle-bg); -webkit-backdrop-filter: var(--pvb-glass-subtle-blur); backdrop-filter: var(--pvb-glass-subtle-blur); border: 1px dashed var(--pvb-text-muted); border-radius: var(--pvb-radius-lg); }
        .pvb-settings-link { display: inline-block; margin-top: 16px; padding: 4px 0; font-size: 13px; line-height: 18px; font-weight: 700; color: var(--pvb-accent); text-decoration: none; border-radius: 8px; transition: color var(--pvb-dur-state) var(--pvb-ease-state); }
        .pvb-settings-link:hover { color: var(--pvb-accent-hover); text-decoration: underline; }
        .pvb-settings-link:active { color: var(--pvb-accent-pressed); }
        @media (max-width: 639px) {
          .pvb-filter-groups { gap: var(--pvb-space-2); }
          .pvb-customer-table th, .pvb-customer-table td { padding-top: 12px; padding-bottom: 12px; }
          .pvb-settings-link { padding: 12px 0; }
        }
      `}</style>

      <s-section>
        {/* Filters - Polaris segmented button groups */}
        <div className="pvb-filter-groups">
          <s-button-group variant="segmented">
            {[7, 14, 30, 60].map((d) => (
              <s-button
                key={d}
                variant={days === d ? "primary" : undefined}
                onClick={() => window.location.href = `?days=${d}${repeatOnly ? "&repeat=true" : ""}`}
              >
                {d} days
              </s-button>
            ))}
          </s-button-group>

          <s-button-group variant="segmented">
            <s-button
              variant={!repeatOnly ? "primary" : undefined}
              onClick={() => window.location.href = `?days=${days}`}
            >
              All
            </s-button>
            <s-button
              variant={repeatOnly ? "primary" : undefined}
              onClick={() => window.location.href = `?days=${days}&repeat=true`}
            >
              Repeat Buyers
            </s-button>
          </s-button-group>
        </div>

        {customers.length > 0 ? (
          <>
            <div className="pvb-cust-card">
            <div className="pvb-cust-scroll">
            <table className="pvb-customer-table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th className="pvb-cust-num">Second Opinions Shared</th>
                  <th className="pvb-cust-num">Second Opinion Orders</th>
                  <th className="pvb-cust-num">Revenue</th>
                </tr>
              </thead>
              <tbody>
                {customers.map((c, idx) => {
                  const numericId = c.customerId.split("/").pop();
                  return (
                    <tr key={idx}>
                      <td>
                        <a
                          href={`shopify:admin/customers/${numericId}`}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {c.displayName}
                        </a>
                        {c.isRepeat && <span className="pvb-repeat-badge">Repeat</span>}
                      </td>
                      <td className="pvb-cust-num">{c.boards}</td>
                      <td className="pvb-cust-num">{c.orders}</td>
                      <td className="pvb-cust-num pvb-cust-rev">{formatCurrency(c.revenue)}</td>
                    </tr>
                  );
                })}
                {guestBoards > 0 && !repeatOnly && (
                  <tr>
                    <td><span className="pvb-cust-guest">Guest shoppers</span></td>
                    <td className="pvb-cust-num">{guestBoards}</td>
                    <td className="pvb-cust-num pvb-cust-dash">—</td>
                    <td className="pvb-cust-num pvb-cust-dash">—</td>
                  </tr>
                )}
              </tbody>
            </table>
            </div>

            {guestCount > 0 && !repeatOnly && (
              <p className="pvb-guest-note">
                + {guestCount} guest checkout{guestCount !== 1 ? "s" : ""} on board orders (not shown)
              </p>
            )}
            </div>
          </>
        ) : (
          <p className="pvb-empty">
            {repeatOnly
              ? "No repeat board buyers yet in this period."
              : guestBoards > 0
                ? `${guestBoards} Second Opinion${guestBoards !== 1 ? "s" : ""} shared by guest shoppers, none by logged-in customers in this period.`
                : "No boards shared yet in this period."}
          </p>
        )}

        <Link to="/app/settings/customers" className="pvb-settings-link">
          Tag past board buyers →
        </Link>
      </s-section>

      <s-text tone="subdued" variant="bodySm">
        Names come from Shopify when this page loads. The app stores only Shopify IDs.
      </s-text>
    </s-page>
  );
}

export const headers = (headersArgs) => {
  return boundary.headers(headersArgs);
};
