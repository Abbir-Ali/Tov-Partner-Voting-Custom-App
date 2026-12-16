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
    // Time of the last save from this page: the server read is a few seconds behind a write
    var wrote = 0, inflight = 0;
    // The wishlist page asks this before trusting a server read
    window.__pvbSrvBusy = function () { return inflight > 0 || Date.now() - wrote < 10000; };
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
      ctx.mode(false);
      // At the limit: no form, a note, and the picker shows a trash on every own list
      if (full()) {
        box.innerHTML = '<p class="pvb-pk-lim">' + max + ' of ' + max + ' lists. Delete an empty one to make room.</p>';
        ctx.draw();
        return;
      }
      box.innerHTML = '<button type="button" class="pvb-pk-new">+ New List</button>';
      box.firstChild.addEventListener('click', function () {
        box.innerHTML = '<form class="pvb-pk-n" novalidate><input maxlength="40" placeholder="List name" aria-label="New list name"><button class="pvb-pk-b" type="submit">Create and Save</button></form><p class="pvb-pk-ne" role="alert"></p>';
        var form = box.firstChild, input = form.firstChild, msg = box.lastChild, btn = form.lastChild;
        function bad(t) { input.classList.add('pvb-pk-bad'); msg.textContent = t; input.focus(); }
        input.addEventListener('focus', function () { ctx.mode(true); });
        input.addEventListener('blur', function () { if (!input.value) ctx.mode(false); });
        input.addEventListener('input', function () { input.classList.remove('pvb-pk-bad'); msg.textContent = ''; });
        input.focus();
        form.addEventListener('submit', function (e) {
          e.preventDefault();
          var name = input.value.trim();
          if (!name) return bad('Type a name first');
          if (ctx.rows().some(function (l) { return l.name.toLowerCase() === name.toLowerCase(); })) return bad(CREATE_ERRORS.LIST_NAME_TAKEN);
          btn.disabled = true;
          fetch(i.url('api/wishlist/list'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ name: name })
          }).then(function (r) { return r.json(); }).catch(function () { return { ok: false }; }).then(function (d) {
            if (!ctx.alive()) return;
            if (!d || !d.ok || !d.data || !d.data.list) {
              btn.disabled = false;
              return bad(CREATE_ERRORS[d && d.error] || 'Could not create the list. Try again.');
            }
            var l = d.data.list;
            ctx.rows(ctx.rows().filter(function (r) { return r.id !== l.id; }).concat([{ id: l.id, name: l.name, count: 0, checked: true }]));
            ctx.has[l.id] = false;
            ctx.touched[l.id] = true;
            addList(l.id, l.name);
            // Create and Save puts the piece in the new list only (other new ticks are dropped)
            ctx.rows().forEach(function (r) { if (r.id !== l.id && !ctx.has[r.id]) r.checked = false; });
            ctx.save();
          });
        });
      });
    }

    // Delete one own list (picker at the limit); true when the server did it
    function del(id) {
      return fetch(i.url('api/wishlist/list'), {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ id: id })
      }).then(function (r) { return r.json(); }).catch(function () { return { ok: false }; }).then(function (d) {
        if (!d || !d.ok) return false;
        lists = loadLists().filter(function (l) { return l.id !== id; });
        return true;
      });
    }

    // ---------- picker changes (instant) ----------
    // Local state and events change at once; the requests run in the background,
    // one by one while holding the variant queue. A failed change is rolled back
    // and an error toast says why. has: {listId: bool} before the change (updated in place).
    var WHY = {
      LIST_FULL: 'That list is full.', RATE_LIMITED: 'Too many changes. Wait a moment.',
      AUTH_GUEST: 'Please log in again.', LIST_NOT_FOUND: 'That list no longer exists.', net: 'No connection.'
    };
    function why(code) { return WHY[code] || 'Something went wrong.'; }

    // Local state follows membership: items, overlay, queue, count, event.
    // has: {listId: bool} for this piece.
    function commitState(item, has, smart) {
      var vid = pvb.toNumericId(item.variantId), pid = pvb.toNumericId(item.productId);
      var any = false, other = false;
      for (var k in has) if (has[k]) { any = true; if (k !== 'default') other = true; }
      // Auto-saved only when no hand save holds the piece
      smart = smart && !any;
      any = any || smart;
      var items = i.items().filter(function (x) { return x.v !== vid; });
      if (any) items.push({ v: vid, p: pid, h: item.handle || '', d: has['default'] ? 1 : 0, o: other ? 1 : 0, s: smart ? 1 : 0 });
      i.items(items);
      var ov = i.overlay();
      ov.adds = ov.adds.filter(function (a) { return a.v !== vid; });
      ov.removes = ov.removes.filter(function (r) { return r.v !== vid; });
      // Kept until the page data (Liquid, a minute behind) agrees: Back or reload stay right
      if (any) ov.adds.push({ v: vid, p: pid, h: item.handle || '', ts: Date.now(), c: true, s: smart ? 1 : 0 });
      else ov.removes.push({ v: vid, ts: Date.now(), c: true });
      i.saveOverlay();
      i.initQueue(vid).confirmed = any;
      pvb.dispatchEvent(any ? 'pvb:saved' : 'pvb:removed', { variantId: vid, count: i.count() });
    }

    // The page data can be a minute old: read the real state of one piece.
    // A change made in the last 10 s (here or on another page) wins over a lagging read.
    function check(item) {
      var vid = pvb.toNumericId(item.variantId), ov = i.overlay(), now = Date.now();
      var mine = ov.adds.concat(ov.removes).some(function (x) { return x.v === vid && now - x.ts < 10000; });
      if (mine || now - wrote < 10000) return Promise.resolve();
      return fetch(i.url('api/wishlist/list?variantId=' + encodeURIComponent(vid)), { headers: { Accept: 'application/json' } })
        .then(function (r) { return r.json(); }).then(function (d) {
          if (!d || !d.ok || !d.data) return;
          var has = {};
          d.data.lists.forEach(function (l) { has[l.id] = !!l.has; });
          commitState(item, has, !!d.data.saved);
          return d.data.lists;
        }).catch(function () { /* keep the page data */ });
    }

    function setLists(item, has, changes) {
      var vid = pvb.toNumericId(item.variantId);
      var pid = pvb.toNumericId(item.productId);
      var q = i.initQueue(vid);
      var done = [], bad = [], code = '';
      wrote = Date.now();
      inflight++;
      function commit() { commitState(item, has); }
      changes.forEach(function (c) { has[c.id] = c.add; applyToCache(vid, c); });
      commit();
      var run = Promise.resolve(q.pending).then(function () {
        return changes.reduce(function (prev, c) {
          return prev.then(function () {
            return fetch(i.url('api/wishlist/item'), {
              method: c.add ? 'POST' : 'DELETE', keepalive: true,
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ variantId: vid, productId: pid, handle: item.handle || '', listId: c.id })
            }).then(function (r) { return r.json(); }).catch(function () { return { error: 'net' }; }).then(function (d) {
              if (d && d.ok) { done.push(c); return; }
              code = code || (d && (d.code || d.error)) || 'x';
              bad.push(c);
              has[c.id] = !c.add; applyToCache(vid, { id: c.id, add: !c.add });
            });
          });
        }, Promise.resolve());
      }).then(function () {
        q.pending = null;
        inflight--;
        wrote = Date.now();
        if (bad.length) {
          commit();
          pvb.dispatchEvent('pvb:lists-changed', { item: item, changes: bad.map(function (c) { return { id: c.id, add: !c.add }; }), rollback: true });
          pvb.toast('Could not save. ' + why(code), undefined, { variant: 'error' });
        }
        i.processQueue(vid, item);
        return done;
      });
      q.pending = run;
      return run;
    }

    // Wishlist page Remove: out of this list at once, Undo in the toast
    function removeFrom(item, has, list) {
      var back = [{ id: list.id, add: true }];
      setLists(item, has, [{ id: list.id, add: false }]);
      pvb.dispatchEvent('pvb:lists-changed', { item: item, changes: [{ id: list.id }] });
      pvb.toast('Removed from ' + list.name, undefined, { variant: 'removed', action: { label: 'Undo', fn: function () {
        setLists(item, has, back);
        pvb.dispatchEvent('pvb:lists-changed', { item: item, changes: back });
        window.__pvbToast.hide();
      } } });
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
            if (!found) items.push({ v: vid, p: pvb.toNumericId(item.productId), h: item.handle || '', d: item.saveType === 'smart' ? 0 : 1, s: item.saveType === 'smart' ? 1 : 0 });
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
      // A save is running or just ended: a server read may still show the old state
      recent: function () { return inflight > 0 || Date.now() - wrote < 10000; },
      removeFrom: removeFrom,
      addList: addList,
      createForm: createForm,
      del: del,
      maxLists: maxLists,
      setLists: setLists,
      why: why,
      check: check,
      checkGuestMerge: checkGuestMerge,
      claimGuestShares: claimGuestShares,
      onShared: onShared
    };
  };
})();
