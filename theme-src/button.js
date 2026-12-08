/**
 * PVB Button: Save to Board button for PDP.
 * Requires core.js (waits for pvb:ready if not yet loaded).
 */
(function () {
  'use strict';

  if (window.__pvbButton) return;
  window.__pvbButton = true;

  function init() {
    var pvb = window.__pvb;
    if (!pvb) return;

    initSaveButton(pvb);
  }

  function initSaveButton(pvb) {
    var w = document.querySelector('[data-pvb-save-button]');
    if (!w) return;

    var btn = w.querySelector('.pvb-save-pill');
    var labelEl = w.querySelector('.pvb-save-label');
    var helperEl = w.querySelector('.pvb-save-helper');
    var viewChip = w.querySelector('.pvb-view-chip');
    var viewCount = w.querySelector('.pvb-view-count');
    if (!btn) return;

    var pid = w.dataset.productId;
    var handle = w.dataset.productHandle;
    var labelSave = w.dataset.labelSave || 'Save to Board';
    var labelSaved = w.dataset.labelSaved || 'Saved to Board';
    var helperSave = w.dataset.helperSave || 'Not sure yet? Ask someone first.';
    var helperSaved = w.dataset.helperSaved || 'Ask someone before you buy.';
    // Note: data-max-items is maxItemsPerBoard (for sharing), not wishlistMaxItems
    // Don't override maxItems here; it's set from the JSON config

    function getVid() {
      var form = document.querySelector('form[action*="/cart/add"]');
      if (!form) return null;
      var input = form.querySelector('[name="id"]');
      return input ? input.value : null;
    }

    // Logged in: the page data can be a minute old, so the pill stays neutral
    // (taps ignored) until the real state of this variant is read
    var checked = {};
    function verify() {
      var vid = getVid();
      if (!vid || !pvb.isLoggedIn()) { delete w.dataset.loading; return; }
      if (checked[vid]) return;
      checked[vid] = 1;
      w.dataset.loading = 'true';
      btn.setAttribute('aria-busy', 'true');
      var done = function () { delete w.dataset.loading; btn.removeAttribute('aria-busy'); updateState(); };
      setTimeout(done, 5000); // a slow read must not lock the pill
      pvb._server.lazy().then(function (L) {
        return L.check({ variantId: vid, productId: pid, handle: handle });
      }).then(done, done);
    }

    function updateState() {
      var vid = getVid();
      if (!vid) return;
      var saved = pvb.hasItem(vid);
      var count = pvb.getCount();
      var full = count >= pvb.getMaxItems() && !saved;
      btn.setAttribute('aria-pressed', saved ? 'true' : 'false');
      btn.setAttribute('aria-label', saved ? labelSaved : labelSave);
      if (labelEl) labelEl.textContent = saved ? labelSaved : labelSave;
      if (helperEl) helperEl.textContent = saved ? helperSaved : helperSave;
      w.dataset.full = full ? 'true' : 'false';
      if (viewChip) {
        viewChip.hidden = !saved;
        if (viewCount) viewCount.textContent = '(' + count + ')';
      }
    }

    btn.addEventListener('click', function () {
      var vid = getVid();
      if (!vid || w.dataset.loading) return;
      // Shared heart logic: picker when logged in, toggle + toast for guests
      var title = (document.querySelector('h1') || {}).textContent || '';
      pvb.tapHeart({ variantId: vid, productId: pid, handle: handle, title: title.trim() }, btn).then(function (r) {
        if (r && !r.ok && r.reason === 'full') w.dataset.full = 'true';
        updateState();
      });
    });

    if (viewChip) {
      viewChip.addEventListener('click', function (e) {
        e.stopPropagation();
        pvb.dispatchEvent('pvb:open-drawer', {});
      });
    }

    var form = document.querySelector('form[action*="/cart/add"]');
    if (form && !form.dataset.pvbBound) {
      form.dataset.pvbBound = 'true';
      form.addEventListener('change', function () { updateState(); verify(); });
    }
    window.addEventListener('popstate', function () { updateState(); verify(); });
    window.addEventListener('pvb:removed', updateState);
    window.addEventListener('pvb:saved', updateState);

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
      obs.observe(w);
    }
  }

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
