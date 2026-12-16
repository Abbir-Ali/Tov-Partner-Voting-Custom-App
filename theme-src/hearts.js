/**
 * PVB extra hearts: Quick View modal and sticky Add to Cart bar. Lazy, loaded by pvb-button.js
 * when a [data-pvb-heart] mount other than the product page's own shows up.
 */
(function () {
  'use strict';

  if (window.__pvbMini) return;

  var HEART = 'M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z';
  var DEFAULT_SIZE = 54;
  var CART_FORM = 'form[action*="/cart/add"]';

  var minis = [];

  // Extra hearts: Quick View and sticky Add to Cart bar. Heart only, no saved line.
  // The product comes from the nearest cart form (the modal's own section), else the page's.
  function run() {
    var pvb = window.__pvb;
    var mounts = document.querySelectorAll('[data-pvb-heart]');
    for (var i = 0; i < mounts.length; i++) {
      var mt = mounts[i];
      if (!mt.dataset.pvbDone && !mt.hasAttribute('data-pvb-fallback')) { mt.dataset.pvbDone = '1'; minis.push(mini(pvb, mt)); }
    }
    minis = minis.filter(function (m) { return document.contains(m.mount); });
    pvb.exReady.then(function () { minis.forEach(function (m) { m.paint(); }); });
  }

  function mini(pvb, mount) {
    var root = mount.closest('quick-add-modal, .quick-add-modal, [role="dialog"], dialog');
    var page = document.querySelector('[data-pvb-save-button]');
    if (!root && !page) return { mount: mount, paint: function () {} };
    function form() { return root ? root.querySelector(CART_FORM) : document.querySelector(CART_FORM); }
    function vid() { var i = form() && form().querySelector('[name="id"]'); return i ? i.value : null; }
    function item() {
      var f = form(), p = f && f.querySelector('[name="product-id"]');
      var a = root && root.querySelector('a[href*="/products/"]');
      var h = a ? (a.getAttribute('href').split('/products/')[1] || '').split(/[?#]/)[0] : '';
      var t = root && root.querySelector('h1, h2, .product__title');
      var pd = page && page.dataset;
      return {
        variantId: vid(),
        productId: (p && p.value) || (!root && pd && pd.productId) || '',
        handle: h || (!root && pd && pd.productHandle) || '',
        title: (t && t.textContent.trim()) || (pd && pd.productTitle) || 'this piece'
      };
    }
    var btn = document.createElement('button');
    btn.className = 'pvb-pdp-btn';
    btn.type = 'button';
    btn.setAttribute('aria-pressed', 'false');
    btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + HEART + '"/></svg>';
    mount.appendChild(btn);
    mount.hidden = false;
    mount.style.display = 'flex';
    var olds = mount.parentNode.querySelectorAll('.swym-wishlist-button-bar');
    for (var o = 0; o < olds.length; o++) olds[o].style.display = 'none';
    function size() {
      if (!document.contains(mount)) { window.removeEventListener('resize', size); return; }
      var scope = mount.parentNode;
      var bs = scope.querySelectorAll('button[name="add"], button[type="submit"]');
      var h = 0;
      for (var b = 0; b < bs.length; b++) { var r = bs[b].getBoundingClientRect().height; if (r >= 36) { h = Math.round(r); break; } }
      mount.style.setProperty('--pvb-heart-size', (h || DEFAULT_SIZE) + 'px');
    }
    function paint() {
      var v = vid(), it = item();
      // Excluded product (tag, gift card): no heart
      mount.style.display = pvb.isExcluded(it.handle) ? 'none' : 'flex';
      if (!v) return;
      var saved = pvb.hasItem(v);
      btn.setAttribute('aria-pressed', saved ? 'true' : 'false');
      btn.setAttribute('aria-label', saved ? 'Saved. Change lists for ' + it.title : 'Save ' + it.title + ' to wishlist');
      size();
    }
    btn.addEventListener('click', function () {
      if (!vid()) return;
      pvb.tapHeart(item(), btn).then(paint);
    });
    (root || document).addEventListener('change', function (e) {
      if (e.target.closest && e.target.closest(CART_FORM)) { paint(); setTimeout(paint, 300); }
    });
    window.addEventListener('scroll', size, { passive: true, once: true });
    window.addEventListener('resize', size);
    paint();
    return { mount: mount, paint: paint };
  }

  ['pvb:saved', 'pvb:removed', 'pvb:variant-changed', 'pvb:lists-changed', 'pvb:merged', 'pvb:ready'].forEach(function (n) {
    window.addEventListener(n, function () { minis.forEach(function (m) { m.paint(); }); });
  });

  window.__pvbMini = { run: run };
})();
