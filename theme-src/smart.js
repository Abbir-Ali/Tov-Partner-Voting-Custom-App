/**
 * PVB Smart Save (lazy, product pages only, when turned on in Settings).
 * Counts product page visits in this browser and saves the piece to the
 * system list "Saved for You" after N visits, with an Undo toast. Visit counts never leave
 * the browser; only the save itself goes to the server.
 * Requires core.js (window.__pvb).
 */
(function () {
  'use strict';

  if (window.__pvbSmart) return;

  var VISITS_KEY = 'pvb:visits:v1';   // { productId: [count, lastVisitTs] }
  var DONE_KEY = 'pvb:smart-done:v1'; // { productId: ts } auto-saved or undone
  var DAY_MS = 864e5;
  var VISIT_GAP_MS = 30 * 60 * 1000;  // one visit per product per 30 minutes
  var VISIT_TTL_MS = 30 * DAY_MS;
  var DONE_TTL_MS = 90 * DAY_MS;
  var MAX_PRODUCTS = 200;

  function read(key) {
    try {
      var v = JSON.parse(localStorage.getItem(key));
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch (e) { return {}; }
  }

  function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* storage full or blocked */ }
  }

  // Count one visit (at most one per 30 min; debug skips the gap). Returns the count.
  function countVisit(pid, now, debug) {
    var v = read(VISITS_KEY);
    var k;
    for (k in v) {
      if (!Array.isArray(v[k]) || now - v[k][1] > VISIT_TTL_MS) delete v[k];
    }
    var e = v[pid] || [0, 0];
    if (debug || now - e[1] >= VISIT_GAP_MS) e = [e[0] + 1, now];
    v[pid] = e;
    // Keep the newest MAX_PRODUCTS
    var keys = Object.keys(v);
    if (keys.length > MAX_PRODUCTS) {
      keys.sort(function (a, b) { return v[a][1] - v[b][1]; });
      keys.slice(0, keys.length - MAX_PRODUCTS).forEach(function (old) { delete v[old]; });
    }
    write(VISITS_KEY, v);
    return e[0];
  }

  function readDone(now) {
    var d = read(DONE_KEY);
    for (var k in d) {
      if (typeof d[k] !== 'number' || now - d[k] > DONE_TTL_MS) delete d[k];
    }
    return d;
  }

  // done = true: mark (auto-saved or undone) and drop its visit count; false: unmark
  function markDone(pid, done) {
    var now = Date.now();
    var d = readDone(now);
    if (done === false) delete d[pid];
    else d[pid] = now;
    write(DONE_KEY, d);
    if (done !== false) {
      var v = read(VISITS_KEY);
      delete v[pid];
      write(VISITS_KEY, v);
    }
  }

  function undo(vid, pid) {
    var pvb = window.__pvb;
    pvb.removeItem(vid, pid);
    markDone(pid);
    pvb.publishEvent('smart_save_undo', { productId: pid });
    if (window.__pvbToast) window.__pvbToast.hide();
  }

  /**
   * Count this visit and save when the threshold is reached.
   * @param {{productId: string, handle: string, threshold: number, getVid: function, debug?: boolean}} o
   * @returns {string} what happened (for tests)
   */
  function run(o) {
    var pvb = window.__pvb;
    if (!pvb || !o || !o.productId) return 'no_core';
    if (pvb.isExcluded(o.handle)) return 'excluded';
    var pid = String(o.productId);
    var now = Date.now();
    if (countVisit(pid, now, o.debug) < o.threshold) return 'counted';
    if (readDone(now)[pid]) return 'done';
    if (pvb.hasProduct(pid)) return 'saved';
    var vid = o.getVid();
    if (!vid) return 'no_variant';

    // Normal save path: server queue when logged in, localStorage for guests
    var r = pvb.addItem({ variantId: vid, productId: pid, handle: o.handle || '', saveType: 'smart' });
    if (!r || !r.ok) return (r && r.reason) || 'failed'; // full list: do nothing
    markDone(pid); // once per product
    // Logged in: the save is queued; if the server refuses it, allow a later try
    var nid = pvb.toNumericId(vid);
    if (window.addEventListener) {
      window.addEventListener('pvb:error', function onErr(e) {
        var d = e.detail || {};
        if (d.action !== 'add' || String(d.variantId) !== String(nid)) return;
        window.removeEventListener('pvb:error', onErr);
        markDone(pid, false);
      });
    }
    pvb.publishEvent('wishlist_add', { productId: pid, variantId: nid, source: 'smart' });
    pvb.loadAsset('toast').then(function () {
      window.__pvbToast.show('Saved for you', pvb.wishlistUrl('saved-for-you'), { label: 'Undo', fn: function () { undo(vid, pid); } }, 'smart');
    }, function () { /* toast is optional */ });
    return 'saved_now';
  }

  window.__pvbSmart = { run: run, undo: undo, countVisit: countVisit };
})();
