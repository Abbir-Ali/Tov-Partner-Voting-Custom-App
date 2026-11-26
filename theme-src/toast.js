/**
 * PVB toast (lazy). Bottom-center status message with an optional
 * "View List" link. Auto-hides after 4 s, pauses on hover or focus.
 */
(function () {
  'use strict';

  if (window.__pvbToast) return;

  var HIDE_MS = 4000;
  var CSS = '.pvb-ts{position:fixed;left:50%;bottom:24px;z-index:2147483001;transform:translate(-50%,16px);opacity:0;' +
    'transition:opacity .2s,transform .2s;max-width:calc(100vw - 32px);display:flex;align-items:center;gap:12px;' +
    'background:#3F3D3E;color:#FEFBF6;border-radius:999px;padding:12px 20px;font:600 13px/1.3 Montserrat,Helvetica,Arial,sans-serif;' +
    'box-shadow:0 6px 20px rgba(63,61,62,.25)}' +
    '.pvb-ts.is-on{opacity:1;transform:translate(-50%,0)}' +
    '.pvb-ts a,.pvb-ts button{color:#FEFBF6;font:700 12px/1.3 Montserrat,Helvetica,Arial,sans-serif;text-transform:uppercase;letter-spacing:.045em;white-space:nowrap;' +
    'background:none;border:0;padding:0;cursor:pointer;text-decoration:underline}' +
    '@media (prefers-reduced-motion:reduce){.pvb-ts{transition:none;transform:translate(-50%,0)}}';

  var el = null;
  var timer = null;

  function ensure() {
    if (el) return el;
    var st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);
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
  // Longer when there is an action (Undo), so keyboard and screen reader users can reach it
  var hideMs = HIDE_MS;
  function start() { stop(); timer = setTimeout(hide, hideMs); }

  // action: optional { label, fn } button (e.g. Undo)
  function show(text, href, action) {
    var t = ensure();
    t.textContent = text;
    hideMs = action ? HIDE_MS * 2 : HIDE_MS;
    if (href) {
      t.appendChild(document.createTextNode('·'));
      var a = document.createElement('a');
      a.href = href;
      a.textContent = 'View List';
      t.appendChild(a);
    }
    if (action) {
      t.appendChild(document.createTextNode('·'));
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = action.label;
      b.addEventListener('click', action.fn);
      t.appendChild(b);
    }
    // Next frame so the transition runs on first show
    requestAnimationFrame(function () { t.classList.add('is-on'); });
    start();
  }

  window.__pvbToast = { show: show, hide: hide };
})();
