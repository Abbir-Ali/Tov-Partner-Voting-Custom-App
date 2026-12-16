# Design rules (T87)

One spacing and alignment system for the whole app: theme extension, wishlist pages, vote and results pages.
`npm run check:css` (part of `npm run check`) fails on raw px in margin, padding, gap, border-radius, font-size and offsets (top, right, bottom, left, inset) outside `pvb-tokens.css`. Allowed: `0`, 1px and 2px borders and outlines, `100%`, `auto`, `var()`, `calc()` built from tokens, and theme-card overrides scoped to `.pvb-recs` with a `/* theme */` comment.

## Scales
- Spacing: 4, 8, 12, 16, 20, 24, 32, 40, 48, 64 (`--pvb-space-1,2,3,4,5,6,8,10,12,16`).
- Radius: 8 (`--pvb-radius-sm`), 12 (`--pvb-radius`), 20 (`--pvb-radius-lg`), pill (`--pvb-radius-pill`).
- Font sizes: `--pvb-fs-*` only (11, 12, 13, 15, 16, 18, 22, 26, 32, 34, 46).
- Page bundles use short aliases from `@tok`: `--x1..--x16` (spacing), `--f11..--f46` (font), `--q1,--q2,--q3,--qp` (radius).

## Control heights
Pill 44 (36 small). Round icon button 36 with a 44 tap area. Input 44. Chip 32.

## Recipes
- Card: padding 16, image to text 12, row gap 8, footer divider with 12 above and below. Grid gap 16 at 390, 24 at 1440.
- Modal, sheet, drawer: padding 20 (24 desktop), header to content 16, field gap 16, label to input 8, helper 4.
- Section gap 32 (48 desktop). Page title block to toolbar 24.
- Toolbar or bar: padding 12 16, gap 12. Icon and text gap in buttons 8. Badge offset 8.

## Alignment
One left edge per container. Flex rows are centered. Price column right-aligned. Equal card internals across a grid row (reserve the variant line, clamp titles to 2 lines). Icon buttons centered. The modal close button is centered on the heading's first line. Tabular numbers for counts and prices.

## Shared look (pvb-board.css)
`.pvb-btn` with `--primary` (Not-Black, white text), `--rose` (rose, white text), `--outline`, `--s`; `.pvb-ibtn` round icon button; `.pvb-chip`; `.pvb-eyebrow`; `.pvb-input` (focus: 1px Truffle border plus a 3px Blush ring, no shadow, no size change); `.pvb-link`. Every "Get a Second Opinion" button shows the share icon before the text. Rose checks and selected outlines use `--pvb-accent`.

## Second Opinion modal
Overlay `rgba(63,61,62,.35)` with `blur(8px)`; surface Cream at 92% with `blur(16px)` and a 1px `rgba(255,255,255,.6)` border (solid Cream when blur is not supported). Three-part progress bar under the header, eyebrow "Step N of 3", GT Ultra Fine heading, a (?) button opens How It Works.

## Spacing audit
Open any wishlist page on the dev store with `?pvb_grid=1` (myshopify domain only) to see a 4px grid over the page.
