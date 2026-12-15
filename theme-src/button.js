/**
 * PVB Button: round wishlist heart, saved line and Ask Someone for the product page.
 * Requires core.js (waits for pvb:ready if not yet loaded).
 * The heart renders into <div data-pvb-heart> placed by the theme (docs/THEME-SETUP.md),
 * or into the app block's own fallback mount when the theme has none.
 */
(function () {
  'use strict';

  if (window.__pvbButton) return;
  window.__pvbButton = true;

  var HEART = 'M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z';
  var DEFAULT_SIZE = 54;

  // Mounts inside a quick view modal or a sticky Add to Cart bar are extra hearts (see miniHearts)
  var EXTRA = 'quick-add-modal, .quick-add-modal, [role="dialog"], dialog, [class*="sticky-atc"]';
  var CART_FORM = 'form[action*="/cart/add"]';

  function init() {
    var pvb = window.__pvb;
    if (!pvb) return;
    var run = function () { initHeart(pvb); miniHearts(pvb); };
    run();
    // Modals and sticky bars add their mounts after load
    if (window.MutationObserver) {
      var queued = false;
      new MutationObserver(function () {
        if (queued) return;
        queued = true;
        requestAnimationFrame(function () { queued = false; run(); });
      }).observe(document.body, { childList: true, subtree: true });
    }
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }

  function initHeart(pvb) {
    var ws = document.querySelectorAll('[data-pvb-save-button]');
    var w = null;
    for (var wi = 0; wi < ws.length; wi++) if (!ws[wi].closest(EXTRA)) { w = ws[wi]; break; }
    if (!w || w.dataset.pvbInit) return;

    var pid = w.dataset.productId;
    var handle = w.dataset.productHandle;
    var title = w.dataset.productTitle || (document.querySelector('h1') || {}).textContent || 'this piece';
    title = title.trim();
    var viewLabel = w.dataset.viewLabel || 'View';
    var askLabel = w.dataset.askLabel || 'Ask Someone';

    // The theme's own mount point wins; the block's fallback is removed then
    var fallback = w.querySelector('[data-pvb-fallback]');
    var mounts = document.querySelectorAll('[data-pvb-heart]');
    var mount = null;
    for (var m = 0; m < mounts.length; m++) if (mounts[m] !== fallback && !mounts[m].closest(EXTRA)) { mount = mounts[m]; break; }
    if (mount && fallback) fallback.remove();
    if (!mount) mount = fallback;
    if (!mount) return;
    w.dataset.pvbInit = '1';
    mount.dataset.pvbDone = '1';
    var themed = mount !== fallback;

    var btn = el('button', 'pvb-pdp-btn');
    btn.type = 'button';
    btn.setAttribute('aria-pressed', 'false');
    btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + HEART + '"/></svg>';
    mount.appendChild(btn);

    var line = el('div', 'pvb-pdp-line');
    var savedEl = el('span', 'pvb-pdp-saved');
    var askBtn = el('button', 'pvb-pdp-ask', askLabel);
    askBtn.type = 'button';
    askBtn.setAttribute('data-pvb-so', '');
    var howBtn = el('button', 'pvb-pdp-how', '?');
    howBtn.type = 'button';
    howBtn.setAttribute('aria-label', 'How It Works');
    howBtn.setAttribute('data-pvb-how', '');
    var askWrap = el('span', 'pvb-pdp-askwrap');
    askWrap.appendChild(askBtn);
    askWrap.appendChild(howBtn);
    line.appendChild(savedEl);
    line.appendChild(askWrap);
    var fullMsg = el('p', 'pvb-full-msg', w.dataset.labelFull || '');
    fullMsg.hidden = true;
    if (w.dataset.pvbExcluded) askWrap.hidden = true;
    if (themed) {
      // Under the heart, inside the same row (the row class wraps it to its own line)
      mount.parentNode.insertBefore(line, mount.nextSibling);
      line.insertAdjacentElement('afterend', fullMsg);
      line.classList.add('pvb-pdp-line--row');
      fullMsg.classList.add('pvb-pdp-line--row');
      w.dataset.themed = 'true';
      // A theme can hide an empty mount; ours has content now. Its own placeholder heart goes away.
      mount.hidden = false;
      mount.style.display = 'flex';
      var olds = mount.parentNode.querySelectorAll('.swym-wishlist-button-bar');
      for (var oi = 0; oi < olds.length; oi++) olds[oi].style.display = 'none';
      // Row class from the theme; added here only when the parent is the cart form's wrapper
      if (mount.parentNode.contains(getForm())) mount.parentNode.classList.add('pvb-pdp-row');
    } else {
      mount.insertAdjacentElement('afterend', line);
      line.insertAdjacentElement('afterend', fullMsg);
    }

    // Neutral state: the page data can be a minute old (logged in)
    function setLoading(on) {
      [w, btn, line].forEach(function (n) { if (on) n.dataset.loading = 'true'; else delete n.dataset.loading; });
      if (on) btn.setAttribute('aria-busy', 'true'); else btn.removeAttribute('aria-busy');
    }
    if (w.dataset.loading) setLoading(true);

    function getForm() { return document.querySelector('form[action*="/cart/add"]'); }
    function getVid() {
      var form = getForm();
      if (!form) return null;
      var input = form.querySelector('[name="id"]');
      return input ? input.value : null;
    }

    // Same height as the theme's Add to Cart (read at runtime)
    // Submit buttons tied to the cart form (also those outside it via the form attribute)
    function findAtc() {
      var form = getForm();
      var c = [].slice.call(form && form.elements ? form.elements : []);
      c = c.concat([].slice.call(document.querySelectorAll('button[name="add"]')));
      for (var i = 0; i < c.length; i++) {
        if (c[i].type === 'submit' && c[i].getBoundingClientRect().height >= 36) return c[i];
      }
      return null;
    }
    var watched = null;
    var ro = 'ResizeObserver' in window ? new ResizeObserver(function () { size(); }) : null;
    function size() {
      var atc = findAtc();
      var h = atc ? Math.round(atc.getBoundingClientRect().height) : 0;
      var px = (h >= 36 ? h : DEFAULT_SIZE) + 'px';
      w.style.setProperty('--pvb-heart-size', px);
      mount.style.setProperty('--pvb-heart-size', px);
      // Level with the button when the form has rows above it (variants, quantity)
      mount.style.marginTop = '0';
      var off = atc ? Math.round(atc.getBoundingClientRect().top - mount.getBoundingClientRect().top) : 0;
      mount.style.marginTop = off > 0 && off < 200 ? off + 'px' : '';
      // Follow the button when the theme changes its height or swaps the node
      if (ro && atc && atc !== watched) { if (watched) ro.unobserve(watched); ro.observe(atc); watched = atc; }
    }
    size();
    window.addEventListener('resize', size);
    window.addEventListener('load', size);
    setTimeout(size, 600);

    // Lists holding each variant (logged in): {variantId: [{id, name, count, has}]}
    var byVid = {};
    function curLists() { return byVid[getVid()] || null; }
    function readLists(vid) {
      var root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
      return fetch(root + 'apps/board/api/wishlist/list?variantId=' + encodeURIComponent(vid), { headers: { Accept: 'application/json' } })
        .then(function (r) { return r.json(); }).then(function (d) {
          if (d && d.ok && d.data && d.data.lists) byVid[vid] = d.data.lists;
        }).catch(function () { /* keep what is shown */ });
    }
    var refreshTimer = null;
    function refresh() {
      if (!pvb.isLoggedIn()) return;
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(function () {
        var vid = getVid();
        if (vid) readLists(vid).then(updateState);
      }, 400);
    }

    // Logged in: the page data can be a minute old, so the heart stays neutral
    // (taps ignored) until the real state of this variant is read
    var checked = {};
    function verify() {
      var vid = getVid();
      if (!vid || !pvb.isLoggedIn()) { setLoading(false); return; }
      if (checked[vid]) return;
      checked[vid] = 1;
      setLoading(true);
      var done = function () { setLoading(false); updateState(); };
      setTimeout(done, 5000); // a slow read must not lock the heart
      pvb._server.lazy().then(function (L) {
        return L.check({ variantId: vid, productId: pid, handle: handle });
      }).then(function (l) { if (l) byVid[vid] = l; else return readLists(vid); }).then(done, done);
    }

    function savedText() {
      if (pvb.isSavedForYou(getVid())) return { name: 'Saved for You', n: null, auto: true };
      var cur = curLists();
      var held = cur ? cur.filter(function (l) { return l.has; }) : [];
      if (pvb.isLoggedIn() && held.length > 1) return { name: held.length + ' Lists', n: null };
      if (held.length === 1) return { name: held[0].name, n: held[0].count };
      return { name: 'My Wishlist', n: pvb.isLoggedIn() ? null : pvb.getCount() };
    }

    function updateState() {
      var vid = getVid();
      if (!vid) return;
      var saved = pvb.hasItem(vid);
      var full = pvb.getCount() >= pvb.getMaxItems() && !saved;
      btn.setAttribute('aria-pressed', saved ? 'true' : 'false');
      btn.setAttribute('aria-label', saved ? 'Saved. Change lists for ' + title : 'Save ' + title + ' to wishlist');
      w.dataset.full = full ? 'true' : 'false';
      fullMsg.hidden = !full;
      savedEl.textContent = '';
      if (!saved) {
        savedEl.textContent = 'Save to see it later';
        savedEl.dataset.quiet = 'true';
        return;
      }
      delete savedEl.dataset.quiet;
      var t = savedText();
      if (!t.auto) savedEl.appendChild(document.createTextNode('Saved to '));
      savedEl.appendChild(el('span', 'pvb-pdp-name', t.name));
      savedEl.appendChild(document.createTextNode(' · '));
      var view = el('button', 'pvb-pdp-view', viewLabel + (t.n != null ? ' (' + t.n + ')' : ''));
      view.type = 'button';
      view.addEventListener('click', function () {
        if (t.auto) location.href = pvb.wishlistUrl('saved-for-you');
        else pvb.dispatchEvent('pvb:open-drawer', {});
      });
      savedEl.appendChild(view);
    }

    function item() {
      return { variantId: getVid(), productId: pid, handle: handle, title: title };
    }

    btn.addEventListener('click', function () {
      var vid = getVid();
      if (!vid || w.dataset.loading) return;
      // Shared heart logic: picker when logged in, toggle + toast for guests
      pvb.tapHeart(item(), btn).then(function (r) {
        if (r && !r.ok && r.reason === 'full') w.dataset.full = 'true';
        updateState();
        refresh();
      });
    });

    // Ask Someone: the share sheet with this piece only (saved first when it is not)
    function openShare(vid) {
      var go = function () {
        pvb.dispatchEvent('pvb:share-request', { items: [{ variantId: String(vid), handle: handle }] });
      };
      if (window.__pvbShare) return go();
      pvb.loadAsset('share').then(go, function () { pvb.toast('Something went wrong. Try again in a moment.', undefined, { variant: 'error' }); });
    }
    askBtn.addEventListener('click', function () {
      var vid = getVid();
      if (!vid || w.dataset.loading) return;
      pvb.publishEvent('ask_someone_click', { variantId: vid, productId: pid });
      if (!pvb.hasItem(vid)) {
        var r = pvb.addItem(item());
        if (!r || !r.ok) {
          if (r && r.reason === 'full') w.dataset.full = 'true';
          return updateState();
        }
        pvb.toast('Saved to My Wishlist', 'default');
        updateState();
      }
      openShare(vid);
    });

    var form = getForm();
    if (form && !form.dataset.pvbBound) {
      form.dataset.pvbBound = 'true';
      form.addEventListener('change', function () { size(); setTimeout(size, 300); updateState(); verify(); if (checked[getVid()]) refresh(); });
    }
    window.addEventListener('popstate', function () { updateState(); verify(); });
    window.addEventListener('pvb:removed', function () { updateState(); refresh(); });
    window.addEventListener('pvb:saved', function () { updateState(); refresh(); });
    window.addEventListener('pvb:lists-changed', function () { updateState(); refresh(); });

    updateState();
    verify();

    // Smart Save (on in Settings): data-smart = visits before saving. Lazy, after idle.
    var smartN = parseInt(w.dataset.smart, 10);
    if (smartN > 0) {
      var idle = window.requestIdleCallback || function (fn) { setTimeout(fn, 2000); };
      idle(function () {
        pvb.loadAsset('smart').then(function () {
          window.__pvbSmart.run({
            productId: pid, handle: handle, threshold: smartN, getVid: getVid,
            // Dev stores only: skip the 30-minute gap between counted visits
            debug: /[?&]pvb_smart_debug=1\b/.test(location.search) && /\.myshopify\.com$/.test(location.hostname)
          });
          updateState();
        }, function () { /* Smart Save is optional */ });
      }, { timeout: 2000 });
    }

    if ('IntersectionObserver' in window) {
      var fired = false;
      var obs = new IntersectionObserver(function (e) {
        if (!fired && e[0].isIntersecting) {
          fired = true;
          pvb.publishEvent('button_impression', { variantId: getVid(), productId: pid });
          obs.disconnect();
        }
      }, { threshold: 0.5 });
      obs.observe(btn);
    }
  }

  var minis = [];

  // Extra hearts: Quick View and sticky Add to Cart bar. Heart only, no saved line.
  // The product comes from the nearest cart form (the modal's own section), else the page's.
  function miniHearts(pvb) {
    var mounts = document.querySelectorAll('[data-pvb-heart]');
    for (var i = 0; i < mounts.length; i++) {
      var mt = mounts[i];
      if (!mt.dataset.pvbDone && !mt.hasAttribute('data-pvb-fallback')) { mt.dataset.pvbDone = '1'; minis.push(mini(pvb, mt)); }
    }
    minis = minis.filter(function (m) { return document.contains(m.mount); });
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
    var btn = el('button', 'pvb-pdp-btn');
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

  ['pvb:saved', 'pvb:removed', 'pvb:lists-changed', 'pvb:merged', 'pvb:ready'].forEach(function (n) {
    window.addEventListener(n, function () { minis.forEach(function (m) { m.paint(); }); });
  });

  // Wait for core if not ready yet
  if (window.__pvb) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', init);
    } else {
      init();
    }
  } else {
    window.addEventListener('pvb:ready', function () {
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
      } else {
        init();
      }
    }, { once: true });
  }
})();
