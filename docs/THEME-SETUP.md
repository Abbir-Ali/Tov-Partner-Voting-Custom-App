# Theme setup: PDP heart

The app draws a round heart next to Add to Cart, a saved line under it ("Saved to <List> · View (n)") and an "Ask Someone" link. It renders into a mount point the theme owns.

## 1. Keep the app block
The "Save to Wishlist" app block must stay on the product template. It carries the settings and loads the script. With no mount point (step 2) it draws the heart under Add to Cart by itself.

## 2. Add the mount point
Paste exactly this where the heart should sit:

```html
<div class="pvb-pdp-heart" data-pvb-heart></div>
```

### TOV (Swym replacement)
Markup today (see `design/tov-live/pdp-buy-buttons.md`): `.swym-pdp-btn` holds `<product-form>`, then Swym's `.swym-wishlist-button-bar`, then `<pickup-availability>`. Replace the whole `<div class="swym-wishlist-button-bar">...</div>` with the mount div, directly after `</product-form>`:

```html
<div class="swym-pdp-btn pvb-pdp-row">
  <product-form class="product-form">...</product-form>
  <div class="pvb-pdp-heart" data-pvb-heart></div>
  <pickup-availability>...</pickup-availability>
</div>
```

## 3. Row class (optional)
`pvb-pdp-row` on the mount's parent puts Add to Cart and the heart side by side (gap 12px, wraps the saved line and pickup to their own lines). The script adds the class itself if the theme forgot it. The first child of the row (the Add to Cart form) stretches; every other child is full width. Do not use `pvb-pdp-row` on a wrapper that has other content.

## 4. Remove Swym's bar
Delete `.swym-wishlist-button-bar` from the product buy-buttons section (and any Swym PDP embed) when Swym is switched off. Our CSS never uses Swym class names.

## 5. Header heart (replaces the floating pill)
Put this inside the header icons, right before the cart link:

```liquid
<div class="pvb-header-heart" data-pvb-header-heart></div>
```

TOV dev theme: `sections/header.liquid`, inside `.header__icons`, right before `#cart-icon-bubble`. The heart copies the cart icon's size and colour and opens the wishlist drawer. In the Wishlist app embed, "Floating Wishlist button" is Auto by default: hidden when the mount exists, shown otherwise. Remove Swym's header icon.

## Rules
- The heart is the same height as the theme's Add to Cart button (read at runtime, 54px when it cannot be read). The Add to Cart button is not restyled.
- The mount point and the saved line sit inside the same parent; the line is added right after the mount.
- No mount point on the page: the heart and line show inside the app block's own position.
- Dev store: the dev-store theme was not edited (the Shopify tool in this setup points at TOV's own store). Test with a page fixture or add the div in a Custom Liquid block next to Add to Cart.
