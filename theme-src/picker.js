/**
 * PVB "Add to List" picker (lazy, logged-in only).
 * Opened by pvb.tapHeart. Changes go through pvb._server.setLists so
 * hearts, counts and the overlay stay in sync.
 * Styles live in pvb-board.css (.pvb-pk*).
 */
(function () {
  'use strict';

  if (window.__pvbPicker) return;
  var pvb = window.__pvb;


  var wrap = null;
  var lastFocus = null;
  var onKey = null;

  function esc(s) { return pvb.escapeHtml(s == null ? '' : String(s)); }

  function api(path, method, body) {
    var root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
    var opts = { method: method || 'GET', headers: { Accept: 'application/json' } };
    if (body) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    return fetch(root + 'apps/board/api/' + path, opts).then(function (r) { return r.json(); })
      .catch(function () { return { ok: false }; });
  }

  function close() {
    if (!wrap) return;
    wrap.remove();
    wrap = null;
    document.removeEventListener('keydown', onKey, true);
    pvb.unlockScroll();
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  function trap(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key !== 'Tab') return;
    // Cancel is always enabled, so the list is never empty
    var f = wrap.querySelectorAll('button:not(:disabled), input');
    var first = f[0], last = f[f.length - 1];
    if (!wrap.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  function open(item, opts, origin) {
    if (wrap || !pvb._server) return;
    lastFocus = origin || document.activeElement;
    wrap = document.createElement('div');
    wrap.className = 'pvb-pk';
    wrap.innerHTML = '<div class="pvb-pk-d" role="dialog" aria-modal="true" aria-labelledby="pvb-pk-h" tabindex="-1">' +
      '<h2 id="pvb-pk-h">Add to List</h2>' +
      '<p class="pvb-pk-t">' + esc(item.title) + (item.variantTitle ? '<span>' + esc(item.variantTitle) + '</span>' : '') + '</p>' +
      '<ul class="pvb-pk-l"></ul>' +
      '<form class="pvb-pk-n"><input maxlength="40" placeholder="Create New List" aria-label="New list name" disabled>' +
      '<button class="pvb-pk-b pvb-pk-g" type="submit" disabled>Create</button></form>' +
      '<p class="pvb-pk-e" role="alert"></p>' +
      '<div class="pvb-pk-a"><button class="pvb-pk-b pvb-pk-g" type="button" data-x>Cancel</button>' +
      '<button class="pvb-pk-b" type="button" data-ok disabled>Add to List</button></div></div>';
    document.body.appendChild(wrap);
    pvb.lockScroll();
    onKey = trap;
    document.addEventListener('keydown', onKey, true);
    // Move focus into the dialog right away (lists load after)
    wrap.querySelector('.pvb-pk-d').focus();

    var ul = wrap.querySelector('.pvb-pk-l');
    var okBtn = wrap.querySelector('[data-ok]');
    var err = wrap.querySelector('.pvb-pk-e');
    var vid = pvb.toNumericId(item.variantId);
    // item.pending: variant still resolving (empty collection heart); OK waits for it
    var ready = !item.pending;
    var lists = [];
    var has = {};
    var touched = {};
    var tmpId = 0;

    function find(id) { return lists.filter(function (l) { return l.id === id; })[0]; }

    function changes() {
      return lists.filter(function (l) { return !l.pending && l.checked !== !!has[l.id]; })
        .map(function (l) { return { id: l.id, add: l.checked }; });
    }

    function draw() {
      ul.innerHTML = lists.map(function (l) {
        return '<li><label><input type="checkbox" value="' + esc(l.id) + '"' + (l.checked ? ' checked' : '') +
          (l.pending ? ' disabled' : '') + '>' + esc(l.name) + '<em>' + (l.pending ? 'Saving…' : l.count) + '</em></label></li>';
      }).join('');
      sync();
    }

    function sync() {
      okBtn.disabled = !ready || !changes().length || lists.some(function (l) { return l.pending; });
    }

    // Server or cache rows -> picker rows; untouched boxes follow the latest data
    function merge(rows) {
      rows.forEach(function (r) {
        has[r.id] = !!r.has;
        var l = find(r.id);
        var want = !!r.has || (opts.preselectDefault && r.id === 'default');
        if (!l) lists.push({ id: r.id, name: r.name, count: r.count, checked: want });
        else {
          l.name = r.name;
          l.count = r.count;
          if (!touched[r.id]) l.checked = want;
        }
      });
      draw();
    }

    wrap.addEventListener('change', function (e) {
      var l = find(e.target.value);
      if (l) { l.checked = e.target.checked; touched[l.id] = true; }
      sync();
    });
    wrap.addEventListener('click', function (e) {
      if (e.target === wrap || e.target.closest('[data-x]')) close();
    });

    // Instant: render from the page's list cache, then refresh from the server.
    // core.openPicker loads the lazy chunk before open(), so this resolves at once.
    pvb._server.lazy().then(function (L) {
      if (!wrap) return;
      merge(L.getLists(vid));
      wrap.querySelectorAll('form input, form button').forEach(function (x) { x.disabled = false; });
      var first = ul.querySelector('input');
      if (first) first.focus();
      Promise.resolve(item.pending).then(function (r) {
        if (!wrap) return;
        if (item.pending) {
          if (!r) { err.textContent = 'This piece is not available.'; return; }
          vid = r.variantId;
          item.variantId = r.variantId;
          item.productId = r.productId;
          ready = true;
          sync();
        }
        return api('wishlist/list?variantId=' + encodeURIComponent(vid)).then(function (d) {
          if (wrap && d.ok && d.data) merge(d.data.lists);
        });
      });
    });

    // Optimistic create: the row shows at once with "Saving…"
    wrap.querySelector('form').addEventListener('submit', function (e) {
      e.preventDefault();
      var input = e.target.querySelector('input');
      var name = input.value.trim();
      if (!name) return;
      var row = { id: 'tmp' + (++tmpId), name: name, count: 0, checked: true, pending: true };
      lists.push(row);
      input.value = '';
      err.textContent = '';
      draw();
      api('wishlist/list', 'POST', { name: name }).then(function (d) {
        if (!wrap) return;
        if (!d.ok || !d.data || !d.data.list) {
          lists = lists.filter(function (l) { return l !== row; });
          err.textContent = d.error === 'LIST_NAME_TAKEN' ? 'You already have a list with that name.' :
            d.error === 'LIST_LIMIT' ? 'You have reached the list limit.' : 'Use 1 to 40 characters.';
          draw();
          return;
        }
        // The background refresh may already show this list: keep one row
        lists = lists.filter(function (l) { return l === row || l.id !== d.data.list.id; });
        row.id = d.data.list.id;
        row.name = d.data.list.name;
        row.pending = false;
        has[row.id] = false;
        touched[row.id] = true;
        pvb._server.lazy().then(function (L) { L.addList(row.id, row.name); });
        draw();
      });
    });

    okBtn.addEventListener('click', function () {
      var ch = changes();
      if (!ch.length) return;
      okBtn.disabled = true;
      okBtn.textContent = 'Saving…';
      var names = {};
      lists.forEach(function (l) { names[l.id] = l.name; });
      pvb._server.setLists(item, Object.assign({}, has), ch).then(function (done) {
        close();
        var added = done.filter(function (c) { return c.add; });
        var removed = done.filter(function (c) { return !c.add; });
        if (done.length < ch.length) pvb.toast('Some changes did not save. Try again.');
        else if (added.length) pvb.toast('Added to ' + added.length + (added.length === 1 ? ' list' : ' lists'), added.length === 1 ? added[0].id : '');
        else if (removed.length === 1) pvb.toast('Removed from ' + names[removed[0].id]);
        else pvb.toast('Removed from ' + removed.length + ' lists');
        pvb.dispatchEvent('pvb:lists-changed', { item: item, changes: done, names: names });
      });
    });
  }

  window.__pvbPicker = { open: open, close: close };
})();
