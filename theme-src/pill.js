/**
 * PVB Pill: floating pill + lazy panel loader.
 * Requires core.js (waits for pvb:ready if not yet loaded).
 * Loads panel.js on demand when opened.
 */
(function () {
  'use strict';

  if (window.__pvbPill) return;
  window.__pvbPill = true;

  var panelLoading = false;
  var panelLoaded = false;
  var panelUrl = '';
  var pendingOpen = false;

  function init() {
    var pvb = window.__pvb;
    if (!pvb) return;

    initPill(pvb);
  }

  function initPill(pvb) {
    var drawer = document.querySelector('[data-pvb-drawer]');
    if (!drawer) return;

    var pill = drawer.querySelector('.pvb-pill');
    var pillBadge = drawer.querySelector('.pvb-pill-badge');
    var pillLabel = drawer.querySelector('.pvb-pill-label');
    if (!pill) return;

    // Note: data-max-items is maxItemsPerBoard (for sharing), not wishlistMaxItems
    // Don't override maxItems here; it's set from the JSON config
    panelUrl = drawer.dataset.panelAssetUrl || '';
    var originalLabel = pillLabel ? pillLabel.textContent : '';

    function updatePill() {
      var count = pvb.getShownItems().length;
      if (pillBadge) pillBadge.textContent = count;
      pill.hidden = count === 0 && pvb.getCount() === 0;
      pill.setAttribute('aria-expanded', 'false');
    }

    function loadPanel(callback) {
      if (panelLoaded) { callback(); return; }
      if (panelLoading) { pendingOpen = true; return; }
      if (!panelUrl) return;

      panelLoading = true;
      pendingOpen = true;
      pill.disabled = true;
      if (pillLabel) pillLabel.textContent = 'Loading...';

      var script = document.createElement('script');
      script.src = panelUrl;
      script.onload = function () {
        panelLoading = false;
        panelLoaded = true;
        pill.disabled = false;
        if (pillLabel) pillLabel.textContent = originalLabel;
        if (pendingOpen) {
          pendingOpen = false;
          callback();
        }
      };
      script.onerror = function () {
        panelLoading = false;
        pendingOpen = false;
        pill.disabled = false;
        if (pillLabel) pillLabel.textContent = originalLabel;
        if (typeof console !== 'undefined' && console.error) {
          console.error('[PVB] Panel load failed');
        }
      };
      document.head.appendChild(script);
    }

    function preloadPanel() {
      if (panelLoaded || panelLoading || !panelUrl) return;
      panelLoading = true;
      var script = document.createElement('script');
      script.src = panelUrl;
      script.onload = function () {
        panelLoading = false;
        panelLoaded = true;
        // A tap that came in while this preload ran must still open the drawer
        if (pendingOpen) { pendingOpen = false; pill.disabled = false; if (window.__pvbPanel) window.__pvbPanel.open(); }
      };
      script.onerror = function () {
        panelLoading = false;
        if (pendingOpen) { pendingOpen = false; pill.disabled = false; }
      };
      document.head.appendChild(script);
    }

    function openPanel() {
      if (panelLoaded && window.__pvbPanel) {
        window.__pvbPanel.open();
      } else {
        loadPanel(function () {
          if (window.__pvbPanel) window.__pvbPanel.open();
        });
      }
    }

    pill.addEventListener('click', openPanel);

    // Preload on hover/touch/focus
    pill.addEventListener('pointerenter', preloadPanel, { once: true });
    pill.addEventListener('touchstart', preloadPanel, { once: true, passive: true });
    pill.addEventListener('focus', preloadPanel, { once: true });

    // Preload after first save
    var preloadedAfterSave = false;
    window.addEventListener('pvb:saved', function () {
      updatePill();
      if (!preloadedAfterSave) {
        preloadedAfterSave = true;
        if (window.requestIdleCallback) {
          window.requestIdleCallback(preloadPanel);
        } else {
          setTimeout(preloadPanel, 200);
        }
      }
    });

    window.addEventListener('pvb:removed', updatePill);
    window.addEventListener('pvb:open-drawer', openPanel);

    updatePill();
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
