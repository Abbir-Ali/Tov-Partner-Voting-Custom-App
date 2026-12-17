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
      (opts.smart ? '<p class="pvb-pk-sv"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 18a2 2 0 0 1 2 2a2 2 0 0 1 2-2a2 2 0 0 1-2-2a2 2 0 0 1-2 2zm0-12a2 2 0 0 1 2 2a2 2 0 0 1 2-2a2 2 0 0 1-2-2a2 2 0 0 1-2 2zM9 18a6 6 0 0 1 6-6a6 6 0 0 1-6-6a6 6 0 0 1-6 6a6 6 0 0 1 6 6z"/></svg><span class="l">You viewed this often, so it\u2019s in Saved for you.</span><span class="s">Viewed often, so it\u2019s in Saved for you.</span></p>' : '') +
      '<div class="pvb-pk-c"></div>' +
      '<ul class="pvb-pk-l"><li class="pvb-sk-line"></li><li class="pvb-sk-line"></li></ul>' +
      '<p class="pvb-pk-h" hidden>Uncheck a list to remove it.</p>' +
      '<p class="pvb-pk-e" role="alert"></p>' +
      '<div class="pvb-pk-a"><button class="pvb-pk-b" type="button" data-ok disabled>Save</button></div>' +
      (opts.smart ? '<button type="button" class="pvb-pk-rm" data-rm><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>Remove from Saved for you</button>' : '') + '</div>';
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
    var cx;
    var cap = 0, ask = '', L0 = null;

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
      if (src) wrap.querySelector('.pvb-pk-img').innerHTML = '<img alt="" src="' + esc(pvb.sized(pvb.safeImageUrl(src), 160)) + '">';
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
        // At the list limit every own list can be deleted (asks first)
        var del = cap && lists.length >= cap && l.id !== 'default' && !l.pending;
        if (del && ask === l.id) return '<li class="pvb-pk-q"><span>Delete \u201C' + esc(l.name) + '\u201D? ' + (l.count ? 'It has ' + l.count + (l.count === 1 ? ' piece; it stays' : ' pieces; they stay') + ' in your other lists only if saved there.' : 'It has no pieces.') +
          '</span><button type="button" class="pvb-pk-b pvb-pk-g" data-keep>Keep</button><button type="button" class="pvb-pk-b pvb-pk-dg" data-yes="' + esc(l.id) + '">Delete</button></li>';
        return '<li><label><input type="checkbox" value="' + esc(l.id) + '"' + (l.checked ? ' checked' : '') +
          (l.pending || f ? ' disabled' : '') + '>' + esc(l.name) + '<em>' + (l.pending ? 'Saving…' : f ? 'Full' : l.count) + '</em></label>' +
          (del ? '<button type="button" class="pvb-pk-del" data-del="' + esc(l.id) + '" aria-label="Delete list ' + esc(l.name) + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg></button>' : '') + '</li>';
      }).join('');
      if (fl) err.textContent = 'This list is full (' + max + ' pieces). Remove a piece to add another.';
      sync();
    }
    // Save stays enabled while something changed
    // Button label follows the change: add, remove or both
    function sync() {
      var c = changes();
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
      wrap.classList.remove('pvb-pk-cm');
      sync();
    });
    wrap.addEventListener('click', function (e) {
      if ((e.target === wrap || e.target.closest('[data-x]'))) return close();
      if (e.target.closest('[data-rm]')) {
        var back = { variantId: item.variantId, productId: item.productId, handle: item.handle, saveType: 'smart' };
        close();
        pvb.removeItem(vid, item.productId);
        pvb.toast('Removed from Saved for you', undefined, { variant: 'removed', action: { label: 'Undo', fn: function () { pvb.addItem(back); window.__pvbToast.hide(); } } });
        return;
      }
      var b = e.target.closest('[data-del],[data-keep],[data-yes]');
      if (!b) return;
      ask = b.getAttribute('data-del') || '';
      var id = b.getAttribute('data-yes');
      if (!id) return draw();
      b.disabled = true;
      L0.del(id).then(function (ok) {
        if (!wrap) return;
        if (ok) { lists = lists.filter(function (l) { return l.id !== id; }); delete has[id]; ask = ''; L0.createForm(wrap.querySelector('.pvb-pk-c'), cx); }
        else err.textContent = 'Could not delete the list. Try again.';
        draw();
      });
    });

    // Instant: render from the page's list cache, then refresh from the server.
    // core.openPicker loads the lazy chunk before open(), so this resolves at once.
    pvb._server.lazy().then(function (L) {
      if (!wrap) return;
      L0 = L;
      cap = L.maxLists();
      merge(L.getLists(vid));
      // New list (create and save) and delete live in the lazy chunk (keeps this bundle small)
      cx = {
        rows: function (v) { if (v) lists = v; return lists; },
        draw: draw,
        err: function (t) { err.textContent = t; },
        has: has,
        touched: touched,
        save: function () { return save(true); },
        mode: function (on) { wrap.classList.toggle('pvb-pk-cm', on); },
        alive: function () { return !!wrap; }
      };
      L.createForm(wrap.querySelector('.pvb-pk-c'), cx);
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

    function save(force) {
      var ch = changes();
      if (!ch.length || (!ready && force !== true)) return;
      // Instant: the dialog closes and every surface updates now; the save runs in the background
      var names = {};
      lists.forEach(function (l) { names[l.id] = l.name; });
      var h = Object.assign({}, has);
      var saved = pvb._server.setLists(item, h, ch);
      close();
      var added = ch.filter(function (c) { return c.add; });
      var removed = ch.filter(function (c) { return !c.add; });
      if (added.length) pvb.toast(added.length === 1 ? 'Saved to ' + names[added[0].id] : 'Saved to ' + added.length + ' lists', added.length === 1 ? added[0].id : '');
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
    }
    okBtn.addEventListener('click', save);
  }

  window.__pvbPicker = { open: open, close: close };
})();
