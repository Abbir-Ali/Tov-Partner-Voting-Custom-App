# Design tokens

One source: `extensions/pvb-theme/assets/pvb-tokens.css` (light `:root` block; dark block for the standalone vote and results pages). Change a value there and every bundle that uses the token follows.

## How page bundles use them
Page CSS (wishlist, My Boards) keeps short local names (`--a`, `--c`, ...) so the minified size stays small. A marker in the CSS binds each short name to a token and `scripts/build-vote-page.js` expands it at build time:

```
.pvb-wl{/*@tok a=accent c=bg s=surface-high n=text t=text-2 d=divider e=error r=radius rl=radius-lg sh=shadow-subtle sm=shadow-modal bd=backdrop*/ ... }
```
becomes `--a:#7C341F;--c:#F5F1ED;...` (6-digit hex shortened to 3 where possible). An unknown token name fails the build. The marker list is the map of what each short name means.

## Tokens (names after `--pvb-`)
- Colour by role: `accent`, `on-accent`, `accent-hover`, `accent-pressed`, `accent-tint`, `bg`, `surface`, `surface-low`, `surface-high`, `text`, `text-2`, `text-muted`, `divider`, `love`, `maybe`, `not-for-us` (+ `-tint`, `-on-tint`), `success`, `warning`, `error`, `info` (+ `-tint`), `backdrop`, `hairline`, `input-bg`, `ghost-hover`, glass sets.
- Radius: `radius-sm` 8, `radius` 14, `radius-lg` 20, `radius-pill`.
- Spacing (4 px base): `space-1` 4 ... `space-16` 64.
- Type: `fs-/lh-/fw-/ls-` for `display`, `h1`-`h4`, `body-lg/md/sm`, `label`, `caption`, `eyebrow`, `price`, `kpi`; fonts `font-heading`, `font-body` (pages inside the theme keep the store's theme fonts).
- Shadow: `shadow-subtle`, `shadow-card`, `shadow-modal`. Motion: `dur-*`, `ease-*`. Layout: `container`, `margin`, `gutter`.

## Not yet on the shared source
Vote and results pages keep a hand-copied `:root` block (with dark mode); the theme extension CSS (`pvb-board.css`) and the admin copy (`app/styles/pvb-admin-tokens.css`) are unchanged. Those are the next steps.

## Vote and results pages (T77b)
`/*@root accent bg ...*/` at the top of `vote.css` / `results.css` expands to the light `:root` block plus a dark-mode override of the same tokens, read from `pvb-tokens.css`. An unknown name fails the build. The admin imports `pvb-tokens.css` directly (the old copy is gone).

## Stitch v2 values (T79)
Accent is rouge #A5505A (Stitch #B15A63 darkened to pass 4.5:1 with white text). Surfaces: bg #FEFBF6, surface #FAFAFA, surface-low #F6F6F6, white. Text #3F3D3E, divider #E8E8E8, radius 8/12/20. Fonts: Montserrat body, GT Ultra Fine / Cormorant Garamond headings at weight 400. New tokens: `--pvb-border-strong`, `--pvb-brand-pink`, `--pvb-sale-price` (#A85A60, dark #D9959A: the wishlist page sale price, 4.74:1 on the cream background), `--pvb-sale` (#CC3A00, Stitch #FF4500 is too light for small white text). Drawer, picker and toast in `pvb-board.css` now read these tokens; the light lock block lists the values they use so they stay light when the OS is dark. Primary buttons on the wishlist page and drawer are charcoal, as in Stitch.
