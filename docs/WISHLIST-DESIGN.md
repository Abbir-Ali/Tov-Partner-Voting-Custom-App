# Wishlist Storage Design — Phase B (Swym Replacement)

20 Nov 2026 · Owner: Abbir · Builder: PVB Lead

This doc covers wishlist storage for logged-in customers and guests. Partner voting stays as built; this adds the underlying wishlist that makes "Save to Board" become "Save to Wishlist."

---

## 1. Decisions Already Made

1. **One heart.** The existing heart (save-to-board) becomes the wishlist heart. A saved piece goes into the customer's default list.
2. **Guests:** localStorage (`pvb:board:v1`). **Logged-in:** customer metafield `$app.wishlist` is the source of truth.
3. **Customer identity:** only from the signed `logged_in_customer_id` app proxy param.
4. **Concurrent writes:** `metafieldsSet` with `compareDigest` (optimistic concurrency), retry up to 3× on mismatch, plus in-process keyed lock per customer.
5. **First paint without API:** Liquid reads `customer.metafields['$app'].wishlist.value` and passes saved variant IDs to JS.
6. **Guest → login merge:** on first logged-in page load with guest items, merge once (server dedupes), then clear localStorage.
7. **Limits:** 200 items total, 10 lists per customer (from Settings).
8. **Voting cap unchanged:** a board still takes ≤ `maxItemsPerBoard` (default 12).
9. **Saver index:** `pvb_product_savers` updated on add/remove for logged-in only; use keyed lock per product, plan reconcile job for H15/H08.

---

## 2. Metafield JSON Shape

**Namespace:** `$app`  
**Key:** `wishlist`  
**Type:** `json`  
**Access:** `storefront_public_read` (so Liquid can read it)

```json
{
  "v": 1,
  "lists": [
    {
      "id": "default",
      "name": "My Wishlist",
      "visibility": "private",
      "shareHandle": null,
      "createdAt": "2026-11-20T12:00:00Z",
      "items": [
        {
          "variantId": "45678901234567",
          "productId": "12345678901234",
          "handle": "velvet-sofa",
          "addedAt": "2026-11-20T12:05:00Z",
          "saveType": "manual"
        }
      ]
    }
  ]
}
```

### Field Definitions

| Field | Type | Notes |
|-------|------|-------|
| `v` | number | Schema version. Start at 1. |
| `lists[].id` | string | Unique within customer. `"default"` for the main list. |
| `lists[].name` | string | Display name, max 100 chars. |
| `lists[].visibility` | string | `"private"` or `"public"`. Public lists get a `pvb_list` metaobject (H12). |
| `lists[].shareHandle` | string \| null | Handle of the `pvb_list` metaobject when shared/public. |
| `lists[].createdAt` | ISO 8601 | When the list was created. |
| `lists[].items[].variantId` | string | Numeric variant ID. |
| `lists[].items[].productId` | string | Numeric product ID. |
| `lists[].items[].handle` | string | Product handle for URL building. |
| `lists[].items[].addedAt` | ISO 8601 | When saved. |
| `lists[].items[].saveType` | string | `"manual"` or `"smart"`. |

### Size Budget

- 200 items across all lists ≈ 17 KB (measured in M0).
- Shopify customer metafield limit: 128 KB.
- Plenty of headroom; no compression needed.

### Public List Mapping (H12)

When `visibility` is `"public"` or the list is shared:
1. Create a `pvb_list` metaobject (handle = generated share token).
2. Store the handle in `shareHandle`.
3. The `pvb_list` entry has `customerId`, `name`, `items` (same shape), plus `createdAt`/`updatedAt`.
4. On item add/remove to a public list, update both the metafield and the metaobject.

---

## 3. Guest Storage (localStorage)

**Key:** `pvb:board:v1` (unchanged for compatibility)

The shape mirrors the metafield but only holds the default list:

```json
{
  "v": 1,
  "items": [
    {
      "variantId": "45678901234567",
      "productId": "12345678901234",
      "handle": "velvet-sofa",
      "addedAt": 1732104300000,
      "saveType": "manual"
    }
  ]
}
```

- `addedAt` is a timestamp (ms) to save bytes.
- No `lists` array; guests have one implicit default list.
- Limit: same 200 items.

---

## 4. Proxy API Routes

Base path: `/apps/board/wishlist`

All routes require the signed app proxy params. Logged-in routes use `logged_in_customer_id`. Guest routes return 401.

### 4.1 GET `/apps/board/wishlist`

Get the customer's wishlist (all lists).

**Response (200):**
```json
{
  "ok": true,
  "data": {
    "v": 1,
    "lists": [ ... ]
  }
}
```

**Response (401):** Guest, no `logged_in_customer_id`.
```json
{ "ok": false, "error": "not_logged_in", "code": "AUTH_GUEST" }
```

### 4.2 POST `/apps/board/wishlist/item`

Add an item to a list (default if `listId` omitted). Idempotent: returns 200 with `added: false` if already present.

**Request body:**
```json
{
  "listId": "default",
  "variantId": "45678901234567",
  "productId": "12345678901234",
  "handle": "velvet-sofa",
  "saveType": "manual"
}
```

**Response (200):**
```json
{
  "ok": true,
  "data": { "count": 5, "listId": "default", "added": true }
}
```

**Response (200) — already present:**
```json
{
  "ok": true,
  "data": { "count": 5, "listId": "default", "added": false }
}
```

**Errors:**

| HTTP | code | Meaning |
|------|------|---------|
| 400 | `INVALID_ITEM` | Missing variantId or productId |
| 400 | `LIST_FULL` | 200 items reached |
| 401 | `AUTH_GUEST` | Not logged in |
| 404 | `LIST_NOT_FOUND` | listId doesn't exist |
| 409 | `CONFLICT_RETRY` | Digest mismatch after 3 retries |
| 429 | `RATE_LIMITED` | 60 writes/minute exceeded |

### 4.3 DELETE `/apps/board/wishlist/item`

Remove an item. Idempotent: returns 200 with `removed: false` if not present.

**Request body:**
```json
{
  "listId": "default",
  "variantId": "45678901234567"
}
```

**Response (200):**
```json
{ "ok": true, "data": { "count": 4, "listId": "default", "removed": true } }
```

**Response (200) — not present:**
```json
{ "ok": true, "data": { "count": 5, "listId": "default", "removed": false } }
```

**Errors:** Same as add (no ITEM_NOT_FOUND — idempotent).

### 4.4 POST `/apps/board/wishlist/merge`

Merge guest items into the default list on login.

**Request body:**
```json
{
  "items": [
    { "variantId": "...", "productId": "...", "handle": "...", "addedAt": 1732104300000, "saveType": "manual" }
  ]
}
```

**Response (200):**
```json
{
  "ok": true,
  "data": { "merged": 3, "duplicates": 1, "count": 8 }
}
```

**Behavior:**
- Dedupes by variantId.
- Respects 200-item limit; excess items are dropped (oldest by addedAt).
- After merge succeeds, client clears localStorage.

**Errors:** `AUTH_GUEST`, `INVALID_ITEMS`, `CONFLICT_RETRY`.

### 4.5 Lists CRUD (H12 — stub routes now)

| Route | Method | Description |
|-------|--------|-------------|
| `/apps/board/wishlist/list` | POST | Create a named list |
| `/apps/board/wishlist/list/:id` | PATCH | Rename or change visibility |
| `/apps/board/wishlist/list/:id` | DELETE | Delete a list |

Return `501 Not Implemented` until H12.

### Rate Limits

- Per customer: **60 writes/minute** (enforced — returns 429 `RATE_LIMITED`).
- Reads (GET wishlist) are not limited.
- Implementation: in-memory counter per customerId, reset every 60s.

---

## 5. Theme Changes (core.js Abstraction)

### 5.1 Storage Abstraction

`core.js` gains a **storage mode** flag set by the Liquid block via a JSON script tag (no inline script):

```liquid
<script type="application/json" id="pvb-wishlist-data">
{
  "loggedIn": {{ customer != blank | json }},
  "items": {{ customer.metafields['$app'].wishlist.value.lists.first.items | default: empty | map: "variantId" | json }},
  "productIds": {{ customer.metafields['$app'].wishlist.value.lists.first.items | default: empty | map: "productId" | json }},
  "maxItems": {{ app.metafields.pvb.config.value.wishlistMaxItems | default: 200 }}
}
</script>
```

**Security notes:**
- Only variant IDs and product IDs for first paint; full metafield never exposed.
- `loggedIn: true/false` only — no customer ID in page source.
- Proxy URL built from `window.Shopify.routes.root` (relative, not hardcoded).

### 5.2 API Surface (unchanged names, new behavior)

| Function | Guest | Logged-in |
|----------|-------|-----------|
| `getItems()` | localStorage | in-memory from JSON + sessionStorage overlay |
| `hasItem(variantId)` | localStorage | in-memory |
| `hasProduct(productId)` | localStorage | in-memory (for PLP hearts) |
| `getCount()` | localStorage | in-memory |
| `addItem(item)` | localStorage, sync | POST to proxy, optimistic |
| `removeItem(variantId)` | localStorage, sync | DELETE to proxy, optimistic |

### 5.3 Optimistic UI with sessionStorage Overlay

For logged-in users, the first-paint JSON is stale by the time an add/remove returns. The overlay keeps state fresh without blocking on the metafield update:

1. **sessionStorage overlay key:** `pvb:overlay:v1`
2. **Shape:** `{ adds: ["vid1"], removes: ["vid2"] }`
3. **Overlay logic:**
   - `getItems()` = JSON items + adds − removes.
   - `hasItem(vid)` = true if in JSON or adds, false if in removes.
   - After successful add/remove, update overlay.
   - On page load with overlay, state is correct until metafield catches up.
   - Overlay cleared on login/logout (fresh metafield).

### 5.4 Optimistic UI

1. **addItem:**
   - Immediately push to in-memory `items`, flip heart to saved.
   - Fire fetch to proxy.
   - On error (network, `LIST_FULL`, `CONFLICT_RETRY`), revert in-memory, flip heart back, dispatch `pvb:error`.

2. **removeItem:**
   - Immediately splice from in-memory, flip heart to unsaved.
   - Fire fetch to proxy.
   - On error, re-add to in-memory, flip heart back, dispatch `pvb:error`.

3. **Guest → login merge:**
   - On load, if `loggedIn` and localStorage has items:
     - Call `POST /wishlist/merge`.
     - On success, clear localStorage.
     - On error, keep localStorage; retry on next page load.

4. **Guest limit enforcement:**
   - Guest limit (200) enforced client-side in `addItem()`.
   - Shows "Wishlist full" toast if exceeded.

### 5.5 Smart Save UI

When an item is added (manually or via Smart Save):
- Quiet toast with Undo link: "Saved to My Wishlist · Undo"
- Toast auto-dismisses after 5 seconds.
- Undo calls `removeItem()`.
- Keep emitting old `button_save`/`button_unsave` events until H06/H07.

### 5.6 Multiple Lists (H12 stub)

When H12 adds multiple lists, the heart toast becomes:
- "Saved to My Wishlist · Change" opens list picker.
- This task stubs the UI; H12 implements.

### 5.4 Bundle Size Impact

| Bundle | Current | After | Limit |
|--------|---------|-------|-------|
| button.js | 6.0 KB | ~6.5 KB | 10 KB |
| drawer.js | 5.6 KB | ~6.5 KB | 10 KB |
| panel.js | 20.7 KB | ~21 KB | 25 KB |
| share.js | 26.7 KB | ~27 KB | 28 KB |

Changes:
- `core.js` adds ~400 bytes for mode flag + fetch wrapper.
- Each bundle adds ~100 bytes for error handling callback.
- All stay within limits; no new dependencies.

---

## 6. Saver Index Update

When a **logged-in** customer adds or removes an item:

1. After responding to the client, async-update `pvb_product_savers`:
   - Handle = numeric productId.
   - Add: push `{ customerId, variantId, savedAt }` to `savers` JSON array.
   - Remove: filter out the matching customerId + variantId.
2. Use keyed lock per productId (in-process).
3. If the metaobject doesn't exist (new product), create it.
4. Do **not** block the client response on this.
5. Lost updates on hot products: plan reconcile job (H15/H08).

---

## 7. Analytics Events

Through the existing Web Pixel / ingest path.

| Event | Fired when | Payload |
|-------|------------|---------|
| `wishlist_item_added` | Heart clicked (add) | `{ variantId, productId, saveType, listId }` |
| `wishlist_item_removed` | Heart clicked (remove) | `{ variantId, productId, listId }` |
| `wishlist_guest_merged` | Merge completes | `{ merged, duplicates }` |

Existing `button_save` / `button_unsave` are **replaced** by the above. Update the pixel mapping.

---

## 8. Test Plan

### 8.1 Automated Script (`scripts/wishlist-check.mjs`)

| Test | Description |
|------|-------------|
| JSON shape | Validate metafield against schema (ajv). |
| Add item | POST, verify 200, verify metafield updated. |
| Add duplicate | POST same variantId, expect 200 with `added: false`. |
| Add over limit | Add 201st item, expect `LIST_FULL`. |
| Remove item | DELETE, verify 200 with `removed: true`, verify metafield updated. |
| Remove missing | DELETE non-existent variantId, expect 200 with `removed: false`. |
| Merge | POST merge with 3 items (1 dup), verify `merged: 2, duplicates: 1`. |
| Concurrent writes | Two parallel adds, both succeed (retry handles digest mismatch). |
| Guest 401 | All routes return 401 without `logged_in_customer_id`. |
| Saver index | After add, verify `pvb_product_savers` entry exists. |
| Rate limit | 61 writes in <1min, expect 429 `RATE_LIMITED`. |

### 8.2 Browser Test Steps

1. **Guest save:**
   - Open PDP incognito.
   - Click heart → saved state.
   - Refresh → still saved (localStorage).
   - Check localStorage `pvb:board:v1`.

2. **Logged-in save:**
   - Log in on storefront.
   - Click heart → saved state.
   - Refresh → still saved.
   - In admin, check customer metafield `$app.wishlist`.

3. **Guest → login merge:**
   - Guest: save 2 items.
   - Log in (same browser).
   - Verify both items in wishlist.
   - Verify localStorage cleared.

4. **Optimistic rollback:**
   - Simulate network error (DevTools offline).
   - Click heart to save → flips, then reverts.
   - Console shows `pvb:error` event.

5. **Full limit:**
   - Set limit to 5 in admin.
   - Save 5 items.
   - Try 6th → heart doesn't flip, toast shows "Wishlist full."

---

## 9. Open Questions — Resolved

1. **Smart Save UI:** Quiet toast with Undo link, auto-dismiss after 5 seconds.

2. **Multi-list picker:** "Saved to My Wishlist · Change" opens list picker (H12).

3. **Guest limit enforcement:** Enforced client-side (200 items), shows "Wishlist full" toast.

---

## References

- `docs/SWYM-PARITY-PLAN.md` — full Swym replacement scope.
- `docs/METAOBJECTS-PLAN.md` — metaobject architecture.
- `app/lib/store.server.js` — existing CRUD helpers.
- `app/lib/keyed-lock.server.js` — in-process mutex.
- `theme-src/core.js` — current guest storage.
