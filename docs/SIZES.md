# Bundle sizes (audit, 8 Dec, end of task 74)

Report only; nothing was refactored. Sizes are built bytes. "Since T70" compares with the limits at the merge of task-70 (`205a19e`).
"Biggest parts" are source-size estimates of the largest functions or blocks (unminified), so they show where to look, not exact savings.

## Theme bundles (`scripts/build-theme.js`)

| Bundle | Bytes | Limit | Limit since T70 | Biggest parts that could shrink |
|---|---|---|---|---|
| pvb-core.js | 9,440 | 9,500 | 10,000 → 9,300 (T75a) → 9,500 (T75b) | `tapHeart` (1.4 KB), `sep` helper (1 KB); guest share age-out restored in T75b as a compact inline block (~230 B; the old function was ~325 B, not 3 KB) |
| pvb-server.js | 7,312 | 10,000 | unchanged | `processQueue` (2.4 KB), `init` (2.3 KB), `removeItem` (1.9 KB, overlaps `addItem`) |
| pvb-button.js | 6,068 | 10,000 | unchanged | `initHeart` (heart, saved line, Ask Someone) |
| pvb-drawer.js | 1,997 | 10,000 | unchanged | `openPanel`, `loadPanel`, `preloadPanel` (loading logic duplicated) |
| pvb-panel.js | 7,947 | 25,000 | unchanged (T74d: +1.0 KB for the one-request card loader and Try Again) | `renderItems` (3.9 KB, now incl. gone card), `handleShareClick` (2 KB), `addAllToCart` (1.9 KB) |
| pvb-share.js | 28,759 | 28,800 | 28,000 → 28,800 (T78b: piece row for Ask Someone) | `buildSheet` (8.7 KB markup), icon sprite `ensureSprite` (2.9 KB), `showSendScreen` + `showEmailStepForPerson` (4.5 KB, near duplicates) |
| pvb-plp.js | 5,374 | 10,000 | unchanged | `resolve` (2.4 KB), `scan` (1.2 KB), `init` |
| pvb-list-picker.js | 5,946 | 6,000 | 5,000 → 6,000 (T73 approved 6,500, only 6,000 used) | `merge` (3.9 KB), `open` (1.9 KB), `draw`/`fill` (1.7 KB, similar row markup) |
| pvb-toast.js | 2,641 | 5,000 | unchanged | `show` (1.5 KB), `cart` (1.3 KB), icon set |
| pvb-smart.js | 1,973 | 3,000 | unchanged | `run` (1.6 KB), `countVisit`, `undo` |
| pvb-server-lazy.js | 7,817 | 10,000 | unchanged | `createForm` (2.5 KB), `setLists` (1.9 KB), `claimGuestShares` (1.7 KB) |

## Page bundles (`scripts/build-vote-page.js`)

| Bundle | Bytes | Limit | Limit since T70 | Biggest parts that could shrink |
|---|---|---|---|---|
| vote (JS+CSS) | 39,798 | 39,800 | 40,000 → 39,800 (T77b) | CSS 15 KB (group voting, chips), JS 25 KB; near the limit already |
| results (JS+CSS) | 29,336 | 29,400 | 32,000 → 29,500 → 29,400 | `renderVotedGroup` (5.6 KB), `renderVotedSingle` (3.5 KB), `itemRowGroup` (3.1 KB): three near-duplicate renderers |
| wishlist page JS | 21,245 | 21,300 | 15,000 → 15,300 → 15,900 → 16,000 → 17,300 → 17,500 → 19,000 → 18,900 → 21,300 (T75c: list-card home, breadcrumb; T74d card loader, retry, session cache; T75a: product fetch moved to extra chunk, page seeds its first cards) | `html` card/list markup (3.7 KB), `mine`/`sync` merge logic (3.7 KB), sort listbox (~2.5 KB, T74), `fillCard` (1.9 KB) |
| wishlist page JS + CSS | 35,161 | 35,200 | 24,000 → 25,800 → 26,150 → 27,200 → 29,200 → 30,200 → 31,700 → 31,600 → 34,500 → 35,200 (T79: Stitch v2 restyle, bordered cards, SALE badge, uppercase buttons; CSS 11.9 → 13.9 KB) | CSS 11.9 KB (tabs, cards, modal, banner share rules), JS above |
| wishlist extra chunk | 16,231 | 16,300 | 12,000 → 12,600 → 15,900 → 16,000 → 16,100 → 16,200 (T75a: now holds `fetchProduct`; CSS lives in wishlist-extra.css) | `view` product page (6.4 KB), injected `CSS` string (3.6 KB, could move to wishlist.css), `select` modal (3.5 KB) |
| wishlist share chunk | 4,828 | 4,900 | 5,000 → 5,700 → 5,800 → 4,900 (T75c: All Lists sheet removed) | `body` markup (1.5 KB), `pick` (1.4 KB), `opinion` (1 KB) |
| my boards (JS+CSS) | 10,410 | 14,000 | unchanged | `head` (1.8 KB), `create` (1.4 KB), `card` (0.9 KB) |

## Why they keep creeping

- Instant (optimistic) actions with rollback added a second code path to nearly every handler (T73).
- Markup is built as long JS strings in several places (cards, modals, share sheet); there is no shared card or modal helper between the wishlist page, extra chunk and share chunk.
- The injected CSS string in the extra chunk and the share sheet markup are the two largest single blocks that are not logic.
- Near-duplicate code: results renderers, share email step, picker row markup, `addItem`/`removeItem` in server.js.

## Where to look first (for T75)

1. Move the extra chunk's CSS into `wishlist.css` and drop duplicated modal rules (about 1 KB).
2. Merge the three results renderers and the two share email-step functions (about 3 KB).

- Results page (T75a): 30,253 → 29,462 B (JS 22,080 → 21,289); limit 32,000 → 29,500. Shared `thumb()` and `addBtn()` replace duplicated row markup.

- T77: wishlist page CSS 13,235 → 13,222 B (JS+CSS 34,480 → 34,415, limits unchanged: 21,300 / 34,500); My Boards 10,413 → 10,410. Page CSS tokens now come from pvb-tokens.css (see docs/TOKENS.md). The 32,000 B wishlist target was not reached: the page CSS has no unused selectors left (checked against the JS markup) and JS dedupe across bundles needs a shared module build.
- T77b: vote and results `:root` blocks now come from pvb-tokens.css via `/*@root ...*/` (light + dark). vote 39,939 → 39,798 (limit 40,000 → 39,800); results 29,462 → 29,336 (limit 29,500 → 29,400); wishlist JS 21,245 → 21,179 (21,300 → 21,200); wishlist JS+CSS 34,415 → 34,349 (34,500 → 34,400); My Boards 10,410 → 10,343 (limit unchanged). Shared `esc` in `app/shared/esc.js`. pvb-board.css 67,573 B: radii moved to tokens, admin token copy removed. The 32,000 B wishlist target was not reached: page CSS has no dead selectors left, and the remaining size is page logic, not duplicated helpers.
- T78: pvb-button.js 3,009 → 6,068 B (limit 10,000 unchanged): heart, saved line and Ask Someone; old pill code removed. pvb-board.css 67,573 → 65,782 B (PDP section rewritten, old pill, chip and helper rules deleted).
- T78b: pvb-button.js 6,068 → 6,413 B (limit 10,000; cart button finder, ResizeObserver). pvb-share.js 27,986 → 28,759 B, limit 28,000 → 28,800 (piece row shown when the sheet opens from the product page).
- T81: Saved for You list. pvb-core.js 9,440 → 9,974 (limit 9,500 → 10,000: `isSavedForYou`, `getShownItems`, guest hand-tap); wishlist JS 22,224 → 23,965 (limit 21,600 → 24,000) and JS+CSS 40,672 (limit 36,200 → 40,700) for the pinned card, "?" tooltip and system-list handling.
- T81b: wishlist JS 23,965 → 24,022 (limit 24,000 → 24,100), JS+CSS 40,729 (limit 40,700 → 40,800). Biggest T81 additions, for the next size cleanup: pinned Saved for You card (`pinned()`, ~1.0 KB JS, ~1.3 KB CSS), Saved for You handling in `renderList`/`renderHome`/`mine()` (~0.7 KB), pvb-core.js `isSavedForYou`/`getShownItems`/guest hand-tap (~0.5 KB), wishlist-extra +40 B (limit 16,200 → 16,300).
- T82: new pvb-launch.js 4,550 B (limit 10,000; eager: header heart, New badge, triggers) and pvb-launch-ui.js 4,289 B (limit 6,000; lazy sheets). pvb-share.js 28,759 → 28,883 (limit 28,800 → 28,900: How It Works link, "Name this wishlist"). Vote page 40,113 (limit 39,800 → 40,200: Start Your Own Wishlist link, welcome copy). Results 29,419 (limit 29,400 → 29,500: next-step line). Wishlist JS 24,115 (limit 24,100 → 24,200), JS+CSS 41,036 (limit 40,800 → 41,100): How It Works link and New badge hooks.
- T82b: pvb-server.js 7,772 → 8,120 (limit 10,000 unchanged: stale overlay rule, Undo list kept on the queue). pvb-board.css: header badge rule rewritten. No other limits changed.
- T82c: pvb-button.js 6,915 → 7,069 (limit 10,000; clears TOV's Swym bar, shows an empty-hidden mount), pvb-launch.js 4,550 → 4,911 (limit 10,000; several header mounts). No limits changed.
- T82d: pvb-button.js 7,069 → 9,916 (limit 10,000 unchanged: extra hearts for Quick View and the sticky bar, mount watcher), pvb-launch.js 4,911 → 5,228 (loads the heart script when a mount appears). Next size cleanup: pvb-button.js has 84 B left.
- T82e: pvb-launch.js 5,240 → 6,376 (limit 10,000 unchanged).

## T83 size cleanup (before = after T82e, after = built now; every limit lowered to the size rounded up to the next 100)

| Bundle | Before | After | Limit before → after | What changed |
|---|---|---|---|---|
| pvb-core.js | 9,974 | 9,974 | 10,000 → 10,000 | nothing found to cut safely; it is the 10 KB on-page ceiling |
| pvb-server.js | 8,120 | 8,120 | 10,000 → 8,200 | limit only |
| pvb-button.js | 9,916 | 7,773 | 10,000 → 7,800 | extra hearts (Quick View, sticky bar) moved to the lazy `pvb-hearts.js` |
| pvb-hearts.js (new, lazy) | n/a | 2,713 | n/a → 2,800 | the moved code; loaded only when such a mount exists |
| pvb-drawer.js | 2,027 | 2,027 | 10,000 → 2,100 | limit only |
| pvb-panel.js | 8,692 | 8,692 | 25,000 → 8,700 | limit only |
| pvb-share.js | 28,883 | 28,313 | 28,900 → 28,400 | one "Copy message" row and one copy-link button helper replace two copies each |
| pvb-plp.js | 5,513 | 5,956 | 10,000 → 6,000 | + Select Variant flag call (replaces the localStorage write) |
| pvb-list-picker.js | 5,946 | 5,971 | 6,000 → 6,000 | + `onSaved` hook for the flag |
| pvb-toast.js | 2,660 | 2,660 | 5,000 → 2,700 | limit only |
| pvb-smart.js | 1,966 | 1,966 | 3,000 → 2,000 | limit only |
| pvb-launch.js | 6,376 | 6,376 | 10,000 → 6,400 | limit only |
| pvb-launch-ui.js | 4,355 | 4,355 | 6,000 → 4,400 | limit only |
| pvb-server-lazy.js | 7,935 | 7,935 | 10,000 → 8,000 | limit only |
| vote (JS+CSS) | 40,113 | 40,113 | 40,200 → 40,200 | no safe duplicate found in this pass |
| results (JS+CSS) | 29,437 | 29,437 | 29,500 → 29,500 | no safe duplicate found in this pass (three renderers still near-duplicates) |
| wishlist page JS | 24,115 | 24,064 | 24,200 → 24,100 | shared `tile`, `abs`, `isV`, `qs`, `newAttr`, lazy chunk loader, icon set; the flag logic (about 1.0 KB) fits inside the savings |
| wishlist JS + CSS | 41,036 | 41,000 | 41,100 → 41,000 | sale colour now a token (size neutral) |
| wishlist extra chunk | 16,231 | 16,231 | 16,300 → 16,300 | unchanged |
| wishlist share chunk | 4,828 | 4,828 | 4,900 → 4,900 | unchanged |
| my boards (JS+CSS) | 10,410 | 10,403 | 14,000 → 10,500 | limit only |

- `pvb-board.css` (theme CSS, not size-limited): 73,949 → 58,519 B. About 580 lines of rules for classes that no JS or Liquid builds any more (old share sheet channel grid, link rows, email modal, `pvb-ui-chip/badge/card/modal/toast`, max-voters row). Classes built from a name prefix were kept.
- Checked and left: locale keys (all are schema labels), settings, the old pill and Board copy maps for stored values.
- Not reduced: vote, results, wishlist extra and share chunks (no safe dedupe found without a larger refactor); results still has three near-duplicate renderers.

## T83b

Limit changes (smallest fitting value):

| Bundle | Size | Limit |
|---|---|---|
| pvb-list-picker.js | 6,029 | 6,000 → 6,050 (skeleton rows while lists load) |
| pvb-launch.js | 6,592 | 6,400 → 6,600 (bubble font weight, pill min-width, overflow clamp) |
| pvb-launch-ui.js | 5,177 | 4,400 → 5,200 (How It Works notification card) |
| wishlist page JS | 26,030 | 24,100 → 26,050 (Second Opinions status pill, shared skeleton) |
| wishlist JS + CSS | 44,878 | 41,000 → 44,900 |
| wishlist extra chunk | 16,523 | 16,300 → 16,600 (View C rail and arrows) |
| my boards (JS+CSS) | 10,938 | 10,500 → 11,000 (skeleton first paint) |

Skeleton markup lives once in `app/shared/skeleton.js` and `skeleton.css`, used by the wishlist and My Second Opinions pages (server first paint and client views).

## T85 First-user fixes (limits raised to the smallest fit)

| Bundle | Old limit | New limit | Built |
|---|---|---|---|
| pvb-list-picker.js | 6,050 | 7,200 | 7,146 |
| pvb-server-lazy.js | 8,500 | 8,750 | 8,730 |
| pvb-launch-ui.js | 5,500 | 6,000 | 5,659 |
| pvb-core.js | 10,000 | 10,850 | 10,844 |
| pvb-button.js | | 8,050 | 8,021 |
| pvb-plp.js | | 6,050 | 6,018 |
| pvb-smart.js | | 2,050 | 2,009 |
| pvb-hearts.js | | 2,850 | 2,830 |
| wishlist.js | | 27,200 | 27,102 |
| wishlist.js + css | | 47,000 | 46,912 |
| wishlist-extra.js | | 22,000 | 21,247 |

Reason: picker create/delete, exclude-tag checks (client list from `/apps/board/api/excluded`), How It Works example card, Saved in chip and Move to menu, variant redraw fix.

## T85b Live-test fixes (limits raised to the next 100 B)

| Bundle | Old | New | Built |
|---|---|---|---|
| pvb-core.js | 10,850 | 11,300 | 11,293 |
| pvb-server.js | 8,200 | 8,700 | 8,625 |
| pvb-button.js | 8,050 | 8,100 | 8,069 |
| pvb-hearts.js | 2,850 | 2,900 | 2,852 |
| pvb-launch.js | 6,600 | 6,700 | 6,614 |
| wishlist JS | 27,200 | 27,300 | 27,236 |
| wishlist JS+CSS | 47,000 | 47,100 | 47,045 |
| wishlist-extra.js | 22,000 | 23,000 | 22,998 |

Reason: shared variant swap (`swapVariant`), piece view quantity/chip/swatch save, guest exclusion filter.

## T86 Piece view recommendations (limits raised to the smallest fit)

| Bundle | Old | New | Built |
|---|---|---|---|
| wishlist-recs.js (new lazy chunk, piece view only) | none | 10,500 | 10,491 |
| pvb-core.js | 11,300 | 11,500 | 11,461 |
| pvb-panel.js | 8,750 | 9,100 | 9,081 |
| wishlist JS | 27,300 | 27,500 | 27,477 |
| wishlist JS+CSS | 47,100 | 47,300 | 47,286 |
| wishlist-extra.js | 23,000 | 23,800 | 23,735 |

Reason: drawer image srcset and skeleton (`pvb.sized`, `pvb.imgSet` in core), card and gallery srcset, rail snap, row hook. The recs chunk includes its CSS.

## T84 Share sheet: two steps, Select mode

| Bundle | Old | New limit | Built |
|---|---|---|---|
| pvb-share.js (after T83 = 28,313) | 28,400 | 28,400 | 25,572 |
| wishlist-share.js (Select mode + its CSS) | 4,900 | 7,600 | 7,550 |
| wishlist JS | 27,500 | 27,700 | 27,668 |
| wishlist JS+CSS | 47,300 | 47,500 | 47,477 |

pvb-share.js shrank by 2,741 B: one send screen replaces the send, links and sent screens. pvb-board.css lost 51 dead share rules (65,182 → 64,014 B incl. the new step rules). The share chunk grew for Select mode (checkboxes, bar, CSS); the wishlist page grew by the Select button and its click branch.

## T87 One flow, one drawer, one spacing system

| Bundle | Old | New limit | Built |
|---|---|---|---|
| pvb-panel.js | 9,100 | 11,000 | 10,962 |
| pvb-share.js | 28,400 | 29,900 | 29,858 |
| vote page (JS+CSS) | 40,200 | 41,300 | 41,225 |
| results page | 29,500 | 30,100 | 30,009 |
| wishlist JS | 27,700 | 28,200 | 28,161 |
| wishlist JS+CSS | 47,500 | 50,400 | 50,333 |
| wishlist-extra.js | 23,800 | 24,100 | 24,006 |
| wishlist-recs.js | 10,500 | 10,600 | 10,575 |
| wishlist-share.js | 7,600 | 4,500 | 4,470 |

- Panel: the drawer now also draws Saved for You rows (sparkle badge) and the My Second Opinions pill, and keeps its rows between opens.
- Share: three steps (pick the pieces, who, send), source switcher, board reuse and expire call.
- Vote, results, wishlist: every raw px in spacing, radius, font size and offsets became a token alias (`--x4`, `--f13`, `--q2`, `--qp`), which is a few bytes longer than the number.
- wishlist-share.js shrank because Select mode and its CSS are gone (limit lowered).

## T87b Share List modal

| Bundle | Old limit | New limit | Built |
|---|---|---|---|
| pvb-panel.js | 11,000 | 12,300 | 12,272 |
| pvb-share.js | 29,900 | 30,200 | 30,120 |
| wishlist JS+CSS | 50,400 | 52,500 | 52,426 |
| wishlist-share.js | 4,500 | 8,800 | 8,764 |

## T87c Guest test fixes

| Bundle | Old limit | New limit | Built |
|---|---|---|---|
| pvb-toast.js | 2,700 | 2,800 | 2,736 |
| pvb-launch.js | 6,700 | 6,800 | 6,703 |
| wishlist JS | 28,200 | 28,400 | 28,348 |
| wishlist JS+CSS | 52,500 | 53,000 | 52,921 |
| wishlist-recs.js | 10,600 | 11,200 | 11,175 |

## T87d Saved for You apart, switch, pills

| Bundle | Old limit | New limit | Built |
|---|---|---|---|
| pvb-panel.js | 12,300 | 12,800 | 12,709 |
| pvb-list-picker.js | 7,200 | 8,200 | 8,188 |
| wishlist JS | 28,400 | 29,000 | 28,970 |
| wishlist JS+CSS | 53,000 | 55,100 | 55,017 |

## T88 Saved for You counted, cleanup

Limits lowered to built size + 100 B (rounded up to 100) only where the build shrank. Wishlist bundles already sit within 100 B of their limits, so those limits stay.

| Bundle | Old limit | New limit | Before | After |
|---|---|---|---|---|
| pvb-panel.js | 12,800 | 12,500 | 12,709 | 12,326 |
| pvb-launch-ui.js | 6,000 | 5,800 | 5,654 | 5,654 |
| wishlist JS | 29,000 | 29,000 | 28,970 | 28,931 |
| wishlist CSS | n/a | n/a | 26,047 | 25,975 |
| wishlist JS+CSS | 55,100 | 55,100 | 55,017 | 54,906 |
| pvb-share.js | 30,200 | 30,200 | 30,120 | 30,103 |

- Removed: the Saved for You section and its CSS, unused `.wl-smart`, `.wl-sh`, `.wl-nl` and unused `.pvb-sp-*`, `.pvb-ui-btn--(danger|pill|icon|sm|lg)`, `.pvb-sl-row`, `.pvb-chip-pub` rules in pvb-board.css.
- The 47,300 B target (T86) was not reached: no dead JS was found (every function and var is referenced), and the features added since T86 (switch, modal, recs backfill, smart picker) account for the growth. Getting lower needs a feature trade-off.
