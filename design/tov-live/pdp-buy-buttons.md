# TOV live PDP: buy buttons block (tovfurniture.com, 14 Dec 2026)

Shared by Abbir. Structure only (MyRegistry's long inline style removed). Screenshot: round outline heart (Swym) to the right of a full-width outline pill "PREORDER" / "ADD TO CART", same height.

```html
<div class="pdp-block pdp-block--buy_buttons" style="padding-top:10px;padding-bottom:8px;">
  <div class="swym-pdp-btn">
    <product-form class="product-form">
      <div class="product-form__error-message-wrapper" role="alert" hidden>…</div>
      <form method="post" action="/cart/add" id="product-form-template--…__main" class="form" data-type="add-to-cart-form">
        <input type="hidden" name="id" value="53393132683551">
        <div class="product-form__buttons">
          <button type="submit" name="add" style="border-radius:40px;" class="product-form__submit button button--full-width button--primary">Preorder</button>
          <button class="myregistry" …>Add to Registry</button>   <!-- MyRegistry widget, 54px tall, radius 40px -->
        </div>
        <input type="hidden" name="product-id" value="10724996776223">
      </form>
    </product-form>

    <div class="swym-wishlist-button-bar">
      <div class="swym-btn-container swym-inject" data-position="default">
        <button class="swym-button swym-add-to-wishlist swym-icon swym-heart" aria-label="Add To Wishlist" aria-pressed="false">
          <span class="swym-wishlist-cta">Add To Wishlist</span>
        </button>
      </div>
    </div>

    <pickup-availability …></pickup-availability>
  </div>
</div>
```

Measured: ATC/registry buttons 54px tall (min 47px), border-radius 40px, Montserrat 700 14px uppercase, letter-spacing 0.563px. Theme fonts: `--font-primary: Montserrat`, `--font-secondary: 'GT Ultra Fine'`.
