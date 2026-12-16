/**
 * PVB collection-page hearts (app embed "Wishlist Hearts").
 * Adds a heart to each product card. No network per card on load:
 * state comes from pvb.hasHandle; the variant is fetched only on tap.
 */
(function () {
  'use strict';

  if (window.__pvbPlp) return;
  window.__pvbPlp = true;

  var HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>';
  var SCAN_DEBOUNCE_MS = 200;
  var SCAN_MAX_WAIT_MS = 1000;

  function init() {
    var pvb = window.__pvb;
    var cfgEl = document.querySelector('[data-pvb-plp]');
    if (!pvb || !cfgEl) return;

    var cardSel = cfgEl.getAttribute('data-card') || 'product-card.tov-card, .product-card-wrapper';
    var mountSel = cfgEl.getAttribute('data-mount') || '.tov-card__media, .card__inner';
    var pos = cfgEl.getAttribute('data-position') || 'top-right';
    var offX = parseInt(cfgEl.getAttribute('data-x'), 10) || 0;
    var offY = parseInt(cfgEl.getAttribute('data-y'), 10) || 0;

    if (cfgEl.getAttribute('data-hide-swym') === 'true') {
      var st = document.createElement('style');
      st.textContent = '.swym-wishlist-collections-v2-container{display:none!important}';
      document.head.appendChild(st);
    }

    // ---------- reading the card ----------

    function productLink(card) {
      return card.querySelector('a[href*="/products/"]');
    }

    function handleOf(card) {
      var a = productLink(card);
      var m = a && a.getAttribute('href').match(/\/products\/([^/?#]+)/);
      if (!m) return '';
      try { return decodeURIComponent(m[1]).toLowerCase(); } catch (e) { return m[1].toLowerCase(); }
    }

    function productIdOf(card) {
      if (card.getAttribute('data-product-id')) return card.getAttribute('data-product-id');
      // Dawn: ids like "CardLink-template--123__product-grid-8012345"
      var el = card.querySelector('[id*="product-grid-"]');
      var m = el && el.id.match(/product-grid-(\d+)/);
      return m ? m[1] : '';
    }

    // Selected swatch (TOV) or a ?variant= link; empty means "fetch on tap"
    function variantOf(card) {
      var sw = card.querySelector('[aria-current="true"][href*="variant="]') || card.querySelector('a[href*="/products/"][href*="variant="]');
      var m = sw && sw.getAttribute('href').match(/[?&]variant=(\d+)/);
      return m ? m[1] : '';
    }

    function titleOf(card) {
      var t = card.querySelector('.card__heading, .tov-card__title, .tov-card__info a, h3, h2');
      var img = card.querySelector('img[alt]');
      return ((t && t.textContent) || (img && img.alt) || '').replace(/\s+/g, ' ').trim();
    }

    // ---------- hearts ----------

    function place(btn) {
      var v = pos.indexOf('bottom') === 0 ? 'bottom' : 'top';
      var h = pos.indexOf('left') > -1 ? 'left' : 'right';
      btn.style[v] = (8 + offY) + 'px';
      btn.style[h] = (8 + offX) + 'px';
    }

    function paint(btn) {
      var saved = pvb.hasHandle(btn.getAttribute('data-handle'));
      btn.setAttribute('aria-pressed', saved ? 'true' : 'false');
      var t = btn.getAttribute('data-title');
      // The label names what a tap does: remove, change lists or save
      var o = saved && pvb.isLoggedIn() && pvb._server.inOtherList('', btn.getAttribute('data-handle'));
      t = t || 'this piece';
      btn.setAttribute('aria-label', o ? 'Change lists for ' + t : saved ? 'Remove ' + t + ' from My Wishlist' : 'Save ' + t + ' to wishlist');
    }

    function mount(card) {
      var handle = handleOf(card);
      card.setAttribute('data-pvb-plp', 'm');
      if (!handle || pvb.isExcluded(handle) || card.querySelector('.pvb-plp-heart')) return;
      var host = card.querySelector(mountSel) || card;
      if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pvb-plp-heart';
      btn.setAttribute('data-handle', handle);
      btn.setAttribute('data-title', titleOf(card));
      btn.innerHTML = HEART;
      place(btn);
      paint(btn);
      host.appendChild(btn);
    }

    function paintAll() {
      document.querySelectorAll('.pvb-plp-heart').forEach(paint);
    }

    // ---------- tap ----------

    function savedItemFor(handle) {
      var items = pvb.getItems();
      for (var i = 0; i < items.length; i++) {
        if ((items[i].handle || '').toLowerCase() === handle) return items[i];
      }
      return null;
    }

    // Saved variant first, then the card's swatch, then the first available variant
    function resolve(card, handle) {
      var saved = savedItemFor(handle);
      if (saved) return Promise.resolve({ variantId: saved.variantId, productId: saved.productId });
      var vid = variantOf(card);
      var pid = productIdOf(card);
      if (vid && pid) return Promise.resolve({ variantId: vid, productId: pid });
      return pvb.fetchProduct(handle).then(function (p) {
        if (!p || !p.variants || !p.variants.length) return null;
        var v = null;
        for (var i = 0; i < p.variants.length; i++) {
          if (vid ? String(p.variants[i].id) === vid : p.variants[i].available) { v = p.variants[i]; break; }
        }
        v = v || p.variants[0];
        // A collection save takes a default variant; the wishlist page asks to confirm it
        return { variantId: String(v.id), productId: String(p.id), variantTitle: v.title !== 'Default Title' ? v.title : '', unpicked: !vid && p.variants.length > 1 };
      });
    }

    // Remember a default variant pick: on the saved item (logged in) or on this device (guest)
    function markUnpicked(r) {
      if (!r || !r.unpicked) return;
      if (!pvb.isLoggedIn()) {
        try {
          var u = JSON.parse(localStorage.getItem('pvb:unpicked') || '{}');
          u[r.variantId] = 1;
          localStorage.setItem('pvb:unpicked', JSON.stringify(u));
        } catch (e) { /* ignore */ }
        return;
      }
      var root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
      fetch(root + 'apps/board/api/wishlist/flag', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ flag: 'unpicked', variantIds: [r.variantId] })
      }).catch(function () { /* the page asks again */ });
    }

    document.addEventListener('click', function (e) {
      var btn = e.target.closest && e.target.closest('.pvb-plp-heart');
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      if (btn.getAttribute('aria-busy') === 'true') return;
      var card = btn.closest(cardSel) || btn.parentNode;
      var handle = btn.getAttribute('data-handle');
      var title = btn.getAttribute('data-title');
      // Logged in + empty heart: open the picker now, the variant resolves inside it
      if (pvb.isLoggedIn() && !savedItemFor(handle)) {
        var pending = resolve(card, handle);
        pvb.openPicker({ handle: handle, title: title, productId: productIdOf(card), pending: pending, onSaved: function () { pending.then(markUnpicked); } }, { preselectDefault: true }, btn)
          .catch(function () {
            return pending.then(function (r) {
              if (r) pvb.tapHeart({ variantId: r.variantId, productId: r.productId, handle: handle, title: title }, btn).then(function () { markUnpicked(r); });
            });
          });
        return;
      }
      btn.setAttribute('aria-busy', 'true');
      resolve(card, handle).then(function (r) {
        if (!r) return;
        return pvb.tapHeart({
          variantId: r.variantId, productId: r.productId, handle: handle,
          title: btn.getAttribute('data-title'), variantTitle: r.variantTitle || ''
        }, btn).then(function () { markUnpicked(r); });
      }).then(function () {
        btn.removeAttribute('aria-busy');
        paint(btn);
      }, function () { btn.removeAttribute('aria-busy'); });
    }, true);

    // Warm the lazy bundles on intent so the first picker opens fast
    var warmed = false;
    function warmOnce(e) {
      if (warmed || !e.target.closest || !e.target.closest('.pvb-plp-heart') || !pvb.isLoggedIn()) return;
      warmed = true;
      pvb.warm().catch(function () { warmed = false; });
    }
    ['pointerover', 'focusin', 'touchstart'].forEach(function (ev) {
      document.addEventListener(ev, warmOnce, { capture: true, passive: true });
    });

    // ---------- finding cards (first paint + new cards) ----------

    var io = 'IntersectionObserver' in window ? new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { io.unobserve(en.target); mount(en.target); }
      });
    }, { rootMargin: '200px' }) : null;

    // Hearts wait until the excluded list is known
    var exOk = false;
    function scan() {
      if (!exOk) return;
      firstQueued = 0;
      var cards;
      // A bad merchant selector must not break the page
      try { cards = document.querySelectorAll(cardSel); } catch (e) { return; }
      cards.forEach(function (card) {
        if (card.querySelector('.pvb-plp-heart')) return;
        var state = card.getAttribute('data-pvb-plp');
        // m = mounted before (card re-rendered in place): mount again now
        if (state === 'm' || !io) { mount(card); return; }
        // w = waiting for IntersectionObserver
        if (state === 'w') return;
        card.setAttribute('data-pvb-plp', 'w');
        io.observe(card);
      });
    }

    var timer = null;
    var firstQueued = 0;
    // Debounced, but runs at least every SCAN_MAX_WAIT_MS on busy pages
    new MutationObserver(function () {
      clearTimeout(timer);
      if (!firstQueued) firstQueued = Date.now();
      if (Date.now() - firstQueued > SCAN_MAX_WAIT_MS) { scan(); return; }
      timer = setTimeout(scan, SCAN_DEBOUNCE_MS);
    }).observe(document.body, { childList: true, subtree: true });

    ['pvb:saved', 'pvb:removed', 'pvb:variant-changed', 'pvb:merged', 'pvb:ready'].forEach(function (ev) {
      window.addEventListener(ev, paintAll);
    });
    pvb.exReady.then(function () { exOk = true; scan(); });
  }

  function start() {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }

  if (window.__pvb) start();
  else window.addEventListener('pvb:ready', start, { once: true });
})();
