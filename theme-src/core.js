/**
 * PVB Core: storage, events, helpers, max-items logic.
 * Shared state via window.__pvb. Storage modes: guest (localStorage) or
 * server (delegates to _server module for logged-in customers).
 */
(function () {
  'use strict';

  if (window.__pvb) return;

  var STORAGE_KEY = 'pvb:board:v1';
  var MODE_KEY = 'pvb:mode';
  var SHARES_KEY = 'pvb:shares:v1';
  var MY_BOARDS_CACHE_KEY = 'pvb:my-boards:v1';
  var SESSION_SHARES_KEY = 'pvb:session-shares';
  var board = { items: [] };
  var maxItems = 200;
  var inMemoryOnly = false;
  var productCache = {};
  var productFetchPromises = {};
  var storageMode = 'guest';
  var serverConfig = null;

  var configParseErrorLogged = false;

  function safeJsonParse(el) {
    if (!el) return null;
    try {
      return JSON.parse(el.textContent);
    } catch (e) {
      if (!configParseErrorLogged) {
        configParseErrorLogged = true;
        dispatchEvent('pvb:error', { code: 'CONFIG_PARSE' });
      }
      return null;
    }
  }

  function readConfig() {
    var el = document.getElementById('pvb-wishlist-data') || document.getElementById('pvb-wishlist-data-fallback');
    return safeJsonParse(el);
  }

  function readItems() {
    var el = document.getElementById('pvb-wishlist-items');
    var items = safeJsonParse(el);
    return Array.isArray(items) ? items : [];
  }

  function loadBoard() {
    if (inMemoryOnly) return;
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var p = JSON.parse(raw);
        if (p && Array.isArray(p.items)) { board = p; }
        else { board = { items: [] }; saveBoard(); }
      }
    } catch (e) {
      try { localStorage.removeItem(STORAGE_KEY); } catch (_) { /* ignore */ }
      board = { items: [] }; inMemoryOnly = true;
    }
  }

  function saveBoard() {
    if (inMemoryOnly) return;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(board)); } catch (e) { inMemoryOnly = true; }
  }

  function clearGuestStorage() {
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignore */ }
    board = { items: [] };
  }

  function setMaxItems(n) { if (typeof n === 'number' && n > 0) maxItems = n; }
  function getMaxItems() { return maxItems; }

  // Products that can not be saved (exclude tag, gift cards): handles from the app, cached 5 minutes per tab.
  // Saved pieces of these are hidden, not deleted. exReady resolves when the list is known.
  var ex = {};
  var EX_KEY = 'pvb:ex:v1';
  function setEx(h) {
    ex = {};
    h.forEach(function (x) { ex[String(x).toLowerCase()] = 1; });
  }
  var exReady = (function () {
    try {
      var c = JSON.parse(sessionStorage.getItem(EX_KEY) || 'null');
      if (c && Date.now() - c.ts < 300000) { setEx(c.h); return Promise.resolve(); }
    } catch (e) { /* fetch below */ }
    var root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
    // Hearts never wait more than 2 seconds for this list
    var slow = new Promise(function (r) { setTimeout(r, 2000); });
    var get = fetch(root + 'apps/board/api/excluded', { headers: { Accept: 'application/json' } })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d || !d.ok) return;
        setEx(d.h);
        try { sessionStorage.setItem(EX_KEY, JSON.stringify({ ts: Date.now(), h: d.h })); } catch (e) { /* ignore */ }
        // Pieces saved earlier may now be hidden: tell the counters
        if (d.h.length && window.__pvb) window.__pvb.dispatchEvent('pvb:removed', { variantId: '', count: getCount() });
      }).catch(function () { /* nothing excluded until the next try */ });
    return Promise.race([get, slow]);
  })();
  function isExcluded(h) { return !!h && !!ex[String(h).toLowerCase()]; }
  function visible(i) { return !isExcluded(i.handle); }

  function getItems() {
    if (storageMode === 'server' && window.__pvb._server) {
      return window.__pvb._server.getItems();
    }
    return board.items.filter(visible);
  }

  function getCount() {
    if (storageMode === 'server' && window.__pvb._server) {
      return window.__pvb._server.getCount();
    }
    return board.items.filter(visible).length;
  }

  function hasItem(variantId) {
    var nid = toNumericId(variantId);
    if (storageMode === 'server' && window.__pvb._server) {
      return window.__pvb._server.hasItem(nid);
    }
    return board.items.some(function (i) { return toNumericId(i.variantId) === nid; });
  }

  // True when the piece sits only in Saved for You (Smart Save)
  function isSavedForYou(vid) {
    var nid = toNumericId(vid);
    if (storageMode === 'server' && window.__pvb._server) return window.__pvb._server.isSaved(nid);
    return board.items.some(function (i) { return toNumericId(i.variantId) === nid && i.saveType === 'smart'; });
  }

  function hasProduct(productId) {
    var npid = toNumericId(productId);
    if (storageMode === 'server' && window.__pvb._server) {
      return window.__pvb._server.hasProduct(npid);
    }
    return board.items.some(function (i) { return toNumericId(i.productId) === npid; });
  }

  function hasHandle(handle) {
    if (!handle) return false;
    var h = String(handle).toLowerCase();
    if (storageMode === 'server' && window.__pvb._server) {
      return window.__pvb._server.hasHandle(h);
    }
    return board.items.some(function (i) { return (i.handle || '').toLowerCase() === h; });
  }

  function addItem(item) {
    if (!item || !item.variantId) return { ok: false, reason: 'invalid' };
    var nid = toNumericId(item.variantId);
    if (hasItem(nid)) return { ok: false, reason: 'duplicate' };
    if (getCount() >= maxItems) return { ok: false, reason: 'full' };

    if (storageMode === 'server' && window.__pvb._server) {
      return window.__pvb._server.addItem(item, maxItems);
    }

    var rec = {
      variantId: String(item.variantId), productId: String(item.productId || ''),
      handle: String(item.handle || ''), addedAt: Date.now()
    };
    // Smart Save mark; sent with the guest merge on login
    if (item.saveType === 'smart') rec.saveType = 'smart';
    board.items.push(rec);
    saveBoard();
    dispatchEvent('pvb:saved', { variantId: nid, count: getCount() });
    if (item.saveType !== 'smart') publishEvent('button_save', { variantId: nid, productId: item.productId });
    return { ok: true };
  }

  function removeItem(variantId, productId) {
    var nid = toNumericId(variantId);
    if (!hasItem(nid)) return { ok: false, reason: 'not_found' };

    if (storageMode === 'server' && window.__pvb._server) {
      return window.__pvb._server.removeItem(variantId, productId);
    }

    var idx = board.items.findIndex(function (i) { return toNumericId(i.variantId) === nid; });
    if (idx === -1) return { ok: false, reason: 'not_found' };
    var rem = board.items[idx];
    board.items.splice(idx, 1);
    saveBoard();
    dispatchEvent('pvb:removed', { variantId: nid, count: getCount() });
    if (rem.saveType !== 'smart') publishEvent('button_unsave', { variantId: nid, productId: rem.productId });
    return { ok: true };
  }

  function dispatchEvent(name, detail) {
    window.dispatchEvent(new CustomEvent(name, { detail: detail }));
  }

  function getShopifyRoot() {
    return (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
  }

  function fetchProduct(handle) {
    if (!handle) return Promise.resolve(null);
    if (productCache[handle]) return Promise.resolve(productCache[handle]);
    if (productFetchPromises[handle]) return productFetchPromises[handle];
    var sh = handle.toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (!sh) return Promise.resolve(null);
    var url = getShopifyRoot() + 'products/' + encodeURIComponent(sh) + '.js';
    var p = fetch(url).then(function (r) {
      if (!r.ok) throw new Error('not found');
      return r.json();
    }).then(function (d) {
      productCache[handle] = d;
      delete productFetchPromises[handle];
      return d;
    }).catch(function () {
      productCache[handle] = null;
      delete productFetchPromises[handle];
      return null;
    });
    productFetchPromises[handle] = p;
    return p;
  }

  function findVariant(product, variantId) {
    if (!product || !product.variants) return null;
    var nid = toNumericId(variantId);
    return product.variants.find(function (v) { return toNumericId(v.id) === nid; });
  }

  function toNumericId(id) {
    if (!id) return '';
    var s = String(id);
    var m = s.match(/(\d+)$/);
    return m ? m[1] : s;
  }

  function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // Shopify CDN width param, and a srcset from a list of widths
  function sized(u, w) { return u ? u + (u.indexOf('?') > -1 ? '&' : '?') + 'width=' + w : ''; }
  function imgSet(u, ws) { return ws.map(function (w) { return sized(u, w) + ' ' + w + 'w'; }).join(', '); }

  function safeImageUrl(url) {
    if (!url) return '';
    try {
      var p = new URL(url, window.location.origin);
      if (p.protocol !== 'https:') return '';
      var h = p.host, pt = p.pathname;
      var isCdn = h === 'cdn.shopify.com';
      var isSame = h === window.location.host;
      var vp = pt.indexOf('/cdn/') === 0 || pt.indexOf('/s/files/') === 0;
      if (isCdn || (isSame && vp)) return p.href;
      return '';
    } catch (e) { return ''; }
  }

  function formatMoney(cents, format) {
    var v = cents / 100, r = Math.round(v);
    function sep(n, s) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, s); }
    var i = Math.floor(v), d = v.toFixed(2).split('.')[1];
    var a = sep(i, ',') + '.' + d, an = sep(r, ',');
    var ac = sep(i, '.') + ',' + d, anc = sep(r, '.');
    var as = sep(i, ' ') + ',' + d, aps = sep(i, ' ') + '.' + d;
    var aa = sep(i, "'") + '.' + d, ans = sep(r, ' ');
    return (format || '{{amount}}')
      .replace(/\{\{\s*amount_no_decimals_with_comma_separator\s*\}\}/g, anc)
      .replace(/\{\{\s*amount_no_decimals_with_space_separator\s*\}\}/g, ans)
      .replace(/\{\{\s*amount_with_comma_separator\s*\}\}/g, ac)
      .replace(/\{\{\s*amount_with_space_separator\s*\}\}/g, as)
      .replace(/\{\{\s*amount_with_period_and_space_separator\s*\}\}/g, aps)
      .replace(/\{\{\s*amount_with_apostrophe_separator\s*\}\}/g, aa)
      .replace(/\{\{\s*amount_no_decimals\s*\}\}/g, an)
      .replace(/\{\{\s*amount\s*\}\}/g, a);
  }

  var scrollLockCount = 0, scrollLockY = 0;

  function lockScroll() {
    if (scrollLockCount === 0) {
      scrollLockY = window.scrollY;
      document.body.style.overflow = 'hidden';
      document.body.style.position = 'fixed';
      document.body.style.top = '-' + scrollLockY + 'px';
      document.body.style.left = '0';
      document.body.style.right = '0';
    }
    scrollLockCount++;
  }

  function unlockScroll() {
    if (scrollLockCount > 0) {
      scrollLockCount--;
      if (scrollLockCount === 0) {
        document.body.style.overflow = '';
        document.body.style.position = '';
        document.body.style.top = '';
        document.body.style.left = '';
        document.body.style.right = '';
        window.scrollTo(0, scrollLockY);
      }
    }
  }

  function publishEvent(type, data) {
    if (window.Shopify && window.Shopify.analytics && window.Shopify.analytics.publish) {
      window.Shopify.analytics.publish('pvb_' + type, data || {});
    }
  }

  var assetLoads = {};
  var ASSET_RETRY_MS = 800;

  function injectAsset(key) {
    return new Promise(function (resolve, reject) {
      var el = document.getElementById('pvb-assets');
      var src = el && el.getAttribute('data-' + key);
      if (!src) return reject(new Error('no asset'));
      var s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = function () { reject(new Error('load')); };
      document.head.appendChild(s);
    });
  }

  // Lazy-load a bundle listed on #pvb-assets (data-picker, data-toast, data-lazy).
  // One retry: a fresh asset URL can fail right after a deploy.
  function loadAsset(key) {
    if (!assetLoads[key]) {
      assetLoads[key] = injectAsset(key).catch(function (e) {
        if (e.message === 'no asset') throw e;
        return new Promise(function (r) { setTimeout(r, ASSET_RETRY_MS); }).then(function () { return injectAsset(key); });
      }).catch(function (e) {
        delete assetLoads[key];
        throw e;
      });
    }
    return assetLoads[key];
  }

  function wishlistUrl(listId) {
    return getShopifyRoot() + 'apps/board/wishlist' + (listId ? '?list=' + encodeURIComponent(listId) : '');
  }

  // listId: undefined = no link, '' = all lists, id = that list
  // extra: optional { variant, action: { label, fn } }
  function toast(text, listId, extra) {
    extra = extra || {};
    loadAsset('toast').then(function () {
      window.__pvbToast.show(text, listId == null ? '' : wishlistUrl(listId), extra.action, extra.variant);
    }, function () { /* toast is optional */ });
  }

  // A failed save or remove: one simple message, no retry button
  window.addEventListener('pvb:error', function (e) {
    var c = e.detail && e.detail.error;
    if (e.detail && e.detail.action) toast('Could not save. ' + ({ RATE_LIMITED: 'Too many changes. Wait a moment.', network: 'No connection.' }[c] || 'Something went wrong.'), undefined, { variant: 'error' });
  });

  // After an add to cart: refresh the theme's header cart count
  function cartChanged() {
    return loadAsset('toast').then(function () { return window.__pvbToast.cart(); }, function () { /* optional */ });
  }

  function loginUrl() {
    return getShopifyRoot() + 'account/login?return_url=' + encodeURIComponent(location.pathname + location.search);
  }

  // Back or Forward restored this page from memory: reload so removed pieces never show again
  window.addEventListener('pageshow', function (e) { if (e.persisted) location.reload(); });

  // Start loading the picker, server lazy chunk and toast (heart hover/focus/tap)
  function warm() {
    var srv = storageMode === 'server' && window.__pvb._server;
    if (!srv) return Promise.reject(new Error('guest'));
    loadAsset('toast').catch(function () { /* optional */ });
    return Promise.all([loadAsset('picker'), srv.lazy()]);
  }

  // The default list is full: say so instead of opening the picker or saving
  function isFull() {
    if (getCount() < maxItems) return false;
    toast('This list is full (' + maxItems + ' pieces). Remove a piece to add another.', undefined, { variant: 'warn' });
    return true;
  }

  function openPicker(item, opts, origin) {
    if (opts && opts.preselectDefault && isFull()) return Promise.resolve();
    return warm().then(function () { window.__pvbPicker.open(item, opts || {}, origin); });
  }

  // One entry point for every heart (PDP pill, collection cards, wishlist page).
  // Logged in: empty or multi-list opens the picker; default-only removes.
  // Guest: one list, so toggle and toast.
  function tapHeart(item, origin) {
    var vid = toNumericId(item.variantId);
    var saved = hasItem(vid);
    var srv = storageMode === 'server' && window.__pvb._server;
    if (!saved && isFull()) return Promise.resolve({ ok: false, reason: 'full' });
    var auto = saved && isSavedForYou(vid);
    if (srv && (!saved || auto || srv.inOtherList(vid))) {
      return warm().then(function () {
        window.__pvbPicker.open(item, { preselectDefault: !saved }, origin);
      }, function () {
        return saved ? removeItem(vid, item.productId) : addItem(item);
      });
    }
    if (auto) {
      // Guest: a hand tap keeps the piece as a normal save
      board.items.forEach(function (i) { if (toNumericId(i.variantId) === vid) delete i.saveType; });
      saveBoard();
      dispatchEvent('pvb:saved', { variantId: vid, count: getCount() });
      toast('Saved to My Wishlist', 'default');
      return Promise.resolve({ ok: true });
    }
    var r = saved ? removeItem(vid, item.productId) : addItem(item);
    if (r.ok && saved) {
      // Undo puts the same piece back in the default list
      toast('Removed from My Wishlist', undefined, { variant: 'removed', action: { label: 'Undo', fn: function () {
        var u = addItem({ variantId: item.variantId, productId: item.productId, handle: item.handle });
        if (u && u.reason === 'full') isFull();
        else if (!u || !u.ok) toast('Something went wrong. Try again.', undefined, { variant: 'error' });
        else window.__pvbToast.hide();
      } } });
    } else if (r.ok) {
      // Guest: one list; offer a login for more
      toast('Added to 1 list', 'default', { action: { label: 'Log In to Make Lists', fn: function () { location.href = loginUrl(); } } });
    }
    return Promise.resolve(r);
  }

  // One path for a variant change (card or piece view): every surface follows the new id.
  // keep: another list still holds the old one. Returns an undo for a failed save.
  function swapVariant(o, n, merged, keep) {
    o = toNumericId(o);
    n = toNumericId(n);
    var srv = storageMode === 'server' && window.__pvb._server;
    var snap = JSON.stringify(board.items);
    var undo = srv ? srv.swap(o, n, merged, keep) : function () { board.items = JSON.parse(snap); saveBoard(); };
    if (!srv) {
      board.items = board.items.filter(function (i) { return !(merged && toNumericId(i.variantId) === o); });
      board.items.forEach(function (i) { if (toNumericId(i.variantId) === o) i.variantId = n; });
      saveBoard();
    }
    function tell(a, b) { dispatchEvent('pvb:variant-changed', { oldVariantId: a, newVariantId: b, merged: !!merged, count: getCount() }); }
    tell(o, n);
    return function () { undo(); tell(n, o); };
  }

  // Extract results path for share tracking
  function getResultsPath(url) {
    if (!url) return '';
    var m = url.match(/\/results\/[a-z0-9]{32}\/[a-z0-9]{32}/);
    return m ? m[0] : '';
  }

  // Track shares made in this browser session (for claim safety)
  function trackSessionShare(resultsUrl) {
    var path = getResultsPath(resultsUrl);
    if (!path) return;
    try {
      var raw = sessionStorage.getItem(SESSION_SHARES_KEY);
      var paths = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(paths)) paths = [];
      if (paths.indexOf(path) === -1) {
        paths.push(path);
        sessionStorage.setItem(SESSION_SHARES_KEY, JSON.stringify(paths));
      }
    } catch (e) { /* ignore */ }
  }

  // Check config and determine mode
  var cfg = readConfig();
  if (cfg && cfg.loggedIn) {
    storageMode = 'server';
    // Read items from separate element
    var items = readItems();
    serverConfig = { loggedIn: true, items: items, maxItems: cfg.maxItems };
    if (typeof cfg.maxItems === 'number' && cfg.maxItems > 0) maxItems = cfg.maxItems;
  } else {
    loadBoard();
    // Drop share history older than 30 days
    try {
      var sh = JSON.parse(localStorage.getItem(SHARES_KEY) || '[]');
      var keep = sh.filter(function (e) { return e && e.sharedAt > Date.now() - 2592e6; });
      if (keep.length !== sh.length) keep.length ? localStorage.setItem(SHARES_KEY, JSON.stringify(keep)) : localStorage.removeItem(SHARES_KEY);
    } catch (e) { /* ignore */ }
    // Track shares made in this session for claim safety
    window.addEventListener('pvb:shared', function (e) {
      if (e.detail && e.detail.resultsUrl) {
        trackSessionShare(e.detail.resultsUrl);
      }
    });
    // Logout cleanup: if previous mode was server, clear share history
    try {
      if (localStorage.getItem(MODE_KEY) === 'server') {
        localStorage.removeItem(SHARES_KEY);
        localStorage.removeItem(MODE_KEY);
        sessionStorage.removeItem(MY_BOARDS_CACHE_KEY);
      }
    } catch (e) { /* ignore */ }
  }

  window.__pvb = {
    isExcluded: isExcluded, exReady: exReady, setMaxItems: setMaxItems, getMaxItems: getMaxItems, getItems: getItems, getCount: getCount,
    hasItem: hasItem, hasProduct: hasProduct, hasHandle: hasHandle, addItem: addItem, removeItem: removeItem,
    dispatchEvent: dispatchEvent, publishEvent: publishEvent, fetchProduct: fetchProduct,
    findVariant: findVariant, toNumericId: toNumericId, escapeHtml: escapeHtml,
    safeImageUrl: safeImageUrl, sized: sized, imgSet: imgSet, formatMoney: formatMoney, lockScroll: lockScroll, unlockScroll: unlockScroll,
    tapHeart: tapHeart, toast: toast, loadAsset: loadAsset, openPicker: openPicker, wishlistUrl: wishlistUrl, warm: warm, cartChanged: cartChanged,
    isSavedForYou: isSavedForYou,
    // Pieces in the main lists (Saved for You pieces are shown apart)
    getShownItems: function () { return getItems().filter(function (i) { return !(i.smart || i.saveType === 'smart'); }); },
    isLoggedIn: function () { return storageMode === 'server'; },
    swapVariant: swapVariant,
    // For server module init
    _storageKey: STORAGE_KEY,
    _clearGuestStorage: clearGuestStorage,
    _serverConfig: serverConfig
  };
  window.PVBBoard = window.__pvb;

  // Ready signal: guest right away, server after _server registers
  if (storageMode === 'guest') {
    dispatchEvent('pvb:ready');
  } else {
    // Server mode: wait for server module to load and init
    window.addEventListener('pvb:server-loaded', function onServerLoaded() {
      window.removeEventListener('pvb:server-loaded', onServerLoaded);
      if (window.__pvb._server && window.__pvb._serverConfig) {
        window.__pvb._server.init(
          window.__pvb._serverConfig,
          window.__pvb._storageKey,
          window.__pvb._clearGuestStorage
        );
      }
      dispatchEvent('pvb:ready');
    });
  }
})();
