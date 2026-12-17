/**
 * PVB toast (lazy). One status card at a time: icon badge, text, optional
 * "View List" link or action button (Undo), and a close button.
 * Auto-hides after 4 s (6 s with a link or action), pauses on hover or focus.
 * Styles live in pvb-board.css (.pvb-ts*).
 */
(function () {
  'use strict';

  if (window.__pvbToast) return;

  var HIDE_MS = 4000;
  var LINK_MS = 6000;
  var ICONS = {
    ok: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    removed: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>',
    smart: '<path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"/>',
    warn: '<path d="M12 4l9 16H3zM12 10v4M12 17v.5"/>',
    error: '<path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7.5v5M12 16v.5"/>'
  };

  var el = null;
  var timer = null;
  var hideMs = HIDE_MS;

  function ensure() {
    if (el) return el;
    el = document.createElement('div');
    el.className = 'pvb-ts';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    document.body.appendChild(el);
    el.addEventListener('mouseenter', stop);
    el.addEventListener('focusin', stop);
    el.addEventListener('mouseleave', start);
    el.addEventListener('focusout', start);
    return el;
  }

  function hide() { if (el) el.classList.remove('is-on'); }
  function stop() { clearTimeout(timer); }
  function start() { stop(); timer = setTimeout(hide, hideMs); }

  function add(parent, tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    parent.appendChild(n);
    return n;
  }

  // variant: ok (default), removed, smart, warn, error
  // action: optional { label, fn } button (e.g. Undo)
  function show(text, href, action, variant) {
    var t = ensure();
    var v = ICONS[variant] ? variant : 'ok';
    t.textContent = '';
    t.dataset.v = v;
    hideMs = action || href ? LINK_MS : HIDE_MS;
    // One notice at a time: the newer one replaces the Second Opinion prompt
    var mo = document.querySelector('.pvb-so-mo');
    if (mo) mo.remove();
    var ic = add(t, 'span', 'pvb-ts-i');
    ic.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[v] + '</svg>';
    var m = add(t, 'span', 'pvb-ts-m', text);
    // The dot stays with its link, so a wrapped line never starts with a lone dot
    if (href) add(add(m, 'span', 'pvb-ts-w', ' \u00B7 '), 'a', '', variant === 'smart' || variant === 'view' ? 'View' : 'View List').href = href;
    if (action) {
      var b = add(add(m, 'span', 'pvb-ts-w', ' \u00B7 '), 'button', '', action.label);
      b.type = 'button';
      b.addEventListener('click', action.fn);
    }
    var x = add(t, 'button', 'pvb-ts-x');
    x.type = 'button';
    x.setAttribute('aria-label', 'Close');
    x.innerHTML = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
    x.addEventListener('click', hide);
    // Next frame so the transition runs on first show
    requestAnimationFrame(function () { t.classList.add('is-on'); });
    start();
  }

  // After an add to cart: re-render the theme's cart count (Section Rendering API)
  // and tell the theme with the usual events. Section id: app embed setting.
  function cart() {
    var d = document.querySelector('[data-pvb-drawer]');
    var id = (d && d.dataset.cartSection) || 'cart-icon-bubble';
    var root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
    // Both reads start together; the count shows as soon as the section arrives
    var sec = fetch(root + '?sections=' + encodeURIComponent(id)).then(function (r) { return r.json(); }).then(function (s) {
      var t = document.createElement('div');
      t.innerHTML = s[id] || '';
      var dst = document.getElementById(id) || document.getElementById('shopify-section-' + id);
      var src = t.querySelector('#' + id) || t.querySelector('.shopify-section') || t.firstElementChild;
      if (dst && src) dst.innerHTML = src.innerHTML;
    });
    var json = fetch(root + 'cart.js').then(function (r) { return r.json(); }).then(function (c) {
      ['cart:refresh', 'cart:updated'].forEach(function (n) {
        document.dispatchEvent(new CustomEvent(n, { bubbles: true, detail: { cart: c, source: 'pvb' } }));
      });
    });
    return Promise.all([sec, json]).catch(function () { /* the count updates on the next page load */ });
  }

  window.__pvbToast = { show: show, hide: hide, cart: cart };
})();
