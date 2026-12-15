// Theme Setup guide: one source for the admin Help page and docs/THEME-SETUP.md.
// After editing, run `node scripts/theme-setup-docs.mjs` to refresh the doc.
// Safe for client and server.

export const THEME_SETUP_INTRO =
  "The app draws into small mount points that the theme owns. Paste each snippet where the card says. Nothing here changes the theme until you save it in the theme code editor.";

export const THEME_SETUP_MOUNTS = [
  {
    id: "header-heart",
    title: "Header Heart",
    does: "Shows a heart with the wishlist count next to the cart icon. A click opens the wishlist drawer. The heart copies the size and colour of the cart icon beside it. No theme icon class is needed.",
    snippet: '<div class="pvb-header-heart" data-pvb-header-heart></div>',
    file: "sections/header.liquid (Dawn) or sections/header-v2.liquid (TOV live theme)",
    where:
      "Inside the header icons container (`.header__icons` or `.header-v2__icons`), right before the cart link (`#cart-icon-bubble`), after the `@app` blocks loop. A theme can have several headers (main, sticky or condensed, mobile): put the snippet in every one. All hearts share one count. The mount must be a direct child of the icons container, next to the cart link, so the heart can copy the cart icon's size and colour.",
    missing:
      "Without a header mount the floating Wishlist button appears instead (Auto setting). With one, the floating button hides itself.",
    check:
      "Reload any page: a heart with a count sits next to the cart in the visible header, also after scrolling (sticky header) and at phone width. Click it: the drawer opens.",
  },
  {
    id: "pdp-heart",
    title: "Product Page Heart",
    does: "Draws a round heart beside Add to Cart (same height as the button), a saved line under it (Saved to My Wishlist, View) and the Ask Someone link with a ? for How It Works. Without the Save to Wishlist block the labels use the defaults (View, Ask Someone); the block's label settings only apply when the block is on the template.",
    snippet: '<div class="pvb-pdp-heart" data-pvb-heart></div>',
    file: "The buy buttons snippet or section of the product page (TOV: sections/original-main-product.liquid, case `buy_buttons`)",
    where:
      'Directly after the closing `</product-form>` (or the Add to Cart form), inside the same wrapper. Add the class `pvb-pdp-row` to that wrapper so the button and heart sit side by side, for example `<div class="swym-pdp-btn pvb-pdp-row">`.',
    missing:
      "If the Save to Wishlist block is on the product template and no mount exists, the heart shows under Add to Cart by itself. With neither, the product page has no heart.",
    check:
      "Open a product page: the heart is on the same row and as tall as Add to Cart; saving it changes the saved line. The old Swym heart is gone.",
  },
  {
    id: "sticky-atc",
    title: "Sticky Add To Cart Bar",
    does: "A second heart inside the bar that appears when the shopper scrolls past Add to Cart. It saves the same piece and variant as the main heart, and both hearts always match.",
    snippet: '<div class="pvb-pdp-heart" data-pvb-heart></div>',
    file: "The snippet or section that renders the sticky bar (TOV: `.desktop-sticky-atc`, and the mobile sticky bar if the theme has one)",
    where:
      "Replace the theme's own wishlist button in the bar (TOV: `button.desktop-sticky-atc__wishlist-btn`, which proxies Swym) with the snippet, next to the Add to Cart button. The heart is as tall as the button beside it. Mark the TOV edit with a `{% comment %} TOV-Wishlist {% endcomment %}` line. If the bar's script looks for the old button, make that lookup optional.",
    missing: "The bar keeps the theme's own heart, which does nothing for this app.",
    check: "Scroll down a product page: the bar shows our heart in the same state as the main heart. Tap one: the other, the header count and the drawer follow.",
  },
  {
    id: "quick-view",
    title: "Quick View",
    does: "A heart inside the Quick View modal beside Add to Cart. It uses the modal's own product and variant, and stays in sync with the card heart under the modal, the header count and the drawer.",
    snippet: "Nothing to paste when the modal reuses the product page section",
    file: "TOV: none. Quick View injects `original-main-product`, so it reuses the product page mount.",
    where:
      "Any modal or dialog that contains the product page mount and a cart form gets a heart, including mounts added after the page loads (modal open, re-open, variant change). The product comes from the cart form inside the modal (its `product-id` and `id` inputs).",
    missing: "Without the mount in the injected section the modal has no heart.",
    check: "On a collection page open Quick View, save, close: the card heart is filled and the header count is +1. Open it again: filled. Remove: everything is back.",
  },
  {
    id: "app-embeds",
    title: "App Embeds And Blocks",
    does: "The Wishlist embed carries the drawer, header heart, Second Opinion prompts and product page data. Wishlist Hearts adds hearts to product cards. The optional Save to Wishlist block carries the product page labels.",
    snippet: "Theme editor > App embeds > turn on Wishlist and Wishlist Hearts",
    file: "Theme editor (no code)",
    where:
      "Customize the theme, open App embeds in the left bar, switch on Wishlist and Wishlist Hearts. Optional: add the Save to Wishlist block to the product template. In the Wishlist embed, Floating Wishlist button is Auto: hidden when a header mount exists.",
    missing: "Nothing shows on the storefront while the Wishlist embed is off.",
    check: "Open the storefront with the app enabled in Settings > General: the drawer opens from the heart and product cards show hearts.",
  },
  {
    id: "collection-cards",
    title: "Collection Card Hearts",
    does: "Adds a heart on product cards in collections, search and home grids.",
    snippet: "Wishlist Hearts embed settings: Card selector and Mount selector",
    file: "Theme editor (no code)",
    where:
      "The embed reads the card element and the media element inside it. Defaults: card `product-card.tov-card, .product-card-wrapper`, mount `.tov-card__media, .card__inner`. Change them in the embed settings if your cards use other classes. Turn on Hide Swym wishlist hearts to hide Swym's card hearts.",
    missing: "Cards without a matching selector get no heart.",
    check: "Open a collection: every card shows a heart on the image.",
  },
  {
    id: "second-opinion",
    title: "Second Opinion Links (Optional)",
    does: "Any button or link can start the share flow or open How It Works. A New badge shows on Second Opinion buttons until the shopper has tried the flow.",
    snippet: '<button data-pvb-so>Get a Second Opinion</button>\n<button data-pvb-how>How It Works</button>',
    file: "Any theme file",
    where: "`data-pvb-so` marks a Second Opinion entry (gets the New badge). `data-pvb-how` opens the How It Works sheet on click.",
    missing: "The app already adds both inside the drawer, wishlist page and product page; these are only for extra links.",
    check: "Click the link: How It Works opens as a sheet (a modal on desktop).",
  },
  {
    id: "swym",
    title: "Remove Swym",
    does: "Swym draws its own header link, product page heart and card hearts. Remove them once ours are in so there is one wishlist.",
    snippet: "Delete .swym-wishlist-button-bar and the Swym header links",
    file: "sections/header-v2.liquid, sections/original-main-product.liquid, Swym embeds in the theme editor",
    where:
      "Header: every link to the Swym wishlist page (`/pages/swym-wishlist`, about six in header-v2) is replaced by our mount. Product page: delete `<div class=\"swym-wishlist-button-bar\">…</div>` (our heart hides it at runtime if you leave it). Cards: turn on Hide Swym wishlist hearts, or switch the Swym app embed off.",
    missing: "Both wishlists show until Swym is switched off.",
    check: "Search the theme for `swym`: only unused leftovers remain.",
  },
];

export const TOV_LIVE_NOTE = {
  title: "TOV Live Theme (Swym Today)",
  lines: [
    "The live theme uses Swym: `.swym-pdp-btn` holds `<product-form>`, then Swym's `.swym-wishlist-button-bar`, then `<pickup-availability>` (see design/tov-live/pdp-buy-buttons.md).",
    "Header: sections/header-v2.liquid has three headers (main `.header-v2__icons`, condensed `.header-v2-condensed`, mobile). Replace each Swym link (`/pages/swym-wishlist`) with the header mount, in all three.",
    "Product page: in sections/original-main-product.liquid, `when 'buy_buttons'`, make the wrapper `class=\"swym-pdp-btn pvb-pdp-row\"` and put the PDP mount right after `</product-form>`, before `.swym-wishlist-button-bar`.",
    "Sticky bar: replace `button.desktop-sticky-atc__wishlist-btn` in `.desktop-sticky-atc` (and the mobile sticky bar, if any) with the product page mount. Quick View needs nothing: it injects `original-main-product`, which already has the mount.",
    "Turn on the Wishlist and Wishlist Hearts app embeds. The product page heart needs no app block: the Wishlist embed carries the product data.",
  ],
};

export const THEME_SETUP_BACKLOG = ['"Check my theme": tell the merchant which mounts were found on the published theme (not built yet).'];

/** Markdown for docs/THEME-SETUP.md, generated from the data above. */
export function themeSetupMarkdown() {
  const out = ["# Theme Setup", "", "<!-- Generated by scripts/theme-setup-docs.mjs from app/models/theme-setup.shared.js. Edit there. -->", "", THEME_SETUP_INTRO, ""];
  THEME_SETUP_MOUNTS.forEach((m, i) => {
    out.push(`## ${i + 1}. ${m.title}`, "", m.does, "", "```html", m.snippet, "```", "");
    out.push(`- **File:** ${m.file}`, `- **Where:** ${m.where}`, `- **If missing:** ${m.missing}`, `- **Check:** ${m.check}`, "");
  });
  out.push(`## ${THEME_SETUP_MOUNTS.length + 1}. ${TOV_LIVE_NOTE.title}`, "");
  TOV_LIVE_NOTE.lines.forEach((l) => out.push(`- ${l}`));
  out.push("", "## Rules", "");
  out.push("- The product heart is as tall as the theme's Add to Cart button (read at runtime, 54px when it cannot be read). The button itself is not restyled.");
  out.push("- Our CSS never uses theme class names; the only theme class we touch at runtime is `.swym-wishlist-button-bar` next to our product mount (hidden).");
  out.push("", "## Backlog", "");
  THEME_SETUP_BACKLOG.forEach((l) => out.push(`- ${l}`));
  return out.join("\n") + "\n";
}
