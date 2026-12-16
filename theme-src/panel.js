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

  function showSkeletons(count) {
    if (!itemsList) return;
    itemsList.innerHTML = '';
    for (var i = 0; i < Math.min(count, SKELETON_MAX); i++) {
      var sk = document.createElement('li');
      sk.className = 'pvb-item pvb-sk';
      sk.setAttribute('aria-hidden', 'true');
      sk.innerHTML =
        '<div class="pvb-item-image-wrap"><div class="pvb-sk-img"></div></div>' +
        '<div class="pvb-item-details">' +
          '<div class="pvb-sk-line"></div>' +
          '<div class="pvb-sk-line pvb-sk-short"></div>' +
        '</div>';
      itemsList.appendChild(sk);
    }
  }

  // Footer buttons stay visible but disabled while product data loads (no layout jump)
  function setBusy(busy) {
    if (cartBtn) cartBtn.disabled = busy;
    if (shareBtn && !shareLoading) shareBtn.disabled = busy;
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
  var cards = {}, cardsTs = Date.now();
  try {
    var stored = JSON.parse(sessionStorage.getItem(CARDS_KEY) || '{}');
    if (stored.ts && Date.now() - stored.ts < CARDS_TTL) { cards = stored.cards || {}; cardsTs = stored.ts; }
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
  // Small link to the Saved for You list; hidden when it is empty
  var savedLink = null;
  function updateSavedLink(n) {
    if (!savedLink && n) {
      savedLink = document.createElement('a');
      savedLink.className = 'pvb-drawer-saved';
      savedLink.href = pvb.wishlistUrl('saved-for-you');
      if (itemsList && itemsList.parentNode) itemsList.parentNode.insertBefore(savedLink, itemsList);
    }
    if (savedLink) {
      savedLink.hidden = !n;
      savedLink.textContent = 'Saved for You (' + n + ')';
    }
  }

  function renderItems() {
    var items = pvb.getShownItems();
    var count = items.length;
    var nSaved = pvb.getItems().length - count;
    updateSavedLink(nSaved);

    if (pillBadge) pillBadge.textContent = count;
    pill.hidden = count === 0 && nSaved === 0;
    pill.setAttribute('aria-expanded', overlay.dataset.open === 'true' ? 'true' : 'false');

    if (emptyState) emptyState.dataset.visible = count === 0 ? 'true' : 'false';
    if (footer) footer.hidden = count === 0;
    if (cartBtn) cartBtn.hidden = count === 0;
    if (shareBtn) shareBtn.hidden = count === 0;
    if (cartError) cartError.dataset.visible = 'false';

    if (count === 0) {
      ++renderGeneration;
      setBusy(false);
      if (itemsList) itemsList.innerHTML = '';
      currentPrices = {};
      updateSubline();
      return;
    }

    var thisRender = ++renderGeneration;

    // Card data (title, variant, image, shopper price) comes from one server request,
    // kept for the session; cached pieces paint at once with no skeleton.
    var need = items.filter(function (i) { return !cards[i.variantId]; });
    if (need.length) {
      showSkeletons(count);
      updateSubline(true);
      setBusy(true);
    }

    loadCards(need).then(function (ok) {
      if (thisRender !== renderGeneration) return;
      if (!ok) {
        if (itemsList) {
          itemsList.innerHTML = '<li class="pvb-item pvb-item-gone pvb-item-err"><div class="pvb-item-details"><p class="pvb-item-title">Could not load your pieces</p></div>' +
            '<button type="button" class="pvb-item-heart pvb-item-remove pvb-item-retry">Try Again</button></li>';
        }
        setBusy(false);
        return;
      }
      // Newest first: the list keeps oldest first
      var results = items.slice().reverse().map(function (item) { return { item: item, product: cards[item.variantId] }; });

      var fragment = document.createDocumentFragment();
      currentPrices = {};

      results.forEach(function (result) {
        var item = result.item;
        var product = result.product;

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
        currentPrices[item.variantId] = variant.price;
        var imgUrl = product.i;
        product = { title: product.t };

        var li = document.createElement('li');
        li.className = 'pvb-item';
        li.dataset.variantId = item.variantId;
        var root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
        var href = item.handle ? pvb.escapeHtml(root + 'products/' + encodeURIComponent(item.handle) + '?variant=' + encodeURIComponent(item.variantId)) : '';

        li.innerHTML =
          '<div class="pvb-item-image-wrap is-ld">' +
            (href ? '<a class="pvb-item-link" href="' + href + '" tabindex="-1" aria-hidden="true">' : '') +
            // Sized for a ~200px tile (not the original file); the first four load at once
            '<img class="pvb-item-image" src="' + pvb.escapeHtml(pvb.sized(pvb.safeImageUrl(imgUrl), 400)) + '" srcset="' + pvb.escapeHtml(pvb.imgSet(pvb.safeImageUrl(imgUrl), [200, 400, 600])) + '" sizes="(min-width:750px) 200px, 45vw" alt=""' + (fragment.children.length < 4 ? '' : ' loading="lazy"') + '>' +
            (href ? '</a>' : '') +
            '<button type="button" class="pvb-item-heart" data-variant-id="' + pvb.escapeHtml(item.variantId) + '" data-title="' + pvb.escapeHtml(product.title) + '" title="Remove" aria-label="Remove ' + pvb.escapeHtml(product.title) + '">' +
              '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>' +
            '</button>' +
          '</div>' +
          '<div class="pvb-item-details">' +
            '<p class="pvb-item-title">' + (href ? '<a href="' + href + '">' : '') + pvb.escapeHtml(product.title) + (href ? '</a>' : '') + '</p>' +
            (variant.title && variant.title !== 'Default Title'
              ? '<p class="pvb-item-variant">' + pvb.escapeHtml(variant.title) + '</p>'
              : '') +
            '<p class="pvb-item-price">' + pvb.formatMoney(variant.price, moneyFormat) + '</p>' +
          '</div>';

        // The tile shimmers (same skeleton as the page) until its image has arrived
        var im = li.querySelector('img');
        var unshimmer = function () { im.parentNode.closest('.pvb-item-image-wrap').classList.remove('is-ld'); };
        if (im.complete) unshimmer(); else { im.addEventListener('load', unshimmer); im.addEventListener('error', unshimmer); }

        fragment.appendChild(li);
      });

      if (itemsList) {
        itemsList.innerHTML = '';
        itemsList.appendChild(fragment);
      }

      updateSubline();
      setBusy(false);
    }).catch(function () { setBusy(false); });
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
