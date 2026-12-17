# Testing Reference

> Since H09 there is no database (no Prisma, no Postgres). Data lives in Shopify metaobjects and a customer metafield; events go to `logs/events.log`. Old `psql`/`prisma` steps are in `docs/TESTING-HISTORY.md`.

## Full Regression Checklist (browser)

Run in Chrome on `abbir-official-dev-store.myshopify.com` with `shopify app dev` running. Browser steps may use Abbir's own storefront login (manual browsing only; undo any change you make, such as removing a saved piece). Scripts must only use `TEST_CUSTOMER_ID` (the test customer `pvb-test+myboards@example.com`) and never write to Abbir's customer. Guest steps use an incognito window. Keep a terminal on `npm run events` (or `logs/events.log`) to check step 9 as you go. **[Verified 26–27 Nov]** marks steps Claude already checked after H07–H09; the rest are next.

1. **Storefront, logged in**
   1. PDP heart → list picker opens → pick a list. Expected: heart fills, toast "Saved to …", `wishlist_add`. **[Verified 26–27 Nov]** (save)
   2. Heart again → remove. Expected: heart empties, toast, `wishlist_remove`. **[Verified 26–27 Nov]** (remove)
   3. Collection page card hearts. Expected: same save/remove as the PDP, state matches after reload.
   4. Floating "Your Board" pill. Expected: count matches the pieces saved; text "Your Board(N)".
   5. Drawer: pieces with image, title, price; header links View Wishlist and My Boards (`/apps/board/my-boards`); the old shared-board rows are gone; Add All to Cart adds every in-stock piece and opens the cart (`drawer_add_all`). **[Verified 26–27 Nov]**
   6. Wishlist page (`/apps/board/wishlist`): create, rename and delete a list; set public/private; Share List copies the public link; select mode → Move to another list; in-stock toggle hides sold-out pieces; Add to Cart on a piece. Expected: each change survives a reload.
   7. Public list page (`/apps/board/list/<token>`, private tab): list name with first name only, cards with View Product and Add to Cart, "Start Your Own Wishlist". No email.
   8. Limits: 11th list → message that 10 lists is the maximum; at 200 pieces (or lower "Wishlist max items" in Settings) the next save → "Wishlist full" toast and the heart does not flip.
2. **Guest (logged out)**
   1. Save 2 pieces. Expected: pill count 2, drawer shows them (stored in localStorage).
   2. Share as guest (needs email). Expected: share link created.
   3. Log in. Expected: guest pieces merge into the account wishlist, no duplicates; a board shared as guest in this session shows in the drawer.
   4. Log out. Expected: the claimed board and account pieces are not shown; drawer is empty or guest-only.
3. **Share flow**
   1. One partner: name + note → share sheet with every channel button (Copy, WhatsApp, SMS, Email, Messenger as configured). Expected: `share_open`, `board_shared`, `share_channel` per click.
   2. Copy. Expected: button shows "Copied" and the link is in the clipboard (toast).
   3. Group: 2+ names. Expected: one group link; the results page lists each voter.
   4. Daily share limit: Settings "Max shares per shopper per day" = 1, share twice. Expected: limit message on the second; reset to 10 after.
   5. Excluded tag: save a piece with the exclude tag, share. Expected: the piece is left out and the sheet says so.
4. **Vote page (incognito)**
   1. Open the vote link. Expected: welcome screen with the shopper's first name; `partner_opened`.
   2. Love / Maybe / Not For Us on each card (buttons and swipe). Expected: next card each time.
   3. Reason chips and Other text. Expected: saved with the verdict (admin board detail shows the reason).
   4. Undo. Expected: the previous card returns and its vote is removed.
   5. Done screen after the last card; Start Your Own Board CTA goes to the store. Expected: `vote_completed`.
   6. Expired link (set `expires_at` on the `pvb_board` metaobject to yesterday). Expected: "This board has closed" + Shop button.
   7. Stopped link (shopper stops sharing / board stopped). Expected: closed message, no voting.
   8. Open the link again after voting. Expected: done screen, not a fresh deck; a vote via API returns 409 `locked`.
5. **Results page** (`/apps/board/results/<owner token>` via the drawer's View Results) **[Verified 26–27 Nov]**
   1. Loved, Maybe and Not For Us sections with each voter's reasons.
   2. Add to Cart on a Maybe piece. Expected: button shows "Added", `results_add_maybe`.
   3. Add Loved to Cart. Expected: cart opens with the loved pieces; cart attributes include `_pvb_board` (the boardRef) and `_pvb_source=results` (check `/cart.js`); `results_add_loved`.
   4. Group board. Expected: one block per voter.
6. **Smart Save**
   1. Settings → General → Smart Save on, "Visits before saving" = 2.
   2. Visit the same PDP twice (30 min apart, or use the debug skip). Expected: auto-save toast with Undo; `wishlist_add` with `source: smart`.
   3. Undo. Expected: piece removed, never auto-saved again; `smart_save_undo`.
   4. Turn it off. Expected: no `data-smart` on the PDP block and `pvb-smart.js` is not loaded.
7. **Admin** (Shopify admin → Apps → Partner Voting Board)
   1. Home: last-30-days cards, Latest boards. **[Verified 26–27 Nov]**
   2. Analytics: revenue from attributed orders; event cards say data appears once BigQuery is connected. **[Verified 26–27 Nov]**
   3. Boards: status tabs, search as you type, filters, Refresh ("Updated N min ago"). **[Verified 26–27 Nov]**
   4. Board detail: pieces, voters with verdict and reason, order (if any), notification status, Retry on a failed email.
   5. Customers: test customer row with boards shared, orders, revenue; Guest shoppers row.
   6. Settings: change one field on each tab, Save, reload. Expected: value kept and the storefront picks it up (e.g. a label or limit) after a reload.
   7. Help page loads. Sidekick: ask "Which pieces do partners love most?" and "How many boards were shared this month?". Expected: answers from board data; channel questions say event data isn't connected yet.
8. **Notifications**
   1. Klaviyo connected (Settings → Notifications). Finish voting on a board shared by a test profile. Expected: "PVB Voting Completed" event on that Klaviyo profile; `notify_sent`.
   2. Settings → Notifications "Voting done emails" / Email Health counts go up by one.
9. **Events**: run `npm run events` after each block above. Expected lines: `button_impression`, `button_save`/`button_unsave`, `wishlist_add`/`wishlist_remove`, `drawer_open`, `drawer_add_all`, `share_open`, `ask_someone_click`, `share_channel`, `board_shared`, `list_to_board`, `list_share_public`, `partner_opened`, `vote_completed`, `results_opened`, `results_add_loved`, `results_add_maybe`, `smart_save_undo`, `notify_sent`, `order_from_board`. No tokens, emails or customer ids in any line.
10. **Clean up**: `npm run data:clear-boards` (dry run), then `npm run data:clear-boards -- --yes`; remove test saves; reset any Settings you changed.

## Test Customer Setup

Automated tests (my-boards-check, etc.) use a dedicated test customer to avoid polluting real customer data.

**Test customer:**
- Email: `pvb-test+myboards@example.com`
- Tag: `pvb-test`
- Numeric ID: Set in `.env` as `TEST_CUSTOMER_ID`

**Setup:**
1. Run `node scripts/create-test-customer.mjs` to create or find the test customer
2. Add the numeric ID to `.env`: `TEST_CUSTOMER_ID=<id>`
3. Verify: `node scripts/my-boards-check.mjs` should pass

**Safety:**
- `my-boards-check.mjs`, `store-check.mjs`, `wishlist-check.mjs` and `lists-check.mjs` refuse to run if `TEST_CUSTOMER_ID` is missing or equals `10230090825813` (Abbir's real customer)
- Read-only tests against the real customer are allowed (no writes)
- `wishlist-check.mjs` and `lists-check.mjs` restore the test customer's wishlist in a `finally` block
- `debug-my-boards.mjs` needs `TEST_CUSTOMER_ID` or a customer id argument (no default)
- One-off cleanup scripts live in `scripts/oneoff/` (git-ignored, never committed)

**Wishlist checks:**
- `node scripts/lists-check.mjs`: list CRUD, multi-list items, `removeEverywhere`, model validation (incl. short handle `rug`), `orphanedItems` on delete, merge `firstAdd`, Select Variant, public lists (mirror fields and no email, mirror on add, rotate, stale re-mirror on read, private, delete public list, bad tokens, page cache hit and clear, 61st request refused). Removes every test `pvb_list` mirror in teardown. Expect `34 passed, 0 failed`.
- `node scripts/storefront-json-check.mjs`: fetches a PDP and parses every `pvb-*` JSON script tag. Without a storefront login it skips (`1 skipped`); then check in the browser that the tags parse.

## Environments

- **Dev store:** abbir-official-dev-store.myshopify.com
- **Admin app:** https://admin.shopify.com/store/abbir-official-dev-store/apps/partner-voting-board/app
- **Admin settings:** https://admin.shopify.com/store/abbir-official-dev-store/apps/partner-voting-board/app/settings
- **Storefront proxy root:** https://abbir-official-dev-store.myshopify.com/apps/board
- **Wishlist page:** https://abbir-official-dev-store.myshopify.com/apps/board/wishlist (first list; `?list=<id>` picks another). Guest shows a Log In prompt; logged in shows list tabs, action pills and Projects. Rebuild with `npm run build:vote` after editing `app/wishlist-page/`.
- **Collection hearts:** enable the "Wishlist Hearts" app embed (Theme editor → App embeds), then open https://abbir-official-dev-store.myshopify.com/collections/all. Each card gets a heart (top-right). Logged in: empty heart → "Add to List" picker (My Wishlist pre-checked) → toast "Added to 1 list · View List". Filled heart in other lists → picker; default-only → removes with toast "Removed from My Wishlist". Guest: toggle + toast, no picker.
- **Picker API:** `GET /apps/board/api/wishlist/list?variantId=<id>` adds `has` per list.
- **Collection → picker → toast → wishlist (logged in):**
  1. Open https://abbir-official-dev-store.myshopify.com/collections/all (Wishlist Hearts embed on). Hearts sit top-right; saved items are filled.
  2. Tap an empty heart: the "Add to List" picker opens at once (lists come from `#pvb-wishlist-lists`, no wait), My Wishlist pre-checked.
  3. Type a name in "Create New List" and press Create: the row shows right away with "Saving…", then its count.
  4. Press Add to List: toast "Added to 2 lists · View List" (bottom-center, hides after 4 s); the heart fills.
  5. View List → `/apps/board/wishlist`: the new list shows 1 piece. Its card's "Move to List" link opens the same picker.
  6. Tap the filled heart again: the picker opens with both lists ticked; untick both → "Removed from 2 lists", heart empty.
  7. Clean up: delete the test list on the wishlist page (Delete pill).
- **Picker and toasts look (UI04, light only):** tap an empty collection heart (logged in). Desktop: centered modal, thumbnail + variant + price under the title, round check rows with count pills, X, Cancel / Add to List. At 390 px: bottom sheet with grab handle, Cancel and Add to List side by side; Escape, backdrop tap and X close it and focus returns to the heart. Toast states (bottom center on desktop, above the floating pill at 390): Added to n lists · View List; Removed from My Wishlist · Undo (default-list piece: Undo puts it back); Saved automatically because you keep coming back · Undo (Smart Save); full list (run `__pvb.setMaxItems(1)` in the console, then tap an empty heart); error (`__pvb.dispatchEvent('pvb:error',{action:'add',variantId:'1'})` shows 'Something went wrong. Try again.'). OS dark mode: the save button, floating pill and card hearts stay light. PDP pill: wider, saved shows 'View (n)' inside and opens the drawer.
- **Lazy bundles:** `pvb-list-picker.js`, `pvb-toast.js` and `pvb-server-lazy.js` load on first heart tap (Network tab). `pvb-server-lazy.js` also loads at login when guest items or share history exist (merge/claim).
  (shows "Proxy is working" until the vote page exists)
- **API:**
  - `POST /apps/board/api/boards` — create and share a board
  - `GET /apps/board/api/boards/<shareToken>` — fetch board by token
  - `POST /apps/board/api/e` — events ingest (results page sendBeacon)
  - `POST /pixel/e` — events ingest (Web Pixel, CORS enabled)
- **Storage:** Shopify metaobjects (`pvb_board`, `pvb_voter`, `pvb_settings`, `pvb_list`) and a customer metafield. No local database.

## Running the app

- The developer runs `shopify app dev` in their own terminal (it's interactive; never run it yourself). Use plain `shopify app dev`, not `--use-localhost` (webhooks and app proxy need the tunnel).
- Built theme assets are committed, so no build step is needed to test. If you change theme-src/, run `npm run build:theme` and commit the result.
- Cloudflare quick tunnels sometimes time out or take ~1 minute to resolve after start: retry / wait, then reload.
- "There was an error in the third-party application" on the storefront means the app is unreachable or crashed: check the dev terminal first.
- The feature must be ON in Settings, or the API returns code `"disabled"`.

## Web pixel changes

**Important:** `shopify app dev` does NOT hot-push Web Pixel code changes to the store. The pixel runs from Shopify's CDN with a cached build. To get new pixel code onto the store, run:

```bash
shopify app deploy --allow-updates
```

**Dev store behavior:** A dev store runs the *released* pixel version, not a dev preview. There is no `--dev-preview` flag for pixels. Each deploy creates a new version (e.g., `partner-voting-board-6`) and the store picks it up within seconds.

**Verifying pixel requests:** Console logs from Web Pixel workers may not appear reliably. Use the ngrok inspector (http://127.0.0.1:4040) to see actual HTTP requests the pixel makes.

Theme app extension Liquid changes are hot-pushed by `shopify app dev`.

## Dev tunnel

Turn on Cloudflare WARP (1.1.1.1 app, mode "Traffic and DNS"), then run plain `shopify app dev`. Without WARP, the Cloudflare quick tunnel often times out on Abbir's network.

After each start, open the app Home once in admin to register the new tunnel URL.

**After starting `shopify app dev`:** The CLI syncs all definitions in `shopify.app.toml` to the store, including metaobject definitions. This means metaobject types declared in TOML are pushed automatically on dev start.

**Fallback (if Cloudflare times out repeatedly):**
1. Install Tailscale and enable Funnel: `tailscale funnel 3000`
2. Run `shopify app dev --tunnel-url https://<your-machine>.ts.net:443`

Admin, storefront, pixel, vote pages, and results pages all work on Tailscale Funnel with no extra configuration. ngrok/Tailscale are no longer used by default.

Never use `--use-localhost` (webhooks and App Proxy need the tunnel).

## Building theme assets

The theme JS is split for size limits (Shopify enforces <10KB per eager JS):

```
npm run build:theme
```

This bundles `theme-src/*.js` into:
- `extensions/pvb-theme/assets/pvb-button.js` — Save to Board button (core + button), <10KB
- `extensions/pvb-theme/assets/pvb-drawer.js` — Floating pill + lazy panel loader (core + pill), <10KB
- `extensions/pvb-theme/assets/pvb-panel.js` — Full drawer panel, lazy-loaded on pill click, <12KB
- `extensions/pvb-theme/assets/pvb-share.js` — Share sheet, lazy-loaded on share click, <12KB

Button and drawer are eager (loaded by schema). Panel and share are lazy (loaded on demand).
All share state via `window.__pvb`. Built assets are committed, so no build step is needed to test.

## M0 Spike Scripts

Test scripts for the metaobjects migration spike. Run from the project root.

**Prerequisites:**
- `.env` must have `SHOPIFY_SHOP`, `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`
- `SHOPIFY_SHOP` is the myshopify.com subdomain (e.g., `abbir-official-dev-store`)
- Run `shopify app dev` at least once to push the definitions in `shopify.app.toml`

**Scripts:**

```bash
# 1. Get a client credentials token (required before other scripts)
node scripts/m0/token.mjs

# 2. Test metaobject CRUD timing (20 runs each operation)
node scripts/m0/metaobject.mjs

# 3. Test customer metafield size (needs a customer ID)
node scripts/m0/metafield.mjs <customer_id>
```

**Manual tests (see docs/M0-RESULTS.md for full steps):**

4. **Liquid read:** Add the "M0 Debug (TEMP)" block to any page in the theme editor. Log in as a customer with the wishlist metafield and verify the item count shows.

5. **Pixel checkout data:** Add a product to cart, set `_pvb_board` attribute, complete checkout with Bogus Gateway, check console for the M0 spike log.

**ID normalization:** The API returns GID format (`gid://shopify/ProductVariant/123`) while
localStorage stores numeric IDs (`"123"`). The `toNumericId()` helper in core.js extracts
trailing digits for comparison. This affects `hasItem`, `removeItem`, `findVariant`, and
the ineligible items display in share.js.

## Checking the data

There is no database. To look at data:

- Events: `npm run events` (counts for the last 24h and the last 10 lines of `logs/events.log`).
- App log: `npm run log`.
- Boards and voters: Shopify admin → Content → Metaobjects (`pvb_board`, `pvb_voter`), or the app's Boards page.

## Board API browser test (storefront -> F12 -> Console)

Open the storefront, press F12, and run this script in the Console:

```javascript
const EMAIL = 'YOUR_TEST_EMAIL';

// 1. Get a real variant ID from the store
const products = await fetch('/products.json').then(r => r.json());
const variant = products.products[0]?.variants[0];
if (!variant) throw new Error('No products in store');
console.log('Using variant:', variant.id, variant.title);

// 2. Create a board (expect 201)
const createRes = await fetch('/apps/board/api/boards', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    ownerFirstName: 'Test',
    partnerFirstName: 'Partner',
    ownerEmail: EMAIL,
    items: [{ variantId: String(variant.id) }]
  })
});
console.log('Create:', createRes.status, await createRes.clone().json());
// Expected: 201 with shareUrl, resultsUrl, expiresAt

// 3. Extract token and fetch the board (expect 200)
const { shareUrl } = await createRes.json();
const token = shareUrl.split('/').pop();
const fetchRes = await fetch(`/apps/board/api/boards/${token}`);
console.log('Fetch:', fetchRes.status, await fetchRes.json());
// Expected: 200 with board data including items and names

// 4. Try a fake variant (expect 400 ineligible)
const fakeRes = await fetch('/apps/board/api/boards', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    ownerFirstName: 'Test',
    partnerFirstName: 'Partner',
    ownerEmail: EMAIL,
    items: [{ variantId: '9999999999999' }]
  })
});
console.log('Fake variant:', fakeRes.status, await fakeRes.json());
// Expected: 400 with code "ineligible", reason "not_found"

// 5. Missing partner name (expect 400 invalid)
const invalidRes = await fetch('/apps/board/api/boards', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    ownerFirstName: 'Test',
    ownerEmail: EMAIL,
    items: [{ variantId: String(variant.id) }]
  })
});
console.log('Missing partner:', invalidRes.status, await invalidRes.json());
// Expected: 400 with code "invalid", fields.partnerFirstName error
```

## Expiry test

Shopify admin → Content → Metaobjects → `pvb_board` → open the test board → set `expires_at` to yesterday → Save.

Then GET that token in the browser (`/apps/board/api/boards/<token>`). Expected: 410 with code `"expired"`. The app caches boards for a short time; restart `shopify app dev` if the old value still shows.

## Daily share limit test

1. Go to Admin settings, set "Max shares per shopper per day" = 1, save.
2. Create a board (201).
3. Create another board with the same email/customer.
4. Expected: 429 with code `"limit"`.
5. Reset the limit to 10.

Note: Logged-in shoppers are counted by customer ID, guests by email.

## Expected logs

```
[board.create] shop=<shop> items=N
[board.fetch] shop=<shop> items=N
```

Never log emails, names, notes, or tokens.

## Theme App Extension Test

### Setup (one time per session)

1. **Save Settings once** to sync the metafield to the storefront:
   - Go to Admin settings: https://admin.shopify.com/store/abbir-official-dev-store/apps/partner-voting-board/app/settings
   - Set "Max pieces per board" = 2 (for the "board is full" test)
   - Ensure "Enable Partner Voting Board" is ON
   - Click Save. Toast should say "Settings saved" (not "sync failed")

2. **Enable the app embed:**
   - Go to Theme Editor: Online Store → Themes → Customize
   - Click "App embeds" (left sidebar, bottom)
   - Toggle ON "Your Board"
   - Click Save

3. **Add the app block to product template:**
   - In Theme Editor, go to a product page (use the page selector dropdown)
   - In the left sidebar, find a section that accepts blocks (e.g., "Product information")
   - Click "Add block" → Apps → "Save to Board"
   - Position it where you want the heart button
   - Click Save

### Test steps

| Step | Action | Expected |
|------|--------|----------|
| 1 | Visit a product page | Heart button "Save to Board" is visible |
| 2 | Click the heart button | Button changes to "Saved", pill appears "Your Board (1)" |
| 3 | Click the pill | Drawer slides in from right with the item (image, title, price) |
| 4 | Press Escape | Drawer closes, focus returns to pill |
| 5 | Click pill again, then click overlay | Drawer closes |
| 6 | Change variant (if product has variants) | Heart button state updates for new variant |
| 7 | Click heart on the new variant | Pill count goes to 2 |
| 8 | Try to add a third item | Message "Your board is full. Remove a piece to add another." appears |
| 9 | Open drawer, click "Remove" on one item | Item removed, count updates, heart on that product page updates |
| 10 | Click "Get a Second Opinion" button | Share sheet loads and opens |
| 11 | Tab through the drawer | Focus stays trapped inside the drawer |
| 12 | Test on mobile (responsive mode or real device) | Pill and drawer are responsive, drawer fills width on small screens |

### Drawer look (UI05b, light only)

1. Open the drawer with 2+ pieces (desktop and 390px). Expected: rounded right panel (bottom sheet with grab handle on mobile), light dim overlay, round close button, subline + View Wishlist + My Boards on one line, 2-column white cards with brown heart, footer with Get a Second Opinion (brown) and Add All to Cart (white) side by side. Dark mode does not change it.
2. Empty drawer: heart circle, empty title and text from the block settings (theme editor: Empty title / Empty description; the stored text is not changed by a code default).
3. Theme editor: the block has a new My Boards page link setting; empty hides the link.

### localStorage check (F12 Console)

```javascript
// View stored board
JSON.parse(localStorage.getItem('pvb:board:v1'))
// Expected: { items: [{ variantId, productId, handle, addedAt }, ...] }

// Clear board for fresh test
localStorage.removeItem('pvb:board:v1')
```

### Add All to Cart test

1. Save 2+ items to your board (different products)
2. Open the drawer
3. Click "Add All to Cart"
4. Expected: Button shows "Adding...", disabled during request
5. Expected: POST to /cart/add.js with qty 1 each, then redirect to /cart
6. Verify cart contains all saved variants with qty 1 each

**Duplicate prevention:** If items are already in cart, click "Add All" again.
Expected: No duplicates added, goes straight to cart page.

**Error handling:** If cart add fails (e.g., out of stock), error message
"Some pieces couldn't be added. Try again." appears below the button.

### Regression checks

| Issue | Repro steps | Expected |
|-------|-------------|----------|
| Duplicate after Remove | Save 2 items, open drawer, Remove one | Exactly 1 item remains in order, no duplicates |
| Price formatting | Save item priced $1,199.20 or similar | Price shows comma thousand separator (not "$1199.20") |
| Pill whitespace | Pill shows count | Text is "Your Board(1)" not "Your Board ( 1 )" |
| Save button styling | View Save to Board button | Full-width outline pill, min-height 44px, matches page font |
| Remove tap target | Tap Remove on mobile | Easy to tap (44×44px minimum) |
| Pill position | Check pill on desktop | 72px from bottom by default |

### Reset after testing

- Set "Max pieces per board" back to 10 in Settings


## Share Sheet Test (Task 7)

### Prerequisites

1. `npm run build:theme` has been run and bundles pass (all < 11KB)
2. Feature enabled in Admin settings
3. App embed and block enabled in theme
4. `shopify app dev` running with tunnel

### Test steps

| Step | Action | Expected |
|------|--------|----------|
| 1 | Save 1-2 items to your board | Items saved, pill shows count |
| 2 | Open the drawer, click "Get a Second Opinion" | Share sheet loads (may take a moment first time), slides up on mobile, centers on desktop |
| 3 | Try to submit with empty fields | "Enter their name" and "Enter your name" errors appear under fields |
| 4 | Enter "Partner" in "Their first name" | Submit button changes to "Send to Partner" |
| 5 | Enter invalid email "abc" | "Enter a valid email" error appears |
| 6 | Fill all required fields, add a note | Note counter updates (e.g., "45/280") |
| 7 | Click "Send to Partner" | Button shows "Sending...", disabled, loading spinner |
| 8 | Wait for API response | Success: Native share dialog (mobile) or channel buttons appear |
| 9 | If channels visible: click WhatsApp | Opens WhatsApp with pre-filled message "{Your name} wants your vote on {N} pieces from {shop}." |
| 10 | Click "Copy" | Button text changes to "Copied", URL is in clipboard |
| 11 | Click "Done" or outside overlay | Share sheet closes |
| 12 | Check drawer header | "View Wishlist" and "My Boards" links sit on the subline; My Boards opens `/apps/board/my-boards` |
| 13 | Press Escape while sheet is open | Sheet closes, focus returns |
| 14 | Tab through share sheet | Focus trapped inside dialog |

### Error handling test

1. With feature disabled in Settings, click "Get a Second Opinion"
2. Expected: "Sharing is turned off right now." error message

3. After hitting daily limit (set limit=1, share twice):
4. Expected: Server message (e.g., "Too many shares today.") displayed

5. Add a product with the excludeTag to your board, then try to share:
6. Expected: "Some pieces can't be shared right now:" list with product title, reason "Not available for sharing", and Remove button

7. Test with invalid variant (product removed after saving):
8. Expected: Ineligible item shows "No longer available"

### localStorage check (F12 Console)

```javascript
// Check saved owner name (NOT email)
localStorage.getItem('pvb:owner:v1')
// Expected: "YourFirstName" (only name, never email)

// Check share history (readable keys since Task 7)
JSON.parse(localStorage.getItem('pvb:shares:v1'))
// Expected: [{ partnerFirstName: "Partner", resultsUrl: "https://...", count: 2, sharedAt: 1234567890 }, ...]
// Max 10 entries, most recent first

// Clear for fresh test
localStorage.removeItem('pvb:owner:v1')
localStorage.removeItem('pvb:shares:v1')
```

### Share message format

The share message should be:
```
{Your name} wants your vote on {N} pieces from {Shop name}.
```

If a note was added:
```
{Your name} wants your vote on {N} pieces from {Shop name}. "{Note text}"
```

### Customer prefill test

1. Log in as a customer on the storefront
2. Open share sheet
3. Expected: "Your first name" and "Your email" prefilled from account
4. Expected: Email field is optional (not required) when logged in

### Mobile-specific tests

| Test | Action | Expected |
|------|--------|----------|
| Bottom sheet | Open share sheet on mobile | Sheet slides up from bottom with grab handle |
| Scroll | Add long note, scroll form | Form scrolls inside fixed sheet |
| Native share | Complete form on iOS/Android | Native share picker appears first |
| Keyboard | Focus email field | Virtual keyboard doesn't break layout |


### Exclude tag test

1. In Admin settings, set "Exclude tag" to `no-board` and save
2. Add tag `no-board` to a test product in Shopify admin
3. Visit that product page
4. Expected: "Save to Board" button is NOT rendered (block hidden)
5. Gift card products should also not show the button (automatic)

**Metafield check (F12 on storefront):**
```javascript
// The config metafield now includes excludeTag
// View in Network tab: look for any Liquid request, check app.metafields.pvb.config
```



## Vote page (touch-up, UI09)

Look-only polish of the current vote page (Stitch layout was rejected). Spec: `design/specs/UI09.md`.

1. Automated: `npm run test:vote` (needs `shopify app dev` running). Expect 7 passed and "Cleanup ok (0 boards)". Screenshots land in `.kiro/handoff/screens/`.
2. Open a vote link on a phone or at 390px. Front card has soft shadow and 20px radius. The cards behind show only a plain edge: no price or title text under the front card.
3. Swipe and the three round buttons work as before. Tab to a button: accent focus ring. Press: icon shrinks.
4. "i", Undo and reason chips are tall enough to tap (44px).
5. DevTools, Rendering, emulate `prefers-color-scheme: dark`: card, text, tags readable; photos stay on white.
6. Emulate `prefers-reduced-motion: reduce`: no button animation.
7. Welcome and Done screens: same card look. Bundle size: `npm run build:vote` prints `Total ... (limit 40,000)`.

## Results pages (touch-up, UI10)

Look-only polish of the results page (Stitch layout was rejected). Spec: `design/specs/UI10.md`.

1. Reach it: finish voting a test board, then open `https://<store>.myshopify.com/apps/board/results/<shareToken>/<ownerToken>` (the drawer's View Results opens the same page).
2. 390px and 1440px, light: soft card shadow, 14px radius, photos on white, tabs and buttons at least 44px tall, Tab key shows an accent focus ring.
3. Emulate `prefers-color-scheme: dark`: page, cards, tags, footer readable; photos stay on white; Add To Cart check icon visible.
4. Emulate `prefers-reduced-motion: reduce`: toast appears without fade.
5. Add To Cart (Maybe row) and Add Loved to Cart behave as before (see "Results page" above). `npm run build:vote` prints results size vs 32,000 B.
6. `npm run test:vote` does not cover this page.

## Wishlist page (Stitch clone, light only, UI07c)

Spec: `design/specs/UI07c.md`. One view: eyebrow + title, list tabs with round count badges and a dashed + New List, action pills with icons (Delete in red), toolbar (Sort label + rounded dropdown, In Stock Only switch, "N pieces · $total" and Add All to Cart on the right), Get a Second Opinion banner (blush heart circle, share icon), 3-column cards (2 on mobile) with image, name left / price right, variant line, Move to List and Remove, and a sticky bar on mobile (total, Add All to Cart, share icon). Buttons are Title Case. No dark styles on this page.

1. Open `/apps/board/wishlist` (first list) and `?list=<id>`. Guest: seed `localStorage["pvb:board:v1"]` with `{"items":[{"variantId":"<numeric>","handle":"<product-handle>"}]}` to see pieces without logging in. Guest shows one tab, no action pills, no New List tab.
2. 390px and 1440px, light only (dark emulation looks the same): tabs scroll sideways on mobile, banner hidden on mobile, list actions are icon-only round buttons (aria-label and title), the sort dropdown fills its row, the sticky bar shows "N pieces · $total" and one "Get a Second Opinion" button (Add All to Cart stays in the toolbar), and the theme "Your Board" pill is hidden under 750px (visible on desktop).
3. Sort: Recently Added (newest first), Price low to high, Price high to low, Name A to Z. In Stock Only hides sold-out cards (note appears if none are left). Both are client side; no requests.
4. Quantity stepper (1 to 99) then Add to Cart: the cart line has that quantity. Add All to Cart adds quantity 1 per in-stock piece.
5. Logged in as the test customer: "+ New List" opens the modal (Private switch on by default); Rename (also changes the switch); Make Public / Share List / Make Private / New Link; Delete List; Move to List opens the Lists picker. Rename a public list and switch Private on: a "Make List Private" confirmation appears; Cancel leaves the list public. After saving from the Add to List picker on any page, the wishlist tabs and counts refresh without a reload. Each change survives a reload.
6. Loading skeleton is static (no pulse). `npm run build:vote` prints wishlist size vs 24,000 B.

## My Boards page (UI05a, light only)

Spec: `design/specs/UI05.md`. Page `/apps/board/my-boards` (app proxy, inside the theme). Bundle `app/my-boards-page/` (JS + CSS limit 14,000 B, printed by `npm run build:vote`). Data: `listCustomerBoards({ extended: true })` in `app/models/board.server.js`, also at `/apps/board/api/my-boards?extended=1&limit=20` (owner only). The default `api/my-boards` response is unchanged (wishlist Projects section and drawer row use it).

1. `node scripts/my-boards-page-check.mjs`: creates 4 boards on `TEST_CUSTOMER_ID` (never the real account), checks status (waiting, partly, voted, expired), loved count, share link, first names only, newest first, owner check (another customer id gets no boards and no share link), default response shape, then deletes them. Expect `15 passed, 0 failed`.
2. Logged in as the test customer in the pane: open `/apps/board/my-boards`. Cards show name, status chip (Voted, Partly Voted, Waiting for Votes, Ordered, Expired), voter faces, "Shared <date> · <names>", "Loved x of y", "Expires in n days" or "Ordered <date>" (the date comes from the cached shop orders; without it the card says "Ordered"), View Results and Copy Link.
3. Copy Link (real click): note "Link copied"; the clipboard holds the partner link `/apps/board/<voterToken>` (group link if the board has one). View Results opens the results page.
4. Create New Board opens the same share sheet as the drawer (cancel it). After a new share the list refreshes about 4 s later.
5. 390px: one column. Guest: "Log in to see your boards." with Log In; no board data is sent. A customer with no boards sees the empty card with a link back to the wishlist.
6. Boards older than the expiry stay in the list with the Expired chip. An expired board is simplest to get by editing `expiresAt` on a `TEST_CUSTOMER_ID` board (see the check script).

## Vote Page Test (Task 8)

### Prerequisites

1. `npm run build:vote` has been run (vote-page assets built)
2. Bundle limit: 24 KB combined (JS + CSS). Raised from 15 KB in Task 8 for the swipe deck, welcome and recap screens.
3. Feature enabled in Admin settings
4. A shared board exists (create via share sheet or API test above)
5. `shopify app dev` running with tunnel

### URLs

- **Vote page:** `https://<store>.myshopify.com/apps/board/<shareToken>`
- **Results page:** `https://<store>.myshopify.com/apps/board/results/<ownerToken>`
  - State A (VOTED): Shows loved/maybe/pass sections with cart handoff
  - State B (SHARED): Shows voting progress with copy link button
- **Vote API:** `POST /apps/board/api/boards/<shareToken>/votes`

### Test steps (logged out, incognito recommended)

| Step | Action | Expected |
|------|--------|----------|
| 1 | Open share link in new incognito window | Vote page loads with items, progress bar, brand styling |
| 2 | Check page header | Shop name (uppercase), eyebrow "{Owner}'s {Board name}", headline from settings |
| 3 | Check card | Item image (or placeholder), title, price, "View Details" link, "Sold out" chip if applicable |
| 4 | Click "View Details" | Opens product page in new tab |
| 5 | Click Love button (heart icon) | Stamp appears "Love It" (Forest color), card animates right, next card loads |
| 6 | Click Pass button (X icon) | Stamp appears "Not For Us" (Bold Lip color), card animates left |
| 7 | Click Maybe button (? icon) | Stamp appears "Maybe" (Truffle color), card animates up |
| 8 | Click "Back" button | Previous item reappears, can re-vote |
| 9 | Use keyboard: ArrowRight | Same as Love |
| 10 | Use keyboard: ArrowLeft | Same as Pass |
| 11 | Use keyboard: ArrowUp | Same as Maybe |
| 12 | Use keyboard: ArrowDown or Backspace | Same as Back |
| 13 | Complete all votes | Done screen appears with heart, "Thanks, {Partner}." headline, loved count, thumbnails |
| 14 | Click "Shop {Shop}" button | Goes to store homepage |

### Swipe test (touch device or mobile emulation)

| Action | Expected |
|--------|----------|
| Swipe right | Love vote |
| Swipe left | Pass vote |
| Swipe up | Maybe vote |

Threshold: ~80px of movement required to register a vote.

### Undo test

| Step | Action | Expected |
|------|--------|----------|
| 1 | Vote Pass on item 1 | Reason sheet appears, Undo button shows for 4s |
| 2 | Click Undo (or Backspace) while reason sheet open | Sheet closes, card returns, vote cleared |
| 3 | Vote Pass again, pick a reason, click Next | Card animates, Undo button shows |
| 4 | Open DevTools Network tab, click Undo pill | Previous card returns, **DELETE /votes/:itemId** with 200 in Network |
| 5 | Vote to second-to-last card, click Undo | Works normally, DELETE request sent |
| 6 | Vote Pass on last card, reason sheet shows | Escape key closes sheet (vote kept, no reason) |
| 7 | Swipe-down or tap handle on reason sheet | Sheet closes AND vote is undone |

### Last card + reason: single POST check

1. Open DevTools Network tab, filter by "votes"
2. Navigate to the **last** item in the deck
3. Vote Pass or Maybe (triggers reason sheet)
4. Pick a reason and tap "Finish"
5. Expected: Exactly **one** POST to `/votes` in Network tab (not two)
6. Check payload includes both `verdict` and `reason` fields

### Resume test

1. Vote on 1-2 items
2. Refresh the page
3. Expected: Resume at first unvoted item, previous votes preserved

### localStorage check (F12 Console)

```javascript
// View vote progress (key is sha-256 hash of token, first 16 hex)
// Find key:
Object.keys(localStorage).filter(k => k.startsWith('pvb:vote:v1:'))
// View:
JSON.parse(localStorage.getItem('pvb:vote:v1:<hash>'))
// Expected: { votes: { "<itemId>": "LOVE", ... } }
```

### Thank-you screen (single voter)

1. Open a board with only ONE voter (no group invite)
2. Vote on all items, complete voting
3. Expected:
   - Header: "Your votes are in." (not "1 of 1 has voted")
   - Loved items: tag "Loved", line "You loved it"
   - Maybe items: tag "Maybe", line "You said Maybe"
   - Passed items: tag "Not for you", line "Not for you"
   - Shop button: full-width pill at bottom, min 52px height, not clipped
4. Test at 390px width (iPhone) and 1536px width
5. Test with 2 items and 12 items (scroll behavior)

### Thank-you screen (group)

1. Open a group board, join as second voter
2. Complete voting
3. Expected:
   - Header: "2 of 3 have voted." (correct grammar)
   - Passed items: "Not for anyone" if all passed, else shows group summary
4. First voter to finish: "You're the first to finish..."

### Lock after completion

1. Complete all votes on a board
2. Refresh the page
3. Expected: Done screen still shows (board is VOTED)
4. Try to vote via API (should fail):

```javascript
// In F12 console:
const res = await fetch('/apps/board/api/boards/<token>/votes', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ itemId: '<any-item-id>', verdict: 'LOVE' })
});
console.log(res.status, await res.json());
// Expected: 409 { error: { code: "locked" } }
```

### Expired link test

Set `expires_at` on the board's `pvb_board` metaobject to yesterday (see "Expiry test" above), then refresh the vote page. Expected: "This board has closed" message with "Shop {Shop}" button.

### Results placeholder test

1. Open the results URL (with owner token, not share token)
2. Expected: "Results are on the way" message, "{Partner} finishes voting" text, "Shop {Shop}" button

### Results page Maybe row test

1. Complete voting on a board with at least one Maybe vote
2. Open the results page as the shopper
3. Find the Maybe section, look at a Maybe item with a reason
4. Expected:
   - Item title: max 2 lines, ellipsis if longer
   - Reason: 1-2 lines, 12px Truffle (#82736C), no italics
   - "Add to Cart" button on its own row below the item info, right-aligned
5. Click "Add to Cart" on a Maybe item
6. Expected:
   - Button changes to "✓ Added" (Forest #485B59 fill, white text, check icon)
   - Bottom button updates count/price to include the added item
7. **Reload the page** → Maybe item still shows "✓ Added" (persisted from cart)
8. Test at 390px and 1536px widths

### Results page bottom button test

1. Open results page with loved pieces already in cart
2. Expected: Bottom button says "View Cart · N Pieces · $X" (all loved in cart)
3. Reload the page → same state preserved
4. Add a Maybe piece
5. Expected: Button updates count and price to include the Maybe piece
6. Test: last row scrolls above the sticky bar at 390px and 1536px widths

### Not found test

1. Visit `/apps/board/invalid-token-123`
2. Expected: "This link doesn't work" page

3. Visit `/apps/board/results/invalid-owner-token`
4. Expected: "This link doesn't work" page

5. Visit `/apps/board/` (root)
6. Expected: "This link doesn't work" page

### WhatsApp preview test

1. Share a vote link via WhatsApp (or paste into a chat)
2. Expected: Link preview shows "{Owner} wants your vote" title, "{N} pieces from {Shop}. It only takes a minute." description, first item image

### Reduced motion test

1. Enable "Reduce motion" in OS settings
2. Vote on items
3. Expected: No card animations, instant transitions

### Data check after voting

Shopify admin → Content → Metaobjects → `pvb_voter`: one entry per voter with the verdicts. Or the app's Boards page → the board's detail shows each voter's verdict and reason, and the status (Voted when everyone is done).

### Error handling

| Scenario | Expected |
|----------|----------|
| Network error during vote | Toast "Connection error. Please try again." vote not recorded |
| Server error | Toast "Something went wrong. Please try again." |
| Rate limited (429) | Toast "Too many votes. Try again in a minute." |
| Board locked elsewhere | Redirect to done screen |

### Undo test (vote page)

Requires: "Ask for reason" ON in Settings, a board with 3+ items.

| Step | Action | Expected |
|------|--------|----------|
| 1 | Vote Pass or Maybe on card 1 | Reason sheet appears |
| 2 | Tap the handle (chevron button) or swipe down | Sheet closes, card resets to deck, vote deleted server-side |
| 3 | Vote again, select a reason chip, click Next Piece | Card animates out, next card appears |
| 4 | Click Undo button (appears for ~4s) | Previous card returns with no server vote |
| 5 | Go to the last card, vote Pass | Reason sheet appears |
| 6 | Press Escape | Sheet closes with vote kept (no reason), done screen shows |
| 7 | With voter already completed (has `completedAt`): attempt DELETE via F12 | Returns 409 with code "locked" |

Escape acts as Skip (closes sheet, keeps vote, no reason, per WCAG 2.1.4).
Handle button and swipe-down act as undo (closes sheet, deletes vote).
Aria-label on handle says "Close and undo vote".

### Escaping test (security)

Create a board with malicious note via API:

```javascript
const res = await fetch('/apps/board/api/boards', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    ownerFirstName: 'Test',
    partnerFirstName: 'Partner',
    ownerEmail: 'test@example.com',
    note: '{% endraw %}{{ shop.email }}<script>alert(1)</script>',
    items: [{ variantId: '<valid-variant-id>' }]
  })
});
const { shareUrl } = await res.json();
console.log('Vote page:', shareUrl);
```

Open the vote page. Expected: The note displays as plain text, no alert, no Liquid injection.

### Test order attribution without results page

Orders placed from the results page include `_pvb_board` (the board's `boardRef`) as a cart attribute. To test an order that skips the results page:

1. Complete voting on a board. Get its `boardRef` from the admin board detail URL (`/app/boards/<boardRef>`).
2. In storefront F12 console: `fetch('/cart/update.js', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ attributes: { _pvb_board: '<boardRef>' } }) }).then(r => r.json()).then(console.log);`
3. Complete checkout with a test order.
4. Expected: `logs/events.log` gets an `order_from_board` line, and the admin Boards page shows the order on that board after Refresh.

## App Log

In development, the app writes JSON lines to `logs/app.log`. View them with:

```bash
npm run log          # last 30 lines
npm run log -- 100   # last 100 lines
npm run log -- vote  # lines containing "vote"
```

Sample output:
```
20:11:05  INFO   webhook.app_uninstalled      shop=abbir-official-dev-store.myshopify.com
20:11:06  INFO   storefront_sync.ok           shop=abbir-official-dev-store.myshopify.com
20:11:07  INFO   board.created                shop=abbir-official-dev-store.myshopify.com items=2
```

Events:
- `webhook.app_uninstalled`, `webhook.scopes_update` — webhooks received
- `auth.after_auth` — successful auth (before sync)
- `auth.after_auth_sync_failed` — sync failed during auth
- `storefront_sync.ok`, `storefront_sync.failed` — metafield sync
- `settings.saved` — admin saved settings
- `board.created`, `board.create_upstream`, `board.create_rejected`, `board.fetch` — board API
- `vote.saved`, `vote.completed`, `vote.rejected` — vote API
- `proxy.vote_page`, `proxy.results_page` — page served (status = SHARED/VOTED/expired/not_found/disabled)
- `proxy.vote_page_variants` — vote page variant fetch error

Never logged: emails, names, notes, tokens, request bodies.



## Klaviyo Notification Test (Task 10)

### Prerequisites

1. APP_ENCRYPTION_KEY set in .env (generate with command in .env.example)
2. Klaviyo account with a private API key (Events: Write, Accounts: Read scopes)
3. Feature enabled in Admin settings
4. `shopify app dev` running

### Setup

1. Generate APP_ENCRYPTION_KEY if missing:
   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```
   Add to .env: `APP_ENCRYPTION_KEY="<output>"`

2. Create a Klaviyo private key with scopes: Events: Write, Accounts: Read

### Test steps

| Step | Action | Expected |
|------|--------|----------|
| 1 | Open Settings without APP_ENCRYPTION_KEY | "Encryption key missing" banner, Klaviyo field disabled |
| 2 | Add APP_ENCRYPTION_KEY, restart dev server | Banner gone, Klaviyo field enabled |
| 3 | Enter invalid key "pk_abc123", save | "Klaviyo didn't accept this key" error |
| 4 | Enter valid key, save | "Settings saved" toast, "Connected · key ending in XXXX" appears |
| 5 | Enter email in test field, click "Send Test Event" | "Test event sent to Klaviyo" toast |
| 6 | Check Klaviyo Analytics → Metrics | "PVB Voting Completed" metric with test event |
| 7 | Click "Remove key" | "Klaviyo key removed" toast, key field reappears |

### End-to-end notification test

1. Connect Klaviyo key in Settings
2. Create and share a board with your email
3. Open the vote link, vote on all items
4. Check Klaviyo Analytics → Metrics → PVB Voting Completed
5. Expected: Event with your email, vote counts, results_url

### Data check

- Notification status: `pvb_voter` metaobjects (`notified_at`, `notify_attempts`), or Settings → Notifications "Voting done emails" counts.
- Klaviyo connection: Settings → Notifications shows the key's last 4 characters.

### Admin banners test

| Condition | Banner |
|-----------|--------|
| Notifications on, no Klaviyo key | Info: "Connect Klaviyo in Settings..." |
| Board with notifyAttempts >= 3 | Warning: "Some emails couldn't be sent..." |

### App log events

```
klaviyo.key_saved    shop=...
klaviyo.key_invalid  shop=...
klaviyo.test_sent    shop=... ok=true
notify.sent          shop=... boardId=...
notify.skipped       shop=... boardId=... reason=no_key
notify.failed        shop=... boardId=... code=401 attempt=1
```



## Admin Pages Test (Task 13c)

### Navigation

Open the app in the Shopify admin. Verify navigation shows:
- Home · Analytics · Boards · Customers · Settings · Help

### Home page

| Test | Expected |
|------|----------|
| Setup guide visible (first time) | Shows "Get started" card with 5 steps |
| Step 1: Theme button | Done when button_impression event exists in last 7 days |
| Step 2: Klaviyo | Done when key is saved |
| Step 3: Reason chips | Done after opening and saving the chips page |
| Step 4: Vote copy | Done when copy differs from defaults |
| Step 5: Sidekick | Manual "Mark as Done" button |
| Dismiss guide | Click Dismiss, guide hides |
| KPI cards | Revenue, Boards shared, Vote rate (30 days) |
| Needs attention | Shows up to 3 items (failed emails, expiring boards, price feedback) |
| Latest boards | 5 most recent shared boards with status |
| View Analytics button | Goes to /app/analytics |
| Ask Sidekick button | Appears when Sidekick enabled, launches Sidekick |

### Analytics page

| Test | Expected |
|------|----------|
| Date range buttons | 7/14/30/60 days, updates all sections |
| Revenue section | Chart, KPIs, funnel |
| Orders section | Recent orders table |
| Products section | Top shared, partner feedback |
| Partner reasons | Why pass, why maybe with chip labels |
| Sharing section | By channel, vote rate by channel |

### Boards page

| Test | Expected |
|------|----------|
| Search | Search by partner name, finds matching boards |
| Filters | All, Waiting for Votes, Voted, With an Order, Repeat Buyers |
| Expand row | Click row to see items and votes |
| Pagination | "Load more" when more boards exist |

### Boards and Board detail pages (Stitch look)

| Test | Expected |
|------|----------|
| Look (light) | /app/boards: 6 glass summary tiles (label above value, Voted green, With an order accent), pill tabs (active = accent fill), one glass search and filter bar with pill selects, accent-tint filter pills, table with 14px radius, bold date links, status badges (Voted green, Partly voted amber, Waiting/Expired neutral), 24px overlapping voter faces, 28px thumbnails, urgent expiry in amber. Matches design/stitch/admin-boards/stitch.png |
| Same data | Numbers, filters, sort, "+N more" orders with the board total, links and copy are unchanged. Row click and the date link open the detail with ?back= |
| Detail look (light) | /app/boards/<id> (click a row): header card with status badge and Summary facts, Pieces card (48px image, title, per-voter verdict chips: Loved green, Maybe amber, Not For Us red tint), own Orders card with every order, "$X of $Y from the board" or "Whole order (old method)", each line with a From board / Added separately chip and amount, Timeline card with accent dots. Two columns on desktop, one column under 900px. Matches design/stitch/admin-board-detail/stitch.png |
| Not built (needs Abbir) | Copy Link / Extend / Expire Now buttons, Notification Status card, timeline event icons, voter names beside verdicts |
| Look (dark) | DevTools Rendering, emulate prefers-color-scheme: dark, on both pages: dark glass cards, light text, readable chips and badges, visible select arrows and search icon |
| Reduced transparency | Emulate prefers-reduced-transparency: reduce: cards, tiles, tabs and empty state are solid, no blur |
| Empty state | /app/boards?q=zzzzzz: dashed card, "No boards match these filters", Clear filters button |
| Mobile | 390px wide: no page scroll sideways, table scrolls inside its card, detail stacks Header, Pieces, Orders, Timeline |

### Customers page

| Test | Expected |
|------|----------|
| Date range | 7/14/30/60 days |
| Repeat filter | "Repeat Buyers" shows only 2+ orders |
| Table | Customer name (links to Shopify), orders, revenue |
| Guest count | Shows "+ N guest checkouts (not shown)" |
| Look (light) | /app/customers: One glass card only: the table sits directly in the section with row dividers, no second bordered box inside it. Bold name links, right-aligned numbers, bold Revenue, tinted "Repeat" pill, muted italic Guest shoppers row, accent "Tag past board buyers" link. Matches design/stitch/admin-customers/stitch.png |
| Look (dark) | DevTools Rendering, emulate prefers-color-scheme: dark: dark glass card, light text, readable badge and link |
| Reduced transparency | Emulate prefers-reduced-transparency: reduce: card and empty state are solid, no blur |
| Empty state | ?days=7&repeat=true with no repeat buyers: dashed card, same message as before |
| Mobile | 390px wide: filters wrap, table scrolls sideways inside the card |

### Analytics page

| Test | Expected |
|------|----------|
| Look (light) | /app/analytics?days=30: glass cards with 20px radius for revenue, 4 KPI tiles, funnel (7 tiles with 6px bars, last tile green tint), orders table, product and channel lists. Revenue figure is large at top right with the change line under it. Matches design/stitch/admin-analytics/stitch.png (Reports tabs, date pill and extra cards are not built) |
| Numbers | Same numbers, links and copy as before the restyle; Order links open the Shopify order |
| Look (dark) | DevTools Rendering, emulate prefers-color-scheme: dark: dark glass cards, light text, chart line in the dark accent, Loved / Maybe / Not for us bars still distinguishable |
| Reduced transparency | Emulate prefers-reduced-transparency: reduce: cards and empty states are solid, no blur |
| BigQuery empty state | Without BigQuery: Button seen, Saved to board, Added to cart tiles show a dash with a dashed border; Sharing cards say "Event data appears here once BigQuery is connected." |
| Mobile | 390px wide: funnel 2 columns, KPI tiles 1-2 columns, orders table scrolls sideways inside its card, no page-wide horizontal scroll |

### Settings pages

| Test | Expected |
|------|----------|
| Index | Shows 6 sections with status badges |
| General | Enable toggle, limits, exclude tag. Saves only general fields. |
| Vote Page | Copy fields, ask reasons toggle. Saves only copy fields. |
| Reason Chips | Chip editor (move/add/retire). Marks setup step done on save. |
| Notifications | Email toggle, Klaviyo key, test event, health stats |
| Customers | Buyer tag, "Tag Past Board Buyers" button |
| Privacy | Read-only data list, retention placeholder |

### Help page

| Test | Expected |
|------|----------|
| How it works | 4 steps |
| Testing tips | 5 tips |
| Contact | "Abbir at TOV Furniture" |


## Sidekick (Admin AI) Test (Task 13)

### Prerequisites

1. `api_version = "2026-10"` must be the first line of `extensions/pvb-sidekick/shopify.extension.toml` (required for admin.app.tools.data)
2. `shopify app dev` running with tunnel
3. Some board/order/event data in the database

### Setup

1. Restart `shopify app dev` if the extension was added since last start
2. Open the admin in browser: https://admin.shopify.com/store/abbir-official-dev-store
3. Open Dev Console (click the icon or press Ctrl+Shift+D on Windows)
4. Find `pvb-sidekick` in the extensions list
5. Click "admin.app.tools.data" to activate the preview

### Test steps

| Step | Action | Expected |
|------|--------|----------|
| 1 | Ask Sidekick: "How are partner boards doing?" | Prompt to allow Partner Voting Board |
| 2 | Click "Allow" | Sidekick calls board_performance, responds with revenue/orders/AOV/vote rate |
| 3 | Check logs/app.log | Line: `sidekick.tool shop=... tool=board_performance ms=...` |
| 4 | Ask: "Which products do people share most?" | top_shared_products results |
| 5 | Ask: "What do partners think of [product name]?" | product_partner_feedback results (or "not enough votes") |
| 6 | Ask: "Who are my top board customers?" | top_board_customers results with names, orders, revenue, repeat status |
| 7 | Ask: "Which customers are repeat board buyers?" | top_board_customers with repeat_only=true |
| 8 | Ask: "Are voting-done emails working?" | notification_health results |

### Performance check

The `product_partner_feedback` tool should complete in under 200 ms (uses cached product titles).
Check logs/app.log for actual ms values.

### Ask Sidekick button

1. Open the app dashboard: Admin → Apps → Partner Voting Board
2. Verify "Ask Sidekick" button appears in the header
3. Click the button
4. Expected: Sidekick opens with Partner Voting Board context

### Funnel note

The `board_performance` response includes a `funnelNote` explaining that early funnel
(button seen, saved) comes from storefront tracking (cookies, since tracking started),
while later funnel (shared, opened, voted) comes from every board.

### Privacy verification

| Tool | Returns | Never returns |
|------|---------|---------------|
| top_board_customers | customer name, orders, revenue, repeat status, adminUrl | email, phone, address, notes |
| All other tools | aggregates, product titles/IDs, order numbers | any customer info |

Partner names (voter) and shopper first names from share form are never returned.


## Playwright Layout Tests (tests/)

Automated screenshot and layout-metric tests for the vote page.

### Normal way: `npm run test:vote`

Prerequisites: `shopify app dev` running; `.env` has `TEST_CUSTOMER_ID` and `STOREFRONT_PASSWORD`. The dev app URL comes from `DEV_APP_URL` if set, else from the newest `.shopify/dev/app-dev-*.json`.

```powershell
npm run test:vote
npm run test:vote -- --preflight-only   # checks setup only, creates nothing
```

What it does:
1. Preflight: env vars set, dev app reachable.
2. Creates one board on the test customer (`scripts/test/make-vote-board.mjs`) and runs `tests/vote-layout.spec.js`. The vote URL goes to the test process in memory only. It is never printed or saved. The spec unlocks the storefront password page itself.
3. Always deletes the test customer's boards and voters afterwards and checks 0 boards remain.
4. Writes `test-results/vote-summary.json` (passed, failed, skipped, duration, screenshot paths, cleanup ok).

Exit codes: 0 all pass, 1 tests failed, 2 preflight failed, 3 cleanup failed (even if tests passed). If you get 3, run `npm run data:clear-boards` and then `npm run data:clear-boards -- --yes`.

Screenshots are saved to `.kiro/handoff/screens/` (gitignored via .kiro/handoff/).

### Fallback: manual VOTE_URL run

Use this only if `test:vote` cannot run.

1. Share a board on the test customer from the storefront and copy the vote link, or create one with a scratch script in `scripts/oneoff/`. Never paste the token into a tracked file.
2. Set both variables in the shell only: `$env:VOTE_URL = "<vote link>"` and `$env:STOREFRONT_PASSWORD = "<storefront password>"`.
3. Run:

```powershell
npx playwright test tests/vote-layout.spec.js --reporter=list
npx playwright test tests/vote-layout.spec.js -g "iPhone-13"   # one viewport
```

4. Delete the board afterwards with `npm run data:clear-boards -- --yes`.

Tests time out if the dev server is not running or VOTE_URL is not an active board.
### What is checked

| Test | Check |
|------|-------|
| 6 viewport screenshots | No page scroll, card-to-buttons gap 10–30px |
| Drag does not cause layout shift | CLS = 0 during pointer drag |

Screenshots output: `.kiro/handoff/screens/<viewport>.png` (never committed).
`test-results/` and `playwright-report/` are in .gitignore.


## Utility Scripts

### Clear test customer boards

Deletes the `TEST_CUSTOMER_ID` customer's boards (`pvb_board`) and their voters (`pvb_voter`). Never touches other customers, guest boards or settings. Refuses to run without `TEST_CUSTOMER_ID`, with the real customer, or with `NODE_ENV=production`.

```powershell
npm run data:clear-boards            # dry run: lists boards and voter counts
npm run data:clear-boards -- --yes   # delete
```

Restart `shopify app dev` afterwards so the admin board snapshot drops the deleted boards.

### Webhook subscriptions

```powershell
node scripts/check-webhooks.js
```

Lists shop-level webhook subscriptions for `TEST_SHOP`. Webhooks declared in `shopify.app.toml` are app-level and do not show here, so "No webhook subscriptions found." is normal.

Removed in H09 (they used Prisma): `orders:backfill` (revenue reads Shopify orders live), `seed:dashboard`, `seed:group`, `time:boards`, `migrate-settings`.


## Wishlist Storage Test (Task 25 / H11b)

### Prerequisites

1. `npm run build:theme` passes (all bundles within limits)
2. Feature enabled in Admin settings
3. App embed enabled in theme
4. `shopify app dev` running
5. Test customer: 10230090825813 (gid://shopify/Customer/10230090825813)

### Automated test

```bash
node scripts/wishlist-check.mjs
```

Expected: All tests pass, original wishlist restored at end.

### Browser test: Guest save

1. Open a PDP in incognito (not logged in)
2. Click the heart button → saved state
3. Refresh → still saved (localStorage)
4. Check localStorage in F12:
   ```javascript
   JSON.parse(localStorage.getItem('pvb:board:v1'))
   // Expected: { items: [{ variantId, productId, handle, addedAt }] }
   ```

### Browser test: Logged-in save

1. Log in on the storefront as a customer
2. Visit a PDP, click heart → saved state
3. Refresh → still saved
4. Check the customer metafield in admin (Customers → customer → Metafields → $app.wishlist)
5. Expected: JSON with `v: 1`, `lists` array, items in default list

### Browser test: Guest → login merge

1. As guest: save 2 items
2. Log in (same browser)
3. Expected: Both items appear in wishlist
4. localStorage `pvb:board:v1` cleared
5. sessionStorage `pvb:overlay:v1` cleared

### Browser test: Optimistic rollback

1. Open DevTools → Network
2. Set Network to "Offline"
3. Click heart to save → heart flips, then reverts
4. Console shows `pvb:error` event
5. Re-enable network, save works

### Browser test: Full limit

1. In Admin settings, set "Wishlist max items" = 5
2. Log in, save 5 items
3. Try 6th → heart doesn't flip, toast shows "Wishlist full"

### API test (F12 console, logged in)

```javascript
// Add item
fetch('/apps/board/api/wishlist/item', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    variantId: '12345678901234',
    productId: '12345678901234',
    handle: 'test-product'
  })
}).then(r => r.json()).then(console.log);
// Expected: { ok: true, data: { count: N, listId: "default", added: true/false } }

// Remove item
fetch('/apps/board/api/wishlist/item', {
  method: 'DELETE',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ variantId: '12345678901234' })
}).then(r => r.json()).then(console.log);
// Expected: { ok: true, data: { count: N, listId: "default", removed: true/false } }

// Get wishlist
fetch('/apps/board/api/wishlist')
  .then(r => r.json()).then(console.log);
// Expected: { ok: true, data: { v: 1, lists: [...] } }

// Lists CRUD (stub)
fetch('/apps/board/api/wishlist/list', { method: 'POST' })
  .then(r => r.json()).then(console.log);
// Expected: 501 NOT_IMPLEMENTED
```

### Idempotency test

```javascript
// Add same item twice
const item = { variantId: '111', productId: '111', handle: 'x' };
await fetch('/apps/board/api/wishlist/item', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(item)
}).then(r => r.json());

const res = await fetch('/apps/board/api/wishlist/item', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(item)
}).then(r => r.json());
console.log(res);
// Expected: { ok: true, data: { added: false } } (not an error)

// Remove non-existent item
const del = await fetch('/apps/board/api/wishlist/item', {
  method: 'DELETE',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ variantId: '999999' })
}).then(r => r.json());
console.log(del);
// Expected: { ok: true, data: { removed: false } } (not an error)
```

### Guest 401 test

1. Open incognito, visit storefront
2. F12 console:
   ```javascript
   fetch('/apps/board/api/wishlist').then(r => r.json()).then(console.log);
   // Expected: 401 { ok: false, code: "AUTH_GUEST" }
   ```

## Public Lists Test (H12c5)

### Prerequisites

- `shopify app dev` running and restarted after the `pvb_list` TOML change (fields `owner_first_name`, `list_ref`).
- Logged in on the dev store. Use a new test list, not "My Wishlist".

### Endpoints

- `PATCH /apps/board/api/wishlist/list` body `{ id, visibility: "public" | "private" }` or `{ id, rotate: true }` → `{ ok, data: { list: { id, visibility, shareHandle } } }`.
- Public page: `/apps/board/list/<shareHandle>` (theme layout, `noindex`). Unknown, private or rotated → friendly 404 page.
- Lazy chunk: `/apps/board/wishlist/share.js?v=<hash>` (limit 5,000 B).
- Page data is cached in memory for 60 s per link; any write to the owner's wishlist, Make Private and New Link clear it. Log line `proxy.public_list` shows `cache: hit|miss`.
- Rate limit: 60 requests per IP per minute on `/apps/board/list/*` (IP = first `X-Forwarded-For` entry). Over the limit → HTTP 429 "Too many requests. Try again in a minute."

### Browser steps

1. `/apps/board/wishlist` → Create New List "Public Test" → add 2 products to it from a collection (heart → picker).
2. Open the list → kebab (⋮) → **Make Public**. The share sheet opens: link, Copy Link, WhatsApp, Email, Share (mobile only). The list dropdown shows "Public Test · Public".
3. Copy Link → open in a new private tab. Expected: "<First name>'s Public Test", 2 cards with image, title, variant, price, View Product, Add to Cart; "Start Your Own Wishlist" CTA. No email, no other lists. Add to Cart → "Added".
4. Add a third product to the list → reload the public tab → 3 cards.
5. Kebab → **New Link** → confirm. Old link → 404 page "This list isn't available"; new link works.
6. Kebab → **Make Private** → confirm. Link → 404 page.
7. Repeat step 3 at 390 px width.
8. Delete "Public Test" (kebab → Delete).

### Analytics

`npm run events` shows `list_share_public`, `list_link_rotated`, `list_unshare` with `meta.listRef` only (no handle).

## Get a Second Opinion From a List (H12c6)

### What it does

- View B (one list) has a **Get a Second Opinion** pill next to Add All to Cart (in the sticky bar on mobile). It opens the drawer's share sheet (`pvb-share.js`) with this list's items, not the drawer's.
- Over `maxItemsPerBoard`: the newest N are shared and the sheet shows "Sharing your newest N pieces."
- The board stores `source: "list"` and `list_ref` (public listRef, logged-in only). Drawer boards do not write these fields.
- Event `list_to_board` with `meta { listRef, boardRef, itemCount }` (`npm run events`).
- `pvb_board` TOML fields `source` and `list_ref`: restart `shopify app dev` after pulling so the dev store gets them.

### Browser steps

1. `/apps/board/wishlist` → View List on "demo project" → **Get a Second Opinion**. Expected: share sheet opens.
2. Who should vote: "Sam Test" → Create Link. Expected: "Send to Sam Test" screen with the link.
3. Done → Back. Expected: Projects shows "Shared with Sam Test · 1 piece" at the top right away.
4. Open the vote link (`/apps/board/<token>`). Expected: "wants your vote on 1 piece", only the list's item.
5. Drawer (Your Board) → Get a Second Opinion. Expected: the drawer's own items are shared, as before.
6. Clean up: delete the test board and its voters.

### Checks

- `node scripts/board-check.mjs`: also checks `source`/`listRef` stored on a list board and the validation rules. Expect `31 passed, 0 failed` (since H12c7).

## Unshareable Pieces Are Left Out (H12c7)

- `POST /apps/board/api/boards`: pieces that can't be shared (excluded tag, sold out, inactive, gift card, not found) are left out; the board is made with the rest and the response has `skipped: [{ variantId, reason }]`. Only when **every** piece is unshareable does it return 400 `ineligible` (the old error screen).
- Log line `board.items_skipped { skipped: N }`.
- Drawer share: no visible line (share.js has no room); it fires `pvb:info { code: "SHARE_SKIPPED" }` and `pvb:shared` carries `skipped: N`.
- List share (wishlist page, Get a Second Opinion): the done screen shows "N pieces can't be shared and were left out."

### Browser steps

1. Make sure the drawer holds one excluded piece (dev store: "Portia Cotton Mache Printed Table Lamp").
2. Drawer → Get a Second Opinion → voter "Drawer Test" → Create Link. Expected: "Send to Drawer Test"; the board has every piece except the lamp; DevTools: `pvb:info` `SHARE_SKIPPED`.
3. `/apps/board/wishlist?list=default` → Get a Second Opinion → "List Test" → Create Link. Expected: done screen line "1 piece can't be shared and was left out."
4. At 390 px on View B: the sticky bar shows Get a Second Opinion + Add All to Cart on one line each, no overlap, no horizontal scroll.
5. Delete the test boards and their voters.

### Checks

- `node scripts/board-check.mjs`: mixed set (board made, `skipped` has `excluded_tag`, `not_available`) and all-ineligible set (nothing left, route returns 400). Expect `31 passed, 0 failed`.

## Smart Save (H13)

### What it does

- Settings → General → **Smart Save**: "Save pieces automatically after repeat visits" (default off) and "Visits before saving" (2–10, default 3). Stored as `pvb_settings.smart_save_enabled` / `smart_save_threshold`, synced to the storefront config (`smartSaveEnabled`, `smartSaveThreshold`, config version 5).
- When on, the PDP block gets `data-smart="<threshold>"` and `pvb-button.js` lazy-loads `pvb-smart.js` (limit 3,000 B) after idle. Off: no attribute, no bundle, nothing counted.
- Visits are counted in localStorage only: `pvb:visits:v1` = `{ productId: [count, lastTs] }`, once per 30 min per product, pruned after 30 days, max 200 products. Auto-saved or undone products go to `pvb:smart-done:v1` (90 days).
- At the threshold (not saved yet, not done, wishlist not full): saves the current variant to the default list with `saveType: "smart"`, toast "Saved to your wishlist · Undo" (8 s). Undo removes it and it is never auto-saved again. If the server refuses the save, the done mark is removed so a later visit can try again.
- Wishlist page: smart items show "Saved for you" (Truffle, 12 px). A manual save of the same piece (picker, any list) clears it.
- Events: `wishlist_add` (`meta.source: "smart"`), `smart_save_undo` (`meta.productId`). `button_save` still fires.
- Dev stores only: `?pvb_smart_debug=1` on a `*.myshopify.com` PDP skips the 30-minute gap.

### Exclude tag (H13 addendum)

- (Replaced in T85: the exclude tag now means no wishlist at all, see "T85 First-user fixes".) Old rule: "can be saved to the wishlist, but can't be shared for voting". The PDP pill shows for excluded products, flagged `data-pvb-excluded="1"`. Gift cards still get no pill. Sharing skips excluded pieces (H12c7).

### Browser steps

1. Admin → Settings → General → Smart Save: on, Visits before saving: 2 → Save.
2. Open a PDP that is not in your wishlist with `?pvb_smart_debug=1`, then reload. Expected after the 2nd visit: toast "Saved to your wishlist · Undo", pill shows "Saved to Board".
3. `/apps/board/wishlist?list=default`. Expected: that piece shows "Saved for you".
4. Another PDP: 2 visits → toast → Undo. Expected: pill unfilled; more visits never save it again.
5. Portia lamp (`pvb-exclude`) PDP: the pill shows and the piece can be saved.
6. Turn Smart Save off. Expected: PDP has no `data-smart`, no `pvb-smart.js` request.
7. Remove the test pieces from your wishlist.

### Checks

- `node scripts/smart-save-check.mjs`: 3 visits → 1 smart save, 30-min revisit not counted, debug skip, Undo → never again, refused save → retry allowed, already saved → nothing, full → nothing, prune at 200 / 30 days, off → bundle not loaded, on → loaded. Expect `10 passed, 0 failed`.
- `node scripts/lists-check.mjs`: also a smart item round-trips `saveType` and a manual re-save clears it. Expect `34 passed, 0 failed`.

## Admin On Real Data (H07)

### What changed

- Boards list, board detail, Customers and the Home board/vote numbers read **metaobjects** (`pvb_board`, `pvb_voter`) through one cached snapshot per shop (`app/services/board-snapshot.server.js`, 10 minutes). Old Postgres boards no longer appear.
- Attributed orders come from **Shopify orders** with the `_pvb_board` cart attribute (last 60 days, `read_orders`).
- Event cards read nothing until H14 (see H07b2 updates below); revenue reads Shopify orders.
- Board URLs use the public `boardRef` (`/app/boards/<boardRef>`). No tokens reach the page.

### Check script

- `node scripts/admin-data-check.mjs` (read-only): admin numbers vs a direct metaobject count (total, waiting, partly voted, voted, expired, votes, list boards, boards per customer, guest boards, Home 60-day numbers) and "detail has no tokens". Expect `PASS: 0 mismatch(es)` and timings.

### Browser steps (admin)

1. **Home** (`/app`): "Last 30 days" cards: Revenue, Boards shared (with "N from wishlist lists"), Votes cast, Vote rate ("X of Y people voted"), and "Most loved pieces". Latest boards: the 5 newest real boards.
2. **Boards** (`/app/boards`): 6 summary cards (Shared, Waiting, Partly voted, Voted, Expired, With an order + "N% of shared"), "Updated N min ago" + Refresh. Rows show the share date, the board name (e.g. "room idea", "Living Room Idea") and the voters (e.g. Sam, Mira, Daniela, Nora).
3. Filters: Status, Order, Shopper, **Started from** (board / wishlist list), Pieces, Voters, Prices hidden, Reason, Date range. Search "Sam", "Daniela" or a board name.
4. Click a row → **board detail** (`/app/boards/<boardRef>`): real pieces with images, each voter's verdict and reason, Group link "On · N joined" or "Off", "Started from", order (if any), timeline.
5. **Customers** (`/app/customers`): your name with "Boards Shared", Board Orders and Revenue, plus a "Guest shoppers" row.

### H07b2 updates

- **Revenue** (Home, Analytics) = attributed Shopify orders (`_pvb_board`), the same orders the Boards page counts. Never Postgres. Orders unreadable → "—" + note.
- **Event cards** (Button seen, Saved to board, Added to cart, Shares by channel, Vote rate by channel) show "Event data appears here once BigQuery is connected." until H14. No Postgres event numbers in the admin.
- **"Voting done" emails** (Analytics, Settings → Notifications) count voter metaobjects (`notified_at`, `notify_attempts`).
- Boards search filters as you type (300 ms) and keeps `?q=`. Home "Latest boards" shows the board name under the date.
- `board-check` and `my-boards-check` delete what they create in `finally` and never use a fake customer id. `deleteVotersForBoard` now really deletes voters (it passed the token instead of the metaobject id).
- `admin-data-check.mjs` also checks Home revenue = attributed orders and that event cards are empty.

## Analytics Layer (H06)

- Events go through `app/lib/analytics.server.js` (`track` / `trackMany`), checked against `app/lib/analytics-schema.shared.js`. Nothing writes events to Postgres.
- Driver `ANALYTICS_DRIVER=log` (default): one JSON line per event in `logs/events.log` (10 MB, 3 files) and on stdout. `pipeline` is a stub until H14 and falls back to `log` without `ANALYTICS_PIPELINE_URL` / `ANALYTICS_PIPELINE_SECRET`.
- Lines never contain tokens, handles, emails or customer ids. Check: `grep -cE "[a-z0-9]{32}|@" logs/events.log` → `0`.
- Setup guide "theme button seen" uses `setup_guide.buttonSeenAt` on `pvb_settings`, written by the ingest on a `button_impression` (max once per hour).
- Sidekick reads the admin board snapshot; channel and tracking answers say "Event data isn't connected yet."
- `node scripts/analytics-check.mjs`: valid lines, stdout, token/email stripping, unknown types dropped, client can't send server types, bad shop dropped, pipeline fallback, rotation, never throws. Expect `9 passed, 0 failed`.

### Browser steps

1. Open a PDP → `logs/events.log` gets `button_impression` (`source: client`, numeric `productId`, short `sessionId`).
2. Get a Second Opinion from a list → `share_open`, `board_shared`, `list_to_board` (`boardRef`, `listRef` only).
3. Open the vote link and vote → `partner_opened`, `vote_completed`, `notify_sent`.
4. Delete the test board and voter; remove any test saves.

## Remove Prisma (H09)

- No `prisma/`, no `app/db.server.js`, no `@prisma/client` / `prisma` / `@shopify/shopify-app-session-storage-prisma`. `shopify app dev` runs only `react-router dev` (no `prisma generate` / `migrate deploy`). `DATABASE_URL` is not needed.
- Fallback: git tag `pre-metaobjects` (see `docs/FALLBACK-POSTGRES.md`).
- Full check list (all must pass before a commit): `npm run lint`, `node scripts/routes-import-check.mjs`, `npm run build:theme`, `npm run build`, then `node scripts/<name>-check.mjs` for board, core-queue, lists, wishlist, my-boards, recent-shares, smart-save, admin-data, analytics, jobs. `jobs-check` expects `9 passed, 0 failed`.
- Proof: `git grep -n -i "prisma\|db.server\|DATABASE_URL"` shows only `docs/FALLBACK-POSTGRES.md`, the plan/history docs and `CHANGELOG.md`.

### Browser steps (after restarting `shopify app dev`)

1. The dev terminal shows no Prisma lines and no build errors.
2. Storefront: save a piece, share a board, open the vote link and vote. `npm run events` shows `button_save`, `board_shared`, `vote_completed`.
3. Admin: Home, Boards and Analytics load with no error banner.
4. Delete the test board (`npm run data:clear-boards` if it is on the test customer).
## Line-level attribution (H23)

- Results page adds send a hidden line property `_pvb_board` (the board ref) on every added line. The cart attribute `_pvb_board` stays: it is how the admin finds board orders and the fallback for old orders.
- Not For Us pieces on the results page show a quieter outline Add to Cart (same flow as Maybe, event `results_add_pass`).
- Admin revenue (Home, Analytics, board detail, Sidekick) counts only lines with the property. Orders with no tagged line count the whole order and are labelled "Whole order (old method)".

Manual test (dev store, voted board):
1. Open the board's results page. Not For Us pieces show a quieter Add to Cart. Click one: the button shows Added.
2. Add a different product to the cart on the storefront first, then click Add Loved to Cart. Open `/cart.js`: the board lines have `properties._pvb_board`, the other line has none. Checkout shows no extra property text.
3. Place a test order (Bogus Gateway). In admin Boards, open that board: the order shows "$X of $Y from the board" and each line is marked From board or Added separately.
4. Open the board with old order #1012: it shows "Whole order (old method)". Home and Analytics revenue use the board value.
5. `node scripts/admin-data-check.mjs` includes the split checks (2 board lines + 1 other; no properties gives whole_order).
6. Analytics, Orders from Boards: a split order shows "$502 of $646"; an old order shows "$878 · whole order (old method)" with the second part in muted text.
7. Board with two orders (for example "rOOM IDEA"): the board detail Order block lists both, newest first (#1013 split with lines marked, #1012 "Whole order (old method)"), each with "Ordered by". The Boards list row shows #1013 "+1 more" and the board total. Home revenue is unchanged.
8. `admin-data-check.mjs` also checks one board with two fake orders: `board.orders.length` is 2, newest first, and board revenue is the split value plus the whole order.

## Wishlist Klaviyo Events (H15a)

Events `Added to Wishlist` and `Wishlist Shared` go to Klaviyo when Settings, Notifications is on and a key is connected. No email, no key: nothing is sent and nothing changes for the shopper.

### Check script
- `npm run check:wishlist-events`: no network (fetch is stubbed). Covers metric and properties, skipped when notifications are off, no key or no email, fetch failure returns `ok: false` without throwing, unique id per event, no email or key in output, `safeReason` redaction, step logging on email lookup failure, event still sent when variants fail. Expect `20 passed, 0 failed`.
  If an event does not reach Klaviyo, run `npm run log` and read the `wishlist_event.failed`, `.partial` and `.skipped` lines (`step` and `reason`).

### Browser steps (Abbir's own Klaviyo account only)
1. In the app admin, open Settings, Notifications. Connect your own Klaviyo private key and turn notifications on.
2. On https://abbir-official-dev-store.myshopify.com log in as the test customer and save a piece with the heart. The heart fills and the page works as before.
3. In Klaviyo, open Analytics, Metrics. `Added to Wishlist` appears for the test profile with product title, URL, image, price and list name (allow a minute).
4. Open https://abbir-official-dev-store.myshopify.com/apps/board/wishlist, set a list to public (Share List). `Wishlist Shared` appears with list name, item count and share URL.
5. Turn notifications off and save another piece: no new event.


## Wishlist Alerts (H15b)

Klaviyo events `Price Drop`, `Back In Stock` and `Low Stock` go to shoppers who saved the piece. They need Settings, Wishlist Alerts on, Notifications on and a Klaviyo key. Thresholds and cooldown are set in Settings, General, Wishlist Alerts (defaults: 10 percent, 5 units, 7 days). Alerts are off by default.

Rules: the first webhook for a saved variant only records a baseline (`lastPrice`, `lastQty` inside the `savers` JSON of `pvb_product_savers`) and sends nothing. A saver inside the cooldown gets nothing. Low Stock needs a quantity above 0 (sold out is not low). At most 50 sends per webhook; the rest are picked up on the next change.

### Check script
- `npm run check:alerts`: offline, injected deps. Covers threshold edges, baseline-only first call, cooldown, back in stock, low stock, no double send, the 50 cap and no email or customer id in logs. Expect `43 passed, 0 failed`.

### Browser steps (after Abbir runs the Shopify app deploy)
The new scope `read_inventory` and the two webhooks (`products/update`, `inventory_levels/update`) only exist after `shopify app deploy`. Approve the new scope in the admin when prompted.
1. Settings, General: turn on Send wishlist alerts, save. Notifications on and your own Klaviyo key connected.
2. On https://abbir-official-dev-store.myshopify.com log in as the test customer and save a piece with the heart.
3. In the Shopify admin, edit that product once without a real change (for example save the same price). This records the baseline. No alert is expected.
4. Lower the variant price by at least 10 percent and save. Run `npm run log`: expect `wishlist_alerts.done` with `alerts: 1, sent: 1`. In Klaviyo, `Price Drop` appears with product title, variant title, URL, image, old and new price.
5. Set the variant inventory to 0, then to 10 (wait for the first change to register). Expect `Back In Stock` with old and new quantity.
6. Set the inventory to 5 or less from above 5. Expect `Low Stock`. Within the cooldown no second alert is sent.
7. Logs hold counts and codes only: `wishlist_alerts.done`, `wishlist_alerts.capped`, `wishlist_alerts.failed`. No email or customer id.


## GDPR Webhooks (H19)

Shopify sends three mandatory privacy webhooks. All three verify the signature with `authenticate.webhook`, always answer 200 and log codes and counts only (no customer id, email, name or shop data).

| Topic | Route | What it does |
|---|---|---|
| `customers/redact` | `/webhooks/customers/redact` | Deletes the customer's wishlist metafield, their `pvb_list` mirrors, their own entries in each `pvb_product_savers` index, and every board with their `customer_id` plus its voters. |
| `customers/data_request` | `/webhooks/customers/data-request` | Collects the customer's lists, wishlist items and boards (voter first names only, no share tokens). Stores and sends nothing; only the counts are logged. |
| `shop/redact` | `/webhooks/shop/redact` | Deletes every `pvb_board`, `pvb_voter`, `pvb_list`, `pvb_product_savers` and `pvb_settings` entry. At most 250 deletes per delivery; the rest is reported as `gdpr.shop_redact_capped`. |

Shopify sends `shop/redact` 48 hours after uninstall, when the app usually has no admin token. The route then logs `gdpr.no_admin` and answers 200. Data left behind is cleaned up by Shopify together with the app's metaobject definitions.

### Check script
- `npm run check:gdpr`: offline, injected fakes. Covers redact (metafield, lists, saver entries, boards and voters gone, another customer's data kept), data request (only that customer, no tokens), shop redact (all entry types, 250 cap), missing customer no-op and no customer id or email in logs. Expect `40 passed, 0 failed`.

### Browser steps (after Abbir runs the Shopify app deploy)
The compliance subscriptions in `shopify.app.toml` only exist after `shopify app deploy`. Never use customer 10230090825813 for the redact test; create a throwaway test customer on the dev store, save a piece, share a board, then redact that one.
1. Run `shopify app webhook trigger --topic customers/data_request --api-version 2026-10 --delivery-method http --address <DEV_APP_URL>/webhooks/customers/data-request --client-secret <app secret>` (the app secret stays in `.env`; do not paste it into chat or logs). The sample payload carries a fake customer id, so expect `gdpr.data_collected` with `lists: 0, items: 0, boards: 0` in `npm run log`.
2. For a real check, send the same payload with the throwaway customer's id in `customer.id` (Shopify CLI `--help` shows how to pass a custom payload, or POST a signed payload with your own tooling). Expect `gdpr.data_collected` with that customer's counts.
3. `customers/redact` with the throwaway customer id: expect `gdpr.customer_redacted` with `metafield: true`, and counts for mirrors, savers, boards and voters. The public list link of that customer now shows the not-found page, and the board's results link no longer opens.
4. `shop/redact` only on a store you can throw away: expect `gdpr.shop_redacted` with counts per type and `capped: false`. In the admin, Content, Metaobjects shows no `pvb_*` entries afterwards. If the log says `gdpr.shop_redact_capped`, trigger it again.
5. A bad signature (wrong client secret) must return 401 and log nothing.

## Vote Page Variants (H24)

- Offline: `npm run check:vote-variants`. A fake admin rejects bad variables like Shopify. Expect "All variants checks passed".
- After `npm run test:vote`, run `npm run log`. Expect no `proxy.vote_page_variants` lines. If one appears, its `query` field names the call site (`group_join`, `board_items`, `group_preview`, `board_items_legacy`) and `code` the cause.

## Design tokens (UI01)

- Storefront: extensions/pvb-theme/assets/pvb-tokens.css, loaded by pvb-board.css (@import). Admin copy: app/styles/pvb-admin-tokens.css (loaded in app/routes/app.jsx). Keep both in sync.
- Vote and results bundles include a slim token set (colours, glass, radius, spacing, fonts; light, dark, reduced transparency, no-backdrop-filter fallback) at the top of vote.css and results.css. The wishlist bundle (wishlist.css) carries the same slim token set. Abbir raised the wishlist limit from 22,000 B to 24,000 B (JS + CSS, now 23,172 B) for it.
- Check: DevTools, Elements, :root shows --pvb-* values (light accent #7C341F).
- Dark: DevTools, Rendering, Emulate prefers-color-scheme: dark (accent becomes #FFB5A0).
- Reduced transparency: Rendering, Emulate prefers-reduced-transparency: reduce (glass becomes solid, blur none).
- Existing pages must look unchanged; only pvb-ui-* classes use the tokens.

## Product page heart (UI02)

Look only. Saving, Undo, Smart Save and the View chip work as before. No JS change (pvb-button.js 2,587 B, pvb-pill.js not rebuilt).

1. Open `/products/<handle>` on the dev store (app embed on, Save to Board block placed). Unsaved: frosted white pill (about 48px tall), outline heart, "Save to Board", no uppercase.
2. Click the pill. Heart fills terracotta (#7C341F), label "Saved to Board", "View (n)" shows at the right as an underlined terracotta link. The toast and Undo work. Click again to unsave.
3. Floating "Your Board" pill (bottom right, after one save): frosted surface, filled heart, label, dot and count. Hidden at 0 items.
4. Keyboard: press Tab to the pill, the View link and the floating pill. A 2px terracotta ring with a 2px gap shows. A mouse click shows no ring.
5. Dark: DevTools, Rendering, Emulate prefers-color-scheme: dark. Surface dark glass, text #F2ECE9, heart #FFB5A0.
6. Reduced transparency: Emulate prefers-reduced-transparency: reduce. Pill is solid (#FFFFFF, dark #2E2826), no blur, text readable.
7. Mobile 390px: pill full width, View link on the same row. Icon-only style (block setting): 44px circle.

## Collection page hearts (UI03)

Look only. Saving, the list picker and toggling work as before. No JS change (`pvb-plp.js` not rebuilt).

1. Open `/collections/all` on the dev store (app embed "Wishlist Hearts" on). Expect a round glass chip with an outline heart in each card's image corner: 40px at 1280px, 44px at 390px.
2. Click a heart as a guest. Expect the heart to fill (accent colour) with a short pop, and the "Your Board" pill to show the count.
3. Click it again. Expect the heart to toggle back to outline (or open the list picker when logged in, as before).
4. Logged in: click an unsaved heart. Expect the list picker to open. Pick a list. Expect a filled heart.
5. Hover (desktop): chip turns white (dark: #302A28) in about 140ms.
6. Press Tab to a heart. Expect a 2px accent ring with a 2px gap. A mouse click shows no ring.
7. Open the drawer from the pill. Expect "View Wishlist" as an accent underlined link, no uppercase, with a focus ring on Tab.
8. DevTools Rendering: emulate dark scheme (chip rgba(38,32,30,.68), saved heart #FFB5A0), reduced transparency (solid chip, no blur) and reduced motion (no pop).

## Fixes from Abbir's hands-on test (7 Dec)

Logged in as the test customer. Undo every change at the end (delete test lists, put pieces back).

### Remove from the drawer or picker (B)
1. Piece only in a list other than My Wishlist: open the drawer, hover the heart (label "Remove" shows, aria-label "Remove <name>"). Click it. The picker opens with the line "Uncheck a list to remove it." Uncheck the list: the button reads "Remove". Click it. Toast "Removed from <list>". Pieces and counts update.
2. Piece in My Wishlist only: heart removes at once, toast "Removed from My Wishlist" with Undo. Undo puts it back.
3. Piece in two lists: uncheck one and check another: the button reads "Save Changes". Only additions read "Add to List"; no change keeps it disabled.

### Wishlist page stays true (C, D)
1. Open `/apps/board/wishlist`, open one list. In the drawer remove one of its pieces, then do the same through the picker. The card disappears, tab counts update, no stuck skeleton, no reload. An emptied list shows the empty state. Undo brings the card back.
2. Remove a piece, go to another page, press Back, then Forward and Back again. The removed piece never shows (wishlist page, My Boards, drawer, counts). A second tab: remove there, return to the first tab, the list redraws.
3. The page has no Projects section and no "Loading..." line. A "My Boards" link (next to the list actions) opens `/apps/board/my-boards`. Guests have no link.

### Picker with many lists (F, I)
1. With 10 lists open the picker from a collection heart, the PDP and the drawer, at 1440 and 390: header (piece, X) and footer (create row or limit line, Cancel and the button) stay visible; only the list rows scroll. First frame shows a grey thumbnail and variant bar, then fills with no jump.
2. At the limit the create form is replaced by "You have N lists, the maximum. Delete a list to make a new one."
3. Throttle the network (DevTools, Slow 3G). Change a list, click the button, then try X, Cancel, backdrop and Esc while it says "Saving…": the dialog stays until the save ends, then the toast shows. Reload to confirm the change.

### Many lists (G)
1. With 10 lists the tab row scrolls sideways with a fade at the end; on desktop the arrows scroll it. "All Lists" opens a sheet with a search field: type part of a name to filter, "No lists match" for no hit, click a row to open that list.
2. At the limit the last tab reads "10 of 10 Lists" (looks disabled, still focusable). Click it: the modal says the limit before any typing.
3. With 9 lists, New List works and makes the 10th. A name taken shows "You already have a list with that name."; an unknown error shows "Could not save the list. Try again."

### My Boards search (H)
With more than 6 boards a search field shows above the cards. Type a board name or a partner first name to filter; clear it to see all; no hit shows `No boards match "<query>".`

### Drawer look (E)
Cards are white with a light border and shadow, the image fills most of its box, and with 0 pieces "Get a Second Opinion" and "Add All to Cart" are hidden.

## Instant actions, cart count, limits, browse link (task 73, 8 Dec)
Account: abbirali113@gmail.com (dev store). Undo every change; clear the cart at the end. Limits and Load More rules: docs/LIMITS.md.

1. **PDP pill neutral until known.** Open /products/tristine-96-sofa?variant=46701242548309 (logged in). The pill label shows as a grey bar (no tap) until the real state is read (1 to 3 s), then "Saved to Board" or "Save to Board". Stale test: remove the piece with `fetch('/apps/board/api/wishlist/item', {method:'DELETE', ...})`, reload within a minute: it must end on "Save to Board".
2. **Core guard.** Two pvb-core tags can appear in the page source; `window.__pvb` exists once and events fire once.
3. **Instant actions.** Wishlist page: Remove a card, the card, tab count and drawer count change in under 100 ms and the toast shows Undo; Undo restores everything at once. Picker: Add to List / Save Changes closes the dialog at once. Slow network: wrap `window.fetch` to delay `api/wishlist/item` by 3 s, results still appear at once and the server state matches after 10 s. Failure: make that fetch reject, the change rolls back and the toast says "Could not save. No connection." Rapid remove then add ends saved.
4. **Variant change and Rename/New List** also apply at once and roll back with a note on failure.
5. **Header cart count.** Wishlist page, Add to Cart on a card: the header cart bubble shows the new count within about 2 s without reload. Section id: app embed setting "Cart count section id" (default `cart-icon-bubble`). Clear the cart after (`fetch('/cart/clear.js', {method:'POST'})`).
6. **Load More.** Wishlist page with more than 24 pieces: "Showing 24 of N" and Load More. Public list page: same. My Boards: 24 per page (simulate with 60 boards by editing the `#pvb-mb-data` JSON and re-running the page script).
7. **All Lists / limit dialog.** At 10 lists: New List opens the limit dialog with Manage Lists and X. All Lists has one Close, a fixed rows height while filtering and a thin scrollbar.
8. **Collection heart labels.** Saved only in My Wishlist: "Remove <name> from My Wishlist". Also in another list: "Change lists for <name>". Not saved: "Save <name> to wishlist".
9. **Drawer pill first tap.** Hover then tap the floating pill at once: the drawer opens on the first tap.
10. **Full list.** `__pvb.setMaxItems(43)` with 43 saved: the picker marks unchecked lists "Full" with "This list is full (43 pieces). Remove a piece to add another."; a heart tap on an unsaved piece shows the same text as a toast.
11. **Browse link.** Settings > General > Browse link (path or https). Empty list state, empty drawer, My Boards empty state and the not-found public list page use it. Saving a changed value needs `shopify app deploy` once (new `browse_link` field).
12. **Guest nudge.** Logged out: tap a heart, the toast reads "Added to 1 list · View List · Log In to Make Lists"; the link goes to /account/login with return_url.

## Task 74 checks (design polish, missing handles)

- Wishlist page (`/apps/board/wishlist`), logged in: Sort is a button + popover (`[data-dd]`, `role="listbox"`). Click or ArrowDown opens it, arrows move, Enter picks, Esc closes; the selected option has a check mark.
- Select Variant on a card with a "Select Variant" button: tiles show the variant image with the option name below and a ring on the selected one; price updates. Opened from the card CTA the button says "Add to Cart" (adds, header count updates); opened from "Change" it says "Save".
- Product view (`?item=<handle>`): arrows on the main image, ArrowLeft/Right on the gallery, thumbnail strip without scrollbar (arrows, fade edges, ring), "View Full Details" button and "Saved in N Lists" pill. Picking a variant moves the gallery to its image (variant media, else image whose alt has the SKU, else product image).
- Missing handle: an item saved with an empty handle gets its handle from the variant on add, on merge and on read (`resolveHandles` in `app/models/wishlist.server.js`). If it cannot be resolved the drawer, wishlist page and public list show "This piece is no longer available" (drawer and wishlist page also show Remove).
- Empty drawer: heart circle and text centered, accent "Your Board" eyebrow, "View Wishlist" / "My Boards" as pills, one "Browse Pieces" button.
- Sizes: see `docs/SIZES.md`.

## Task 74c checks (loading skeletons)

- Drawer: open "Your Board" with several pieces. While product data loads: at most 6 card-shaped skeletons (image block + 2 lines, shimmer, none with `prefers-reduced-motion`), header shows "N pieces" at once with a grey bar instead of the total, footer buttons visible but disabled. After load: real cards, total shown, buttons enabled. To slow it down in the pane: `window.__pvb.fetchProduct = () => new Promise(()=>{}); window.dispatchEvent(new Event('pvb:saved'))`.
- Wishlist page: a loading card shows an image block (same ratio), a title bar (~70%), a price bar (~30%), and keeps the loaded card height (quantity/Add to Cart/Move to List/Remove are hidden but keep their space). To slow it down: delay `/products/<handle>.js` requests in `window.fetch`, clear `__pvbWl.products`, call `__pvbWl.renderList(__pvbWl.lists()[0])`.
- Note: the storefront hides empty `div`s (`div:empty`), so skeleton blocks set `display` explicitly.

## Task 74d checks (cards load in one request)

- Endpoint: `GET /apps/board/api/wishlist/cards?v=<variantId,...>&country=US` (app proxy, no login needed). Returns `{ok:true,cards:[{v,h,t,vt,i,p,c,a,n,f}|{v,gone:1}]}`; prices in cents for the shopper's country (Admin `contextualPricing`, base price fallback). Max 120 ids per call.
- Wishlist page (abbirali113, 44 pieces): Network panel shows 2 `wishlist/cards` calls on a cold load (first 24 pieces, then the rest) and no `/products/*.js` calls. Warm reload, Load More and list tab switch make 0 card calls (sessionStorage `pvb:cards:v1`, 10 min, shared with the drawer).
- Cards: Portia Blue shows the blue lamp, "Blue" variant line, $125.10 / $139.00 as on the product page. Galli piece (missing handle) still shows. Select Variant opens the modal after loading the full product on demand.
- Drawer: opens with 0 extra requests after the wishlist page; cold, one `wishlist/cards` call.
- Failure: block the cards request (DevTools); cards show "Could not load this piece" with Try Again.

## Task 75a checks (first cards in the page, size cleanup)

- Wishlist page cold load (abbirali113, 44 pieces): `#pvb-wl-data` holds a `cards` array (newest 24 pieces of the open list). Network panel: no `wishlist/cards` call for those 24; one call for the other 20 pieces. On a multi-market store (`data-multi="1"` on `.pvb-wl`) one extra `wishlist/cards` call re-prices the first 24 for the shopper's country.
- Warm reload, Load More, list tab switch and drawer open: 0 card calls.
- Select Variant modal and product view still load `/products/<handle>.js` on demand (now from the extra chunk).
- Results page, single and group board: `npm run test:vote` passes (7) and rows look as before.

## Task 75c checks (wishlist home with list cards)

- `/apps/board/wishlist` with 2+ lists: home with one card per list (2x2 collage of the 4 newest pieces, name, count, Public chip, "..." menu), dashed New List card, "N of 10 Lists". 4 per row at 1440, 2 at 390. With one list the page opens that list directly (no breadcrumb).
- `/apps/board/wishlist?list=<id>`: breadcrumb "Your Wishlist / <List>", no tab row. A bad `?list=` goes to the home with "That list no longer exists."
- The home page response carries `img` (collage images) in `#pvb-wl-data`; no `wishlist/cards` call on first paint.
- Card menu: Rename, Share, Make Public / Private, Delete (not on My Wishlist). Browser Back / Forward between home and list.

## Task 77 checks (tokens, no visual change)

- `npm run build:vote`: the generated `.pvb-wl` and `.pvb-mb` variable blocks equal the old values (only `#FFFFFF` written as `#fff`). An unknown token in a `/*@tok ...*/` marker fails the build.
- Wishlist home, list page, modals and My Boards look unchanged.

## T77b no-visual-change check
Compare computed styles before/after on the wishlist home, list, variant modal, product view, drawer (open via `window.dispatchEvent(new Event('pvb:open-drawer'))`), My Boards and results at 1440 and 390. Expected: 0 diffs except pill radius 999px vs 9999px (same look). `npm run test:vote` must pass (42/0).

## T78 PDP heart (theme extension)
Docs: `docs/THEME-SETUP.md`. Needs `shopify app dev` for the real store; the fixture below needs nothing.
- Fixture (Node static server serving `extensions/pvb-theme/assets` plus a generated page with the real `pvb-core.js`/`pvb-button.js`; params `login=0|1`, `saved=none|one|two|other`, `mount=0|1`, `style=tov|dawn`, `fail=1`, `delay=ms`): heart beside Add to Cart, same height (54 / 46px), 1440 and 390.
- States: guest unsaved/saved; logged in unsaved / 1 list / 2 lists ("2 Lists · View") / long list name (truncated, no sideways scroll); loading (neutral heart, hidden line until the read ends); variant change; full list (message, no save); offline save (rolled back, error toast).
- Ask Someone: unsaved piece is saved to My Wishlist, then the share sheet opens with that piece only; saved piece opens directly; events `pvb_ask_someone_click`, `pvb_share_open`.
- Mount point present vs absent (fallback inside the app block).
- On the dev store: place the mount div (Custom Liquid next to Add to Cart), check the same on a real PDP.

## T79 Stitch v2 restyle
- `/apps/board/wishlist`: cream page, bordered 12px cards, charcoal pill buttons, SALE badge on pieces with a compare-at price. `?list=default`: toolbar, Second Opinion banner, 3-column grid (desktop).
- Open the drawer (Your Board pill): charcoal Get A Second Opinion, outlined Add All To Cart. Picker and toast: Save a piece from a collection or PDP heart.
- Vote, results and My Boards pages: same layout, new accent colour.
- Theme CSS needs `shopify app dev` (or a deploy) to show on the store.

## T81 Saved for You (Smart Save list)
- Data: system list `saved-for-you` in the customer's lists (not counted in the 10-list limit; its pieces count toward 200). Old `smart` items in other lists move into it on read (idempotent).
- A piece can sit in Saved for You and in a project at once. A hand save or Move to List into any list takes it out of Saved for You.
- Logged in, dev store with `?pvb_smart_debug=1`: visit a product page twice (wait 3 s each). Expect toast "Saved for you · View · Undo", PDP line "Saved for You · View", pill count unchanged, pinned "Saved for You" card on `/apps/board/wishlist` (hidden when empty). Undo removes it.
- Heart on an auto-saved piece opens the picker (no list pre-checked); choosing a list moves it out of Saved for You.
- Analytics: one `wishlist_add` (source smart) per auto-save; no `button_save`/`button_unsave` for auto-saves or Undo.
- API: PATCH/DELETE `api/wishlist/list` with id `saved-for-you` returns 400 INVALID_LIST_ID.
- Counts: pill/drawer = pieces outside Saved for You; drawer shows a "Saved for You (n)" link. List cards, pill and `GET api/wishlist` must agree.
- Script: `node scripts/smart-save-check.mjs` (11 tests).

## T81b Count rule and write guard
- Rule: a list's count = items stored in that list; pill and drawer = distinct pieces outside Saved for You; Saved for You count = its own items. All surfaces read the same server data; a failed save or remove rolls back and the wishlist page re-reads (`pvb:error`).
- Write guard: a wishlist write that drops more pieces than the request asked for is refused and logged as `wishlist.write_guard` (HTTP 409).
- Script: `node scripts/integrity-check.mjs` (10 tests, in-memory store, no store access): smart save, Undo, hand save, move, guest merge, migration, concurrent writes, guard, deleteList, removeEverywhere.

## T82 TOV Wishlist naming and Second Opinion launch
- Script: `node scripts/launch-check.mjs` (84 checks, Playwright page fixture at 1440 and 390, no store needed): header heart size/colour/count/click, floating pill auto/on/off, New badge (shows, dynamic buttons, click event, gone after share, date, empty date, customer flag), intro (2+ pieces, once, Not Now, Try It, Esc, customer flag, wishlist page), How It Works (title, example, focus return), save prompt (2nd save only, once, admin off, off after sharing), events once each. Screenshots in `.kiro/handoff/screens/t82-*.png`.
- Live: paste the header mount (docs/THEME-SETUP.md), open any page: heart with count next to the cart; floating pill gone. Save 2 pieces: intro on drawer open or wishlist page; "Try It" opens the share sheet.
- New endpoint: `POST /apps/board/api/wishlist/flag` body `{"flag":"intro"|"seen"}` (logged in only; stored on the wishlist as `flags`).
- New events: `second_opinion_intro_shown`, `_intro_try`, `_intro_dismiss`, `_new_badge_click`, `_howitworks_open`, `_moment_prompt_shown`, `_moment_prompt_click`. The pixel extension needs `shopify app deploy` to forward them.
- Admin: Settings > General > Second Opinion Launch (New badge date, save prompt toggle); Analytics > Second Opinion Launch card.

## T82b Live fixes
- Script: `node scripts/overlay-check.mjs` (10 tests, Playwright, mocked API): a confirmed overlay add older than the page's server read is dropped when the server does not have it (and kept when fresh or when the server has it); same for removes; Smart Save Undo deletes from Saved for You after confirm and when it lands while the add is in flight; a later hand remove uses the default list.
- `node scripts/launch-check.mjs` now also checks the header badge: small bubble inside the icon box, bottom-right, 99+ cap (screenshots `t82b-header-badge-*.png`).
- Old block defaults ("Your Board", "Saved pieces", "My Boards") saved in the theme editor are shown as "Your Wishlist", "TOV Wishlist", "My Second Opinions" (board-drawer.liquid). Live: reload any page; the drawer eyebrow and title must read the new copy.

## T82c TOV theme support
- `node scripts/launch-check.mjs` (102): adds three header mounts (hidden main, visible condensed, hidden mobile; counts in sync, own cart icon copied, click opens the drawer) and the TOV product page (theme mount beside the buy button, 54px, Swym placeholder hidden, mount visible).
- Admin: Help > Theme Setup (one card per mount with Copy); Home setup card links to it. Text lives in `app/models/theme-setup.shared.js`; `node scripts/theme-setup-docs.mjs` writes docs/THEME-SETUP.md, `--check` verifies it is in sync.
- Live (TOV theme on the dev store): header heart visible in the condensed header and no Swym link; PDP heart beside PREORDER, Swym placeholder gone.

## T82d Sticky bar and Quick View hearts
- `node scripts/launch-check.mjs` (128): Quick View on a collection page without the app block (modal injected later: heart 54px beside the button, Swym placeholder hidden, save/remove, header count, other product, reopen without a second heart, variant switch, removal elsewhere updates the open modal) and the sticky Add to Cart bar (second heart in sync with the main one, same product and variant). Screenshots `t82d-*.png`.
- Live (TOV theme): collection page > Quick View > save > close > card heart filled, header +1 > reopen filled > remove. PDP: scroll until the sticky bar shows, tap its heart.

## T82e Count bubble
- `node scripts/launch-check.mjs` (135): header count bubble has the same corner, size and font as the cart bubble (offsets measured from the cart link at runtime), keeps our colour; no cart bubble: top-right fallback. Screenshots `t82e-bubbles-d.png`, `t82e-bubbles-m.png`.

## T83 Size cleanup, Select Variant on the server, sale price contrast
- `node scripts/integrity-check.mjs` (11): new test sets the Select Variant flag on a saved piece, shows a second device reads it, clears it on confirm and on variant change, ignores unknown and Smart Save pieces, and keeps the count.
- `node scripts/launch-check.mjs` (139): Quick View and sticky bar hearts now load from `pvb-hearts.js`.
- Live: on a collection page, tap a card heart of a multi-variant piece (logged in, no swatch chosen), pick My Wishlist, open /apps/board/wishlist: the card shows Select Variant. Open the same page in another browser or after clearing site data: still Select Variant. Pick a variant in the popup: it becomes Add to Cart on every device. Guests keep the state in this browser; after login the first visit to the wishlist page moves it to the account and clears `pvb:unpicked`.
- Sale price on the wishlist page: `--pvb-sale-price` #A85A60 (was #BB7A7E): 4.74:1 on #FEFBF6, 4.89:1 on white.

## T83b UI fixes, How It Works card, Second Opinions button
- `node scripts/launch-check.mjs` (149): header count bubble matches the cart bubble font weight; labels 9, 16, 128, 99+ stay inside the heart box, clear the cart icon and form a pill; How It Works shows the Alex card with 5 tiles.
- `node scripts/my-boards-page-check.mjs` (15): default `listCustomerBoards` shape unchanged (`vs` only with `withVotes`).
- Live (logged in, /apps/board/wishlist): header button shows one of three states: none sent (dashed, "Get a Second Opinion", opens share), sent (initial avatars, "Waiting for Sam"), votes in ("Alex voted 3 of 5"). Move to List is one outlined pill on every card. Open a piece: arrows are round, hidden for one image; thumbnails are a left rail on desktop (no arrows), a row on mobile; a Saved for You piece says "Saved for You". Throttle the network: wishlist, piece view, My Second Opinions and the picker show skeletons, never "Loading".

## T85 First-user fixes

Automated (all fixture based, no store needed):
- `node scripts/first-user-check.mjs` picker: no Cancel, one Save, "+ New list" first, dimmed rows in create mode, empty name error (no request), duplicate error, Create and Save (one list create, one item save, toast "Saved to NAME"), limit note, trash on own lists only, inline confirm, Keep / Delete, "+ New list" back after delete. Runs at 1440 and 390; screenshots `.kiro/handoff/screens/t85-picker-*.png`.
- `node scripts/wishlist-ui-check.mjs` (after `npm run build:vote`): card title kept, "Rose is sold out. Choose another color.", Change color / Change options, price styles, Saved in chip, Move to menu, Added resets on qty change, qty pill clip, variant change redraws the card, home icon row (1440) vs "..." menu (390).
- `node scripts/excluded-check.mjs` (`npm run check:excluded`): exclusion rules, 5-minute cache, hidden pieces not counted or deleted, merge.

Exclude tag (setting `excludeTag`, default `pvb-exclude`; gift cards always excluded):
- No heart, no Ask Someone, Smart Save ignores it, add / merge / move / change variant return 400 `EXCLUDED`.
- Already saved excluded pieces are hidden (lists, drawer, counts, totals, Add All to Cart, share picker), never deleted, and come back when the tag is removed. A tag change shows within 5 minutes.
- Known limit: public list mirror pages are not filtered.

First-time shopper script (run at 390 and 1440, screenshot each step; live store, test customer only, undo every write):
1. Collection page: tap the heart on a card. Expected: picker opens, "+ New list" first, one Save button.
2. Open a PDP, tap the heart, Save. Expected: toast "Saved to My Wishlist · View List".
3. Picker: "+ New list", leave empty, tap Create and Save. Expected: "Type a name first", no list made.
4. Type "Guest room", Create and Save. Expected: picker closes, toast "Saved to Guest room".
5. Reach 10 lists. Expected: note "10 of 10 lists. Delete an empty one to make room.", trash on own lists, confirm before delete.
6. Wishlist page: Change color on a card, pick another, Save. Expected: image, option, price, stock and Add to Cart match the new variant.
7. Add to Cart, then change quantity. Expected: button returns to Add to Cart.
8. Chip "Saved in": move a piece to another list. Expected: card leaves the list, toast "Moved to ...".
9. Share (Get a Second Opinion). Expected: sheet has one full-width button, no Close.
10. A piece with the exclude tag: no heart on PDP and cards; an already saved one is hidden and the count drops by one.

## T85b Live-test fixes

Automated: `node scripts/first-user-check.mjs` (variant swap: hasItem new true, old false, count unchanged, one `pvb:variant-changed`, merged case) and `node scripts/wishlist-ui-check.mjs` (chip edge click and trash edge click do not open the piece view, caret icon, no "Saved for you" line, piece view: prev arrow hidden on the first image, quantity stepper left of Add to Cart, "Saved in" chip, selected thumbnail whole, swatch pick saves with toast "Color updated" and the card agrees after Back).

Manual on the dev store (abbirali113, undo every change):
1. Wishlist, Moon Twin Bed: Change color Blue to Rose. Open the drawer without reloading. Expected: Rose, its photo and price; count unchanged. Open the Moon PDP in the same tab. Expected: heart filled for Rose, empty for Blue. Change back to the original color.
2. Piece view: pick another swatch. Expected: toast "Color updated"; Back shows the new color on the card; the drawer agrees.
3. Piece view on Noor 5-Piece (Baby Blue): selected thumbnail fully visible with its border.
4. How It Works sheet: button is uppercase, one line, full width.
5. Guest, with a saved piece that has the exclude tag: it is hidden on the wishlist page. Public list containing an excluded piece: the card is removed after the page loads.

## T86 You might also like (piece view)

Automated: `node scripts/wishlist-ui-check.mjs` (recs: theme cards capped at 8 with saved, sold out, excluded and current pieces left out; default theme section requested; a saved piece fades out of the row; own cards with title/max from the embed; blank section means no section request; off means nothing fetched; fewer than 2 hides the row; mobile has no arrows) and the rail check (only whole thumbnails visible at image 1, 5 and 8). Screenshots `.kiro/handoff/screens/t86-recs-*.png`.

Settings (Theme editor > App embeds > Wishlist > You might also like): Show, Title, Max pieces, Recommendation type, Image ratio, Color swatches, Quick View, Second image on hover, Theme section for cards. The row reads them from the embed's data attributes (no request).

Events: `rec_shown` (count), `rec_click`, `rec_save` (productId).

Manual on the dev store (abbirali113; undo every save):
1. Open Moon Twin Bed in the piece view. Expected: the row shows TOV cards (swatches, sale badge, Quick View, card heart), none already in a list, at most 8. Save one with its heart: it fades out, the drawer count is +1. Remove it again.
2. Theme editor, Wishlist embed: change Title, Max pieces, Image ratio, turn Swatches off. Expected: the preview row follows. Blank Theme section for cards: the app's own cards. Turn Show off: no row, no request to /recommendations.
3. Phone width: the row swipes, the next card peeks, no arrows. Desktop: arrows appear only when there is more to scroll.
4. Wishlist drawer: images load at tile size (Network tab: `width=200/400/600` in the image URLs, no original files) and tiles shimmer while loading.
5. Moon Twin Bed, pick Rose: the thumbnail rail never shows half a thumbnail at the top or bottom.

## T84 Share sheet in two steps, Select mode

Automated: `node scripts/share-check.mjs` (118 checks; run `npm run build:theme` and `npm run build:vote` first). Covers one name, five names, duplicates, group link, hide prices, piece toggle (13 of 15 sent, last piece stays ticked), logged-in "Change", guest required fields, step 2 tiles (WhatsApp, Messages, Email, Copy Link), person switcher, Back keeping values, and Select mode (3 of 15 picked, exact items sent, no wishlist write). Screenshots: `.kiro/handoff/screens/t84-*.png`. API change: the 201 response of `POST /apps/board/api/boards` has `notify` (true when notification emails are on).

Manual on the dev store (abbirali113; undo every change):
1. Wishlist page, tap Get a Second Opinion. Expected: "Step 1 of 2", "Who's helping you decide?", "Sending as <first name> · Change", all pieces ticked ("N of N").
2. Type a name, press Enter or comma: a pink chip appears. Add up to 5. Expected: a 6th cannot be added; "Create N Links" follows the chip count (plus one for a group link).
3. Untick two pieces and press Create Link. Expected: the wishlist still holds every piece; the Second Opinion has only the ticked ones (check My Second Opinions).
4. Step 2: "Send it to <name>", four tiles, link box with Copy ("Link copied"), "Private link. It expires in N days.", info card with My Second Opinions. Back returns to step 1 with names and note kept. Close mid-way asks nothing.
5. Wishlist list page, Select: tick 3 cards, then Get a Second Opinion. Expected: the sheet opens with exactly those 3 ticked; Cancel leaves select mode; nothing leaves the list.
6. Phone width: the sheet is a bottom sheet, the sticky Create Link button stays visible, thumbnails scroll sideways.

## T87 One Second Opinion flow, drawer, one count, spacing system

- `npm run check` = lint + `css-tokens-check` (no raw px in spacing, radius, font size, offsets outside `pvb-tokens.css`) + routes import check.
- `node scripts/share-check.mjs` (154): 3 steps at 1440 and 390, no Select mode, thumbnails 3 columns with the check at the top-right, ticked pieces first, one piece, source switcher with two lists, product page pre-tick, CREATE LINK again with nothing changed makes no second board, a changed board expires the earlier unshared one, rose pills with white text, input focus ring, glass overlay. Screenshots `t87-*`.
- `node scripts/drawer-check.mjs` (41): eyebrow and title, one count (badge 4 = drawer 4 = share default 4 of 4, Saved for You not counted), sparkle badge and tooltip, My Second Opinions pill, no fade on reopen, skeleton only after 300 ms.
- `node scripts/wishlist-ui-check.mjs` (67): sparkle on a Saved for You list page, right-chevron pill without a dropdown, Quick View forced off in the recs row.
- Live (dev store): open `/apps/board/wishlist?list=<id>&pvb_grid=1` on the myshopify domain for the 4px grid overlay. Expected: cards, toolbar and banner sit on the grid.
- Live: drawer > Get a Second Opinion opens step 1 with all pieces ticked; Next, add a name, Create Link; Back, Create Link again: same links, no new board in My Second Opinions.
- Live: Theme editor > App embeds > Wishlist no longer has Show Quick View (the row never shows it).

## T87b Share List modal and mobile fixes
- `node scripts/wishlist-ui-check.mjs` (89): link icon on header and card, one Share List modal, no "Making this list public" text, link copied on open with toast, Reset link asks inline and rotates, no NEW LINK pill. Shots: `.kiro/handoff/screens/t87b-*.png`.
- Live (dev store, abbirali113): open a list, click Share List. Expected: modal "Share this list", toast "Link copied to your clipboard", Public chip, Reset link (Keep / Reset). Make the list private again and reset the link afterwards.
- Live: wishlist page drawer opens at once with pieces (own first, then Saved for You) and a slide only, no fade.

## T87c Guest test fixes
- `node scripts/drawer-check.mjs` (53): drawer panel opaque with no animation in every frame of the first 600 ms (the old busy pulse on the panel was the wash), rows from the session cache with no skeleton, "&" in a title escaped once, share icon and New chip inside the drawer padding.
- `node scripts/wishlist-ui-check.mjs` (105): recs backfill after a save, row stays until 0 remain, no arrows when nothing scrolls, excluded piece never shown, guest card without footer row (round trash top-right, same card heights, tooltip = app pill).
- `node scripts/launch-check.mjs` (155): guest toast "Saved to your wishlist · View", the Second Opinion prompt waits for the save toast, toast hides after 4 s (6 s with a link).
- Live: as a guest in a fresh private window save two pieces on a collection page: one toast at a time, gone in 4-6 s, not shown on the next page.

## T87d Saved for You apart, Public / Private switch, pills
- `node scripts/core-queue-check.mjs` (23): in `npm run check` now. It was red because the excluded-handles read counted as a save request; the mock now answers that URL separately.
- `node scripts/drawer-check.mjs` (60): partial cache draws cached cards at once with skeletons only for new pieces; "Saved for you · N" section after the own pieces; sparkle badge 26px, blush border, 15px icon, 8px offset; usual heart on Saved for You cards.
- `node scripts/first-user-check.mjs` (74): picker for a Saved for You piece (sparkle line on one line, default ticked, "Remove from Saved for you" with Undo toast, centered / bottom sheet).
- `node scripts/wishlist-ui-check.mjs` (119): list pill (32px outline) and 32px trash, Public / Private switch (aria-checked, Forest when public, API calls), modal without Public chip or Make private.
- `node scripts/share-check.mjs` (162): uniform 40px neutral share tiles, summary thumbnails 40x40, 8px radius, 6px apart.
- Live (abbirali113): list header switch Private -> Public -> Private; each tap gives a toast. Leave the list private.

## T88 Saved for You counted and shared
- `node scripts/drawer-check.mjs` (60): header badge and drawer count include Saved for You (6 of 6), no separate section, one newest-first grid with the sparkle badge, share default 6 of 6.
- `node scripts/share-check.mjs` (163): a Saved for You piece is in the Step 1 grid and ticked by default.
- Live: with only Saved for You pieces the drawer still shows the count line and footer buttons (not covered by a fixture).
