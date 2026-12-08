/**
 * PVB server mode, lazy part: loaded on first use by server.js.
 * Holds the picker wiring (setLists, list cache), guest merge on login
 * and share claiming. Registers a factory; server.js passes its internals.
 */
(function () {
  'use strict';

  if (window.__pvbServerLazy) return;

  var SHARES_KEY = 'pvb:shares:v1';
  var MY_BOARDS_CACHE_KEY = 'pvb:my-boards:v1';
  var RECENT_SHARES_KEY = 'pvb:recent-shares';
  var RESULTS_PATH_RE = /\/results\/([a-z0-9]{32})\/([a-z0-9]{32})/;

  // pvb: window.__pvb; i: server.js internals (items, overlay, queue, url, count, inDefault)
  window.__pvbServerLazy = function (pvb, i) {

    // ---------- list cache for the picker ----------
    // Seeded from #pvb-wishlist-lists (Liquid), then follows this page's changes.
    var lists = null;

    function loadLists() {
      if (lists) return lists;
      lists = [];
      try {
        var el = document.getElementById('pvb-wishlist-lists');
        var raw = el ? JSON.parse(el.textContent) : [];
        if (Array.isArray(raw)) {
          raw.forEach(function (l) {
            if (l && l.id) lists.push({ id: String(l.id), name: String(l.n || ''), count: l.c | 0, v: (l.v || []).map(String) });
          });
        }
      } catch (e) { lists = []; }
      if (!lists.some(function (l) { return l.id === 'default'; })) {
        lists.unshift({ id: 'default', name: 'My Wishlist', count: 0, v: [] });
      }
      return lists;
    }

    // [{id, name, count, has}] for one variant, right now (no network).
    // Default list membership comes from the live queue/overlay state.
    function getLists(variantId) {
      var vid = pvb.toNumericId(variantId);
      return loadLists().map(function (l) {
        var def = l.id === 'default';
        return {
          id: l.id, name: l.name,
          count: def ? i.defaultCount() : l.count,
          has: def ? i.inDefault(vid) : l.v.indexOf(vid) > -1
        };
      });
    }

    function addList(id, name) {
      loadLists().push({ id: String(id), name: String(name), count: 0, v: [] });
    }

    function applyToCache(vid, c) {
      var l = loadLists().filter(function (x) { return x.id === c.id; })[0];
      if (!l || l.id === 'default') return;
      var at = l.v.indexOf(vid);
      if (c.add && at === -1) { l.v.push(vid); l.count++; }
      if (!c.add && at > -1) { l.v.splice(at, 1); l.count = Math.max(0, l.count - 1); }
    }

    // ---------- picker: Create New List (optimistic row) ----------
    var tmpId = 0;
    // Time of the last save from this page: the server read is a few seconds behind a write
    var wrote = 0;
    var CREATE_ERRORS = {
      LIST_NAME_TAKEN: 'You already have a list with that name.',
      LIST_LIMIT: 'You have reached the list limit.',
      INVALID_NAME: 'Use 1 to 40 characters.'
    };

    // Max lists comes from the page data (Settings), default 10
    function maxLists() {
      try { return JSON.parse((document.getElementById('pvb-wishlist-data') || document.getElementById('pvb-wishlist-data-fallback')).textContent).maxLists || 10; } catch (e) { return 10; }
    }

    // box: empty element in the picker; ctx: picker state hooks
    // (rows get/set, draw, err, has, touched, alive)
    function createForm(box, ctx) {
      var max = maxLists();
      // At the limit: say so up front instead of a form that fails
      function full() {
        return ctx.rows().length >= max;
      }
      function limitLine() {
        box.innerHTML = '<p class="pvb-pk-lim">You have ' + max + ' lists, the maximum. Delete a list to make a new one.</p>';
      }
      if (full()) return limitLine();
      box.innerHTML = '<p class="pvb-pk-lb">Create New List</p><form class="pvb-pk-n"><input maxlength="40" placeholder="Create New List" aria-label="New list name">' +
        '<button class="pvb-pk-b pvb-pk-g" type="submit">Create</button></form>';
      box.lastChild.addEventListener('submit', function (e) {
        e.preventDefault();
        var input = e.target.querySelector('input');
        var name = input.value.trim();
        if (!name) return;
        var row = { id: 'tmp' + (++tmpId), name: name, count: 0, checked: true, pending: true };
        ctx.rows(ctx.rows().concat([row]));
        input.value = '';
        ctx.err('');
        ctx.draw();
        fetch(i.url('api/wishlist/list'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ name: name })
        }).then(function (r) { return r.json(); }).catch(function () { return { ok: false }; }).then(function (d) {
          if (!ctx.alive()) return;
          if (!d || !d.ok || !d.data || !d.data.list) {
            ctx.rows(ctx.rows().filter(function (l) { return l !== row; }));
            ctx.err(CREATE_ERRORS[d && d.error] || 'Could not create the list. Try again.');
            ctx.draw();
            return;
          }
          // The background refresh may already show this list: keep one row
          ctx.rows(ctx.rows().filter(function (l) { return l === row || l.id !== d.data.list.id; }));
          row.id = d.data.list.id;
          row.name = d.data.list.name;
          row.pending = false;
          ctx.has[row.id] = false;
          ctx.touched[row.id] = true;
          addList(row.id, row.name);
          ctx.draw();
          if (full()) limitLine();
        });
      });
    }

    // ---------- picker changes ----------
    // Changes [{id, add}] run one by one while holding the variant queue,
    // then local state follows the server. has: {listId: bool} before the change.
    function setLists(item, has, changes) {
      var vid = pvb.toNumericId(item.variantId);
      var q = i.initQueue(vid);
      var done = [];
      wrote = Date.now();
      var run = Promise.resolve(q.pending).then(function () {
        return changes.reduce(function (prev, c) {
          return prev.then(function () {
            return fetch(i.url('api/wishlist/item'), {
              method: c.add ? 'POST' : 'DELETE',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ variantId: vid, productId: pvb.toNumericId(item.productId), handle: item.handle || '', listId: c.id })
            }).then(function (r) { return r.json(); }).then(function (d) {
              if (d && d.ok) { has[c.id] = c.add; done.push(c); applyToCache(vid, c); }
            }).catch(function () { /* change not done */ });
          });
        }, Promise.resolve());
      }).then(function () {
        var any = false, other = false;
        for (var k in has) if (has[k]) { any = true; if (k !== 'default') other = true; }
        var items = i.items().filter(function (x) { return x.v !== vid; });
        if (any) items.push({ v: vid, p: pvb.toNumericId(item.productId), h: item.handle || '', d: has['default'] ? 1 : 0, o: other ? 1 : 0 });
        i.items(items);
        var ov = i.overlay();
        ov.adds = ov.adds.filter(function (a) { return a.v !== vid; });
        ov.removes = ov.removes.filter(function (r) { return r.v !== vid; });
        // Keep the confirmed result until the page data (Liquid, a minute behind) agrees:
        // a reload or Back must not show a removed piece or hide a saved one
        if (any) ov.adds.push({ v: vid, p: pvb.toNumericId(item.productId), h: item.handle || '', ts: Date.now(), c: true });
        else ov.removes.push({ v: vid, ts: Date.now(), c: true });
        i.saveOverlay();
        q.confirmed = any;
        q.pending = null;
        pvb.dispatchEvent(any ? 'pvb:saved' : 'pvb:removed', { variantId: vid, count: i.count() });
        i.processQueue(vid, item);
        return done;
      });
      q.pending = run;
      return run;
    }

    // ---------- guest merge on login ----------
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

      fetch(i.url('api/wishlist/merge'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: gi })
      }).then(function (r) { return r.json(); }).then(function (d) {
        if (d.ok) {
          clearGuestStorage(); i.clearOverlay();
          var items = i.items();
          gi.forEach(function (item) {
            var vid = pvb.toNumericId(item.variantId);
            var found = items.some(function (x) { return x.v === vid; });
            if (!found) items.push({ v: vid, p: pvb.toNumericId(item.productId), h: item.handle || '', d: 1 });
          });
          pvb.dispatchEvent('pvb:merged', d.data);
          pvb.publishEvent('wishlist_guest_merged', d.data);
        }
      }).catch(function () {});
    }

    // ---------- share claiming ----------
    function getPath(url) {
      var m = url && url.match(RESULTS_PATH_RE);
      return m ? m[0] : '';
    }

    function toRecent(entry, now) {
      return {
        voterNames: entry.voterNames || [],
        voterAvatars: entry.voterAvatars || [],
        hasGroupLink: entry.hasGroupLink || false,
        resultsUrl: entry.resultsUrl,
        sharedAt: entry.sharedAt || now,
        claimedAt: now
      };
    }

    function parseList(raw) {
      try {
        var v = raw ? JSON.parse(raw) : [];
        return Array.isArray(v) ? v : [];
      } catch (e) { return []; }
    }

    // Claim guest share history on login. server.js read and cleared the keys
    // at init; only entries made in this browser session are claimed.
    function claimGuestShares(sharesRaw, sessionRaw) {
      var history = parseList(sharesRaw);
      var sessionPaths = parseList(sessionRaw);

      var boards = [];
      var claimable = [];
      for (var k = 0; k < history.length && boards.length < 10; k++) {
        var entry = history[k];
        if (!entry || !entry.resultsUrl) continue;
        var path = getPath(entry.resultsUrl);
        if (!path || sessionPaths.indexOf(path) === -1) continue;
        claimable.push(entry);
        var m = entry.resultsUrl.match(RESULTS_PATH_RE);
        if (m) boards.push({ handle: m[1], ownerToken: m[2], path: path });
      }

      if (boards.length === 0) return;

      fetch(i.url('api/my-boards'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ boards: boards })
      }).then(function (r) { return r.json(); }).then(function (d) {
        if (!d.ok || !d.data) return;
        var accepted = Array.isArray(d.data.acceptedPaths) ? d.data.acceptedPaths : [];
        try {
          var now = Date.now();
          var recent = claimable.filter(function (e) { return accepted.indexOf(getPath(e.resultsUrl)) > -1; })
            .map(function (e) { return toRecent(e, now); });
          if (recent.length > 0) sessionStorage.setItem(RECENT_SHARES_KEY, JSON.stringify(recent));
        } catch (e) { /* ignore */ }
        try { sessionStorage.removeItem(MY_BOARDS_CACHE_KEY); } catch (e) { /* ignore */ }
        if (d.data.claimed > 0) pvb.dispatchEvent('pvb:shares-claimed', d.data);
      }).catch(function () { /* ignore */ });
    }

    // A share while logged in: move the entry to recent-shares for immediate display
    function onShared() {
      try {
        var raw = localStorage.getItem(SHARES_KEY);
        if (!raw) return;
        var history = JSON.parse(raw);
        if (!Array.isArray(history) || history.length === 0) return;
        var now = Date.now();
        var recent = history.filter(function (e) { return e && e.resultsUrl; })
          .map(function (e) { return toRecent(e, now); });
        if (recent.length > 0) sessionStorage.setItem(RECENT_SHARES_KEY, JSON.stringify(recent));
        localStorage.removeItem(SHARES_KEY);
        sessionStorage.removeItem(MY_BOARDS_CACHE_KEY);
      } catch (err) { /* ignore */ }
    }

    return {
      getLists: getLists,
      recent: function () { return Date.now() - wrote < 10000; },
      addList: addList,
      createForm: createForm,
      setLists: setLists,
      checkGuestMerge: checkGuestMerge,
      claimGuestShares: claimGuestShares,
      onShared: onShared
    };
  };
})();
