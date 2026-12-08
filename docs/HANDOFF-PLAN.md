# Handoff Plan: Metaobjects Migration + Swym Replacement

18 Nov 2026 · Owner: Abbir · Builder: PVB Lead (Kiro Crew) · Reviewer: Claude
Related docs: `docs/SWYM-PARITY-PLAN.md` (what to build), `docs/METAOBJECTS-PLAN.md` (storage details).

## How we run this

- One handoff at a time. Claude (claude.ai project) writes `.kiro/handoff/prompt.md`; Abbir sends "run the handoff" to Claude Code; Claude Code builds, runs the checks and its reviewer, then commits on the task branch, merges into main with `--no-ff` and pushes; Claude then reviews the code and does the browser checks.
- If Claude's review or browser check finds a problem, the next handoff fixes it.
- Each prompt is finalized only after the previous handoff is reviewed, because the code changes between steps. This file holds the scope, files and checks for every handoff, so nothing gets lost.
- Rules from `.kiro/steering/project.md` still apply: build limits, `*.shared.js` for client code, Admin-first settings, `docs/TESTING.md` kept current.

## Order (updated 26 Nov 2026)

1. **Finish the app:** H07 (admin real data) ✓ → H06 (analytics layer) ✓ → H08 (jobs) ✓ → H09 (remove Prisma) → H10 (regression), H14 BigQuery as soon as the backend sends details, H15 Klaviyo wishlist alerts, H16 reports, H19 GDPR, plus any extra improvements management asks for.
2. **H20:** deploy for TOV staging (the backend team hosts the app).
3. **H21a:** Klaviyo on Abbir's personal account. **H21b:** Klaviyo on TOV's account.
4. **H22:** QA round on TOV staging.
5. **H17:** Swym import, **last** (the Swym export isn't requested yet, on purpose).
6. **H18:** switch-over to live.

## What the code looks like today (18 Nov 2026)

**Branch:** `task-14a` has uncommitted work. The vote page, share sheet, board drawer CSS, orders webhook and seed script are modified. New files: `order-attribution.server.js`, three scripts, and Playwright tests. **This must be finished and committed first (H00)**, before any migration work.

**Storage today (Prisma/Postgres):** 7 tables. These are `Session`, `ShopSettings`, `Board`, `BoardItem`, `Voter`, `Vote` and `AnalyticsEvent`.

**Who uses the database:**

| Layer | Files | DB use |
|---|---|---|
| Models (keep their exported function names) | `board.server.js` (6 exports), `voter.server.js` (11), `vote.server.js` (3), `settings.server.js` (15), `events.server.js` (6) | All reads and writes. 3 transactions (create board, submit vote, voter update). |
| Admin services | `audit.server.js` (1,208 lines), `dashboard.server.js` (853), `sidekick.server.js` (810) | Heavy reads, `groupBy` and `aggregate` on boards, items, votes and `AnalyticsEvent` |
| Other services | `notify.server.js`, `pixel.server.js`, `storefront-config.server.js`, `order-attribution.server.js` | Settings, voters, events |
| Routes using `db` directly | `app._index.jsx`, `pixel.e.jsx`, `proxy.api.boards.$token.join.jsx`, `webhooks.app.*` | Mixed |
| Auth | `shopify.server.js` (Prisma session storage), 8× `authenticate.public.appProxy`, 3× `authenticate.webhook`, `pixel.e.jsx` checks the session table | Sessions |

**Already Shopify-native (keep):**
- The storefront config is stored in an app metafield that the theme reads (`app.metafields.pvb.config`).
- Guest saves are kept in `localStorage` (`pvb:board:v1`).
- Order attribution reads the `_pvb_board` cart attribute.
- The Web Pixel extension and the theme app extension (`save-to-board`, `board-drawer` blocks).

**Scripts that use Prisma:** `seed-dashboard`, `seed-group`, `clear-board-data`, `backfill-board-orders`, `time-boards`, `show-events`, `check-webhooks`. Each one is rewritten or removed in H09.

## Phase A: Move the existing app off Postgres

| # | Handoff | Scope | Main files | Done when |
|---|---|---|---|---|
| **H00** | Close Task 14a | Finish the uncommitted work, then lint, builds and the Playwright test. Abbir runs the browser test, then commit and merge `task-14a` into `main`. | Current changes only | `main` is clean and has 14a |
| **H01** | M0 spike (go/no-go) | Prove the risky parts on the dev store, with no changes to models: the client-credentials token; a test metaobject read by handle and by filterable field (with timings); the size and write time of a customer metafield holding 200 items; Liquid reading that metafield; the pixel `checkout_completed` event showing line-item properties and cart attributes. | `scripts/m0/*`, `shopify.app.toml` (test definition), temporary debug block, pixel console log, `docs/M0-RESULTS.md` | `docs/M0-RESULTS.md` shows numbers and a go/no-go per item |
| **H02** | Auth without a database | Get tokens with the client-credentials helper (cached per shop), use in-memory session storage for the embedded admin, and give proxy and webhook routes an admin client per shop. Fix the `pixel.e.jsx` session check and the uninstall webhook. | `app/services/admin-token.server.js` (new), `shopify.server.js`, proxy routes, webhooks, `pixel.e.jsx` | Admin, vote page and webhooks work after a server restart, with the session table unused |
| **H03** | Definitions + data layer | All definitions in `shopify.app.toml`: `pvb_settings`, `pvb_board`, `pvb_voter`, `pvb_list`, `pvb_product_savers` and the customer metafield `$app:wishlist`. Shared GraphQL helper: throttle retry, metaobject CRUD, JSON field mapping, query by handle and by filter. | `app/lib/store.server.js` (new), `shopify.app.toml` | The helper's unit script creates, reads, updates and deletes each type |
| **H04** | Settings on metaobjects | Rewrite `settings.server.js` on `pvb_settings`, with the same 15 exports. The Klaviyo key stays encrypted. | `settings.server.js` | Every Settings page saves and reloads |
| **H05** | Boards, voters, votes on metaobjects | Rewrite `board`, `voter` and `vote` models with the same exports. Votes go into each voter's entry. Board status is worked out from voters. Rate limits move to the voter entry and to share counts by creator key. Expired boards are refused on read. **Filter index lag:** hot paths use handles, not filters (see METAOBJECTS-PLAN.md). | 3 models, `proxy.api.boards.$token.join.jsx` | Share, vote (personal and group), results page and cart all work end to end |
| **H06** ✓ | Analytics layer | Replace `events.server.js` with an analytics layer that has two drivers: `log` (dev, now) and `pipeline` (BigQuery, set when the backend sends details). The pixel and proxy event endpoints and order attribution send through it. | `app/lib/analytics.server.js` (new), `services/events.server.js`, `order-attribution.server.js` | Events reach the log driver; nothing writes to Postgres |
| **H07a** ✓ | Admin: Boards, board detail, Customers | Rewrite `audit.server.js` reads on metaobjects: list, filters, search by voter name, summary counts with a 10-minute cache. **Done (H07, H07b2):** cached metaobject snapshot (`board-snapshot.server.js`), orders from Shopify (`_pvb_board`), no tokens in the admin, `admin-data-check.mjs`. | `audit.server.js`, `app.boards*.jsx`, `app.customers.jsx` | Boards list, filters and detail match the data |
| **H07b** ✓ | Admin: Home, Analytics, Sidekick | Board and vote numbers come from metaobjects. Event numbers come from the analytics read side: an empty state that says "Connect BigQuery" until H14. **Done (H07b2):** Home and Analytics boards, votes, orders, revenue and notify stats are real; event cards show "Event data appears here once BigQuery is connected." Sidekick moved to the board snapshot in H06. | `dashboard.server.js`, `sidekick.server.js`, `app._index.jsx`, `app.analytics.jsx` | Pages load with no database; event cards show the empty state |
| **H08** ✓ | Jobs | `POST /jobs/cleanup` (secret header) deletes expired boards and voters; also retries pending notifications, which today run on admin load. Uninstall cleanup. **Done (H08):** cleanup job with dry run and 250-delete cap, notify off Postgres, uninstall drops in-memory state, picker wishlist events; `docs/DEPLOY.md`, `jobs-check.mjs`. | `app/routes/jobs.cleanup.jsx` (new), `notify.server.js` | Cleanup removes expired test boards |
| **H09** | Remove Prisma | Delete `prisma/`, `db.server.js` and the Prisma packages. Rewrite the seed and clear scripts on metaobjects; remove scripts that are no longer needed. Update the Dockerfile, the `setup` script, `.env.example`, the README, `docs/TESTING.md` and the steering file's Architecture section. Keep the `pre-metaobjects` tag and `docs/FALLBACK-POSTGRES.md`. | Many | `npm run build` and lint pass with no Prisma anywhere |
| **H10** | Regression + merge | Full `docs/TESTING.md` run on the dev store, then merge into `main`. | — | All tests pass |
| **H23** ✓ (merged "Merge task-43-line-attribution (H23)") | Line-level attribution + Not For Us cart | Tag lines added from the results page, wishlist and suggestions with a hidden line property `_pvb_board: <boardRef>` (`/cart/add.js` with `properties`, then `/cart`, not the bare permalink). Board detail marks each line "From board" / "Added separately". Board revenue = board lines only, shown with the order total ("$279 of $878 from the board"); old orders keep the whole-order fallback, labelled. Sidekick uses the same split. Results page: quiet outline Add to Cart on "Not For Us" too, event `add_to_cart` with `verdict: no`. | results page bundle, `order-attribution.server.js`, `board-snapshot.server.js`, board detail, `sidekick.server.js` | Test order with board and non-board lines shows the split in the admin |
| **H23b** ✓ (merged "Merge task-44-board-orders (H23b)") | Board split and every order on a board | Analytics "Orders from Boards" shows "$502 of $646" or "$878 · whole order (old method)". A board keeps all its orders (`board.orders`, newest first, `board.order` stays the newest). Board detail lists every order with its line split; Boards list shows the newest order and "+N more" with the board total. | `board-snapshot.server.js`, `dashboard.server.js`, Analytics, Boards list, board detail | Board "rOOM IDEA" shows #1013 and #1012 |
| **H24** ✓ | Bug: vote page variants query fails | The app log shows `proxy.vote_page_variants` with `INVALID_VARIABLE` (35+ times on 3 Dec, also during `test:vote`). Find which of the three variant queries in `app/routes/proxy.$.jsx` (around the `log.error("proxy.vote_page_variants"` lines) sends a wrong variable (type, null, or GID vs numeric id), fix it, and log the failing query name with the code. The vote page must show variants as before and the error must stop. | `app/routes/proxy.$.jsx`, a check script, `docs/TESTING.md` | No `proxy.vote_page_variants` errors in `logs/app.log` after a `test:vote` run; vote page unchanged |

## Phase B: Swym parity

| # | Handoff | Scope | Needs |
|---|---|---|---|
| **H11** ✓ | Wishlist storage | Logged-in customer: saves go to the customer metafield through proxy endpoints (add, remove, list); hearts render from Liquid; guest list moves into the account on login; saver index updated on each save. Limits (200 items, 10 lists) set in Settings. **Done:** customer-metafield wishlist with proxy endpoints and guest merge (merge `501b247`). | H03 |
| **H12** ✓ | Wishlist UI | Heart on collection cards, header link and floating button, wishlist page with named lists (create, rename, delete, move), public/private lists, share a list and send it to partner voting. **Done:** collection hearts and list picker, wishlist page with named lists and product view, public lists, "Get a Second Opinion" from a list (merges `135e466` to `9686e16`, last H12c7 on `task-36-h12-wrap`). | H11 |
| **H13** ✓ | Smart Save | Off by default. Admin toggle and threshold (default 3 visits). Theme counts product page visits and saves with `save_type: smart`. **Done:** lazy `pvb-smart.js`, Undo toast, "Saved for you", exclude tag = save but not share (merge `a76a034`). | H11 |
| **H14** | BigQuery events | Pipeline driver: browser events through TOV's tracking, server events through the backend endpoint, using the event schema in the parity plan. `checkout_completed` from the pixel. Read side for the admin. | Backend details |
| **H15** ✓ (H15a + H15b merged) | Klaviyo wishlist alerts | `Added to Wishlist`, `Wishlist Shared`. Webhooks `products/update` and `inventory_levels/update` (adds the `read_inventory` scope) → price drop, back in stock and low stock events to savers. Thresholds in Settings. **H15a (added + shared events) done; H15b (price drop, back in stock, low stock) done.** | H11, H03 |
| **H16** | Reports | Analytics, Reports tabs (Product, Activity, Shared, Alerts, Purchases) with CSV export, Customers page, Sidekick wishlist tools, all from BigQuery. | H14 |
| **H17** | Swym import (**last**, see Phase C) | Script reads Swym's export: dry run first, then writes customer metafields and the saver index, with a report of skipped rows. **Moved to the end** (26 Nov): when everything else is about 80%+ ready. Test import on staging first, final export on switch-over day. The Swym export isn't requested yet, on purpose. | Swym export |
| **H18** | Switch-over | Runbook and setting to switch on the live store: theme swap, Klaviyo flows swap, then uninstall Swym. | Everything above |
| **H19** ✓ (merged "Merge task-47-gdpr-webhooks (H19)") | GDPR webhooks | **Done (H19):** the three webhooks, `gdpr.server.js`, `gdpr-check.mjs`; live after the Shopify app deploy. `customers/redact`: delete the wishlist metafield, the customer's `pvb_list` mirrors, their saver index entries and boards with that `customer_id` (check: a test customer's data is gone, public links 404). `customers/data_request`: collect the same data for the merchant (check: payload lists the test customer's lists and boards, no other customer's data). `shop/redact`: delete all app metaobjects and settings for the shop (check: dev shop has no `pvb_*` entries afterwards). All three use `authenticate.webhook`. | H11, H12 |

## Phase C: Staging, Klaviyo, QA (added 26 Nov)

| # | Handoff | Scope | Needs |
|---|---|---|---|
| **H20** | Deploy for TOV staging | **The backend team hosts the app.** Write a deploy handover doc: env vars, Dockerfile, build/start commands, health check, a single-instance requirement (in-memory keyed lock and caches) or Redis later, logs to stdout as well as files, and a public URL for App Proxy and webhooks. Install on **TOV's staging Shopify store** (separate store with TOV's theme and products). Set up TOV theme selectors (`product-card.tov-card`) and the compact PDP heart there. | Phase A done, backend hosting |
| **H21a** | Klaviyo on Abbir's account | Set up and test every customer email: voting done, wishlist alerts (price drop, back in stock, low stock), wishlist shared, Added to Wishlist events. Flows and templates in TOV style. Switching accounts = changing the Klaviyo key in app Settings (encrypted); no code change. | H15, H20 |
| **H21b** | Klaviyo on TOV's account | Move the flows and templates to TOV's Klaviyo once Abbir is satisfied, with test profiles only and no real customer sends. | H21a |
| **H22** | QA round on TOV staging | Usman, Fawad and Alex: a full `docs/TESTING.md` run plus a QA checklist doc. Bugs are fixed in follow-up handoffs. | H20 |
| **H17** | Swym import | Last, see Phase B row. | Swym export |
| **H18** | Switch-over to live | See Phase B row. | Everything above |

## Waiting on others

| Item | From | Blocks |
|---|---|---|
| BigQuery service account, dataset/table names, retention, server endpoint and auth | Backend team | H14, H16 |
| Swym full export | Swym support, requested when the app is nearly ready (not requested yet, on purpose) | H17 |
| App hosting and TOV staging store | Backend team | H20, H22 |
| Production app created in TOV's organization (Dev Dashboard) | Backend team | Live install only |


## Backlog

- Vote bundle near limit (37.3 KB of 40 KB); trim before adding new vote-page features.
- pvb-share.js is 27,986 / 28,000 B. Any share-sheet change needs a size plan first.
- my-boards first request ~5 s through the dev tunnel (1–2 s server). Re-measure on production hosting.
- Heart colour picker in Settings (with the layout/template settings work).
- **Line-level order attribution** (from Abbir, 26 Nov): today `_pvb_board` tags the whole order; test order #1012 had 3 lines and only one came from the board. Planned as **H23**.
- **Add to Cart on "Not For Us"** (results page), like Maybe: quiet outline button, event `add_to_cart` with `verdict: no`. Planned as part of **H23**.
- **Smart suggestions on rejection:** up to 3 "Try instead" pieces per rejected/maybe piece, fixing the stated reason (Color → other colors, Size → other sizes, Price → cheaper similar, Style/Material/Comfort → related picks). Tiers: same product's variants → TOV curated (Search & Discovery / `pvb.alternatives` metafield) → Shopify `productRecommendations`. Hard rules: in stock, not excluded, not on the board, live price, max 3, says why, nothing if nothing passes. Add to Cart (line-tagged) and Add to Board. Measure shown / clicked / ordered per tier; Settings toggle per tier. Needs TOV catalog answers first (canvas board 17, proposal of 17 Nov).
- **Your loved fabric swatches** (from Dalia and Abbir, 3 Dec): a separate section on the wishlist page that shows every fabric swatch the shopper has ordered. Click a swatch: a modal opens with the products linked to that swatch (from the swatch product's metafield that lists the products using this fabric), each with Add to cart (or open product). Same look as the Stitch wishlist screens. Later, separate item: a Klaviyo email flow with the same "pieces in your swatches" idea (with H21a). Open questions (Abbir answers when this work starts): 1) which metafield on the swatch product lists the products (namespace/key, type); 2) how a swatch is recognised in an order (product type, tag or collection); 3) order access: reading past orders needs order scope + protected customer data (fine on the dev app; on TOV with the custom-distribution production app).

## Phase UI: Stitch revamp

The Google Stitch screens (`design/stitch/`, system in `design/stitch/DESIGN.md`) change only the look: frosted glass surfaces, Terracotta accent, warm editorial type, light and dark. Data, endpoints and behaviour stay as they are. UI01 comes first; every other row needs UI01. Rows with no shared files can run at the same time. Build limits stay as they are (on-page ≤ 10,000 B, lazy ≤ 25,000 B, `pvb-share.js` ≤ 28,000 B, vote page ≤ 20 KB); a row that cannot fit stops and asks. Design-system sheets (`design-system-sheet`, `component-sheet-light-mode`, `component-sheet-dark-mode`) are the source for UI01, not rows. Any screen detail with no matching feature is marked "(needs Abbir: new feature)" and left out.

| # | Handoff | Scope | Files | Done when |
|---|---|---|---|---|
| **UI01** ✓ | Design base | Tokens as CSS variables: colours (accent, love, maybe, not-for-us, status), three glass surfaces with blur, borders, type (headings, body, buttons), radius 14–20 px, spacing, shadows, light and dark, and a `prefers-reduced-transparency` / no-`backdrop-filter` fallback to the solid colours. One file for the theme extension, one for the admin pages; the vote, results and wishlist bundles carry a slim token set at the top of their CSS (wishlist limit raised 22,000 B to 24,000 B by Abbir). Shared button, chip, card, modal and toast classes. No behaviour change. Stitch: design-system-sheet, component-sheet-light-mode, component-sheet-dark-mode | `extensions/pvb-theme/assets/pvb-tokens.css` (new), `extensions/pvb-theme/assets/pvb-board.css`, `app/styles/pvb-admin-tokens.css` (new), `app/routes/app.jsx`, `scripts/build-theme.js`, the vote, results and wishlist build scripts, `docs/TESTING.md` | Tokens load in the storefront and the admin; light/dark and reduced transparency change the colours with no layout shift; existing pages still render; build sizes within limits |
| **UI02** ✓ (Agent Studio; pvb-board.css only, pvb-button.js 2,587 B / 10,000, pvb-pill.js not rebuilt) | Product page: save heart | Save-to-board heart and pill on the product page, saved and unsaved states, focus ring. Stitch: product-page | `extensions/pvb-theme/blocks/save-to-board.liquid`, `theme-src/pill.js`, `theme-src/button.js`, `theme-src/entry-pill.js`, `theme-src/entry-button.js` | Product page matches the screen in light and dark; save and unsave work as before |
| **UI03** ✓ (merged by Agent Studio, team run) | Collection page: card hearts | Heart on collection cards, the header link and the floating button. Stitch: collection-page | `extensions/pvb-theme/blocks/pvb-plp-heart.liquid`, `theme-src/plp.js`, `theme-src/entry-plp.js` | Collection cards match the screen; hearts toggle as before |
| **UI04** ✓ (cloned; also folded in UI02/UI03 fixes: light-only save button and pill, wider PDP pill with View (n), 36 px card heart) | Add to list picker and toasts | Add to List modal on desktop, bottom sheet on mobile, and every toast state (saved, removed, Undo, error, Smart Save "Saved for you"). Stitch: add-to-list-modal, add-to-list-mobile-bottom-sheet, toast-states | `theme-src/picker.js`, `theme-src/toast.js`, `theme-src/smart.js`, `theme-src/entry-picker.js`, `theme-src/entry-toast.js`, `theme-src/entry-smart.js` | Picker and toasts match on desktop and mobile; create list, add, Undo work as before |
| **UI05** | Board drawer and My Boards (UI05a My Boards page ✓; UI05b drawer ✓) | Board drawer (filled; empty and guest), and the My Boards list in the theme panel. Stitch: your-board-drawer-filled, your-board-drawer-empty-guest, my-boards | `extensions/pvb-theme/blocks/board-drawer.liquid`, `theme-src/panel.js`, `theme-src/entry-panel.js` | Drawer states and My Boards match; share, remove and open-board links unchanged; panel bundle within its limit |
| **UI06** | Share flow | Share sheet step 1 and step 2, desktop and mobile. Stitch: share-flow-step-1, share-flow-step-2, share-flow-step-2-mobile | `theme-src/share.js`, `theme-src/entry-share.js` | Both steps match on desktop and mobile; link creation and copy unchanged; `pvb-share.js` ≤ 28,000 B (size plan first, it is at 27,986 B) |
| **UI07** ✓ cloned from Stitch (UI07c) | Wishlist page | Your Wishlist, Select Mode, mobile layout, and the Create / Rename / Delete list modals. Stitch: your-wishlist, your-wishlist-select-mode, your-wishlist-mobile, create-rename-delete-list-modals | `app/wishlist-page/wishlist.js`, `app/wishlist-page/wishlist-extra.js`, `app/wishlist-page/wishlist-share.js`, `app/wishlist-page/wishlist.css`, `app/wishlist-page/dist/*` | Page and modals match on desktop and mobile; lists, move, select and delete work as before |
| **UI08** | Public wishlist page | Public list page ("Sarah's Wishlist"). Stitch: sarah-s-wishlist-public | `app/wishlist-page/public-list-page.server.js` | Public list matches the screen; no private data shown |
| **UI09** ✓ (touch-up of current design; Stitch layout rejected by Abbir) | Partner vote page | Welcome, voting card (Love / Maybe / Not For Us, reason chips, note) and Done, mobile first. Stitch: partner-vote-welcome, partner-vote-voting-card, partner-vote-done | `app/vote-page/vote.js`, `app/vote-page/vote.css`, `app/vote-page/dist/*` | Vote flow matches on a phone; votes save as before; `npm run test:vote` passes; bundle within its limit (stop and ask if not) |
| **UI10** ✓ (touch-up of current design) | Results pages | Board Results (desktop) and Group Results (mobile). Stitch: board-results, group-results-mobile | `app/results-page/results.js`, `app/results-page/results.css`, `app/results-page/dist/*`, `app/routes/proxy.$.jsx` (`buildResultsPage` only) | Results match on desktop and mobile; Add to Cart and tagged lines unchanged. Runs before UI11 (same route file) |
| **UI11** | System pages | Link expired, Stopped sharing, Error, and skeleton loading states. Stitch: system-link-expired, system-stopped-sharing, system-error-skeletons | `app/routes/proxy.$.jsx` (`buildErrorPage` only), `app/wishlist-page/wishlist.css` (skeleton classes) | Each state matches and keeps its copy and status codes. Needs UI07 and UI10 (same files) |
| **UI12** | Admin shell and Home | Admin navigation, page frame, cards, empty states, and Home. Stitch: admin-home | `app/routes/app.jsx`, `app/routes/app._index.jsx` | Home matches in light and dark; same numbers as before |
| **UI13** ✓ (merged by Agent Studio, team run) | Admin Analytics and Reports | Analytics page look. The Reports tabs (Product, Activity, Shared, Alerts, Purchases) with CSV export are not built (needs Abbir: new feature, H16); only Analytics changes. Stitch: admin-analytics, admin-reports | `app/routes/app.analytics.jsx` | Analytics matches; "Connect BigQuery" empty state unchanged |
| **UI14** ✓ (merged by Agent Studio, team run) | Admin Boards and Board detail | Boards list with filters, and Board detail with the order split. Stitch: admin-boards, admin-board-detail | `app/routes/app.boards.jsx`, `app/routes/app.boards_.$id.jsx` | Both pages match; filters, "+N more" and order lines unchanged |
| **UI15** ✓ (merged by Agent Studio, team run) | Admin Customers | Customers page. Stitch: admin-customers | `app/routes/app.customers.jsx` | Page matches; same data |
| **UI16** | Admin Settings: Storefront and Wishlist | Settings hub, general and customers settings pages. Stitch: admin-settings-storefront-wishlist | `app/routes/app.settings._index.jsx`, `app/routes/app.settings.general.jsx`, `app/routes/app.settings.customers.jsx` | Pages match; every setting saves and reloads |
| **UI17** | Admin Settings: Vote Page and Notifications | Vote page copy, notifications, privacy and reason chips. Stitch: admin-settings-vote-page-notifications | `app/routes/app.settings.vote-page.jsx`, `app/routes/app.settings.notifications.jsx`, `app/routes/app.settings.privacy.jsx`, `app/routes/app.settings.reason-chips.jsx` | Pages match; every setting saves and reloads; Klaviyo key never shown |
| **UI18** | Admin Help and Setup | Help and setup page. Stitch: admin-help-setup | `app/routes/app.help.jsx` | Page matches; same steps and links |
| **UI-EMAIL** | Emails (not for the team) | Not app code. The three email designs move to Klaviyo templates with H21a (Abbir), not for the team. Stitch: email-nora-voted-on-your-board, email-wishlist-alerts-reminder, email-sarah-shared-her-wishlist | None | Abbir builds them in Klaviyo during H21a |

**T72 (7 Dec):** fixes from Abbir's hands-on test (remove labels, wishlist sync and Back button, picker save and layout, many lists, My Boards search, drawer look). Wishlist page JS+CSS limit 24,000 to 26,150 B (JS alone 15,000 to 15,300 B) and wishlist share chunk 5,000 to 5,700 B, approved by Abbir.

**T73 (8 Dec):** instant (optimistic) actions, header cart count, limits and Load More (docs/LIMITS.md), Browse link setting, guest nudge, plus the T72 hands-on bugs. Limits: wishlist page JS 15,300 to 16,000 B, JS+CSS 26,150 to 27,200 B, share chunk 5,700 to 5,800 B, extra chunk 12,000 to 12,600 B (smallest values that fit, Abbir autonomy rule).
