# Limits and overflow rules

One rule on every surface: show the limit before the shopper acts, keep the layout stable, and never hide how many pieces exist. Many items show 24 at a time with "Load More" and "Showing X of N" (no numbered pages, no infinite scroll).

| Surface | Max | At many / at max |
|---|---|---|
| Wishlist pieces | `wishlistMaxItems`, default 200 (Settings 1-500). Counted across all lists | Adding is blocked before the request: toast "This list is full (N pieces). Remove a piece to add another." (heart) or the same line in the picker with unchecked rows marked "Full". The server also returns `LIST_FULL` |
| Wishlist page grid | all pieces of one list | 24 cards, then "Showing 24 of N" and Load More (24 more each tap). Sort and In Stock Only apply to the whole list first. Load More count resets when you open another list |
| Lists per customer | `wishlistMaxLists`, default 10 (1-50), includes My Wishlist | Tabs scroll with arrows; All Lists search sheet above 6 lists; "N of N Lists" up front at the limit; New List opens the limit dialog (Manage Lists, X). Picker shows the limit line instead of the create form. Per-error messages: name taken, limit, 1 to 40 characters |
| Picker list rows | same as lists | Rows scroll inside the dialog; header and footer stay fixed |
| Drawer (Your Board) | same as wishlist pieces | Body scrolls with fixed header and footer; Second Opinion and Add All hidden when empty; empty state links to the Browse link |
| My Boards | 50 boards loaded (server cap, newest first) | 24 cards, then "Showing 24 of N" and Load More; search above 6 boards. Counts the shared and voted boards only |
| Public list page | pieces in the list | 24 cards, then Load More (client side, all cards are already in the page) |
| Board (share) pieces | `maxItemsPerBoard`, default 30 (Settings 1-30) | Share sheet blocks above the limit (existing) |
| Share note | 280 characters | Native maxlength plus a live counter in the share sheet |
| Board name | 60 characters | Native maxlength |
| List name | 40 characters | Native maxlength; "Use 1 to 40 characters." in the dialog before it closes |
| Partner name (vote page) | 30 characters | Native maxlength; server message "Keep your name under 30 characters." |
| Owner first name (share) | 40 characters | Native maxlength |
| Shares per day | `maxSharesPerDay`, default from Settings (1-100) | Server message |

## Browse link
Settings > General > "Browse link" (default `/collections/all`; a store path or an https link). It is saved in the storefront config metafield (`app.metafields.pvb.config.browseLink`) and passed to the app proxy pages. Used by: wishlist empty state, empty drawer, My Boards empty state, public-list "not available" page. Needs `shopify app deploy` once for the new `browse_link` settings field (not run in this task).

## Cart count after Add to Cart
App embed setting "Cart count section id" (default `cart-icon-bubble`). After a successful add (wishlist page, public list page) the app calls `/cart.js`, re-renders that section with the Section Rendering API and dispatches `cart:refresh` and `cart:updated` on `document`.
