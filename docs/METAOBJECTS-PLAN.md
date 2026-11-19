# Partner Voting Board: Switch from Postgres to Shopify Metaobjects

Handoff plan, 17 Nov 2026. Owner: Abbir. Builder: PVB Lead (Kiro Crew). Hosting: TOV backend team.

> **On hold (18 Nov 2026).** After the meeting with Daniela, the scope may grow. The app could replace Swym as TOV's wishlist (one heart icon, private and public wishlists, existing Swym data imported) and keep the partner voting on top. At that scale, a database is the stronger fit, so don't start M0 until management picks: metaobjects (this plan) or the app's own database.

## Decision in one line

The app keeps its server but drops the database. All board, vote and settings data moves into app-owned metaobjects on TOV's Shopify Plus store. Shopify access tokens come from the client credentials grant instead of a stored session.

## Why now

- Nothing is in production yet, so there's no live data to migrate. Dev data on the personal store can be dropped.
- Every new feature adds more Prisma code. Switching now costs the least.
- Hosting is being set up now, and the backend team doesn't want to run a database.

## What changes, table by table

| Today (Prisma) | After (Shopify) | Notes |
|---|---|---|
| `Session` | No storage. Admin uses token exchange with in-memory sessions. Proxy, webhooks and jobs get a token with the **client credentials grant** (24h, cached in memory). | Works because the app and all TOV stores are in TOV's organization. Tokens are cached per store. See Risk 1. |
| `ShopSettings` | 1 entry of `$app:pvb_settings` (handle `main`) | `copy`, `reasonChips`, `setupGuide` become JSON fields. The Klaviyo key stays encrypted with an env secret. |
| `Board` + `BoardItem` | 1 entry of `$app:pvb_board` per board. Handle = `shareToken`. | Items are a JSON field: `[{productId, variantId, position}]` (max 12). `ownerToken`, `groupToken`, `creatorKey`, `status`, `customerId` are **filterable** fields so they can be looked up. |
| `Voter` + `Vote` | 1 entry of `$app:pvb_voter` per voter. Handle = voter `token`. | Votes are a JSON field on the voter: `{variantId: {verdict, reason, reasonText, note}}`. Each voter writes only their own entry, so group voters can't overwrite each other. `board` is a filterable reference field. |
| `AnalyticsEvent` (board events) | Timestamps and counters on the board/voter entries | `board_shared`, `partner_opened`, `vote_completed`, `results_opened` and `notify_sent` already have matching columns (`sharedAt`, `openedAt`, `completedAt`…). |
| `AnalyticsEvent` (orders) | `orders/create` writes `$app:pvb.board` on the order and adds the total to the board's `order_count` / `revenue_cents` | The order metafield also handles idempotency: skip orders that already have it. This replaces `@@unique([shop, orderId])`. |
| `AnalyticsEvent` (storefront pixel: impressions, saves, drawer, share channel, results adds) | One `$app:pvb_daily_stats` entry per day (handle `2026-11-17`) with a JSON counter map | Events are counted in memory and flushed every 5 minutes. **Decision needed**, see Risk 3. |

Limits checked against the Shopify docs: up to 1,000,000 entries per definition and 40 fields per definition. The largest definition (board) needs about 28 fields. Lookups by token use the handle or filterable fields: `metaobjectByHandle` and `metaobjects(query: "fields.owner_token:…")`.

## What stays the same

- The App Proxy routes, vote page, results page, theme app extension, Web Pixel, Klaviyo notifications and admin screens. The goal is to keep current function names in `app/models/*` and swap what's inside them, so routes barely change.
- Business rules: 30-day expiry, max items, max shares per day, group voting, hide prices.

## Risks and decisions

1. **App ownership (resolved 17 Nov).** Abbir hands the code to the backend team. They push it to TOV's repo, deploy it, create the app in TOV's organization and install it on TOV's stores (retail and B2B). All of TOV's stores are in that same organization, so the client credentials grant works on every one and no token storage is needed. Tokens last 24 hours, are requested per store and are cached in memory. Reminder for the backend team: create the app in the Dev Dashboard of TOV's organization, not in a separate Partner account. Abbir tests on his personal dev store until handover.
2. **Admin lists and dashboards get slower.** Metaobjects can only be sorted by id, type, updated_at or display name, and there's no `COUNT` or `GROUP BY`. Plan: boards list sorted newest first (id order ≈ share order), filters on filterable fields, and dashboard/Analytics/Sidekick totals computed from paged reads and cached for 10 minutes. Above a few thousand boards, switch the totals to a bulk operation.
3. **Storefront analytics fidelity (decision for Abbir/management).** Raw pixel events (every button impression) can't be stored per event in metaobjects. The options:
   - **A (recommended):** daily counters in `pvb_daily_stats`, plus Klaviyo/GA4 for detail. The dashboard shows daily totals, not per-visitor rows. If a server restarts before a flush, up to 5 minutes of counts can be lost.
   - **B:** drop storefront events from the app admin. Board, vote, notification and order numbers stay in the app because they live on the board/voter entries. Only the storefront funnel (impressions, saves, drawer opens, share taps, results adds) moves out. The Web Pixel sends those events to GA4 and, where useful, Klaviyo, and the A/B readout pulls saves from GA4. Check that TOV's GA4 property and Klaviyo account are set up to receive custom events.
4. **Board-level counters with group voting.** Two voters finishing at the same moment could race on board fields. Plan: don't store board `status` or vote counts. Derive them from the voter entries when reading. Rate limits move to the voter entry.
5. **Expiry cleanup.** Metaobjects don't expire on their own. A protected endpoint (`POST /jobs/cleanup`, secret header) deletes expired boards and their voters, and expired boards are refused when someone opens them. Who calls the endpoint daily (in order of preference):
   - The backend team's server cron (waiting for their answer).
   - A Shopify Flow workflow on each store: scheduled daily trigger plus a "Send HTTP request" action. No backend work is needed for this one.
   - The app calls it on itself once a day (timer in the server process plus a check on admin load). This is the last resort, because it doesn't run while the server is down.
6. **Rate limits.** Shopify Plus has higher Admin API limits, and a vote is one read plus one write. Add retry on `THROTTLED` in the shared GraphQL helper.

## Build tasks (PVB Lead, one at a time, STOP after each)

Work on branch `task-14-metaobjects`. Each task ends with the reviewer step and a browser test on the personal dev store before the next one starts.

- **M0: Spike (go/no-go).** Get a client credentials token on the dev store. Define `$app:pvb_board` in `shopify.app.toml`. Create one entry, then read it by handle and by a filterable field. Log timings. If any of this fails, stop and report.
- **M1: Auth without a DB.** `app/services/admin-token.server.js` (client credentials, in-memory cache, refresh before 24h). Switch `shopify.server.js` to memory session storage. Proxy, webhook and job code uses the new token helper.
- **M2: All definitions.** `pvb_settings`, `pvb_board`, `pvb_voter`, `pvb_daily_stats` and the order metafield `$app:pvb.board`, all in `shopify.app.toml`. Admin access read-only, no storefront access.
- **M3: Shared data layer.** `app/models/store/graphql.server.js` (query helper, throttle retry, field mapping) plus the settings repository. Settings pages work again.
- **M4: Boards, voters and votes.** Rewrite `board.server.js`, `voter.server.js` and `vote.server.js` on metaobjects. The vote page, results page, group link and share flow work end to end.
- **M5: Events and orders.** Board timestamps, daily stats buffer (Option A unless decided otherwise), and the orders webhook with idempotency via the order metafield.
- **M6: Admin and Sidekick.** Boards list, board detail, Home, Analytics, Customers, audit and Sidekick tools on the new layer, with caching.
- **M7: Cleanup job.** `/jobs/cleanup` endpoint, cleanup on uninstall, and expired-board checks on read.
- **M8: Remove Prisma.** Delete `prisma/`, `db.server.js` and Prisma packages. Update the seed/clear scripts, `Dockerfile`, the `setup` script, `.env.example` and README.
- **M9: Full regression** using `docs/TESTING.md`, then merge.

## For the backend team (hosting)

- No database. The server is stateless apart from short in-memory caches, so it can restart freely.
- Env vars: `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `SHOPIFY_APP_URL`, `SCOPES`, `SHOP_CUSTOM_DOMAIN`, the encryption key for the Klaviyo key, and `JOBS_SECRET`. The final list comes in M8.
- One daily cron: `POST {APP_URL}/jobs/cleanup` with header `x-jobs-secret`.
- Node 22.12+, `npm run build` then `npm run start`. Expose HTTPS. Shopify calls the app for the admin, the App Proxy and webhooks.
- If more than one instance runs, the 5-minute stats buffer exists once per instance. That's fine, because every flush adds to the day's totals.

## Filter index lag (~3s)

Shopify's metaobject filter index is eventually consistent. A filter query (`metaobjects(query: "fields.status:DRAFT")`) returns 0 results for about 3 seconds after creating or updating an entry, even though `metaobjectByHandle` finds it immediately.

Measured on 19 Nov 2026 (filter-probe.mjs): 0 results at 0s, 1 result at 3s, for all tested fields and both quoted and unquoted filter syntax.

**Design rules:**

- **Hot paths must not depend on a filter right after a write.** Use handles.
- **Owner's results link:** carries the board handle plus the owner token. Load by handle, then check that the owner token matches (timing-safe). No `owner_token` filter on this path.
- **Group link:** carries the board handle plus the group token, checked the same way.
- **Voters:** the board entry keeps a JSON list of its voter handles, so voters load by handle. `board_handle` stays filterable for admin views and cleanup only.
- **Filters are fine where a few seconds' lag doesn't matter:** admin lists, the daily share-limit count by `creator_key` (it may undercount by a share or two for ~3s; accepted), and cleanup jobs.

## Open questions

1. ~~Same organization?~~ Yes, all TOV stores are in TOV's organization. (Risk 1, resolved)
2. Analytics: Option A or B? (Risk 3)
3. Backend team: can your hosting run one daily scheduled call (cron)? If not, we use Shopify Flow. (Risk 5)

## Uninstall behavior

Not officially documented. Shopify forum reports (2025–26) say uninstall deletes the app-owned definitions and the entries are cleaned up later and asynchronously. Plan for both: on reinstall, settings may be missing (defaults apply) or still present.

The `app.uninstalled` webhook clears the in-memory cache; it does not try to write to the metaobject (no API access at that point). If entries persist, the next install reads them; if they're gone, defaults apply.
