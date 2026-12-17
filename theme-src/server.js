/**
 * PVB Server Mode: overlay, queue, merge for logged-in customers.
 * Registers as window.__pvb._server; core delegates to it.
 */
(function () {
  'use strict';

  var pvb = window.__pvb;
  if (!pvb || pvb._server) return;

  var OVERLAY_KEY = 'pvb:overlay:v1';
  var OVERLAY_TTL_MS = 10 * 60 * 1000;
  // Confirmed entries only bridge the lag of the page data; then the server wins (counts stay true)
  var CONFIRMED_TTL_MS = 2 * 60 * 1000;
  // A confirmed entry older than this page's server read is judged by that read
  var READ_GRACE_MS = 5000;
  // When the server rendered this page (Liquid); navigation start if missing
  var READ_TS = (window.performance && performance.timeOrigin) || Date.now();
  try {
    var rd = JSON.parse((document.getElementById('pvb-wishlist-data') || document.getElementById('pvb-wishlist-data-fallback')).textContent).readTs;
    if (rd > 0) READ_TS = rd * 1000;
  } catch (e) { /* keep navigation start */ }

  // Server items from Liquid (passed in by init)
  // Each item: {v, p, h, d, o, s}: d=1 in default list, o=1 also in another list, s=1 only in Saved for You
  var serverItems = [];
  // Overlay: {adds: [{v, p, h, ts, c}], removes: [{v, ts, c}]}
  var overlay = { adds: [], removes: [] };
  // Per-variant queues: vid -> {wanted, confirmed, pending}
  var toggleQueues = new Map();
  // 429 pause: vid -> resume timestamp
  var rateLimitPause = {};
  // Track items we've already warned about (IN_OTHER_LIST)
  var warnedOtherList = {};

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

  function pruneOverlay() {
    var now = Date.now();
    var serverVids = {};
    for (var i = 0; i < serverItems.length; i++) serverVids[serverItems[i].v] = true;
    overlay.adds = overlay.adds.filter(function (a) {
      var stale = a.c && !serverVids[a.v] && (a.ts || 0) < READ_TS - READ_GRACE_MS;
      return now - (a.ts || 0) <= (a.c ? CONFIRMED_TTL_MS : OVERLAY_TTL_MS) && !(a.c && serverVids[a.v]) && !stale;
    });
    overlay.removes = overlay.removes.filter(function (r) {
      var back = r.c && serverVids[r.v] && (r.ts || 0) < READ_TS - READ_GRACE_MS;
      return now - (r.ts || 0) <= (r.c ? CONFIRMED_TTL_MS : OVERLAY_TTL_MS) && !(r.c && !serverVids[r.v]) && !back;
    });
    saveOverlay();
  }

  function isInLiquid(vid) {
    for (var k = 0; k < serverItems.length; k++) {
      if (serverItems[k].v === vid) return true;
    }
    return false;
  }

  function isInDefaultList(vid) {
    for (var k = 0; k < serverItems.length; k++) {
      if (serverItems[k].v === vid) return serverItems[k].d === 1;
    }
    return false;
  }

  // True when the piece sits only in Saved for You (page data or this session's auto-save)
  function isSmartOnly(vid) {
    for (var j = 0; j < overlay.adds.length; j++) if (overlay.adds[j].v === vid) return overlay.adds[j].s === 1;
    for (var k = 0; k < serverItems.length; k++) if (serverItems[k].v === vid) return serverItems[k].s === 1;
    return false;
  }

  function isServerConfirmed(vid) {
    for (var j = 0; j < overlay.removes.length; j++) {
      if (overlay.removes[j].v === vid && overlay.removes[j].c) return false;
    }
    for (var i = 0; i < overlay.adds.length; i++) {
      if (overlay.adds[i].v === vid && overlay.adds[i].c) return true;
    }
    return isInLiquid(vid);
  }

  function initQueue(vid) {
    if (!toggleQueues.has(vid)) {
      toggleQueues.set(vid, { wanted: null, confirmed: isServerConfirmed(vid), pending: null });
    }
    return toggleQueues.get(vid);
  }

  function syncOverlay(vid, confirmed, item) {
    overlay.adds = overlay.adds.filter(function (a) { return a.v !== vid; });
    overlay.removes = overlay.removes.filter(function (r) { return r.v !== vid; });
    var inLiquid = isInLiquid(vid);
    if (confirmed && !inLiquid) {
      overlay.adds.push({ v: vid, p: pvb.toNumericId(item.productId), h: item.handle || '', ts: Date.now(), c: true, s: item.saveType === 'smart' ? 1 : 0 });
    } else if (!confirmed && inLiquid) {
      overlay.removes.push({ v: vid, ts: Date.now(), c: true });
    }
    saveOverlay();
  }

  function isPaused(vid, act) {
    if (rateLimitPause[vid] && Date.now() < rateLimitPause[vid]) {
      pvb.dispatchEvent('pvb:error', { action: act, variantId: vid, error: 'RATE_LIMITED' });
      return true;
    }
    return false;
  }

  function getProxyUrl(path) {
    var root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
    return root + 'apps/board/' + path;
  }

  function processQueue(vid, item) {
    var q = initQueue(vid);
    if (q.pending) return;
    if (q.wanted === null || q.wanted === q.confirmed) { q.wanted = null; return; }
    if (rateLimitPause[vid] && Date.now() < rateLimitPause[vid]) {
      q.wanted = null; syncOverlay(vid, q.confirmed, item);
      pvb.dispatchEvent(q.confirmed ? 'pvb:saved' : 'pvb:removed', { variantId: vid, count: getCount() });
      return;
    }

    var add = q.wanted && !q.confirmed;
    q.pending = fetch(getProxyUrl('api/wishlist/item'), {
      method: add ? 'POST' : 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(add
        ? { variantId: vid, productId: pvb.toNumericId(item.productId), handle: item.handle || '', saveType: item.saveType || 'manual' }
        : { variantId: vid, productId: pvb.toNumericId(item.productId), listId: item.listId || (q.sm ? 'saved-for-you' : undefined) })
    }).then(function (r) { return r.json(); }).then(function (d) {
      q.pending = null;
      if (d.ok) {
        // For DELETE: if removed:false but item is still in another list, keep it filled
        if (!add && d.data && d.data.removed === false && isInLiquid(vid)) {
          // Item wasn't in default list but is in another list - keep heart filled
          q.wanted = null;
          q.confirmed = true;
          // Remove any pending remove from overlay
          overlay.removes = overlay.removes.filter(function (r) { return r.v !== vid; });
          saveOverlay();
          pvb.dispatchEvent('pvb:saved', { variantId: vid, count: getCount() });
          return;
        }
        q.confirmed = add;
        syncOverlay(vid, add, item);
        processQueue(vid, q.item || item);
      } else {
        q.wanted = null;
        syncOverlay(vid, q.confirmed, item);
        pvb.dispatchEvent('pvb:error', { action: add ? 'add' : 'remove', variantId: vid, error: d.code });
        pvb.dispatchEvent(q.confirmed ? 'pvb:saved' : 'pvb:removed', { variantId: vid, count: getCount() });
        if (d.code === 'RATE_LIMITED') rateLimitPause[vid] = Date.now() + 5000;
      }
    }).catch(function () {
      q.pending = null;
      q.wanted = null;
      syncOverlay(vid, q.confirmed, item);
      pvb.dispatchEvent('pvb:error', { action: add ? 'add' : 'remove', variantId: vid, error: 'network' });
      pvb.dispatchEvent(q.confirmed ? 'pvb:saved' : 'pvb:removed', { variantId: vid, count: getCount() });
    });
  }

  function retryUnconfirmed() {
    var now = Date.now();
    overlay.adds.forEach(function (a) {
      if (!a.c && now - (a.ts || 0) < OVERLAY_TTL_MS) {
        var q = initQueue(a.v);
        q.wanted = true;
        processQueue(a.v, { variantId: a.v, productId: a.p, handle: a.h, saveType: a.s ? 'smart' : undefined });
      }
    });
    overlay.removes.forEach(function (r) {
      if (!r.c && now - (r.ts || 0) < OVERLAY_TTL_MS) {
        var q = initQueue(r.v);
        q.wanted = false;
        processQueue(r.v, { variantId: r.v, productId: '', handle: '', listId: r.l ? 'saved-for-you' : '' });
      }
    });
  }

  // Build effective items: serverItems + overlay adds - overlay removes
  function getEffectiveItems() {
    var result = [];
    var removedVids = {};
    for (var i = 0; i < overlay.removes.length; i++) removedVids[overlay.removes[i].v] = true;
    for (var j = 0; j < serverItems.length; j++) {
      var si = serverItems[j];
      if (!removedVids[si.v] && !pvb.isExcluded(si.h)) result.push({ variantId: si.v, productId: si.p, handle: si.h, smart: si.s === 1 });
    }
    var existingVids = {};
    for (var k = 0; k < result.length; k++) existingVids[result[k].variantId] = true;
    for (var m = 0; m < overlay.adds.length; m++) {
      var oa = overlay.adds[m];
      if (!existingVids[oa.v] && !pvb.isExcluded(oa.h)) {
        result.push({ variantId: oa.v, productId: oa.p, handle: oa.h, smart: oa.s === 1 });
        existingVids[oa.v] = true;
      }
    }
    return result;
  }

  function getItems() { return getEffectiveItems(); }
  function getCount() { return getEffectiveItems().length; }

  function hasItem(variantId) {
    var nid = pvb.toNumericId(variantId);
    for (var i = 0; i < overlay.adds.length; i++) {
      if (overlay.adds[i].v === nid) return true;
    }
    for (var j = 0; j < overlay.removes.length; j++) {
      if (overlay.removes[j].v === nid) return false;
    }
    return isInLiquid(nid);
  }

  function hasProduct(productId) {
    var npid = pvb.toNumericId(productId);
    var items = getEffectiveItems();
    for (var i = 0; i < items.length; i++) {
      if (pvb.toNumericId(items[i].productId) === npid) return true;
    }
    return false;
  }

  function hasHandle(handle) {
    if (!handle) return false;
    var h = String(handle).toLowerCase();
    var items = getEffectiveItems();
    for (var i = 0; i < items.length; i++) {
      if ((items[i].handle || '').toLowerCase() === h) return true;
    }
    return false;
  }

  function inServer(vid) {
    return serverItems.some(function (x) { return x.v === vid; });
  }

  function addItem(item, maxItems) {
    var nid = pvb.toNumericId(item.variantId);
    if (hasItem(nid)) return { ok: false, reason: 'duplicate' };
    if (getCount() >= maxItems) return { ok: false, reason: 'full' };
    if (isPaused(nid, 'add')) return { ok: false, reason: 'rate_limited' };

    var q = initQueue(nid);
    q.item = item;
    overlay.removes = overlay.removes.filter(function (r) { return r.v !== nid; });
    // Not in the page data (or a picker save already moved it there): keep an add entry
    if (!inServer(nid) && !overlay.adds.some(function (a) { return a.v === nid; })) {
      overlay.adds.push({ v: nid, p: pvb.toNumericId(item.productId), h: item.handle || '', ts: Date.now(), c: false, s: item.saveType === 'smart' ? 1 : 0 });
    }
    saveOverlay();
    pvb.dispatchEvent('pvb:saved', { variantId: nid, count: getCount() });
    // Auto-saves are counted by wishlist_add (source smart), not as button saves
    if (item.saveType !== 'smart') pvb.publishEvent('button_save', { variantId: nid, productId: item.productId });
    q.wanted = true;
    q.sm = false;
    processQueue(nid, item);
    return { ok: true };
  }

  function removeItem(variantId, productId) {
    var nid = pvb.toNumericId(variantId);
    if (!hasItem(nid)) return { ok: false, reason: 'not_found' };

    // Safety net: an item only in other lists is not removed here.
    // Heart taps route such items to the picker (pvb.tapHeart) instead.
    var smartOnly = isSmartOnly(nid);
    if (!smartOnly && isInLiquid(nid) && !isInDefaultList(nid)) {
      // Check overlay - if there's a confirmed add, it's in default now
      var inDefaultViaOverlay = false;
      for (var ai = 0; ai < overlay.adds.length; ai++) {
        if (overlay.adds[ai].v === nid && overlay.adds[ai].c) {
          inDefaultViaOverlay = true;
          break;
        }
      }
      if (!inDefaultViaOverlay) {
        // Dispatch info event once per session per variant
        if (!warnedOtherList[nid]) {
          warnedOtherList[nid] = true;
          pvb.dispatchEvent('pvb:info', { code: 'IN_OTHER_LIST', variantId: nid });
        }
        return { ok: false, reason: 'in_other_list' };
      }
    }

    var pid = productId;
    if (!pid) {
      var items = getEffectiveItems();
      for (var i = 0; i < items.length; i++) {
        if (items[i].variantId === nid) { pid = items[i].productId; break; }
      }
    }

    if (isPaused(nid, 'remove')) return { ok: false, reason: 'rate_limited' };
    var q = initQueue(nid);
    overlay.adds = overlay.adds.filter(function (a) { return a.v !== nid; });
    if (inServer(nid)) {
      overlay.removes.push({ v: nid, ts: Date.now(), c: false, l: smartOnly ? 1 : 0 });
    }
    saveOverlay();
    pvb.dispatchEvent('pvb:removed', { variantId: nid, count: getCount() });
    if (!smartOnly) pvb.publishEvent('button_unsave', { variantId: nid, productId: pid });
    q.wanted = false;
    // Kept on the queue: an Undo that lands while the add is still in flight must still hit Saved for You
    q.sm = smartOnly;
    q.item = { variantId: nid, productId: pid, handle: '', listId: smartOnly ? 'saved-for-you' : '' };
    processQueue(nid, q.item);
    return { ok: true };
  }

  // True when the variant is in a list other than default (heart tap opens the picker)
  function inOtherList(variantId, handle) {
    var nid = pvb.toNumericId(variantId);
    for (var i = 0; i < serverItems.length; i++) {
      if (nid ? serverItems[i].v === nid : serverItems[i].h === handle) return serverItems[i].o === 1 && hasItem(serverItems[i].v);
    }
    return false;
  }

  // Default list membership for the picker (Liquid d flag + this session's queue)
  function inDefault(vid) {
    for (var i = 0; i < overlay.adds.length; i++) if (overlay.adds[i].v === vid) return overlay.adds[i].s !== 1;
    for (var j = 0; j < overlay.removes.length; j++) if (overlay.removes[j].v === vid) return false;
    for (var k = 0; k < serverItems.length; k++) if (serverItems[k].v === vid) return serverItems[k].d === 1;
    return false;
  }

  function defaultCount() {
    return getEffectiveItems().filter(function (x) { return inDefault(x.variantId); }).length;
  }

  // A saved piece changed variant. merged: the new one already existed. keep: another list still holds
  // the old one, so it stays. Returns an undo that restores the exact earlier state.
  function swap(o, n, merged, keep) {
    var was = JSON.stringify([serverItems, overlay]);
    function mv(arr) {
      var out = [];
      var at = {};
      arr.forEach(function (x) {
        var y = x;
        if (x.v === o) {
          if (keep) out.push(x);
          y = Object.assign({}, x, { v: n });
        }
        var k = at[y.v];
        if (k === undefined) { at[y.v] = out.length; out.push(y); } else {
          var z = out[k];
          // Same piece from two entries: keep every list flag that applies
          out[k] = Object.assign({}, z, { d: z.d || y.d, o: z.o || y.o, s: z.s && y.s ? 1 : 0 });
        }
      });
      return out;
    }
    serverItems = mv(serverItems);
    overlay.adds = mv(overlay.adds);
    // A pending remove of the new id would hide the renamed piece
    overlay.removes = mv(overlay.removes).filter(function (x) { return x.v !== n || keep; });
    saveOverlay();
    return function () {
      var b = JSON.parse(was);
      serverItems = b[0]; overlay = b[1];
      saveOverlay();
    };
  }

  // Internals for the lazy chunk (server-lazy.js)
  var internals = {
    items: function (v) { if (v) serverItems = v; return serverItems; },
    overlay: function () { return overlay; },
    saveOverlay: saveOverlay, clearOverlay: clearOverlay,
    initQueue: initQueue, processQueue: processQueue,
    url: getProxyUrl, count: getCount,
    inDefault: inDefault, defaultCount: defaultCount
  };
  var lazyApi = null;

  // Load the lazy chunk once (picker wiring, merge, share claim)
  function lazy() {
    if (lazyApi) return Promise.resolve(lazyApi);
    var ready = window.__pvbServerLazy ? Promise.resolve() : pvb.loadAsset('lazy');
    return ready.then(function () {
      lazyApi = lazyApi || window.__pvbServerLazy(pvb, internals);
      return lazyApi;
    });
  }

  var MODE_KEY = 'pvb:mode';

  function init(cfg, STORAGE_KEY, clearGuestStorage) {
    serverItems = [];
    if (Array.isArray(cfg.items)) {
      for (var i = 0; i < cfg.items.length; i++) {
        var it = cfg.items[i];
        if (it && it.v) {
          serverItems.push({
            v: String(it.v),
            p: String(it.p || ''),
            h: String(it.h || ''),
            d: it.d === 1 ? 1 : 0,
            o: it.o === 1 ? 1 : 0,
            s: it.s === 1 ? 1 : 0
          });
        }
      }
    }
    loadOverlay();
    pruneOverlay();
    retryUnconfirmed();
    // Guest items or share history to hand over: load the lazy chunk
    // Share history is read and cleared now (shared-computer safety), claimed later
    var guest = null, shares = null, session = null;
    try {
      guest = localStorage.getItem(STORAGE_KEY);
      shares = localStorage.getItem('pvb:shares:v1');
      session = sessionStorage.getItem('pvb:session-shares');
      localStorage.removeItem('pvb:shares:v1');
      sessionStorage.removeItem('pvb:session-shares');
    } catch (e) { /* ignore */ }
    if (guest || shares || session) {
      lazy().then(function (L) {
        L.checkGuestMerge(STORAGE_KEY, clearGuestStorage);
        L.claimGuestShares(shares, session);
      }, function () { /* guest items retry on next page */ });
    }
    // Mark mode as server for logout detection
    try { localStorage.setItem(MODE_KEY, 'server'); } catch (e) { /* ignore */ }
  }

  pvb._server = {
    init: init,
    getItems: getItems,
    getCount: getCount,
    hasItem: hasItem,
    hasProduct: hasProduct,
    hasHandle: hasHandle,
    addItem: addItem,
    removeItem: removeItem,
    inOtherList: inOtherList,
    isSaved: isSmartOnly,
    lazy: lazy,
    swap: swap,
    setLists: function (item, has, changes) {
      return lazy().then(function (L) { return L.setLists(item, has, changes); });
    },
    // For tests
    _getOverlay: function () { return overlay; },
    _getQueues: function () { return toggleQueues; },
    _getRateLimitPause: function () { return rateLimitPause; }
  };

  // A share while logged in: lazy chunk moves it to recent-shares
  window.addEventListener('pvb:shared', function () {
    lazy().then(function (L) { L.onShared(); }, function () { /* ignore */ });
  });

  // Signal server module loaded
  pvb.dispatchEvent('pvb:server-loaded');
})();
