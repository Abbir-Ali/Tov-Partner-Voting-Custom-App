# Wishlist UI Design — H12b

20 Nov 2026 · Owner: Abbir · Builder: PVB Lead

Covers PLP heart, wishlist page, lists management, and public sharing. Builds on WISHLIST-DESIGN.md (storage layer). No code in this handoff.

---

## Contents

1. [PLP Heart](#1-plp-heart)
2. [Toast and List Picker](#2-toast-and-list-picker)
3. [Wishlist Page](#3-wishlist-page)
4. [Lists Management](#4-lists-management)
5. [Public List Sharing](#5-public-list-sharing)
6. [Share List to Voting](#6-share-list-to-voting)
7. [Bundle Budgets](#7-bundle-budgets)
8. [Analytics Events](#8-analytics-events)
9. [Accessibility](#9-accessibility)
10. [Build Plan](#10-build-plan)
11. [Decisions](#11-decisions)
12. [Assumptions](#12-assumptions)
13. [TOV Integration](#13-tov-integration)

---

## 1. PLP Heart

### Goal

A heart icon on every product card in collection and search pages. Tap saves the first available variant to the default list.

### Delivery Options

| Option | How | Pros | Cons |
|--------|-----|------|------|
| A. App Embed | JS finds cards by selector, injects heart | No theme edit | Selector must match theme; layout shift risk |
| B. Snippet | Merchant adds `{% render 'pvb-plp-heart', product: product %}` to card template | Reliable positioning | One-line theme edit required |
| C. Both | Embed with fallback; snippet overrides | Works everywhere | Slightly more complexity |

**Recommendation:** Option C. The embed covers most themes with defaults. Merchants who want precise control add the snippet.

### Selector Settings (App Embed)

```
┌─────────────────────────────────────────────┐
│  PLP Heart Settings                         │
├─────────────────────────────────────────────┤
│  Card selector: [.card, .product-card]      │
│  Position:      [top-right ▾]               │
│  Offset X:      [8] px                      │
│  Offset Y:      [8] px                      │
└─────────────────────────────────────────────┘
```

**Defaults work for:** Dawn (`article.card`), Horizon (`.card`), Impulse (`.product-card`).

**Fallback:** If selector finds zero cards on a collection page, log `plp_heart_no_cards` and show nothing (graceful fail).

### DOM Structure

```html
<button class="pvb-plp-heart" 
        aria-pressed="false" 
        aria-label="Save Velvet Sofa to wishlist"
        data-product-id="12345678901234"
        data-variant-id="45678901234567"
        data-handle="velvet-sofa">
  <svg class="pvb-plp-heart-icon"><!-- heart outline / filled --></svg>
</button>
```

### State

- **Empty:** outline heart, `aria-pressed="false"`, `--pvb-heart` color (#b15a63) outline
- **Saved:** filled heart, `aria-pressed="true"`, `--pvb-heart` color (#b15a63) fill
- Uses `hasHandle(handle)` — filled if the product is in **any** list

### Data Flow

```
Page load:
1. pvb-core reads wishlist from Liquid (logged-in) or localStorage (guest)
2. pvb-plp scans for cards matching selector
3. For each card: extract handle from link, inject button, set initial state via hasHandle(handle)

Tap (product not saved):
1. Fetch `/products/{handle}.js` to get first available variant
2. Open "Add to List" picker with checkboxes
3. On confirm: addItem(variantId, productId, handle, listIds) → filled → toast

Tap (product already saved):
1. If item is in default list only: removeItem(variantId) → outline → quiet
2. If item is in multiple lists: open picker showing current lists
```

### Performance

- **Handle-based state, no per-card network.** The wishlist is already in memory; `hasHandle(handle)` checks without variant IDs.
- **Lazy load pvb-plp.js.** The embed block loads it after `DOMContentLoaded`.
- **Intersection Observer.** Only inject hearts into cards above the fold first; below-fold on scroll.
- **MutationObserver.** Watches the grid for new cards (filters, infinite scroll, quick view). Debounced at 100ms.
- **Fetch on tap only.** `/products/{handle}.js` is fetched only when tapping a heart, to get the first available variant.

### Snippet (theme-src/snippets/pvb-plp-heart.liquid)

```liquid
{% comment %}
  PVB PLP Heart — renders a save button for a product.
  Usage: {% render 'pvb-plp-heart', product: product %}
{% endcomment %}
{% assign variant = product.selected_or_first_available_variant %}
<button class="pvb-plp-heart pvb-plp-heart--snippet"
        aria-pressed="false"
        aria-label="Save {{ product.title | escape }} to wishlist"
        data-product-id="{{ product.id }}"
        data-variant-id="{{ variant.id }}"
        data-handle="{{ product.handle }}">
  <svg class="pvb-plp-heart-icon" viewBox="0 0 24 24" aria-hidden="true">
    <use href="#pvb-i-heart"/>
  </svg>
</button>
```

---

## 2. Toast and List Picker

### Toast (after save)

```
┌──────────────────────────────────────────────────────┐
│ [heart icon]  Added to 1 list · View List       X   │
└──────────────────────────────────────────────────────┘
```

- Appears bottom-center, slides up
- Auto-dismiss after 4s unless hovered
- "View List" links to `/apps/board/wishlist`
- Shows once per product per session (sessionStorage flag)
- Respects `prefers-reduced-motion` (no animation, instant show/hide)

### List Picker (Add to List)

```
┌─────────────────────────────────────────────┐
│  Add to List                            X  │
├─────────────────────────────────────────────┤
│  Velvet Sofa · Charcoal                    │
├─────────────────────────────────────────────┤
│  [x] My Wishlist (12)                      │
│  [ ] Living Room (5)                       │
│  [ ] Guest Bedroom (3)                     │
├─────────────────────────────────────────────┤
│  + Create New List                         │
└─────────────────────────────────────────────┘
        [ Cancel ]  [ Add to List ]
```

- **Checkbox selection** — an item can be in several lists (Swym parity)
- Shows item counts
- "Create New List" inline: text input + Save button
- "Add to List" button disabled until a change is made
- Buttons: pill, uppercase, Montserrat bold

### API Calls Behind Picker

When confirming the picker:
- For each newly checked list: `POST /api/wishlist/item` with `{ variantId, productId, handle, listId }`
- For each newly unchecked list: `DELETE /api/wishlist/item` with `{ variantId, listId }`
- `wishlistMaxItems` counts every entry (same variant in 3 lists = 3 entries)

---

## 3. Wishlist Page

### Delivery: App Proxy Liquid Page

**URL:** `https://store.com/apps/board/wishlist`

**Why App Proxy over App Block:**

| Factor | App Proxy Liquid | App Block |
|--------|------------------|-----------|
| Theme layout | Uses store's header/footer | Uses store's header/footer |
| URL control | Clean `/apps/board/wishlist` | Requires theme page `/pages/wishlist` |
| SEO | Can set noindex via meta | Needs theme snippet |
| Build | One Liquid template | One React component in block |
| Data fetch | Server renders, then hydrates | Client fetch only |

**Recommendation:** App Proxy with `application/liquid`. Same as vote-results page pattern.

### View A — Lists (default)

```
┌─────────────────────────────────────────────────────────────────┐
│  [Store Header]                                                 │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  My Wishlist                                    Guest Shopper   │
│  ─────────────────────────────────────────────────────────────  │
│                                                                 │
│  ┌─────────────────┐  ┌─────────────────┐  ┌─────────────────┐ │
│  │ [thumb] [thumb] │  │ [thumb] [thumb] │  │                 │ │
│  │ My Wishlist     │  │ Living Room     │  │  + Create New   │ │
│  │ 12 pieces       │  │ 5 pieces        │  │      List       │ │
│  │    View List    │  │    View List    │  │                 │ │
│  └─────────────────┘  └─────────────────┘  └─────────────────┘ │
│                                                                 │
│  ─────────────────────────────────────────────────────────────  │
│  Projects (Voting Boards)                                       │
│  ┌─────────────────────────────────────────────────────────────┐│
│  │ Living Room with Alex (3 items) · 2/3 Voted           View  ││
│  └─────────────────────────────────────────────────────────────┘│
│  ┌─────────────────────────────────────────────────────────────┐│
│  │ Master Bedroom with Sam (5 items) · Waiting           View  ││
│  └─────────────────────────────────────────────────────────────┘│
│                                                                 │
│  [Store Footer]                                                 │
└─────────────────────────────────────────────────────────────────┘
```

**Notes:**
- Shows first name on top-right (logged-in) or "Guest Shopper" (guest)
- List cards: 2 thumbnails, name, count, "View List"
- "+ Create New List" card (logged-in only)
- Projects section uses `/api/my-boards?limit=5` with `votedCount` and `voterCount` fields
- Guests see one card ("My Wishlist") plus the login prompt

### View B — One List

```
┌─────────────────────────────────────────────────────────────────┐
│  [Store Header]                                                 │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  < Back   [Living Room ▾]   [share]  [...]     Add All to Cart  │
│  ─────────────────────────────────────────────────────────────  │
│                                                                 │
│  ┌─────────────────────────────────────────────────────────────┐│
│  │ [×]  [img]  Velvet Sofa                                     ││
│  │             Charcoal · $2,499                               ││
│  │             [Lists]  [Add to Cart]                          ││
│  └─────────────────────────────────────────────────────────────┘│
│                                                                 │
│  ┌─────────────────────────────────────────────────────────────┐│
│  │ [×]  [img]  Accent Chair                                    ││
│  │             Blush · $899 (was $1,199)                       ││
│  │             [Lists]  [Select Variant]                       ││
│  └─────────────────────────────────────────────────────────────┘│
│                                                                 │
│  ┌─────────────────────────────────────────────────────────────┐│
│  │ [×]  [img]  Side Table                                      ││
│  │             Walnut · $399                                   ││
│  │             [Lists]  [Out of Stock]                         ││
│  └─────────────────────────────────────────────────────────────┘│
│                                                                 │
│  [Store Footer]                                                 │
└─────────────────────────────────────────────────────────────────┘
```

**Header:**
- "< Back" returns to View A
- List dropdown to switch lists
- Share icon (opens share popover for public lists)
- Kebab menu [...]: Rename, Make Public/Private, Delete

**Product cards:**
- Remove × (top-left)
- Image, title, variant name, price (sale + compare-at)
- "Lists" link: opens Add to List picker (multi-list checkboxes)
- Button: "Add to Cart" (one variant), "Select Variant" (multiple), or "Out of Stock" (disabled)

**Mobile:**
- "Add All to Cart" sticky at bottom
- Single column grid

**"Add All to Cart":** Adds in-stock items only; shows "2 pieces are out of stock" if any OOS.

### View C — In-Page Product View

```
┌─────────────────────────────────────────────────────────────────┐
│  [Store Header]                                                 │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  < Back to Living Room                                          │
│  ─────────────────────────────────────────────────────────────  │
│                                                                 │
│  ┌─────────────────────────────────────────────────────────────┐│
│  │                                                             ││
│  │  [      Product Gallery (swipeable)      ]                  ││
│  │                                                             ││
│  │  Velvet Sofa                                                ││
│  │  $2,499                                                     ││
│  │                                                             ││
│  │  Colour: [Charcoal] [Blush] [Forest]                        ││
│  │  Size:   [2-Seater] [3-Seater]                              ││
│  │                                                             ││
│  │  [ Add to Cart ]                                            ││
│  │                                                             ││
│  │  More Details →                                             ││
│  │                                                             ││
│  └─────────────────────────────────────────────────────────────┘│
│                                                                 │
│  [Store Footer]                                                 │
└─────────────────────────────────────────────────────────────────┘
```

**Features:**
- Gallery with thumbnails
- Variant selector (option pills)
- Add to Cart
- "More Details" links to the full PDP

### Select Variant Popup (from View B)

```
┌─────────────────────────────────────────────┐
│  Select Variant                         X  │
├─────────────────────────────────────────────┤
│  Accent Chair                              │
│                                             │
│  Colour: [Blush] [Cream] [Forest]          │
│                                             │
│        [ Cancel ]  [ Done ]                 │
└─────────────────────────────────────────────┘
```

Selecting a variant updates the card's button to "Add to Cart".

### URL Routing

Views switch via query params (no full page reloads):

| View | URL |
|------|-----|
| A — Lists | `/apps/board/wishlist` |
| B — One list | `/apps/board/wishlist?list=<id>` |
| C — Product | `/apps/board/wishlist?list=<id>&item=<handle>` |

Back button and direct links work correctly.

### Empty States

**No items in list (View B):**
```
┌─────────────────────────────────────────────────────────────────┐
│                                                                 │
│     This list is empty.                                         │
│     Start by saving pieces you love.                            │
│                                                                 │
│              [ Browse Pieces ]                                  │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

**Guest with items (View A):**
```
┌─────────────────────────────────────────────────────────────────┐
│  [info icon]  Log in to keep your wishlist across devices.      │
│                                                        Log In   │
└─────────────────────────────────────────────────────────────────┘
```

### SEO

- `<meta name="robots" content="noindex">` — don't index user wishlists
- `<title>My Wishlist | TOV Furniture</title>`

### Loading

- Server renders skeleton with item count from metafield (App Proxy has the `customer` object)
- Client hydrates product details via `/products/{handle}.js` (core's `fetchProduct`, cached)
- Batched fetches: 6 at a time with AbortController
- No Storefront API token needed — uses public product JSON endpoint
- No layout shift: skeleton has fixed heights

---

## 4. Lists Management

### API Routes

| Method | Path | Body | Response | Notes |
|--------|------|------|----------|-------|
| GET | `/api/wishlist/list` | — | `{ ok, data: { lists } }` | All lists metadata (no items) |
| POST | `/api/wishlist/list` | `{ name }` | `{ ok, data: { list } }` | Create new list |
| PATCH | `/api/wishlist/list` | `{ id, name?, visibility? }` | `{ ok }` | Rename or change visibility |
| DELETE | `/api/wishlist/list` | `{ id }` | `{ ok }` | Delete list and its items |
| POST | `/api/wishlist/item` | `{ variantId, productId, handle, listId }` | `{ ok }` | Add item to specific list |
| DELETE | `/api/wishlist/item` | `{ variantId, listId }` | `{ ok }` | Remove item from specific list |

### Limits

- Max 10 lists per customer (`wishlistMaxLists` from Settings)
- Default list cannot be deleted
- Creating when at limit: `{ ok: false, error: "limit_reached", code: "LIST_LIMIT" }`
- Rate limit: 60 writes/min per customer (shared across all list/item operations)
- List name: 1–40 chars, trimmed, unique per customer (case-insensitive)

### Create Dialog

```
┌─────────────────────────────────────────────┐
│  Create List                            X  │
├─────────────────────────────────────────────┤
│  Name: [___________________________]       │
│                                             │
│        [ Cancel ]  [ Create ]               │
└─────────────────────────────────────────────┘
```

### Delete Confirmation

```
┌─────────────────────────────────────────────┐
│  Delete "Guest Bedroom"?                X  │
├─────────────────────────────────────────────┤
│  Its 3 pieces will be removed.             │
│  Items in other lists stay there.          │
│                                             │
│        [ Cancel ]  [ Delete ]               │
└─────────────────────────────────────────────┘
```

Custom modal, not `confirm()`. Focus trapped. Escape closes.

### Concurrency

All list and item operations use keyed lock + `compareDigest`:
1. Acquire lock for customer
2. Read metafield, get digest
3. Modify, write with digest
4. On mismatch: re-read, merge, retry (up to 3×)
5. Release lock

---

## 5. Public List Sharing

### How It Works

1. User sets list visibility to "public" (or clicks "Share")
2. Server creates/updates `pvb_list` metaobject with:
   - `handle`: 32-char share token (becomes the URL slug)
   - `customer_id`: owner's numeric ID (never sent to public page)
   - `name`: list name
   - `items`: JSON array (same shape as metafield)
   - `owner_first_name`: for display on public page
   - `created_at`: ISO timestamp
3. Share URL: `https://store.com/apps/board/list/{handle}`
4. Public page shows: "{firstName}'s {listName}" + items (read-only)

### pvb_list Metaobject Definition

```toml
[metaobjects.app.pvb_list]
name = "PVB List"
description = "Public wishlist for sharing"

  [[metaobjects.app.pvb_list.fieldDefinitions]]
  key = "customer_id"
  name = "Customer ID"
  type = "single_line_text_field"
  description = "Owner's numeric customer ID"

  [[metaobjects.app.pvb_list.fieldDefinitions]]
  key = "name"
  name = "List Name"
  type = "single_line_text_field"

  [[metaobjects.app.pvb_list.fieldDefinitions]]
  key = "owner_first_name"
  name = "Owner First Name"
  type = "single_line_text_field"
  description = "Shown on public page"

  [[metaobjects.app.pvb_list.fieldDefinitions]]
  key = "items"
  name = "Items"
  type = "json"
  description = "Array of {v, p, h} objects"

  [[metaobjects.app.pvb_list.fieldDefinitions]]
  key = "created_at"
  name = "Created At"
  type = "single_line_text_field"
```

**No `access.storefront = PUBLIC_READ`.** Public lists are served **only** through our App Proxy route, by handle. This prevents anyone from listing all public lists (with `customer_id`) through the Storefront API.

### Sync Strategy: Mirror on Write

When items are added/removed from a public list:
1. Update customer metafield (source of truth)
2. Update `pvb_list` metaobject (after the response, with keyed lock per list)

**Reconcile on read:** If public page finds the metaobject's `updatedAt` older than the metafield's, re-mirror before serving.

### Unshare / Rotate Token

- **"Make Private":** Deletes the `pvb_list` metaobject immediately. Old URL returns 404 at once.
- **"Get New Link":** Generates new 32-char token, creates new metaobject with new handle, deletes old. Old URL returns 404 at once.

### Security

- Private lists: no metaobject exists, URL 404s
- `customer_id` is never sent to the public page
- Only first name shown
- `<meta name="robots" content="noindex">`

---

## 6. Share List to Voting

### User Flow

```
Wishlist Page → List → [...] → "Get a Second Opinion"
                                    ↓
                            Share Sheet opens
                            (pre-filled with list items)
```

### Implementation Constraint

**pvb-share.js: 27,705 B of 28,000 B (295 B free)**

Cannot add new UI to share.js. Solution:

1. **Share sheet takes items as argument.** Refactor `openShareSheet()` to accept `{ items, source }`:
   - `source: 'drawer'` — reads from `pvb.getItems()` (current)
   - `source: 'list'` — uses passed items
2. **New bundle pvb-list-share.js.** Contains only the "Get a Second Opinion" button handler that:
   - Fetches list items from API
   - Calls `window.__pvbShareSheet.open({ items, source: 'list' })`
3. **Lazy load.** Button click loads pvb-list-share.js if not cached.

### Board Creation

Same as drawer share:
1. POST `/api/boards` with items (max `maxItemsPerBoard`)
2. Returns share URL, voter links
3. Board `source: "list"` (vs `"drawer"`) for analytics

---

## 7. Bundle Budgets

| Bundle | Current | After H12 | Limit | Load |
|--------|---------|-----------|-------|------|
| pvb-core.js | 6,406 B | 7,000 B | 10,000 B | Eager (embed) |
| pvb-server.js | 8,038 B | 8,200 B | 10,000 B | Eager (logged-in) |
| pvb-button.js | 2,183 B | 2,200 B | 10,000 B | Eager (block) |
| pvb-drawer.js | 1,905 B | 2,000 B | 10,000 B | Eager (block) |
| pvb-panel.js | 23,006 B | 24,000 B | 25,000 B | Lazy |
| pvb-share.js | 27,705 B | 27,800 B | 28,000 B | Lazy |
| **pvb-plp.js** | — | 3,500 B | 10,000 B | Lazy (embed) |
| **pvb-toast.js** | — | 2,000 B | 5,000 B | Lazy |
| **pvb-list-picker.js** | — | 3,000 B | 5,000 B | Lazy |
| **pvb-wishlist-page.js** | — | 10,000 B | 15,000 B | Lazy (page) |
| **pvb-list-share.js** | — | 1,500 B | 3,000 B | Lazy |

**Approved lazy limits:**
- pvb-toast.js: 5 KB
- pvb-list-picker.js: 5 KB
- pvb-wishlist-page.js: 15 KB (Views A+B eager; View C lazy-loads on first open)
- pvb-list-share.js: 3 KB
- pvb-plp.js: 10 KB (stays in embed schema limit)

**Note:** `hasHandle(handle)` added to core.js — size check needed in H12c3.

---

## 8. Analytics Events

### New Events

| Event | When | Payload |
|-------|------|---------|
| `wishlist_add` | Item saved (replaces `button_save` in H13) | `{ variantId, productId, listId, source }` |
| `wishlist_remove` | Item removed | `{ variantId, productId, listId, source }` |
| `list_create` | List created | `{ listRef }` |
| `list_rename` | List renamed | `{ listRef }` |
| `list_delete` | List deleted | `{ listRef, itemCount }` |
| `list_share_public` | List made public | `{ listRef }` |
| `list_unshare` | List made private | `{ listRef }` |
| `list_to_board` | "Get a Second Opinion" | `{ listRef, boardRef, itemCount }` |
| `plp_heart_click` | PLP heart tapped | `{ productId, action: 'save'|'remove' }` |
| `wishlist_page_view` | Page opened | `{ listCount, itemCount, isGuest }` |

**Note:** Never put share token/handle in events. Use `listRef` (16 chars, like `boardRef`).

### Keep Until H13

- `button_save` / `button_unsave` (drawer heart)
- Fire both old and new during transition

---

## 9. Accessibility

### PLP Heart

- `<button>` (not `<div>` or `<a>`)
- `aria-pressed="true|false"`
- `aria-label="Save {product name} to wishlist"` / `"Remove {product name} from wishlist"`
- Focus visible (2px Truffle outline)
- Touch target: 44×44 px minimum

### Toast

- `role="status"` and `aria-live="polite"`
- Dismiss with Escape
- Respects `prefers-reduced-motion`: no slide animation

### List Picker / Dialogs

- Focus trapped in modal
- First focusable element receives focus on open
- Escape closes
- Return focus to trigger on close
- Radio group with arrow key navigation

### Motion

```css
@media (prefers-reduced-motion: reduce) {
  .pvb-toast { animation: none; }
  .pvb-plp-heart-icon { transition: none; }
}
```

---

## 10. Build Plan

### H12c1: Lists API + Multi-List Items (1 day)

- Implement `/api/wishlist/list` routes (GET, POST, PATCH, DELETE)
- Implement `/api/wishlist/item` routes with `listId` for multi-list support
- Add `pvb_list` metaobject sync on visibility change
- Add `hasHandle(handle)` to core.js (size check)
- Tests: my-boards-check style for lists
- Checks: lint, routes-import-check, store-check
- Browser: create/rename/delete list via `/apps/board/wishlist` page

### H12c2: Wishlist Page (1 day)

- App Proxy route `proxy.$.jsx` → `/wishlist`
- Liquid template with skeleton (uses `customer` object for lists/counts)
- pvb-wishlist-page.js for hydration via `/products/{handle}.js` (batched, 6 at a time)
- Add `votedCount` and `voterCount` to my-boards response
- Tests: page renders, shows items
- Checks: lint, build:theme (new bundle)
- Browser: open `/apps/board/wishlist` logged-in and guest

### H12c3: PLP Heart (1 day)

- App Embed block with selector settings (default: Dawn selectors, TOV overrides from §13)
- pvb-plp.js bundle with MutationObserver + IntersectionObserver
- Snippet pvb-plp-heart.liquid
- Tests: core-queue-check still passes
- Checks: lint, build:theme
- Browser: dev store collection page; TOV markup checked against the saved sample in a test page

### H12c4: Toast and List Picker (1 day)

- pvb-toast.js and pvb-list-picker.js bundles
- Picker uses checkboxes for multi-list selection
- Wire to save action (fetch on tap, then picker, then toast)
- Tests: toast shows, picker adds to multiple lists
- Checks: lint, build:theme
- Browser: save item on PDP, see picker, confirm, see toast

### H12c5: Public Lists (1 day)

- Share/unshare API with mirror-on-write
- Public list page route `/apps/board/list/{handle}`
- Reconcile if metaobject older than metafield
- Tests: create public list, view page in incognito
- Checks: lint, store-check
- Browser: share list, open `/apps/board/list/{handle}` in incognito

### H12c6: List to Board (0.5 day)

- pvb-list-share.js bundle
- "Get a Second Opinion" button
- Refactor share sheet to accept items
- Tests: recent-shares-check still passes
- Checks: lint, build:theme
- Browser: share list to voting from `/apps/board/wishlist`

### Later

- Heart colour picker in Settings (with the layout/template settings work)

---

## 11. Decisions

1. **An item can be in several lists** (Swym parity). The picker uses checkboxes ("Add to List"), not radios. `wishlistMaxItems` counts every entry. Heart filled if product is in any list. Tapping a filled heart: if only in default list, remove; if in multiple lists, open picker.

2. **Deleting a list deletes its items.** Confirm text: "Delete 'Guest Bedroom'? Its 3 pieces will be removed." Items also in other lists stay there.

3. **Add All to Cart = in-stock only.** Shows "2 pieces are out of stock" if any OOS.

4. **Lazy bundle limits approved:** toast 5 KB, picker 5 KB, wishlist page 15 KB, list-share 3 KB. PLP stays ≤ 10 KB.

5. **Toast position:** bottom-center.

6. **Public URL:** `/apps/board/list/{handle}`.

7. **PLP selector:** Default selectors for Dawn. TOV-specific selectors documented in §13 (from Abbir's 20 Nov sample).

---

## 12. Assumptions

1. **TOV theme card markup:** From Abbir's 20 Nov sample. Selector defaults cover Dawn; TOV overrides in §13.
2. **TOV is on Shopify Plus** (per project notes); nothing here needs Plus. Customer metafields and App Proxy are on all Shopify plans.
3. **Browser support:** Same as Shopify themes (no IE11).
4. **Smart Save (H13):** Design leaves room for `saveType: "smart"` but doesn't implement.
5. **Klaviyo integration (H13+):** "Notify Me" button is placeholder; actual implementation in H13.
6. **Swym import (H17):** Design supports existing item shape; import handled separately.

---

## 13. TOV Integration

### Product Card on tovfurniture.com (live theme)

```html
<product-card class="tov-card card-wrapper" data-product-id="8738255700255">
  <div class="tov-card__media card__inner">
    <card-gallery data-product-id="..." data-url="/products/{handle}"> ... slides, arrows ... </card-gallery>
    <span class="badge tov-card__badge">Best Seller · Sale</span>
    <div class="tov-card__quick-add quick-add"> Quick View button </div>
    <div class="swym-wishlist-collections-v2-container">   <!-- Swym heart lives here today -->
      <button class="swym-wishlist-collections-v2" aria-pressed="true" ...> heart svg, fill #b15a63 </button>
    </div>
  </div>
  <div class="tov-card__info"> title link /products/{handle}, price, swatches </div>
  <ul class="card-swatches"> <a href="/products/{handle}?variant={id}" aria-current="true"> ... </ul>
</product-card>
```

**Selector for TOV:** `product-card.tov-card`
- Product ID from `data-product-id`
- Handle from first `a[href*="/products/"]`
- Selected variant from swatch with `aria-current="true"` (`?variant=`), else fetch on tap
- Heart mount point: `.tov-card__media` (top-right, where Swym is now)
- Keep Dawn defaults (`.product-card-wrapper`, id from `...__product-grid-{productId}` elements) for dev store
- MutationObserver must handle cards re-rendered in place (custom elements with gallery/swatch switching)

### PDP on tovfurniture.com

- Swym puts a round heart button right of Add to Cart inside `.swym-wishlist-button-bar` after `<product-form>`
- Variant ID from `form[action*="/cart/add"] [name=id]`
- Our PDP heart for TOV: app block placeable next to buy buttons, plus "compact heart" style (circle, 56px, Cream bg, `--pvb-heart` outline; saved = filled)
- Keep existing "Save to Board" pill as the other style
- Partner voting stays reachable from drawer / "Get a Second Opinion"
- Header heart icon links to wishlist page (`/pages/swym-wishlist` today → `/apps/board/wishlist`)
- Plan: URL redirect in admin for `/pages/swym-wishlist` when we switch
- Optional: header-heart count badge (later)

### Heart Colour

- `--pvb-heart: #b15a63` (TOV's current live heart)
- Outline when empty, filled when saved
- Same on PLP and compact PDP heart
- Will become admin setting with colour picker (later, with layout/template settings work)

### Swym Parity

| Feature | Swym Today | Ours |
|---------|------------|------|
| PLP heart | Yes, in `.swym-wishlist-collections-v2-container` | Same position, same colour |
| Tap heart → picker | "Add To List" modal with checkboxes | Same (this replaces toast-first for TOV) |
| Toast after save | "... has been added to 1 list successfully. View List" (top-left) | "Added to 1 list · View List" (bottom-center, after modal) |
| Wishlist page | `/pages/swym-wishlist` | `/apps/board/wishlist` (redirect) |
| List cards on page | Name, count, thumbnails | Same |
| In-page product view | Gallery, variant select, Add to Cart, More Details | Same |
| Select Variant popup | Option pills + Done | Same |
| Guest label | "Guest Shopper" | Same |
| List sharing | Public link | Same |
| List kebab menu | Rename, delete, privacy | Same |
| Multiple lists | Yes, checkboxes | Same |
| Item in multiple lists | Yes | Same |
| SMS / email list | No | Later |

**Dropped:** None.
