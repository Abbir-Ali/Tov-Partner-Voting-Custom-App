# Replacing Swym Wishlist Plus: Feature Parity Plan (Metaobjects)

18 Nov 2026 · Owner: Abbir · Builder: PVB Lead (Kiro Crew) · Hosting: TOV backend team

## Goal

TOV can switch Swym off without anyone noticing a missing feature: customers, marketing or the admin team. The Partner Voting Board comes on top, through the same heart icon.

## Decision

- **Storage: Shopify metaobjects and metafields. No database.**
- **Events and reports: BigQuery**, which TOV already uses for all tracking.
- **Alerts and emails: Klaviyo flows**, triggered by events our app sends.

Why this holds up, using Swym's own dashboard (last 7 days, 11–18 Nov 2026):

- 16,443 wishlist actions in 7 days is about 2,350 a day, or 1–2 a minute.
- Shopify Plus gives the app 1,000 API points a second, and a save costs about 11, so roughly 90 saves a second.
- Even a sale day at 50× normal stays far below that limit.
- Shared wishlists: only 2 in 7 days, so boards and voting add very little load.

## 1. What Swym does today, and how we match it

### A. Storefront (customers)

| Swym feature (seen in TOV's Swym) | Our app | Status |
|---|---|---|
| Add to Wishlist heart on PDP | Our heart block (theme app extension) replaces Swym's | Exists (save to board) |
| Heart on collection cards | Same block on cards | To build |
| Floating button / header launch point | Header link + floating button blocks | Partly (pill) |
| Wishlist page | Wishlist page via App Proxy or theme section | To build |
| Multiple named lists ("Saved For Me", "My Wishlist", custom names) | Lists with names, private or public | To build |
| Guest saving (shown as Anonymous) | Saved in the browser; moves into the account on login | Exists for boards |
| Same list on every device when logged in | Customer metafield | To build |
| **Smart Save** (98% of Swym's saves) | Auto-save after N visits to the same product page; on/off and N set in admin | To build |
| Save for later (from cart) | Cart button → "Saved for later" list | Phase 2 (Swym shows 0% use) |
| Share wishlist: copy link, email | Share sheet (WhatsApp, Messages, Email, Copy link) | Exists, plus partner voting on top |

How Swym's Smart Save works: it automatically adds products to the wishlist if a shopper visits the same product page three times or more. One merchant complained that "Smart Save" had been enabled automatically without their knowledge, adding products to wishlists based on shopper interactions rather than an explicit click. So ours is off by default, switched on in admin, with the threshold set there. Reports split saves into Smart and Manual, the way Swym does.

### B. Klaviyo alerts (marketing)

TOV runs 5 live Swym alerts through Klaviyo:

| Alert | Swym rule | Our trigger | Klaviyo event we send |
|---|---|---|---|
| Wishlist reminder | 24 h after a save | Klaviyo flow with a 24 h delay; skip if purchased | `Added to Wishlist` |
| Price drop | Price drops 10% or more | `products/update` webhook → compare with the last price → every saver of that variant | `Wishlist Product Price Drop` |
| Back in stock | On restock | `inventory_levels/update` webhook → variant goes from 0 to more than 0 → savers | `Wishlist Product Back In Stock` |
| Low stock | Under 5 units | Same webhook → crosses below the threshold → savers | `Wishlist Product Low Stock` |
| Shared wishlist | Immediately on share | Share action | `Wishlist Shared` (and our board events) |
| Saved for later, Frequently browsed | Draft in Swym (not live) | Phase 2 | — |

Why our own events: Klaviyo's built-in flows can't be reused here. Custom metrics cannot be used to trigger a back in stock flow. Wishlist apps solve it by sending their own events, and flows are built on those; for example, product events fire for all customers who wishlisted a given product and are sent in bulk. Thresholds (10%, 5 units) live in our admin settings.

To find "every saver of a variant", we keep a small **saver index** per product (see section 2).

### C. Admin and reports (TOV team)

| Swym screen | Our app | Data source |
|---|---|---|
| Analytics: sessions, wishlist-to-site rate, actions, products, wishlisted value, attributed sales, save type split | Home and Analytics pages | BigQuery |
| Metrics: top shoppers, popular products, running out soon | Analytics page | BigQuery + saver index + Shopify inventory |
| Reports: Product, Wishlist Activity, Shared Wishlists, Sent Alerts, Purchases, with date range and CSV export | Reports page with tabs and export | BigQuery (Sent Alerts from Klaviyo) |
| Customers ("Online Sales Experience"): each customer's saves, "Have not purchased", high-value flag | Customers page | Customer metafields + BigQuery |
| Shopper segments: saved but not bought, on sale, selling out, back in stock | Klaviyo segments built on our events (no app screen needed) | Klaviyo |
| Marketing: alert list with live status and "Edit flow in Klaviyo" | Settings → Notifications (exists), plus alert toggles and thresholds | App settings + Klaviyo |
| Configurations: button look, placement | Theme editor blocks + Settings → Vote page | Exists, extend |
| "Ask anything" agent | Sidekick tools (exist), extended to wishlist questions | BigQuery + metaobjects |
| Integrations beyond Klaviyo (Flow, Omnisend, Attentive, Meta Ads, Postscript, PushOwl) | Not used by TOV today → not in scope | — |

## 2. Where the data lives

| Data | Shopify storage | Notes |
|---|---|---|
| A logged-in customer's saves and list names | Customer metafield `$app:pvb.wishlist` (JSON) | Liquid reads it directly, so hearts show the right state with no API call. One write per save. Limits: 200 items and 10 lists per customer by default, changeable in admin Settings. |
| Named lists that are shared or public | Metaobject `$app:pvb_list` (handle = share token) | Created only when a list is shared or made public. |
| Saver index per product | Metaobject `$app:pvb_product_savers` (handle = product ID): `[{customerId, variantId, savedAt}]`, plus last price and last stock | Used for alerts, "running out soon" and popular counts. The most-saved product has 117 savers, which is small. |
| Boards and voters (partner voting) | `$app:pvb_board`, `$app:pvb_voter` | As in the metaobjects migration plan. |
| Settings | `$app:pvb_settings` | Includes Smart Save, alert thresholds and the Klaviyo key (encrypted). |
| Guest saves | Browser only | Moved into the account on login. Guests can't get emails anyway. |
| Every action (saves, removes, views, shares, votes, alerts, orders) | **BigQuery** | Reports and analytics. |

## 3. BigQuery: what we give the backend team, and what we need back

### What our app sends (one row per event)

| Field | Example | Notes |
|---|---|---|
| `event` | `wishlist_item_added`, `wishlist_item_removed`, `wishlist_viewed`, `list_created`, `list_shared`, `smart_save`, `board_shared`, `board_opened`, `vote_cast`, `voting_completed`, `results_opened`, `cart_from_board`, `alert_event_sent`, `checkout_completed` | Fixed list |
| `occurred_at` | timestamp (UTC) | |
| `shop` | `tovfurniture.myshopify.com` | Retail and B2B stores kept apart |
| `customer_id` | Shopify customer GID, or empty | Logged-in only |
| `visitor_id` | anonymous browser ID | For guests |
| `product_id`, `variant_id`, `sku` | | |
| `price`, `currency` | at the time of the event | For "wishlisted value" |
| `list_id`, `board_id` | | |
| `save_type` | `manual` / `smart` / `save_for_later` | Swym's split |
| `channel` | `whatsapp`, `email`, `copy_link`… | Shares |
| `order_id`, `order_value` | | Attribution |
| `meta` | JSON | Anything extra |

### Answers so far (18 Nov 2026)

1. **How events reach BigQuery:** client-side, through TOV's existing tracking (clicks, swipes, impressions). Our storefront code and Web Pixel send the events above from the browser.
2. **Orders are not in BigQuery.** Instead, we send a `checkout_completed` event from our Web Pixel when the order contains items added to the cart by our app.
   - Items added from a wishlist, board or results page carry a hidden line-item property (for example `_pvb_source=wishlist|board`) so the event can say which items came from us. M0 checks that the pixel's checkout event exposes these properties.
   - **Direct revenue:** the value of items in the order that our app added to the cart.
   - **Influenced revenue** (closest to Swym's "attributed value"): BigQuery joins `checkout_completed` with earlier `wishlist_item_added` events for the same customer or visitor and variant, within a set window (for example 30 days).

### Still open for the backend team

3. **Read access:** a service account that can read our events, so the app's Analytics, Reports and Sidekick pages can show numbers.
4. Table or dataset naming they want, and how long data is kept.
5. Server-side events: a few events happen on our server, not in a browser: alert sent, partner vote saved, order webhook. Can these go to the same pipeline (for example an HTTP collector endpoint), or should the app send them from the browser only?

### What we need back

- Our events accepted by their client-side pipeline (and an answer on server-side events).
- Read access for our app to our events (and, optional, the product catalog).
- Saved views we'll define with them: daily metrics, product report, activity, shared lists, purchases and attribution.

## 4. Klaviyo: what TOV's Klaviyo needs

- Our app's private API key, entered in app Settings → Notifications (this already exists).
- Five flows rebuilt on our events: reminder, price drop, back in stock, low stock, shared wishlist. The Swym flows stay live until switch-over day.
- Confirmed 18 Nov 2026: TOV's Klaviyo already runs flows on custom events.

## 5. Switch-over plan (no gap for customers)

1. Build and test everything on the dev store, then on the live store hidden behind a setting.
2. Ask Swym for the full export when the app is nearly ready.
3. Import the export: logged-in customers' lists go into customer metafields and the saver index. Guest lists can't be matched, as expected.
4. Turn on our Klaviyo flows; turn off Swym's flows the same day.
5. Swap Swym's heart for ours in the theme; remove Swym.
6. Compare our numbers with Swym's last weeks for 2–4 weeks.

## 6. Build phases

| Phase | Scope |
|---|---|
| P1: Parity core | Heart on PDP and cards, wishlist page, named lists, guest → login merge, customer metafield storage, Smart Save (admin toggle), share, saver index, BigQuery events |
| P2: Alerts | Klaviyo events: added, price drop, back in stock, low stock, shared; admin thresholds |
| P3: Admin and reports | Analytics, Reports with CSV export, Customers page from BigQuery; Sidekick wishlist tools |
| P4: Switch-over | Swym import, flows swap, theme swap, uninstall Swym |
| Later | Save for later, frequently browsed, other integrations if TOV asks |

Partner voting (existing) moves onto metaobjects as part of P1 (see the metaobjects migration plan).

## Open items

- Backend team: BigQuery questions 3–5 in section 3 (1 and 2 answered).
- ~~Klaviyo custom-event flows~~: confirmed, they run today.
- ~~Per-customer limits~~: confirmed, 200 items and 10 lists by default, adjustable in admin Settings.
- M0 test on the dev store: real Shopify timing per call, and the customer metafield size limit.
