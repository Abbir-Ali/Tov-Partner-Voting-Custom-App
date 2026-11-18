# M0 Spike Results

Run on: 2026-11-18 18:20
Store: abbir-official-dev-store.myshopify.com
API version: 2026-10

## Summary

| Check | Measured | Limit (docs) | GO/NO-GO |
|-------|----------|--------------|----------|
| 1. Client credentials token | 86399s (24h), 8 scopes | — | **GO** |
| 2a. Metaobject read by handle | 438ms avg, 459ms p95 | — | **GO** |
| 2b. Metaobject read by filter | 436ms avg, 456ms p95 | — | **GO** |
| 2c. Metaobject update | 523ms avg, 606ms p95 | — | **GO** |
| 2d. Metaobject delete+recreate | 1025ms avg, 1063ms p95 | — | **GO** |
| 3. Customer metafield size | 17.3 KB for 200 items | 128 KB | **GO** |
| 3b. Customer metafield write | 493ms avg, 925ms p95 | — | **GO** |
| 4. Liquid metafield read | 200 items, 10 lists | Storefront access required | **GO** |
| 5a. Pixel: checkout.attributes | `_pvb_board` found | — | **GO** |
| 5b. Pixel: lineItems[].properties | `_pvb_source` found | — | **GO** |

## 1. Client Credentials Token

**Docs:** https://shopify.dev/docs/apps/build/authentication-authorization/client-credentials-grant

```
Requesting client credentials token from https://abbir-official-dev-store.myshopify.com/admin/oauth/access_token...

✅ SUCCESS: Token received
expires_in: 86399 seconds (24 hours)
scope: read_customer_events,read_orders,read_products,write_app_proxy,write_customers,write_metaobject_definitions,write_metaobjects,write_pixels
token preview: shpua_...
```

## 2. Metaobject CRUD Timing

**Docs:**
- https://shopify.dev/docs/api/admin-graphql/2026-10/queries/metaobjectByHandle
- https://shopify.dev/docs/api/admin-graphql/2026-10/queries/metaobjects (filterable fields)

```
Testing metaobject type: $app:pvb_m0_test
  (expanded: app--445357916161--pvb_m0_test)
Handle: c2cbb202e9c6e0ca05de3e51e67296bd
Owner token (filterable): 4bc225048a3ce4d675e2a6fabe81367d
Runs per operation: 20

Creating test entry...
Created: gid://shopify/Metaobject/489414525013

Testing read by handle...
  avg: 438ms, p95: 459ms
  cost: requested=2, actual=2

Testing read by filter (owner_token)...
  avg: 436ms, p95: 456ms
  cost: requested=3, actual=3

Testing update payload...
  avg: 523ms, p95: 606ms
  cost: requested=10, actual=10

Testing delete + recreate...
  avg: 1025ms, p95: 1063ms
  cost: requested=10, actual=10

Cleaning up...

=== SUMMARY ===
Operation         | Avg (ms) | P95 (ms) | Requested Cost | Actual Cost
------------------|----------|----------|----------------|------------
readByHandle      |      438 |      459 |              2 |          2
readByFilter      |      436 |      456 |              3 |          3
update            |      523 |      606 |             10 |         10
deleteRecreate    |     1025 |     1063 |             10 |         10

✅ Metaobject test complete
```

## 3. Customer Metafield Size

**Docs:** https://shopify.dev/docs/apps/build/metafields/metafield-limits

> "JSON type metafield writes will be limited to 128KB."

```
Testing customer metafield $app:wishlist
Customer: gid://shopify/Customer/10230090825813
Wishlist: 10 lists, 200 items
JSON size: 17,333 bytes (16.9 KB)
Limit: 131,072 bytes (128 KB)
Usage: 13.2% of limit
Runs: 20

Writing metafield...
  First write: 835ms

=== SUMMARY ===
JSON size: 17,333 bytes (16.9 KB)
Documented limit: 128 KB
Write avg: 471ms
Write p95: 835ms
Cost: requested=11, actual=11

Verifying read...
Stored size (sizeInBytes): 17343 bytes
Parsed: 10 lists, 200 items

✅ Customer metafield test complete
```

Written to Abbir's customer (gid://shopify/Customer/10230090825813) for the Liquid check.
Namespace corrected to `$app:wishlist` (matches TOML `[customer.metafields.app.wishlist]`).

## 4. Liquid Metafield Read

**Docs:** https://shopify.dev/docs/apps/build/custom-data/metafields/liquid

Test steps for Claude (browser):
1. Run `shopify app dev` to push the M0 debug block
2. In the dev store admin, go to Online Store → Themes → Customize (Dawn theme)
3. On any page (e.g., homepage), add the "M0 Debug (TEMP)" block from the Apps section
4. Save and preview
5. Log in as customer abbirali113@gmail.com
6. Expected: Block shows "Wishlist items: 200, Wishlist lists: 10"

Result: **GO**

Verified: M0 Debug block showed "Customer: Abbir (10230090825813), Wishlist items: 200, Wishlist lists: 10".

Working Liquid form inside theme app extension: `customer.metafields['$app'].wishlist.value`
Outside the extension (merchant theme code): use `customer.metafields['app--445357916161'].wishlist.value`

## 5. Pixel Checkout Data

**Docs:** https://shopify.dev/docs/api/web-pixels-api/standard-events/checkout_completed

> checkout.attributes: "A list of attributes accumulated throughout the checkout process."
> lineItems[].properties: "The properties of the line item. A shop may add, or enable customers to add custom information to a line item."
> Note: "This property is only available if the shop has upgraded to Checkout Extensibility."

Test steps for Claude (browser):
1. Confirm Bogus Gateway is enabled: Settings → Payments → Bogus Gateway (or test mode)
2. Add any product to cart on the storefront
3. In browser console, set the cart attribute:
   ```js
   fetch('/cart/update.js', {
     method: 'POST',
     headers: { 'Content-Type': 'application/json' },
     body: JSON.stringify({ attributes: { _pvb_board: 'test-m0-board' } })
   });
   ```
4. Proceed to checkout
5. Pay with Bogus Gateway: Card number `1`, any expiry (e.g., 12/30), any CVV (e.g., 123)
6. On the thank-you page, open DevTools Console (F12)
7. Look for "=== M0 SPIKE: checkout_completed data ===" log
8. Copy the output showing `checkout.attributes` and `lineItems[].properties`

Result: **GO**

Verified via ngrok inspector on order #586MNM848:
- `checkout.attributes`: `[{ key: "_pvb_board", value: "test-m0-board" }]`
- Line item variant 46701245726805 had `properties: [{ key: "_pvb_source", value: "board" }]`
- Pixel POSTed to /pixel/e, server responded 204.

## What This Means for H02–H05

### Lessons from M0:

1. **Namespace mismatch:** Metafield/metaobject definitions must use exactly the namespace the code writes to. We lost time on `$app:pvb` vs `$app`. Double-check namespace strings match.

2. **Pixel deployment:** Web pixel changes reach the dev store only after `shopify app deploy`. The console in the strict worker is unreliable — test pixels over the network via ngrok inspector.

3. **Pixel connection:** The pixel was not connected on the dev store until H01e. Install/auth must connect the pixel automatically (H02).

4. **Tunnel setup:** `shopify app dev` needs `--tunnel-url` with ngrok on Abbir's network (Cloudflare quick tunnel times out). See docs/TESTING.md for the exact command.

**Liquid namespace forms:**
- Inside theme app extension: `customer.metafields['$app'].wishlist`
- Outside extension (merchant theme): `customer.metafields['app--445357916161'].wishlist`

### All script checks pass (GO):

1. **H02 (Auth without DB):** Client credentials grant works. Cache tokens in memory, refresh before 24h. Token has all needed scopes.

2. **H03 (Definitions):** Metaobject definitions in TOML work, including `capabilities.admin_filterable` for field filtering. Customer metafield definitions work with storefront access.

3. **H04 (Settings):** Single `pvb_settings` metaobject per shop with JSON fields. Read/update ~500ms.

4. **H05 (Boards/Voters):** One `pvb_board` per board (handle = shareToken), one `pvb_voter` per voter (handle = voterToken). Filter by ownerToken works at ~440ms. Update at ~520ms.

### Capacity check:

- 200 items + 10 lists = 17KB, well under 128KB limit (13.2% usage)
- Could support ~750 items at this density before hitting the limit
- API cost per vote round: read voter (2) + update voter (10) = 12 points
- At 1000 points/second restore, can handle ~80 votes/second sustained

---

## M0 Decision

**GO for metaobjects + customer metafield.**

All 5 checks passed. The migration from Prisma/Postgres to Shopify metaobjects and customer metafields is feasible with acceptable latency and capacity.
