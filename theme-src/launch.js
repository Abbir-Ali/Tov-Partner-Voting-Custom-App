/**
 * PVB Launch: header heart, New badges, first-time intro, How It Works and the
 * save prompt for Second Opinion. Eager part; the sheets live in launch-ui.js.
 * Requires core.js (waits for pvb:ready).
 */
(function () {
  'use strict';

  if (window.__pvbLaunch) return;
  window.__pvbLaunch = true;

  var LS = 'pvb:so:';
  var HEART = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 20.5l-1.2-1.1C6.3 15.3 3.5 12.7 3.5 9.5 3.5 7 5.5 5 8 5c1.6 0 3.2.8 4 2.1C12.8 5.8 14.4 5 16 5c2.5 0 4.5 2 4.5 4.5 0 3.2-2.8 5.8-7.3 9.9L12 20.5z"/></svg>';

  function store(k, v) {
    try {
      if (v === undefined) return localStorage.getItem(LS + k);
      localStorage.setItem(LS + k, v);
    } catch (e) { /* private mode */ }
    return null;
  }

  function init() {
    var pvb = window.__pvb;
    if (!pvb) return;
    var cfg = {};
    try {
      var d = document.getElementById('pvb-wishlist-data') || document.getElementById('pvb-wishlist-data-fallback');
      cfg = JSON.parse(d.textContent) || {};
    } catch (e) { /* no data */ }
    var flags = cfg.flags || {};
    var drawer = document.querySelector('[data-pvb-drawer]');

    function has(k) { return !!(store(k) || flags[k]); }
    function mark(k) {
      store(k, '1');
      if (flags[k]) return;
      flags[k] = 1;
      if (!pvb.isLoggedIn()) return;
      try {
        fetch((window.Shopify && window.Shopify.routes && window.Shopify.routes.root || '/') + 'apps/board/api/wishlist/flag', {
          method: 'POST', credentials: 'same-origin', keepalive: true,
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ flag: k })
        }).catch(function () {});
      } catch (e) { /* ignore */ }
    }
    function ev(name, data) { pvb.publishEvent('second_opinion_' + name, data); }

    // ---- Header hearts (a theme may have several headers: main, sticky, mobile) ----
    var mounts = document.querySelectorAll('[data-pvb-header-heart]');
    if (mounts.length) {
      var hearts = [];
      if (drawer) drawer.setAttribute('data-pvb-hh', '1');
      for (var mi = 0; mi < mounts.length; mi++) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pvb-hh header__icon';
        btn.setAttribute('aria-haspopup', 'dialog');
        btn.setAttribute('aria-expanded', 'false');
        btn.innerHTML = HEART + '<span class="pvb-hh-n" hidden></span>';
        btn.addEventListener('click', function () { pvb.dispatchEvent('pvb:open-drawer'); });
        mounts[mi].appendChild(btn);
        hearts.push(btn);
      }
      // Size and colour of the cart icon next to each heart; skipped while that header is hidden
      var fit = function () {
        hearts.forEach(function (b) {
          var box = b.parentNode.parentNode;
          var cart = box && box.querySelector('#cart-icon-bubble, .header__icon--cart, a[href$="/cart"]');
          if (!cart || !cart.offsetWidth) return;
          b.style.color = getComputedStyle(cart).color;
          var cartSvg = cart.querySelector('svg');
          var cs = cartSvg && getComputedStyle(cartSvg);
          if (cs && parseFloat(cs.width) > 0) { b.firstChild.style.width = cs.width; b.firstChild.style.height = cs.height; }
          // Count bubble: same box as the cart bubble (position from the cart link's corner), our colours
          var cb = cart.querySelector('.cart-count-bubble');
          var num = b.lastChild;
          var P = ['top', 'right', 'bottom', 'left', 'min-width', 'height', 'font-size', 'border-radius', 'max-height', 'font-weight'];
          if (!cb || !cb.offsetWidth) { P.forEach(function (k) { num.style.removeProperty(k); }); return; }
          var r = cb.getBoundingClientRect(), bs = getComputedStyle(cb);
          // Anchor to the icon centre, so a cart link of another size still gives the same corner
          var ci = (cartSvg || cart).getBoundingClientRect(), hi = b.firstChild.getBoundingClientRect(), hb = b.getBoundingClientRect();
          var v = { top: hi.top + hi.height / 2 - hb.top + (r.top - ci.top - ci.height / 2), left: hi.left + hi.width / 2 - hb.left + (r.left - ci.left - ci.width / 2), 'min-width': r.height, height: r.height };
          for (var k in v) num.style.setProperty(k, Math.round(v[k]) + 'px', 'important');
          num.style.setProperty('right', 'auto', 'important');
          num.style.setProperty('bottom', 'auto', 'important');
          num.style.setProperty('max-height', Math.round(r.height) + 'px', 'important');
          num.style.setProperty('font-size', bs.fontSize, 'important');
          num.style.setProperty('font-weight', bs.fontWeight, 'important');
          num.style.setProperty('border-radius', bs.borderRadius, 'important');
          // A wider pill (16, 128, 99+) grows left instead of past the heart box into the cart icon
          var over = num.getBoundingClientRect().right - b.getBoundingClientRect().right;
          if (over > 0) num.style.setProperty('left', Math.round(v.left - over) + 'px', 'important');
        });
      };
      var paint = function () {
        var n = pvb.getShownItems().length;
        hearts.forEach(function (b) {
          var num = b.lastChild;
          num.textContent = n > 99 ? '99+' : n;
          num.hidden = n === 0;
          b.setAttribute('aria-label', 'Wishlist' + (n ? ', ' + n + (n === 1 ? ' piece' : ' pieces') : ''));
        });
        fit();
      };
      ['pvb:saved', 'pvb:removed', 'pvb:variant-changed', 'pvb:merged', 'pvb:ready', 'pvb:synced'].forEach(function (n) { window.addEventListener(n, paint); });
      window.addEventListener('resize', fit);
      // The theme redraws the cart bubble after add to cart: refit (our own writes do not retrigger it)
      if (window.MutationObserver) {
        var fq = false;
        var fo = new MutationObserver(function () { if (!fq) { fq = true; requestAnimationFrame(function () { fq = false; fit(); }); } });
        hearts.forEach(function (b) { var bx = b.parentNode.parentNode; if (bx) fo.observe(bx, { childList: true, subtree: true, characterData: true }); });
      }
      window.addEventListener('scroll', function () { fit(); }, { passive: true, once: true });
      paint();
    }

    // ---- Product hearts: load the heart script when a mount is on the page or shows up later (Quick View) ----
    var heartFailed = false;
    var needHearts = function () {
      if (window.__pvbButton || heartFailed || !document.querySelector('[data-pvb-heart]')) return;
      pvb.loadAsset('button').catch(function () { heartFailed = true; });
    };
    needHearts();
    if (window.MutationObserver && !window.__pvbButton) {
      var heartObs = new MutationObserver(function () {
        if (window.__pvbButton) return heartObs.disconnect();
        needHearts();
      });
      heartObs.observe(document.body, { childList: true, subtree: true });
    }

    // ---- New badge ----
    var until = cfg.newUntil ? Date.parse(cfg.newUntil) + 864e5 : 0;
    function badgeOn() { return until > Date.now() && !has('seen'); }
    function decorate() {
      var on = badgeOn();
      var els = document.querySelectorAll('[data-pvb-so]');
      for (var i = 0; i < els.length; i++) {
        var b = els[i].querySelector(':scope > .pvb-new');
        if (on && !b) {
          b = document.createElement('span');
          b.className = 'pvb-new';
          b.textContent = 'New';
          els[i].appendChild(b);
        } else if (!on && b) b.remove();
      }
    }
    var queued = false;
    function later() {
      if (queued) return;
      queued = true;
      requestAnimationFrame(function () { queued = false; decorate(); });
    }
    if (badgeOn() && window.MutationObserver) {
      new MutationObserver(later).observe(document.body, { childList: true, subtree: true });
      decorate();
    }

    // ---- Sheets (lazy) ----
    function ui(fn) {
      var go = function () { if (window.__pvbLaunchUI) fn(window.__pvbLaunchUI); };
      if (window.__pvbLaunchUI) return go();
      pvb.loadAsset('launch-ui').then(go, function () {});
    }
    function startShare() {
      var opinion = document.querySelector('.pvb-wl [data-share="opinion"]');
      if (opinion) { opinion.click(); return; }
      var items = pvb.getShownItems().map(function (i) { return { variantId: String(i.variantId), handle: i.handle }; });
      if (!items.length) return;
      var go = function () { pvb.dispatchEvent('pvb:share-request', { items: items }); };
      if (window.__pvbShare) return go();
      pvb.loadAsset('share').then(go, function () {});
    }
    var api = { ev: ev, mark: mark, startShare: startShare, pvb: pvb };
    function showHow() { ui(function (u) { u.open('how', api); }); }

    document.addEventListener('click', function (e) {
      var t = e.target.closest && e.target.closest('[data-pvb-how], [data-pvb-so]');
      if (!t) return;
      if (t.hasAttribute('data-pvb-how')) { e.preventDefault(); showHow(); return; }
      if (t.querySelector(':scope > .pvb-new')) ev('new_badge_click');
    }, true);

    // Opening the share flow ends the New badge and the prompts
    window.addEventListener('pvb:share-request', function () {
      mark('seen');
      decorate();
    });

    // ---- First-time intro ----
    var introShown = false;
    function maybeIntro() {
      if (introShown || has('intro') || has('seen') || pvb.getCount() < 2) return;
      introShown = true;
      ui(function (u) { u.open('intro', api); });
    }
    window.addEventListener('pvb:drawer-open', function () { setTimeout(maybeIntro, 450); });
    if (document.querySelector('.pvb-wl')) setTimeout(maybeIntro, 900);

    // ---- Prompt after the 2nd or 3rd save ----
    window.addEventListener('pvb:saved', function (e) {
      var vid = e.detail && e.detail.variantId;
      if (!vid || cfg.moment === false || has('seen') || store('moment')) return;
      if (pvb.isSavedForYou && pvb.isSavedForYou(vid)) return;
      var seen = (store('saves') || '').split(',').filter(Boolean);
      if (seen.indexOf(String(vid)) < 0) { seen.push(String(vid)); store('saves', seen.slice(-5).join(',')); }
      if (seen.length < 2 || seen.length > 3) return;
      store('moment', '1');
      // Never next to the save toast: wait for it to close
      var tries = 0;
      setTimeout(function wait() {
        if (document.querySelector('.pvb-ts.is-on')) { if (++tries < 16) setTimeout(wait, 500);return; }
        ui(function (u) { u.open('moment', api); });
      }, 1400);
    });
  }

  if (window.__pvb) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  } else {
    window.addEventListener('pvb:ready', function () {
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
      else init();
    }, { once: true });
  }
})();
