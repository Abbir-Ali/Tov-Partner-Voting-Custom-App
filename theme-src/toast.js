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
    '.pvb-ts a{color:#FEFBF6;font-weight:700;text-transform:uppercase;letter-spacing:.045em;font-size:12px;white-space:nowrap}' +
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
  function start() { stop(); timer = setTimeout(hide, HIDE_MS); }

  function show(text, href) {
    var t = ensure();
    t.textContent = text;
    if (href) {
      t.appendChild(document.createTextNode('·'));
      var a = document.createElement('a');
      a.href = href;
      a.textContent = 'View List';
      t.appendChild(a);
    }
    // Next frame so the transition runs on first show
    requestAnimationFrame(function () { t.classList.add('is-on'); });
    start();
  }

  window.__pvbToast = { show: show, hide: hide };
})();
