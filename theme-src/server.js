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

  // Server items from Liquid (passed in by init)
  // Each item: {v, p, h, d, o}: d=1 in default list, o=1 also in another list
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
      return now - (a.ts || 0) <= OVERLAY_TTL_MS && !(a.c && serverVids[a.v]);
    });
    overlay.removes = overlay.removes.filter(function (r) {
      return now - (r.ts || 0) <= OVERLAY_TTL_MS && !(r.c && !serverVids[r.v]);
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
      overlay.adds.push({ v: vid, p: pvb.toNumericId(item.productId), h: item.handle || '', ts: Date.now(), c: true });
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
        : { variantId: vid, productId: pvb.toNumericId(item.productId) })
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
        processQueue(vid, item);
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

  // Build effective items: serverItems + overlay adds - overlay removes
  function getEffectiveItems() {
    var result = [];
    var removedVids = {};
    for (var i = 0; i < overlay.removes.length; i++) removedVids[overlay.removes[i].v] = true;
    for (var j = 0; j < serverItems.length; j++) {
      var si = serverItems[j];
      if (!removedVids[si.v]) result.push({ variantId: si.v, productId: si.p, handle: si.h });
    }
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

  function addItem(item, maxItems) {
    var nid = pvb.toNumericId(item.variantId);
    if (hasItem(nid)) return { ok: false, reason: 'duplicate' };
    if (getCount() >= maxItems) return { ok: false, reason: 'full' };
    if (isPaused(nid, 'add')) return { ok: false, reason: 'rate_limited' };

    var q = initQueue(nid);
    var foundRemove = false;
    for (var ri = 0; ri < overlay.removes.length; ri++) {
      if (overlay.removes[ri].v === nid) { foundRemove = true; overlay.removes.splice(ri, 1); break; }
    }
    if (!foundRemove) {
      overlay.adds.push({ v: nid, p: pvb.toNumericId(item.productId), h: item.handle || '', ts: Date.now(), c: false });
    }
    saveOverlay();
    pvb.dispatchEvent('pvb:saved', { variantId: nid, count: getCount() });
    pvb.publishEvent('button_save', { variantId: nid, productId: item.productId });
    q.wanted = true;
    processQueue(nid, item);
    return { ok: true };
  }

  function removeItem(variantId, productId) {
    var nid = pvb.toNumericId(variantId);
    if (!hasItem(nid)) return { ok: false, reason: 'not_found' };

    // Safety net: an item only in other lists is not removed here.
    // Heart taps route such items to the picker (pvb.tapHeart) instead.
    if (isInLiquid(nid) && !isInDefaultList(nid)) {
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
    var foundAdd = false;
    for (var fi = 0; fi < overlay.adds.length; fi++) {
      if (overlay.adds[fi].v === nid) { foundAdd = true; overlay.adds.splice(fi, 1); break; }
    }
    if (!foundAdd) {
      overlay.removes.push({ v: nid, ts: Date.now(), c: false });
    }
    saveOverlay();
    pvb.dispatchEvent('pvb:removed', { variantId: nid, count: getCount() });
    pvb.publishEvent('button_unsave', { variantId: nid, productId: pid });
    q.wanted = false;
    processQueue(nid, { variantId: nid, productId: pid, handle: '' });
    return { ok: true };
  }

  // True when the variant is in a list other than default (heart tap opens the picker)
  function inOtherList(variantId) {
    var nid = pvb.toNumericId(variantId);
    for (var i = 0; i < serverItems.length; i++) {
      if (serverItems[i].v === nid) return serverItems[i].o === 1 && hasItem(nid);
    }
    return false;
  }

  // Picker changes [{id, add}] run one by one, then local state follows the server.
  // has: {listId: bool} before the change; updated with each success.
  function setLists(item, has, changes) {
    var vid = pvb.toNumericId(item.variantId);
    var q = initQueue(vid);
    var done = [];
    // Hold the variant queue so other taps wait for the picker changes
    var run = Promise.resolve(q.pending).then(function () {
      return changes.reduce(function (prev, c) {
        return prev.then(function () {
          return fetch(getProxyUrl('api/wishlist/item'), {
            method: c.add ? 'POST' : 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ variantId: vid, productId: pvb.toNumericId(item.productId), handle: item.handle || '', listId: c.id })
          }).then(function (r) { return r.json(); }).then(function (d) {
            if (d.ok) { has[c.id] = c.add; done.push(c); }
          }, function () {});
        });
      }, Promise.resolve());
    }).then(function () {
      var any = false, other = false;
      for (var k in has) if (has[k]) { any = true; if (k !== 'default') other = true; }
      serverItems = serverItems.filter(function (x) { return x.v !== vid; });
      if (any) serverItems.push({ v: vid, p: pvb.toNumericId(item.productId), h: item.handle || '', d: has['default'] ? 1 : 0, o: other ? 1 : 0 });
      overlay.adds = overlay.adds.filter(function (a) { return a.v !== vid; });
      overlay.removes = overlay.removes.filter(function (r) { return r.v !== vid; });
      saveOverlay();
      q.confirmed = any;
      q.pending = null;
      pvb.dispatchEvent(any ? 'pvb:saved' : 'pvb:removed', { variantId: vid, count: getCount() });
      processQueue(vid, item);
      return done;
    });
    q.pending = run;
    return run;
  }

  var SHARES_KEY = 'pvb:shares:v1';
  var MODE_KEY = 'pvb:mode';
  var MY_BOARDS_CACHE_KEY = 'pvb:my-boards:v1';
  var RECENT_SHARES_KEY = 'pvb:recent-shares';
  var SESSION_SHARES_KEY = 'pvb:session-shares';

  function checkGuestMerge(STORAGE_KEY, clearGuestStorage) {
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
        gi.forEach(function (item) {
          var vid = pvb.toNumericId(item.variantId);
          var found = false;
          for (var k = 0; k < serverItems.length; k++) {
            if (serverItems[k].v === vid) { found = true; break; }
          }
          if (!found) {
            serverItems.push({ v: vid, p: pvb.toNumericId(item.productId), h: item.handle || '' });
          }
        });
        pvb.dispatchEvent('pvb:merged', d.data);
        pvb.publishEvent('wishlist_guest_merged', d.data);
      }
    }).catch(function () {});
  }

  // Claim guest share history on login
  // Only claim entries made in this browser session (shared-computer safety)
  function claimGuestShares() {
    var history = [];
    try {
      var raw = localStorage.getItem(SHARES_KEY);
      if (raw) history = JSON.parse(raw);
    } catch (e) { history = []; }

    // Get session shares (paths tracked in this browser session)
    var sessionPaths = [];
    try {
      var sp = sessionStorage.getItem(SESSION_SHARES_KEY);
      if (sp) sessionPaths = JSON.parse(sp);
      if (!Array.isArray(sessionPaths)) sessionPaths = [];
    } catch (e) { sessionPaths = []; }

    // Build map of session paths for quick lookup
    var sessionPathSet = {};
    for (var s = 0; s < sessionPaths.length; s++) {
      sessionPathSet[sessionPaths[s]] = true;
    }

    // Extract path from URL
    function getPath(url) {
      if (!url) return '';
      var m = url.match(/\/results\/[a-z0-9]{32}\/[a-z0-9]{32}/);
      return m ? m[0] : '';
    }

    // Only claim entries from this session
    var TOKEN_REGEX = /^[a-z0-9]{32}$/;
    var boards = [];
    var claimableHistory = [];
    for (var i = 0; i < history.length && boards.length < 10; i++) {
      var entry = history[i];
      if (!entry || !entry.resultsUrl) continue;
      var path = getPath(entry.resultsUrl);
      if (!path || !sessionPathSet[path]) continue;
      claimableHistory.push(entry);
      var match = entry.resultsUrl.match(/\/results\/([a-z0-9]{32})\/([a-z0-9]{32})/);
      if (match && TOKEN_REGEX.test(match[1]) && TOKEN_REGEX.test(match[2])) {
        boards.push({ handle: match[1], ownerToken: match[2], path: path });
      }
    }

    // Always clear local history on login (security: don't keep other users' shares)
    try { localStorage.removeItem(SHARES_KEY); } catch (e) { /* ignore */ }
    try { sessionStorage.removeItem(SESSION_SHARES_KEY); } catch (e) { /* ignore */ }

    if (boards.length === 0) return;

    fetch(getProxyUrl('api/my-boards'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ boards: boards })
    }).then(function (r) { return r.json(); }).then(function (d) {
      if (d.ok && d.data) {
        // Only save accepted entries to recent-shares
        var acceptedPaths = {};
        if (Array.isArray(d.data.acceptedPaths)) {
          for (var j = 0; j < d.data.acceptedPaths.length; j++) {
            acceptedPaths[d.data.acceptedPaths[j]] = true;
          }
        }
        try {
          var now = Date.now();
          var recent = [];
          for (var k = 0; k < claimableHistory.length; k++) {
            var e = claimableHistory[k];
            var p = getPath(e.resultsUrl);
            if (p && acceptedPaths[p]) {
              recent.push({
                voterNames: e.voterNames || [],
                voterAvatars: e.voterAvatars || [],
                hasGroupLink: e.hasGroupLink || false,
                resultsUrl: e.resultsUrl,
                sharedAt: e.sharedAt || now,
                claimedAt: now
              });
            }
          }
          if (recent.length > 0) {
            sessionStorage.setItem(RECENT_SHARES_KEY, JSON.stringify(recent));
          }
        } catch (e) { /* ignore */ }
        // Clear my-boards cache to force refresh
        try { sessionStorage.removeItem(MY_BOARDS_CACHE_KEY); } catch (e) { /* ignore */ }
        if (d.data.claimed > 0) {
          pvb.dispatchEvent('pvb:shares-claimed', d.data);
        }
      }
    }).catch(function () { /* ignore */ });
  }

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
            o: it.o === 1 ? 1 : 0
          });
        }
      }
    }
    loadOverlay();
    pruneOverlay();
    checkGuestMerge(STORAGE_KEY, clearGuestStorage);
    retryUnconfirmed();
    claimGuestShares();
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
    setLists: setLists,
    // For tests
    _getOverlay: function () { return overlay; },
    _getQueues: function () { return toggleQueues; },
    _getRateLimitPause: function () { return rateLimitPause; }
  };

  // When a share happens while logged in, move entry to recent-shares for immediate display
  window.addEventListener('pvb:shared', function () {
    try {
      var raw = localStorage.getItem(SHARES_KEY);
      if (!raw) return;
      var history = JSON.parse(raw);
      if (!Array.isArray(history) || history.length === 0) return;
      var now = Date.now();
      var recent = [];
      for (var i = 0; i < history.length; i++) {
        var entry = history[i];
        if (entry && entry.resultsUrl) {
          recent.push({
            voterNames: entry.voterNames || [],
            voterAvatars: entry.voterAvatars || [],
            hasGroupLink: entry.hasGroupLink || false,
            resultsUrl: entry.resultsUrl,
            sharedAt: entry.sharedAt || now,
            claimedAt: now
          });
        }
      }
      if (recent.length > 0) {
        sessionStorage.setItem(RECENT_SHARES_KEY, JSON.stringify(recent));
      }
      localStorage.removeItem(SHARES_KEY);
      sessionStorage.removeItem(MY_BOARDS_CACHE_KEY);
    } catch (err) { /* ignore */ }
  });

  // Signal server module loaded
  pvb.dispatchEvent('pvb:server-loaded');
})();
