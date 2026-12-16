/**
 * PVB Launch UI (lazy): Second Opinion intro, How It Works and the save prompt.
 * Loaded by launch.js on first use.
 */
(function () {
  'use strict';

  if (window.__pvbLaunchUI) return;

  var S = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">';
  var ICON = {
    share: S + '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/></svg>',
    vote: S + '<path d="M12 20l-1-.9C6.6 15.2 4 12.8 4 9.8 4 7.7 5.7 6 7.800 6c1.8 0 3.3 1.100 4.200 2.400"/><path d="M15 15.500l2.200 2.200 4-4.400"/></svg>',
    cart: S + '<path d="M3 4h2.500l2 11h10.500l2-8H7"/><circle cx="9.500" cy="19.500" r="1.300"/><circle cx="17" cy="19.500" r="1.300"/></svg>',
    x: S + '<path d="M6 6l12 12M18 6L6 18"/></svg>',
    pers: S + '<circle cx="9" cy="8" r="3.500"/><path d="M2.500 20c0-3.600 2.900-6 6.500-6 1.400 0 2.600.3 3.600.9"/><path d="M18 21s-3.500-2.200-3.500-5a2 2 0 0 1 3.500-1.300 2 2 0 0 1 3.500 1.300c0 2.800-3.500 5-3.500 5z"/></svg>',
    heart: S + '<path d="M12 20s-7-4.400-7-10a4 4 0 0 1 7-2.600A4 4 0 0 1 19 10c0 5.600-7 10-7 10z"/></svg>'
  };
  var STEPS = [
    ['share', 'Share Your Wishlist', 'Send a private link to someone you trust.'],
    ['vote', 'They Vote', 'Love, Maybe or Pass. No account needed.'],
    ['cart', 'Your Cart Is Ready', 'What you both loved is ready in your cart.']
  ];

  function el(tag, cls, html) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html !== undefined) n.innerHTML = html;
    return n;
  }

  function steps() {
    var ol = el('ol', 'pvb-so-steps');
    STEPS.forEach(function (s, i) {
      ol.appendChild(el('li', 'pvb-so-step', '<span class="pvb-so-ic">' + ICON[s[0]] + '</span><span><b>' + (i + 1) + '. ' + s[1] + '</b><span>' + s[2] + '</span></span>'));
    });
    return ol;
  }

  var current = null;

  // Modal: bottom sheet on phones, centred on desktop
  function sheet(title, lead, buttons, extra, onClose) {
    var prev = document.activeElement;
    var ov = el('div', 'pvb-so-overlay');
    var box = el('div', 'pvb-so-box');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-labelledby', 'pvb-so-t');
    box.appendChild(el('span', 'pvb-so-grab'));
    var x = el('button', 'pvb-so-x', ICON.x);
    x.type = 'button';
    x.setAttribute('aria-label', 'Close');
    box.appendChild(x);
    box.appendChild(el('h2', 'pvb-so-t', title)).id = 'pvb-so-t';
    if (lead) box.appendChild(el('p', 'pvb-so-lead', lead));
    box.appendChild(steps());
    if (extra) box.appendChild(extra);
    var row = el('div', 'pvb-so-row');
    buttons.forEach(function (b) {
      var n = el('button', b.quiet ? 'pvb-so-q' : 'pvb-ui-btn ' + (b.primary ? 'pvb-ui-btn--primary' : 'pvb-ui-btn--glass'), b.label);
      n.type = 'button';
      n.addEventListener('click', function () { close(b.fn); });
      row.appendChild(n);
    });
    box.appendChild(row);
    ov.appendChild(box);
    document.body.appendChild(ov);
    window.__pvb.lockScroll();

    var done = false;
    function close(fn) {
      if (done) return;
      done = true;
      ov.dataset.open = 'false';
      document.removeEventListener('keydown', key, true);
      window.__pvb.unlockScroll();
      setTimeout(function () { ov.remove(); }, 200);
      if (prev && prev.focus && document.contains(prev)) prev.focus();
      current = null;
      (fn || onClose)();
    }
    function key(e) {
      if (e.key === 'Escape') { e.stopPropagation(); close(); return; }
      if (e.key !== 'Tab') return;
      var f = box.querySelectorAll('button');
      var first = f[0], last = f[f.length - 1];
      if (!box.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
    document.addEventListener('keydown', key, true);
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    x.addEventListener('click', function () { close(); });
    requestAnimationFrame(function () { ov.dataset.open = 'true'; row.lastChild.focus(); });
    current = ov;
  }

  function intro(api) {
    api.ev('intro_shown');
    sheet('New: Get a Second Opinion', 'Not sure about a piece? Ask someone before you buy.', [
      { label: 'Not Now', fn: function () { api.mark('intro'); api.ev('intro_dismiss'); } },
      { label: 'Try It', primary: true, fn: function () { api.mark('intro'); api.ev('intro_try'); api.startShare(); } }
    ], null, function () { api.mark('intro'); api.ev('intro_dismiss'); });
  }

  // Sample result card: Alex voted 3 of 5. Thumbnails are the shopper's own first pieces when known.
  function example(pvb) {
    var cards = {};
    try { cards = JSON.parse(sessionStorage.getItem('pvb:cards:v1') || '{}').cards || {}; } catch (e) { /* placeholders */ }
    var items = pvb.getShownItems().slice(0, 5);
    var tiles = '';
    for (var i = 0; i < 5; i++) {
      var c = items[i] && cards[pvb.toNumericId(items[i].variantId)];
      var u = c && c.i ? pvb.safeImageUrl((String(c.i).indexOf('//') === 0 ? 'https:' : '') + c.i) : '';
      tiles += '<span class="pvb-so-tl' + (i > 2 ? ' is-fade' : '') + '">' + (u ? '<img alt="" src="' + pvb.escapeHtml(u + (u.indexOf('?') > -1 ? '&' : '?') + 'width=120') + '">' : '') +
        '<i class="' + (i < 3 ? '' : i < 4 ? 'is-m' : 'is-p') + '">' + (i < 3 ? ICON.heart : i < 4 ? '?' : '\u00D7') + '</i></span>';
    }
    return el('div', 'pvb-so-exw', '<p class="pvb-so-wd">When they\u2019re done, you\u2019ll see:</p><div class="pvb-so-ex"><span class="pvb-so-tag">Example</span>' +
      '<div class="pvb-so-nt"><span class="pvb-so-av">' + ICON.pers + '</span><span class="pvb-so-nm"><b>Your partner</b> voted on your wishlist</span>' +
      '<span class="pvb-so-sc"><b>3 of 5</b><span>loved</span></span></div><div class="pvb-so-tls">' + tiles + '</div>' +
      '<p class="pvb-so-lg">\u2661 Love it \u00B7 ? Maybe \u00B7 \u00D7 Not for us</p>' +
      '<p class="pvb-so-ok">' + ICON.cart + 'Your cart is ready with the 3 loved pieces</p></div>');
  }

  function how(api) {
    api.ev('howitworks_open');
    sheet('How It Works', 'Second Opinion is part of your wishlist.', [
      { label: 'Get a Second Opinion', primary: true, fn: function () { api.startShare(); } }
    ], example(api.pvb), function () {});
  }

  // Small card above the save note
  function moment(api) {
    if (current) return;
    var c = el('div', 'pvb-so-mo');
    c.setAttribute('role', 'status');
    var msg = el('span', 'pvb-so-mo-m', 'Deciding with someone?');
    var go = el('button', '', 'Get a Second Opinion');
    go.type = 'button';
    var x = el('button', 'pvb-so-mo-x', ICON.x);
    x.type = 'button';
    x.setAttribute('aria-label', 'Close');
    c.appendChild(msg); c.appendChild(go); c.appendChild(x);
    document.body.appendChild(c);
    api.ev('moment_prompt_shown');
    var t = setTimeout(gone, 9000);
    function gone() { clearTimeout(t); c.classList.remove('is-on'); setTimeout(function () { c.remove(); }, 200); }
    go.addEventListener('click', function () { api.ev('moment_prompt_click'); gone(); api.startShare(); });
    x.addEventListener('click', gone);
    requestAnimationFrame(function () { c.classList.add('is-on'); });
  }

  window.__pvbLaunchUI = {
    open: function (kind, api) {
      if (current && kind !== 'moment') return;
      ({ intro: intro, how: how, moment: moment })[kind](api);
    }
  };
})();
