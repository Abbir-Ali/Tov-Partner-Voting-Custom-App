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
      '<i class="pvb-pk-grab" aria-hidden="true"></i>' +
      '<div class="pvb-pk-top"><div class="pvb-pk-img"></div><div class="pvb-pk-ti">' +
      '<h2 id="pvb-pk-h">Add to List</h2>' +
      '<p class="pvb-pk-t">' + esc(item.title) + '</p><p class="pvb-pk-s">' + esc(item.variantTitle && item.variantTitle !== 'Default Title' ? item.variantTitle : '') + '</p></div>' +
      '<button class="pvb-pk-x" type="button" data-x aria-label="Close"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></button></div>' +
      '<ul class="pvb-pk-l"><li class="pvb-sk-line"></li><li class="pvb-sk-line"></li></ul>' +
      '<p class="pvb-pk-h" hidden>Uncheck a list to remove it.</p>' +
      '<div class="pvb-pk-c"></div>' +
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
    var hint = wrap.querySelector('.pvb-pk-h');
    var err = wrap.querySelector('.pvb-pk-e');
    var vid = pvb.toNumericId(item.variantId);
    // item.pending: variant still resolving (empty collection heart); OK waits for it
    var ready = !item.pending;
    var lists = [];
    var has = {};
    var touched = {};

    // Thumbnail, variant and price from the product JSON (cached); placeholder until then
    function fill() {
      if (!item.variantId) return; // collection heart: variant still resolving
      var w = wrap;
      pvb.fetchProduct(item.handle).then(function (p) {
      var v = p && w === wrap && pvb.findVariant(p, item.variantId);
      if (!v) { wrap.classList.add('pvb-pk-nf'); return; }
      var src = (v.featured_image && v.featured_image.src) || p.featured_image;
      var mf = (document.querySelector('[data-money-format]') || { dataset: {} }).dataset.moneyFormat;
      var t = wrap.querySelector('.pvb-pk-s');
      var name = v.title && v.title !== 'Default Title' ? v.title + ' \u00B7 ' : '';
      t.textContent = name + pvb.formatMoney(v.price, mf);
      if (src) wrap.querySelector('.pvb-pk-img').innerHTML = '<img alt="" src="' + esc(pvb.safeImageUrl(src)) + '">';
      });
    }
    fill();

    function find(id) { return lists.filter(function (l) { return l.id === id; })[0]; }

    function changes() {
      return lists.filter(function (l) { return !l.pending && l.checked !== !!has[l.id]; })
        .map(function (l) { return { id: l.id, add: l.checked }; });
    }

    function draw() {
      // The limit counts pieces across all lists
      var max = pvb.getMaxItems(), fl = 0;
      var all = lists.reduce(function (n, l) { return n + (l.pending ? 0 : l.count); }, 0);
      ul.innerHTML = lists.map(function (l) {
        // A full list takes no more pieces: say so before the tap
        var f = !l.checked && !has[l.id] && all >= max;
        if (f) fl++;
        return '<li><label><input type="checkbox" value="' + esc(l.id) + '"' + (l.checked ? ' checked' : '') +
          (l.pending || f ? ' disabled' : '') + '>' + esc(l.name) + '<em>' + (l.pending ? 'Saving…' : f ? 'Full' : l.count) + '</em></label></li>';
      }).join('');
      if (fl) err.textContent = 'This list is full (' + max + ' pieces). Remove a piece to add another.';
      sync();
    }

    // Button label follows the change: add, remove or both
    function sync() {
      var c = changes();
      var add = c.some(function (x) { return x.add; });
      var rem = c.some(function (x) { return !x.add; });
      okBtn.textContent = rem ? (add ? 'Save Changes' : 'Remove') : 'Add to List';
      okBtn.disabled = !ready || !c.length || lists.some(function (l) { return l.pending; });
      hint.hidden = !lists.some(function (l) { return has[l.id]; });
    }

    // Server or cache rows -> picker rows; untouched boxes follow the latest data
    function merge(rows) {
      rows.forEach(function (r) {
        has[r.id] = !!r.has;
        var l = find(r.id);
        var want = !!(r.has || (opts.preselectDefault && r.id === 'default'));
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
      if ((e.target === wrap || e.target.closest('[data-x]'))) close();
    });

    // Instant: render from the page's list cache, then refresh from the server.
    // core.openPicker loads the lazy chunk before open(), so this resolves at once.
    pvb._server.lazy().then(function (L) {
      if (!wrap) return;
      merge(L.getLists(vid));
      // Create New List lives in the lazy chunk (keeps this bundle small)
      L.createForm(wrap.querySelector('.pvb-pk-c'), {
        rows: function (v) { if (v) lists = v; return lists; },
        draw: draw,
        err: function (t) { err.textContent = t; },
        has: has,
        touched: touched,
        alive: function () { return !!wrap; }
      });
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
          fill();
          sync();
        }
        return api('wishlist/list?variantId=' + encodeURIComponent(vid)).then(function (d) {
          if (wrap && d.ok && d.data && !L.recent()) merge(d.data.lists);
        });
      });
    });

    okBtn.addEventListener('click', function () {
      var ch = changes();
      if (!ch.length) return;
      // Instant: the dialog closes and every surface updates now; the save runs in the background
      var names = {};
      lists.forEach(function (l) { names[l.id] = l.name; });
      var h = Object.assign({}, has);
      var saved = pvb._server.setLists(item, h, ch);
      close();
      var added = ch.filter(function (c) { return c.add; });
      var removed = ch.filter(function (c) { return !c.add; });
      if (added.length) pvb.toast('Added to ' + added.length + (added.length === 1 ? ' list' : ' lists'), added.length === 1 ? added[0].id : '');
      else {
        // Undo puts the piece back in the lists it just left, at once
        pvb.toast('Removed from ' + (removed.length === 1 ? names[removed[0].id] : removed.length + ' lists'), undefined, { variant: 'removed', action: { label: 'Undo', fn: function () {
          var back = removed.map(function (c) { return { id: c.id, add: true }; });
          pvb._server.setLists(item, h, back);
          pvb.dispatchEvent('pvb:lists-changed', { item: item, changes: back, names: names });
          window.__pvbToast.hide();
        } } });
      }
      pvb.dispatchEvent('pvb:lists-changed', { item: item, changes: ch, names: names });
      // Analytics (pixel): one event per direction for this piece
      // Only what the server accepted counts
      saved.then(function (done) {
        var ev = { productId: pvb.toNumericId(item.productId), variantId: pvb.toNumericId(item.variantId), source: 'picker' };
        if (done.some(function (c) { return c.add; })) { pvb.publishEvent('wishlist_add', ev); if (item.onSaved) item.onSaved(); }
        if (done.some(function (c) { return !c.add; })) pvb.publishEvent('wishlist_remove', ev);
      });
    });
  }

  window.__pvbPicker = { open: open, close: close };
})();
