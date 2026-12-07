# UI07c: Clone the Stitch wishlist design (plan only)

Sources: `design/stitch/your-wishlist`, `your-wishlist-mobile`, `your-wishlist-select-mode`, `create-rename-delete-list-modals`, `DESIGN.md`.
Code today: `app/wishlist-page/wishlist.js` (render, renderLists, renderList, fillCard, addAll, openLists), `wishlist-extra.js` (variant picker `.pvb-wx`, product view `.pvb-wc`, rename/delete `modal()`), `wishlist-share.js` (share sheet, public/private, opinion), `wishlist.css`.

## 1. Element map

Key: E = exists today, R = exists, different place or look (restyle), N = new feature.

| Element | Stitch | Today | Mark |
|---|---|---|---|
| Eyebrow + title | "SAVED COLLECTIONS" + "Your Wishlist" | `header()` title only, no eyebrow | R |
| List tabs with counts | Pills with count badge, active filled | `<select class="pvb-wl-select">` in `renderList`; View A list cards in `renderLists` | R |
| + New List | Dashed pill tab | `createList()` form in View A | R |
| List actions (Rename, Make Public, Share List, Delete) | Pills top right | Kebab `.pvb-wl-menu` / `.pvb-wl-pop` in `renderList` (Share, New Link, Make Private/Public, Rename, Delete) | R |
| Sort: Recently Added | Dropdown | none (order = saved order) | N |
| In Stock Only | Toggle | none (only the in-stock count in `total()`) | N |
| Select (toolbar) | Button, enters select mode | none | N |
| Get a Second Opinion banner | Card, heart, copy, button | ghost button `data-share="opinion"` + `.pvb-wl-sticky` | R |
| Card: image, name, price | Big image, name left, price right | `fillCard()` image, title link, price + compare price | R |
| Card: variant line | "Ivory Boucle · 88 in" | variant line + "Change" (`data-select`, `wishlist-extra` `select()`) | E |
| Card: qty stepper | − 1 + | none (add sends quantity 1, line 127) | N |
| Card: Add to Cart | Brown pill | `fillCard()` Add To Cart / Select Variant / Out of Stock | R |
| Card: Move to List | Dropdown | "Lists" link `data-lists` -> `openLists()` (logged in) | R |
| Card: Remove | Red text link | corner x `.pvb-wl-x` -> `removeItem()` | R |
| Recently Viewed | Row of 4 cards + Browse Collection | none | N |
| Mobile layout | 2-col cards, tabs scroll, sticky bar "N pieces · $total" + Share for Votes | grid + `.pvb-wl-sticky` (opinion + Add All) | R |
| Select mode bar | Checks on cards, floating "3 selected: Add to Cart, Move, Remove, Share for Votes" | none | N |
| Modal: Create / Rename | Name input, Private toggle, Cancel, Save List | Create = inline form (`createList`); Rename = `renameList` via `modal()`; no privacy toggle | R (toggle row = N) |
| Modal: Delete | Trash icon, copy, Cancel, red Delete List | `deleteList` via `modal()` | R |
| Modal: Add to list | Stitch folder `add-to-list-modal` | `openLists()` | out of scope here |

Counts: E 1, R 13, N 5 (Sort, In Stock Only, Select mode + bar, qty stepper, Recently Viewed). Privacy toggle in the rename modal is a sixth small N.

## 2. Clone scope (look and layout only)

Do: eyebrow + title; tab pills with counts and dashed + New List (replace the select and View A cards, so lists are one row of tabs); action pills row (opens the same functions; on mobile collapse to the kebab); card re-layout (price right, divider, Move + Remove row); banner card; mobile 2-col grid, scrolling tabs, sticky bar; restyled Create/Rename/Delete modals using the existing `modal()` and `createList` logic. Colours come from the `--pvb-*` tokens (accent Terracotta #7C341F light / #FFB5A0 dark). No gradients (brand rule), so Stitch's gradient background becomes a flat token background.

### Left out (needs Abbir)

| Feature | Cost | Server change |
|---|---|---|
| Sort (Recently Added, Price, Name) | S | No (client sort of the saved list) |
| In Stock Only toggle | S | No (stock is already fetched in `fetchAll`) |
| Qty stepper on card | S | No (cart add already takes quantity) |
| Private/Public toggle in the Create/Rename modal | S | No (reuses make public/private calls) |
| Select mode + floating action bar (Add to Cart, Move, Remove, Share for Votes) | L | No for Add/Remove/Move (existing calls, looped); Share for Votes subset needs a board-from-selection call, likely yes |
| Recently Viewed row | M | Maybe: needs a viewed-products source (localStorage is client only, no server) |

Until chosen, the build run draws these controls as nothing (no dead buttons).

## 3. Theme fit

The page sits inside the store theme between the black header and footer. Do NOT clone Stitch's "Atelier" header. Use a centered container (max-width about 1200px) on a full-width flat page background (token background, light cream / dark panel), not a floating panel, so there is no visible rectangle against the black footer at 1440. Dark mode keeps the dark panel decision from UI07.

## 4. Size plan (from `npm run build:vote`)

| Bundle | Now | Limit | Est. after core clone | Est. with all N features |
|---|---|---|---|---|
| wishlist.js + wishlist.css | 23,094 (14,863 + 8,231) | 24,000 | about 26,500 | about 30,500 |
| wishlist-extra.js | 11,771 | 12,000 | about 12,600 | about 13,000 |
| wishlist-share.js | 4,102 | 5,000 | about 4,500 (fits) | about 4,900 (fits) |

Dead code that can go: View A list-card markup in `renderLists` (replaced by tabs, about 600 B), the `<select>` + option building and back button in `renderList` (about 500 B), the corner x styling, old sticky bar rules (about 400 B).

Ask for the build run (not changed now): wishlist limit 24,000 -> 28,000 for the core clone; 32,000 if Abbir picks most of the new features. wishlist-extra 12,000 -> 13,000. wishlist-share stays 5,000.

## 5. Test plan

Needs a logged-in customer (Claude Code cannot log in; Abbir must sign the test customer into the built-in browser pane before the build run, never customer 10230090825813): list tabs (more than the default list), New List tab and modal, Rename / Delete modals, Make Public / Share List, the Move (Lists picker), delete list, select mode if chosen.

Works as guest (localStorage `pvb:board:v1`, existing `wishlist-shots2.mjs`): eyebrow + title, card layout, Add to Cart, Remove, banner, sticky bar, mobile 375 and desktop 1440, dark mode, qty stepper, Sort, In Stock Only, Recently Viewed.

One check per state: DOM text or one screenshot (guest shots via Playwright, logged-in via the pane).

## Built (UI07c)

Single view with list tabs (no separate lists view), action pills row (no kebab), Sort, In Stock Only, qty stepper, Private switch in the Create/Rename modal, Delete List modal moved to the share chunk to balance sizes. Light only. Sizes: wishlist 23,979 / 24,000 (js 14,532 + css 9,447), extra 11,900 / 12,000, share 4,563 / 5,000. Limits unchanged. Still left out: Select mode + floating bar, Recently Viewed.
