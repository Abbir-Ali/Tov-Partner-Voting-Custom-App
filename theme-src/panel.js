/**
 * PVB Panel: drawer panel with items, cart, share.
 * Lazy-loaded by pill.js. Requires core.js (window.__pvb).
 * Exposes window.__pvbPanel = { open, close }.
 */
(function () {
  'use strict';

  if (window.__pvbPanel) return;

  var pvb = window.__pvb;
  if (!pvb) return;

  var drawer = document.querySelector('[data-pvb-drawer]');
  if (!drawer) return;

  var q = function(s) { return drawer.querySelector(s); };

  var pill = q('.pvb-pill');
  var pillBadge = q('.pvb-pill-badge');
  var overlay = q('.pvb-drawer-overlay');
  var panel = q('.pvb-drawer-panel');
  var closeBtn = q('.pvb-drawer-close');
  var itemsList = q('.pvb-drawer-items');
  var emptyState = q('.pvb-drawer-empty');
  var sublineCount = q('.pvb-subline-count');
  var sublineTotal = q('.pvb-subline-total');
  var cartBtn = q('.pvb-cart-btn');
  var footer = q('.pvb-drawer-footer');
  var cartError = q('.pvb-cart-error');
  var shareBtn = q('.pvb-share-btn');
  var sopBox = q('.pvb-drawer-sop');
  var shareError = q('.pvb-share-error');

  if (!pill || !panel || !overlay) return;

  var moneyFormat = drawer.dataset.moneyFormat || '{{amount}}';
  var cartAddUrl = drawer.dataset.cartAddUrl || '/cart/add.js';
  var cartJsonUrl = drawer.dataset.cartJsonUrl || '/cart.js';
  var cartUrl = drawer.dataset.cartUrl || '/cart';
  var shareAssetUrl = drawer.dataset.shareAssetUrl || '';

  var lastFocused = null;
  var currentPrices = {};
  var renderGeneration = 0;
  var shareLoading = false;
  var shareLoaded = false;

  panel.setAttribute('tabindex', '-1');

  // ─── Skeletons ────────────────────────────────────────────────────────────
  var SKELETON_MAX = 6;

  function skRow() {
    var sk = document.createElement('li');
    sk.className = 'pvb-item pvb-sk';
    sk.setAttribute('aria-hidden', 'true');
    sk.innerHTML =
      '<div class="pvb-item-image-wrap"><div class="pvb-sk-img"></div></div>' +
      '<div class="pvb-item-details">' +
        '<div class="pvb-sk-line"></div>' +
        '<div class="pvb-sk-line pvb-sk-short"></div>' +
      '</div>';
    return sk;
  }
  function showSkeletons(count) {
    if (!itemsList) return;
    itemsList.innerHTML = '';
    for (var i = 0; i < Math.min(count, SKELETON_MAX); i++) itemsList.appendChild(skRow());
  }

  // The footer buttons stay as they are while product data loads
  function setBusy(busy) {
    panel.setAttribute('aria-busy', busy ? 'true' : 'false');
  }

  // ─── Subline ──────────────────────────────────────────────────────────────
  function updateSubline(loading) {
    var items = pvb.getShownItems();
    var count = items.length;
    var total = 0;

    var sublineWrap = q('.pvb-drawer-subline');
    if (sublineWrap) sublineWrap.hidden = count === 0;

    if (!count) currentPrices = {};
    items.forEach(function (item) {
      if (currentPrices[item.variantId]) {
        total += currentPrices[item.variantId];
      }
    });

    if (sublineCount) {
      sublineCount.textContent = count === 1 ? '1 piece' : count + ' pieces';
    }
    if (sublineTotal) {
      // Prices are not known until product data arrives: grey bar, never $0.00
      sublineTotal.classList.toggle('pvb-sk-total', !!loading);
      sublineTotal.textContent = loading ? '' : pvb.formatMoney(total, moneyFormat);
    }
  }

  // ─── Card data ────────────────────────────────────────────────────────────
  var CARDS_KEY = 'pvb:cards:v1';
  var CARDS_TTL = 10 * 60 * 1000;
  var cards = {}, cardsTs = Date.now(), stale = false;
  try {
    var stored = JSON.parse(sessionStorage.getItem(CARDS_KEY) || '{}');
    // Old cards still paint at once; one refresh runs behind them
    if (stored.cards) { cards = stored.cards; cardsTs = stored.ts || 0; stale = !stored.ts || Date.now() - stored.ts >= CARDS_TTL; }
  } catch (e) { /* ignore */ }
  // The wishlist page already carries its card data
  try {
    var wl = document.getElementById('pvb-wl-data');
    if (wl) {
      var wd = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(wl.textContent.trim()), function (c) { return c.charCodeAt(0); })));
      (wd.cards || []).forEach(function (c) { cards[c.v] = c; });
    }
  } catch (e) { /* ignore */ }

  // One request per 120 pieces, all at once; resolves true when every chunk worked
  function loadCards(items) {
    if (!items.length) return Promise.resolve(true);
    var ids = items.map(function (i) { return i.variantId; });
    var root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
    var country = (window.Shopify && window.Shopify.country) || '';
    var jobs = [];
    while (ids.length) {
      jobs.push(fetch(root + 'apps/board/api/wishlist/cards?v=' + ids.splice(0, 120).join(',') + (country ? '&country=' + encodeURIComponent(country) : ''), { headers: { Accept: 'application/json' } })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (!d || !d.ok) return false;
          d.cards.forEach(function (c) { cards[c.v] = c; });
          return true;
        }, function () { return false; }));
    }
    return Promise.all(jobs).then(function (r) {
      try { sessionStorage.setItem(CARDS_KEY, JSON.stringify({ ts: cardsTs, cards: cards })); } catch (e) { /* ignore */ }
      return r.every(Boolean);
    });
  }

  // ─── Render Items ─────────────────────────────────────────────────────────
  // The list is only redrawn when a piece or its card data changed: no blink on open
  var drawnKey = '';
  var seenImg = {};
  var skTimer = 0;
  var SPARK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 18a2 2 0 0 1 2 2a2 2 0 0 1 2-2a2 2 0 0 1-2-2a2 2 0 0 1-2 2zm0-12a2 2 0 0 1 2 2a2 2 0 0 1 2-2a2 2 0 0 1-2-2a2 2 0 0 1-2 2zM9 18a6 6 0 0 1 6-6a6 6 0 0 1-6-6a6 6 0 0 1-6 6a6 6 0 0 1 6 6z"/></svg>';

  function renderItems() {
    var all = pvb.getItems();
    var items = pvb.getShownItems();
    var count = items.length;

    if (pillBadge) pillBadge.textContent = count;
    pill.hidden = all.length === 0;
    pill.setAttribute('aria-expanded', overlay.dataset.open === 'true' ? 'true' : 'false');

    if (emptyState) emptyState.dataset.visible = all.length === 0 ? 'true' : 'false';
    if (footer) footer.hidden = count === 0;
    if (cartBtn) cartBtn.hidden = count === 0;
    if (shareBtn) shareBtn.hidden = count === 0;
    if (cartError) cartError.dataset.visible = 'false';

    if (all.length === 0) {
      ++renderGeneration;
      clearTimeout(skTimer);
      setBusy(false);
      if (itemsList) itemsList.innerHTML = '';
      drawnKey = '';
      currentPrices = {};
      updateSubline();
      return;
    }

    var thisRender = ++renderGeneration;

    // Card data (title, variant, image, shopper price) comes from one server request, kept for the session.
    // Cached pieces paint at once; the skeleton only shows if data is still missing after 300 ms.
    var need = all.filter(function (i) { return !cards[i.variantId]; });
    if (!need.length) {
      draw(all);
      if (stale) {
        stale = false;
        cardsTs = Date.now();
        loadCards(all).then(function () { if (overlay.dataset.open === 'true') renderItems(); });
      }
      return;
    }
    updateSubline(true);
    setBusy(true);
    clearTimeout(skTimer);
    // Some cards are cached: draw those now, skeletons only for the new pieces
    if (need.length < all.length) draw(all, true);
    else skTimer = setTimeout(function () {
      if (thisRender === renderGeneration && !itemsList.children.length) showSkeletons(all.length);
    }, 300);

    loadCards(need).then(function (ok) {
      if (thisRender !== renderGeneration) return;
      clearTimeout(skTimer);
      if (!ok) {
        if (itemsList) {
          itemsList.innerHTML = '<li class="pvb-item pvb-item-gone pvb-item-err"><div class="pvb-item-details"><p class="pvb-item-title">Could not load your pieces</p></div>' +
            '<button type="button" class="pvb-item-heart pvb-item-remove pvb-item-retry">Try Again</button></li>';
        }
        drawnKey = '';
        setBusy(false);
        return;
      }
      draw(all);
    }).catch(function () { clearTimeout(skTimer); setBusy(false); });
  }

  function draw(all, loading) {
    clearTimeout(skTimer);
    // Newest first: the list keeps oldest first
    // Own pieces first (newest first), then Saved for You
    var rows = all.slice().reverse();
    var isSv = function (i) { return i.smart || i.saveType === 'smart'; };
    rows = rows.filter(function (i) { return !isSv(i); }).concat(rows.filter(isSv));
    var sv = rows.filter(isSv).length;
    var key = loading + ';' + rows.map(function (i) { var c = cards[i.variantId] || {}; return [i.variantId, c.t, c.vt, c.p, c.i, (i.smart || i.saveType === 'smart') ? 1 : 0].join('|'); }).join(';');
    currentPrices = {};
    rows.forEach(function (i) { if (cards[i.variantId] && !cards[i.variantId].gone) currentPrices[i.variantId] = cards[i.variantId].p; });
    if (key === drawnKey && itemsList.children.length && !itemsList.querySelector('.pvb-sk')) {
      updateSubline();
      setBusy(false);
      return;
    }
    drawnKey = key;
    var fragment = document.createDocumentFragment();

    rows.forEach(function (item) {
      var product = cards[item.variantId];
      // The Saved for you section starts after the shopper's own pieces
      if (sv && isSv(item) && !fragment.querySelector('.pvb-sec')) {
        var hd = document.createElement('li');
        hd.className = 'pvb-sec';
        hd.innerHTML = '<h3>Saved for you \u00B7 ' + sv + '</h3><p>Pieces you viewed a few times. Not counted.</p>';
        fragment.appendChild(hd);
      }
      if (!product && loading) { fragment.appendChild(skRow()); return; }
      if (!product || product.gone) {
        var gone = document.createElement('li');
        gone.className = 'pvb-item pvb-item-gone';
        gone.dataset.variantId = item.variantId;
        gone.innerHTML =
          '<div class="pvb-item-details"><p class="pvb-item-title">This piece is no longer available</p></div>' +
          '<button type="button" class="pvb-item-heart pvb-item-remove" data-variant-id="' + pvb.escapeHtml(item.variantId) + '" data-title="" aria-label="Remove">Remove</button>';
        fragment.appendChild(gone);
        return;
      }

      var variant = { title: product.vt, price: product.p };
      var imgUrl = pvb.safeImageUrl(product.i);
      var title = product.t;
      var li = document.createElement('li');
      li.className = 'pvb-item';
      li.dataset.variantId = item.variantId;
      var root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
      var href = item.handle ? pvb.escapeHtml(root + 'products/' + encodeURIComponent(item.handle) + '?variant=' + encodeURIComponent(item.variantId)) : '';
      var seen = !!seenImg[imgUrl];

      li.innerHTML =
        '<div class="pvb-item-image-wrap' + (seen ? '' : ' is-ld') + '">' +
          (href ? '<a class="pvb-item-link" href="' + href + '" tabindex="-1" aria-hidden="true">' : '') +
          // Sized for a ~200px tile (not the original file); the first four load at once
          '<img class="pvb-item-image" ' + (fragment.children.length < 4 ? '' : 'data-') + 'src="' + pvb.escapeHtml(pvb.sized(imgUrl, 400)) + '" ' + (fragment.children.length < 4 ? '' : 'data-') + 'srcset="' + pvb.escapeHtml(pvb.imgSet(imgUrl, [200, 400, 600])) + '" sizes="(min-width:750px) 200px, 45vw" alt="">' +
          (href ? '</a>' : '') +
          ((item.smart || item.saveType === 'smart') ? '<span class="pvb-sv" tabindex="0" role="img" aria-label="Saved for you">' + SPARK + '<span class="pvb-sv-tip" aria-hidden="true">Saved for you</span></span>' : '') +
          '<button type="button" class="pvb-item-heart" data-variant-id="' + pvb.escapeHtml(item.variantId) + '" data-title="' + pvb.escapeHtml(title) + '" title="Remove" aria-label="Remove ' + pvb.escapeHtml(title) + '">' +
            '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>' +
          '</button>' +
        '</div>' +
        '<div class="pvb-item-details">' +
          '<p class="pvb-item-title">' + (href ? '<a href="' + href + '">' : '') + pvb.escapeHtml(title) + (href ? '</a>' : '') + '</p>' +
          (variant.title && variant.title !== 'Default Title'
            ? '<p class="pvb-item-variant">' + pvb.escapeHtml(variant.title) + '</p>'
            : '') +
          '<p class="pvb-item-price">' + pvb.formatMoney(variant.price, moneyFormat) + '</p>' +
        '</div>';

      // A new tile shimmers until its image has arrived; one seen before does not
      var im = li.querySelector('img');
      var wrap = li.querySelector('.pvb-item-image-wrap');
      var done = function () { seenImg[imgUrl] = true; wrap.classList.remove('is-ld'); };
      if (im.complete) done(); else { im.addEventListener('load', done); im.addEventListener('error', done); }

      fragment.appendChild(li);
    });

    if (itemsList) {
      itemsList.innerHTML = '';
      itemsList.appendChild(fragment);
      lazyImages();
    }

    updateSubline();
    setBusy(false);
  }

  // Images below the first four load 300px before they scroll into the drawer's own scroll box
  var imgObs = null;
  function lazyImages() {
    var late = itemsList.querySelectorAll('img[data-src]');
    if (!late.length) return;
    var load = function (im) { im.srcset = im.dataset.srcset; im.src = im.dataset.src; im.removeAttribute('data-src'); };
    if (!window.IntersectionObserver) { late.forEach(load); return; }
    if (imgObs) imgObs.disconnect();
    imgObs = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { imgObs.unobserve(e.target); load(e.target); } });
    }, { root: itemsList.closest('.pvb-drawer-body'), rootMargin: '300px 0px' });
    late.forEach(function (im) { imgObs.observe(im); });
  }

  // ─── My Second Opinions pill (same data as the list page) ────────────────
  var sopHtml = '';
  var SOP_KEY = 'pvb:sop:v1';
  // At once from the page's own data or the last answer; the request below only refreshes it
  try {
    if (sopBox) {
      var wlEl = document.getElementById('pvb-wl-data');
      var so = wlEl && JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(wlEl.textContent.trim()), function (c) { return c.charCodeAt(0); }))).so;
      var cachedSo = JSON.parse(sessionStorage.getItem(SOP_KEY) || 'null');
      if (so && so.length) drawSop(so); else if (cachedSo) drawSop(cachedSo);
    }
  } catch (e) { /* ignore */ }
  function loadSop() {
    if (!sopBox) return;
    var root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
    fetch(root + 'apps/board/api/my-boards?limit=3&votes=1', { headers: { Accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !d.ok || !d.data) return;
        drawSop(d.data.boards || []);
        try { sessionStorage.setItem(SOP_KEY, JSON.stringify(d.data.boards || [])); } catch (e) { /* ignore */ }
      }, function () { /* no pill */ });
  }

  function drawSop(boards) {
    var vs = [], voted = [];
    boards.forEach(function (b) { (b.vs || []).forEach(function (v) { vs.push(v); if (v.d > 0) voted.push(v); }); });
    var av = function (v, c) { return '<i class="pvb-av pvb-av' + c + '">' + pvb.escapeHtml(v.n.charAt(0).toUpperCase()) + '</i>'; };
    var html = '';
    if (voted.length) {
      voted.sort(function (a, b) { return (b.c || '').localeCompare(a.c || ''); });
      var v0 = voted[0];
      html = av(v0, 2) + (voted[1] ? av(voted[1], 3) : '') + (voted.length > 2 ? '<i class="pvb-av pvb-av4">+' + (voted.length - 2) + '</i>' : '');
      html = [html, '<em class="pvb-dot"></em>' + pvb.escapeHtml(v0.n) + ' voted' + (v0.l > 0 && v0.t ? ' ' + v0.l + ' of ' + v0.t : '')];
    } else if (vs.length) {
      html = [av(vs[0], 3) + (vs[1] ? av(vs[1], 3) : ''), 'Waiting for ' + (vs.length === 1 ? pvb.escapeHtml(vs[0].n) : vs.length + ' people')];
    }
    sopBox.hidden = !html;
    if (!html) return;
    var out = '<a class="pvb-sop" href="' + pvb.escapeHtml(sopBox.dataset.mine) + '"><span class="pvb-sop-a">' + html[0] + '</span><span class="pvb-sop-t"><b>My Second Opinions</b><small>' + html[1] + '</small></span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></a>';
    if (out !== sopHtml) { sopHtml = out; sopBox.innerHTML = out; }
  }

  // ─── Open / Close ─────────────────────────────────────────────────────────
  function openDrawer() {
    if (overlay.dataset.open === 'true') return;
    lastFocused = document.activeElement;
    overlay.dataset.open = 'true';
    pill.setAttribute('aria-expanded', 'true');
    panel.focus();
    pvb.dispatchEvent('pvb:drawer-open', { count: pvb.getCount() });
    pvb.publishEvent('drawer_open', { count: pvb.getCount() });
    pvb.lockScroll();
    renderItems();
    loadSop();
  }

  function closeDrawer() {
    if (overlay.dataset.open !== 'true') return;
    overlay.dataset.open = 'false';
    pill.setAttribute('aria-expanded', 'false');
    pvb.unlockScroll();
    if (lastFocused) {
      lastFocused.focus();
      lastFocused = null;
    }
  }

  // ─── Focus Trap ───────────────────────────────────────────────────────────
  function trapFocus(e) {
    if (overlay.dataset.open !== 'true') return;
    var focusable = panel.querySelectorAll('button:not([disabled]):not([hidden]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
    var first = focusable[0];
    var last = focusable[focusable.length - 1];

    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  // ─── Add All to Cart ──────────────────────────────────────────────────────
  function addAllToCart() {
    var items = pvb.getShownItems();
    if (items.length === 0) return;

    if (cartBtn.disabled) return;
    cartBtn.disabled = true;
    var originalLabel = cartBtn.textContent;
    cartBtn.textContent = 'Adding...';
    if (cartError) cartError.dataset.visible = 'false';

    fetch(cartJsonUrl)
      .then(function (res) {
        if (!res.ok) throw new Error('cart fetch failed');
        return res.json();
      })
      .then(function (cart) {
        var inCart = {};
        if (cart && cart.items) {
          cart.items.forEach(function (item) {
            inCart[String(item.variant_id)] = true;
          });
        }

        var toAdd = items.filter(function (item) {
          return !inCart[item.variantId];
        });

        if (toAdd.length === 0) {
          window.location.href = cartUrl;
          return;
        }

        var payload = {
          items: toAdd.map(function (item) {
            return { id: item.variantId, quantity: 1 };
          })
        };

        return fetch(cartAddUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        }).then(function (res) {
          if (!res.ok) throw new Error('cart add failed');
          pvb.publishEvent('drawer_add_all', { count: toAdd.length });
          window.location.href = cartUrl;
        });
      })
      .catch(function (err) {
        if (typeof console !== 'undefined' && console.error) {
          console.error('[PVB] Cart error:', err.message || err);
        }
        cartBtn.disabled = false;
        cartBtn.textContent = originalLabel;
        if (cartError) cartError.dataset.visible = 'true';
      });
  }

  // ─── Share Script Loader ──────────────────────────────────────────────────
  function loadShareScript() {
    if (shareLoaded || shareLoading || !shareAssetUrl) return;

    shareLoading = true;
    if (shareBtn) {
      shareBtn.disabled = true;
      shareBtn.setAttribute('aria-busy', 'true');
    }

    var script = document.createElement('script');
    script.src = shareAssetUrl;
    script.onload = function () {
      shareLoading = false;
      shareLoaded = true;
      if (shareBtn) {
        shareBtn.disabled = false;
        shareBtn.removeAttribute('aria-busy');
      }
      pvb.dispatchEvent('pvb:share-request', {});
    };
    script.onerror = function () {
      shareLoading = false;
      if (shareBtn) {
        shareBtn.disabled = false;
        shareBtn.removeAttribute('aria-busy');
      }
      if (shareError) {
        shareError.textContent = 'Something went wrong. Try again in a moment.';
        shareError.dataset.visible = 'true';
      }
    };
    document.head.appendChild(script);
  }

  function handleShareClick() {
    if (shareError) shareError.dataset.visible = 'false';
    if (shareLoaded) {
      pvb.dispatchEvent('pvb:share-request', {});
    } else {
      loadShareScript();
    }
  }

  // ─── Event Listeners ──────────────────────────────────────────────────────
  if (closeBtn) closeBtn.addEventListener('click', closeDrawer);
  overlay.addEventListener('click', function (e) {
    if (e.target === overlay) closeDrawer();
  });

  document.addEventListener('keydown', function (e) {
    // Don't close drawer on Escape if share sheet is open (it handles its own Escape)
    var shareOpen = document.querySelector('.pvb-share-overlay[data-open="true"], .pvb-so-overlay[data-open="true"]');
    if (e.key === 'Escape' && overlay.dataset.open === 'true' && !shareOpen) closeDrawer();
    if (e.key === 'Tab' && overlay.dataset.open === 'true' && !document.querySelector('.pvb-so-overlay[data-open="true"]')) trapFocus(e);
  });

  if (itemsList) {
    itemsList.addEventListener('click', function (e) {
      if (e.target.closest('.pvb-item-retry')) { renderItems(); return; }
      var heartBtn = e.target.closest('.pvb-item-heart');
      if (heartBtn) {
        var variantId = heartBtn.dataset.variantId;
        var saved = pvb.getItems().filter(function (it) { return String(it.variantId) === String(variantId); })[0];
        if (!saved) return;
        // Same path as every other heart: other-list pieces open the picker
        pvb.tapHeart({
          variantId: saved.variantId, productId: saved.productId, handle: saved.handle,
          title: heartBtn.getAttribute('data-title') || ''
        }, heartBtn);
      }
    });
  }

  if (cartBtn) {
    cartBtn.addEventListener('click', addAllToCart);
  }

  if (shareBtn) {
    shareBtn.disabled = false;
    shareBtn.addEventListener('click', handleShareClick);
  }

  window.addEventListener('pvb:saved', renderItems);
  window.addEventListener('pvb:removed', renderItems);
  window.addEventListener('pvb:variant-changed', renderItems);

  // ─── Public API ───────────────────────────────────────────────────────────
  window.__pvbPanel = {
    open: openDrawer,
    close: closeDrawer
  };
})();
