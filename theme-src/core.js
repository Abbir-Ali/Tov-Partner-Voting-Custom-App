/**
 * PVB Core: storage, events, helpers, max-items logic.
 * Shared state via window.__pvb. Storage modes: guest (localStorage) or
 * server (customer metafield via proxy API + sessionStorage overlay).
 */
(function () {
  'use strict';

  if (window.__pvb) return;

  var STORAGE_KEY = 'pvb:board:v1';
  var OVERLAY_KEY = 'pvb:overlay:v1';
  var OVERLAY_TTL_MS = 10 * 60 * 1000; // 10 minutes
  var board = { items: [] };
  var maxItems = 200;
  var inMemoryOnly = false;
  var productCache = {};
  var productFetchPromises = {};
  var storageMode = 'guest';
  // serverItems: array of {v, p, h} objects (variantId, productId, handle)
  var serverItems = [];
  // overlay: {adds: [{v, p, h, ts, c}], removes: [{v, ts, c}]}
  // c = confirmed by server (true once POST/DELETE succeeds)
  var overlay = { adds: [], removes: [] };
  // Per-variant toggle queues: variantId -> {wanted: bool|null, confirmed: bool, pending: Promise|null}
  var toggleQueues = new Map();

  function readConfig() {
    var el = document.getElementById('pvb-wishlist-data') || document.getElementById('pvb-wishlist-data-fallback');
    if (!el) return null;
    try { return JSON.parse(el.textContent); } catch (e) { return null; }
  }

  function initStorageMode() {
    var cfg = readConfig();
    if (cfg && cfg.loggedIn) {
      storageMode = 'server';
      // Parse items from Liquid: [{v, p, h}]
      serverItems = [];
      if (Array.isArray(cfg.items)) {
        for (var i = 0; i < cfg.items.length; i++) {
          var it = cfg.items[i];
          if (it && it.v) {
            serverItems.push({ v: String(it.v), p: String(it.p || ''), h: String(it.h || '') });
          }
        }
      }
      if (typeof cfg.maxItems === 'number' && cfg.maxItems > 0) maxItems = cfg.maxItems;
      loadOverlay();
      pruneOverlay();
      checkGuestMerge();
    }
  }

  function loadOverlay() {
    try {
      var raw = sessionStorage.getItem(OVERLAY_KEY);
      if (raw) {
        var p = JSON.parse(raw);
        if (p && Array.isArray(p.adds) && Array.isArray(p.removes)) overlay = p;
      }
    } catch (e) { overlay = { adds: [], removes: [] }; }
  }

  function saveOverlay() {
    try { sessionStorage.setItem(OVERLAY_KEY, JSON.stringify(overlay)); } catch (e) { /* ignore */ }
  }

  function clearOverlay() {
    overlay = { adds: [], removes: [] };
    try { sessionStorage.removeItem(OVERLAY_KEY); } catch (e) { /* ignore */ }
  }

  // Prune overlay: drop expired or confirmed entries that match Liquid state
  function pruneOverlay() {
    var now = Date.now();
    var serverVids = {};
    for (var i = 0; i < serverItems.length; i++) serverVids[serverItems[i].v] = true;
    overlay.adds = overlay.adds.filter(function (a) {
      return now - (a.ts || 0) <= OVERLAY_TTL_MS && !(a.c && serverVids[a.v]);
    });
    overlay.removes = overlay.removes.filter(function (r) {
      return now - (r.ts || 0) <= OVERLAY_TTL_MS && !(r.c && !serverVids[r.v]);
    });
    saveOverlay();
  }

  function retryUnconfirmed() {
    var now = Date.now();
    overlay.adds.forEach(function (a) {
      if (!a.c && now - (a.ts || 0) < OVERLAY_TTL_MS) {
        var q = initQueue(a.v);
        q.wanted = true;
        processQueue(a.v, { variantId: a.v, productId: a.p, handle: a.h });
      }
    });
    overlay.removes.forEach(function (r) {
      if (!r.c && now - (r.ts || 0) < OVERLAY_TTL_MS) {
        var q = initQueue(r.v);
        q.wanted = false;
        processQueue(r.v, { variantId: r.v, productId: '', handle: '' });
      }
    });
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

  // Build effective item list: server items + overlay adds - overlay removes
  function getEffectiveItems() {
    var result = [];
    var removedVids = {};
    for (var i = 0; i < overlay.removes.length; i++) removedVids[overlay.removes[i].v] = true;

    // Add server items not in removes
    for (var j = 0; j < serverItems.length; j++) {
      var si = serverItems[j];
      if (!removedVids[si.v]) result.push({ variantId: si.v, productId: si.p, handle: si.h });
    }

    // Add overlay adds (not already present)
    var existingVids = {};
    for (var k = 0; k < result.length; k++) existingVids[result[k].variantId] = true;
    for (var m = 0; m < overlay.adds.length; m++) {
      var oa = overlay.adds[m];
      if (!existingVids[oa.v]) {
        result.push({ variantId: oa.v, productId: oa.p, handle: oa.h });
        existingVids[oa.v] = true;
      }
    }
    return result;
  }

  function getItems() {
    if (storageMode === 'server') {
      return getEffectiveItems();
    }
    return board.items.slice();
  }

  function getCount() {
    if (storageMode === 'server') {
      return getEffectiveItems().length;
    }
    return board.items.length;
  }

  function hasItem(variantId) {
    var nid = toNumericId(variantId);
    if (storageMode === 'server') {
      // Check overlay first
      for (var i = 0; i < overlay.adds.length; i++) {
        if (overlay.adds[i].v === nid) return true;
      }
      for (var j = 0; j < overlay.removes.length; j++) {
        if (overlay.removes[j].v === nid) return false;
      }
      for (var k = 0; k < serverItems.length; k++) {
        if (serverItems[k].v === nid) return true;
      }
      return false;
    }
    return board.items.some(function (i) { return toNumericId(i.variantId) === nid; });
  }

  function hasProduct(productId) {
    var npid = toNumericId(productId);
    if (storageMode === 'server') {
      // Check effective items (Liquid + overlay)
      var items = getEffectiveItems();
      for (var i = 0; i < items.length; i++) {
        if (toNumericId(items[i].productId) === npid) return true;
      }
      return false;
    }
    return board.items.some(function (i) { return toNumericId(i.productId) === npid; });
  }

  function getProxyUrl(path) {
    var root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
    return root + 'apps/board/' + path;
  }

  // Server truth for a variant: in Liquid serverItems OR in a confirmed overlay entry
  function isServerConfirmed(vid) {
    for (var j = 0; j < overlay.removes.length; j++) {
      if (overlay.removes[j].v === vid && overlay.removes[j].c) return false;
    }
    for (var i = 0; i < overlay.adds.length; i++) {
      if (overlay.adds[i].v === vid && overlay.adds[i].c) return true;
    }
    for (var k = 0; k < serverItems.length; k++) {
      if (serverItems[k].v === vid) return true;
    }
    return false;
  }

  function initQueue(vid) {
    if (!toggleQueues.has(vid)) {
      toggleQueues.set(vid, { wanted: null, confirmed: isServerConfirmed(vid), pending: null });
    }
    return toggleQueues.get(vid);
  }

  function getQueue(vid) { return initQueue(vid); }

  // Check if vid is in Liquid serverItems
  function isInLiquid(vid) {
    for (var k = 0; k < serverItems.length; k++) {
      if (serverItems[k].v === vid) return true;
    }
    return false;
  }

  // Sync overlay to match confirmed state (called after success or failure)
  function syncOverlay(vid, confirmed, item) {
    // Remove all overlay entries for this vid
    overlay.adds = overlay.adds.filter(function (a) { return a.v !== vid; });
    overlay.removes = overlay.removes.filter(function (r) { return r.v !== vid; });
    // If confirmed differs from Liquid, add a c:true entry
    var inLiquid = isInLiquid(vid);
    if (confirmed && !inLiquid) {
      overlay.adds.push({ v: vid, p: toNumericId(item.productId), h: item.handle || '', ts: Date.now(), c: true });
    } else if (!confirmed && inLiquid) {
      overlay.removes.push({ v: vid, ts: Date.now(), c: true });
    }
    saveOverlay();
  }

  var rateLimitPause = {};

  function isPaused(vid, act) {
    if (rateLimitPause[vid] && Date.now() < rateLimitPause[vid]) {
      dispatchEvent('pvb:error', { action: act, variantId: vid, error: 'RATE_LIMITED' });
      return true;
    }
    return false;
  }

  function processQueue(vid, item) {
    var q = getQueue(vid);
    if (q.pending) return;
    if (q.wanted === null || q.wanted === q.confirmed) { q.wanted = null; return; }
    // Skip if rate-limited (safety net: sync overlay)
    if (rateLimitPause[vid] && Date.now() < rateLimitPause[vid]) {
      q.wanted = null; syncOverlay(vid, q.confirmed, item);
      dispatchEvent(q.confirmed ? 'pvb:saved' : 'pvb:removed', { variantId: vid, count: getCount() });
      return;
    }

    var add = q.wanted && !q.confirmed;
    q.pending = fetch(getProxyUrl('api/wishlist/item'), {
      method: add ? 'POST' : 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(add
        ? { variantId: vid, productId: toNumericId(item.productId), handle: item.handle || '', saveType: item.saveType || 'manual' }
        : { variantId: vid, productId: toNumericId(item.productId) })
    }).then(function (r) { return r.json(); }).then(function (d) {
      q.pending = null;
      if (d.ok) {
        q.confirmed = add;
        syncOverlay(vid, add, item);
        processQueue(vid, item);
      } else {
        // Failure: stop, don't retry
        q.wanted = null;
        syncOverlay(vid, q.confirmed, item);
        dispatchEvent('pvb:error', { action: add ? 'add' : 'remove', variantId: vid, error: d.code });
        dispatchEvent(q.confirmed ? 'pvb:saved' : 'pvb:removed', { variantId: vid, count: getCount() });
        // 429: pause this variant for 5s
        if (d.code === 'RATE_LIMITED') rateLimitPause[vid] = Date.now() + 5000;
      }
    }).catch(function () {
      q.pending = null;
      // Network failure: stop, don't retry
      q.wanted = null;
      syncOverlay(vid, q.confirmed, item);
      dispatchEvent('pvb:error', { action: add ? 'add' : 'remove', variantId: vid, error: 'network' });
      dispatchEvent(q.confirmed ? 'pvb:saved' : 'pvb:removed', { variantId: vid, count: getCount() });
    });
  }

  function addItem(item) {
    if (!item || !item.variantId) return { ok: false, reason: 'invalid' };
    var nid = toNumericId(item.variantId);
    if (hasItem(nid)) return { ok: false, reason: 'duplicate' };
    if (getCount() >= maxItems) return { ok: false, reason: 'full' };

    if (storageMode === 'server') {
      if (isPaused(nid, 'add')) return { ok: false, reason: 'rate_limited' };
      var q = getQueue(nid);

      // Optimistic: update overlay immediately (unconfirmed)
      var foundRemove = false;
      for (var ri = 0; ri < overlay.removes.length; ri++) {
        if (overlay.removes[ri].v === nid) { foundRemove = true; overlay.removes.splice(ri, 1); break; }
      }
      if (!foundRemove) {
        overlay.adds.push({ v: nid, p: toNumericId(item.productId), h: item.handle || '', ts: Date.now(), c: false });
      }
      saveOverlay();
      dispatchEvent('pvb:saved', { variantId: nid, count: getCount() });
      publishEvent('button_save', { variantId: nid, productId: item.productId });

      // Queue the request
      q.wanted = true;
      processQueue(nid, item);
      return { ok: true };
    }

    board.items.push({
      variantId: String(item.variantId), productId: String(item.productId || ''),
      handle: String(item.handle || ''), addedAt: Date.now()
    });
    saveBoard();
    dispatchEvent('pvb:saved', { variantId: nid, count: getCount() });
    publishEvent('button_save', { variantId: nid, productId: item.productId });
    return { ok: true };
  }

  function removeItem(variantId, productId) {
    var nid = toNumericId(variantId);
    if (!hasItem(nid)) return { ok: false, reason: 'not_found' };

    if (storageMode === 'server') {
      // Get productId from effective items if not provided
      var pid = productId;
      if (!pid) {
        var items = getEffectiveItems();
        for (var i = 0; i < items.length; i++) {
          if (items[i].variantId === nid) { pid = items[i].productId; break; }
        }
      }

      if (isPaused(nid, 'remove')) return { ok: false, reason: 'rate_limited' };
      var q = getQueue(nid);

      // Optimistic: update overlay immediately (unconfirmed)
      var foundAdd = false;
      for (var ai = 0; ai < overlay.adds.length; ai++) {
        if (overlay.adds[ai].v === nid) { foundAdd = true; overlay.adds.splice(ai, 1); break; }
      }
      if (!foundAdd) {
        overlay.removes.push({ v: nid, ts: Date.now(), c: false });
      }
      saveOverlay();
      dispatchEvent('pvb:removed', { variantId: nid, count: getCount() });
      publishEvent('button_unsave', { variantId: nid, productId: pid });

      // Queue the request
      q.wanted = false;
      processQueue(nid, { variantId: nid, productId: pid, handle: '' });
      return { ok: true };
    }

    var idx = board.items.findIndex(function (i) { return toNumericId(i.variantId) === nid; });
    if (idx === -1) return { ok: false, reason: 'not_found' };
    var rem = board.items[idx];
    board.items.splice(idx, 1);
    saveBoard();
    dispatchEvent('pvb:removed', { variantId: nid, count: getCount() });
    publishEvent('button_unsave', { variantId: nid, productId: rem.productId });
    return { ok: true };
  }

  function checkGuestMerge() {
    if (storageMode !== 'server') return;
    var gi = [];
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var p = JSON.parse(raw);
        if (p && Array.isArray(p.items) && p.items.length > 0) gi = p.items;
      }
    } catch (e) { return; }
    if (gi.length === 0) return;

    fetch(getProxyUrl('api/wishlist/merge'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: gi })
    }).then(function (r) { return r.json(); }).then(function (d) {
      if (d.ok) {
        clearGuestStorage(); clearOverlay();
        // Add merged items to serverItems
        gi.forEach(function (i) {
          var vid = toNumericId(i.variantId);
          var found = false;
          for (var k = 0; k < serverItems.length; k++) {
            if (serverItems[k].v === vid) { found = true; break; }
          }
          if (!found) {
            serverItems.push({ v: vid, p: toNumericId(i.productId), h: i.handle || '' });
          }
        });
        dispatchEvent('pvb:merged', d.data);
        publishEvent('wishlist_guest_merged', d.data);
      }
    }).catch(function () {});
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

  initStorageMode();
  if (storageMode === 'guest') loadBoard();
  if (storageMode === 'server') retryUnconfirmed();

  function publishEvent(type, data) {
    if (window.Shopify && window.Shopify.analytics && window.Shopify.analytics.publish) {
      window.Shopify.analytics.publish('pvb_' + type, data || {});
    }
  }

  window.__pvb = {
    setMaxItems: setMaxItems, getMaxItems: getMaxItems, getItems: getItems, getCount: getCount,
    hasItem: hasItem, hasProduct: hasProduct, addItem: addItem, removeItem: removeItem,
    dispatchEvent: dispatchEvent, publishEvent: publishEvent, fetchProduct: fetchProduct,
    findVariant: findVariant, toNumericId: toNumericId, escapeHtml: escapeHtml,
    safeImageUrl: safeImageUrl, formatMoney: formatMoney, lockScroll: lockScroll, unlockScroll: unlockScroll
  };
  window.PVBBoard = window.__pvb;

  // Signal that core is ready (button.js and pill.js wait for this)
  window.dispatchEvent(new CustomEvent('pvb:ready'));
})();
