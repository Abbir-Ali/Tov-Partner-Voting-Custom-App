/**
 * PVB Share: share sheet UI and POST logic.
 * Lazy-loaded on first tap of "Get a Second Opinion".
 * Requires core.js (window.__pvb).
 */
(function () {
  'use strict';

  if (window.__pvbShare) return;
  window.__pvbShare = true;

  var pvb = window.__pvb;
  if (!pvb) return;

  // Storage keys
  var OWNER_KEY = 'pvb:owner:v1';
  var SHARES_KEY = 'pvb:shares:v1';

  // Module state
  var sheetOverlay = null;
  var formElement = null;
  // Form state kept while the sheet is open: names, picked pieces
  var S = { names: [], picked: {} };
  var submitButton = null;
  var lastFocusedElement = null;
  var isSubmitting = false;
  var currentShareData = null;
  var sheetIsOpen = false;
  var spriteInjected = false;
  // List share: { items, source, listRef }; null = drawer board
  var src = null;
  function its() { return src ? src.items : pvb.getItems(); }

  var config = {
    shopName: '',
    customerFirstName: '',
    customerEmail: '',
    isLoggedIn: false,
    allowHidePrices: true,
    hidePricesDefault: false,
    allowGroupLinks: true,
    maxItemsPerBoard: 12
  };

  // Inject icon sprite once
  function ensureSprite() {
    if (spriteInjected) return;
    spriteInjected = true;
    var s = document.createElement('div');
    s.innerHTML = '<svg width="0" height="0" style="position:absolute" aria-hidden="true">' +
      '<symbol id="pvb-i-wa" viewBox="0 0 24 24"><path d="M12 3.2a8.7 8.7 0 0 0-7.5 13.1L3.3 20.7l4.5-1.2A8.7 8.7 0 1 0 12 3.2z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M9.2 7.9c.3-.6.6-.6.9-.6h.6c.2 0 .4 0 .6.5l.8 1.8c.1.2.1.4 0 .6l-.6.8c-.1.2-.1.4 0 .6.4.8 1 1.5 1.7 2 .3.3.7.5 1 .6.2.1.4.1.6-.1l.8-.9c.2-.2.4-.2.6-.1l1.7.8c.3.1.4.3.4.5 0 .8-.6 1.9-1.6 2.1-.9.2-2.1 0-3.9-1.1-1.7-1-3.1-2.6-3.8-4.2-.6-1.4-.3-2.6.2-3.3z" fill="currentColor"/></symbol>' +
      '<symbol id="pvb-i-sms" viewBox="0 0 24 24"><path d="M4 5.5h16v10.5H10l-5 4v-4H4z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M8 10.5h.01M12 10.5h.01M16 10.5h.01" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></symbol>' +
      '<symbol id="pvb-i-mail" viewBox="0 0 24 24"><rect x="3.5" y="5.5" width="17" height="13" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M4 7l8 6 8-6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></symbol>' +
      '<symbol id="pvb-i-link" viewBox="0 0 24 24"><path d="M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></symbol>' +
      '<symbol id="pvb-i-copy" viewBox="0 0 24 24"><rect x="8" y="8" width="12" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M16 8V5.5a1.5 1.5 0 0 0-1.5-1.5h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8" fill="none" stroke="currentColor" stroke-width="1.8"/></symbol>' +
      '<symbol id="pvb-i-chev" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></symbol>' +
      '<symbol id="pvb-i-back" viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></symbol>' +
      '<symbol id="pvb-i-x" viewBox="0 0 24 24"><path d="M7 7l10 10M17 7L7 17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></symbol>' +
      '<symbol id="pvb-i-check" viewBox="0 0 24 24"><path d="M6 12.5l4 4 8-9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></symbol>' +
      '</svg>';
    document.body.appendChild(s.firstChild);
  }

  function loadConfig() {
    var d = document.querySelector('[data-pvb-drawer]');
    if (!d) return;
    config.shopName = d.dataset.shopName || '';
    config.customerFirstName = d.dataset.customerFirstName || '';
    config.customerEmail = d.dataset.customerEmail || '';
    config.isLoggedIn = d.dataset.loggedIn === 'true';
    config.allowHidePrices = d.dataset.allowHidePrices !== 'false';
    config.hidePricesDefault = d.dataset.hidePricesDefault === 'true';
    config.allowGroupLinks = d.dataset.allowGroupLinks !== 'false';
    var maxItems = parseInt(d.dataset.maxItems, 10);
    if (maxItems > 0) config.maxItemsPerBoard = maxItems;
  }

  // Owner name storage
  function getOwnerName() {
    try { return localStorage.getItem(OWNER_KEY) || ''; } catch (e) { return ''; }
  }
  function saveOwnerName(name) {
    try { localStorage.setItem(OWNER_KEY, name); } catch (e) { /* storage unavailable */ }
  }

  // Share history storage
  function getShareHistory() {
    try {
      var raw = localStorage.getItem(SHARES_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (e) { /* parse error */ }
    return [];
  }
  function saveShareToHistory(data) {
    try {
      var history = getShareHistory();
      history.unshift({
        voterNames: data.voterNames || [data.partnerFirstName],
        voterAvatars: data.voterAvatars || [],
        hasGroupLink: data.hasGroupLink || false,
        resultsUrl: data.resultsUrl,
        count: data.count,
        sharedAt: Date.now()
      });
      if (history.length > 10) history.length = 10;
      localStorage.setItem(SHARES_KEY, JSON.stringify(history));
    } catch (e) { /* storage unavailable */ }
  }

  // DOM helpers
  function el(tag, cls, attrs) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (attrs) for (var k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }
  function icon(id, w, h, color) {
    return '<svg width="' + (w || 24) + '" height="' + (h || 24) + '" style="color:' + (color || 'currentColor') + '" aria-hidden="true"><use href="#pvb-i-' + id + '"/></svg>';
  }

  function handleInputFocus(e) {
    var input = e.target;
    if (window.innerWidth >= 750) return;
    setTimeout(function () {
      if (document.activeElement === input) input.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 300);
  }

  // Build share sheet DOM
  function buildSheet() {
    if (sheetOverlay) return sheetOverlay;
    ensureSprite();
    var drawer = document.querySelector('[data-pvb-drawer]');
    if (!drawer) return null;

    var ownerName = config.customerFirstName || getOwnerName();
    var emailRequired = !config.isLoggedIn;
    var known = config.isLoggedIn && !!config.customerFirstName;

    var overlay = el('div', 'pvb-share-overlay');
    overlay.dataset.open = 'false';
    var panel = el('div', 'pvb-share-panel', { role: 'dialog', 'aria-modal': 'true', tabindex: '-1' });
    panel.appendChild(el('div', 'pvb-share-handle'));

    var header = el('div', 'pvb-share-header');
    var back = el('button', 'pvb-share-close pvb-sh-back', { type: 'button', 'aria-label': 'Back' });
    back.innerHTML = icon('back', 16, 16, '#3F3D3E');
    back.style.display = 'none';
    header.appendChild(back);
    var hd = el('div', 'pvb-sh-hd');
    hd.appendChild(el('p', 'pvb-sh-eyebrow'));
    hd.appendChild(el('h2', 'pvb-share-title'));
    header.appendChild(hd);
    var how = el('button', 'pvb-share-how', { type: 'button', 'data-pvb-how': '' });
    how.textContent = 'How It Works';
    header.appendChild(how);
    var closeBtn = el('button', 'pvb-share-close pvb-sh-close', { type: 'button', 'aria-label': 'Close' });
    closeBtn.innerHTML = icon('x', 16, 16, '#3F3D3E');
    header.appendChild(closeBtn);
    panel.appendChild(header);

    var body = el('div', 'pvb-share-body');
    var form = el('form', 'pvb-share-form', { id: 'pvb-share-form', novalidate: '' });
    form.innerHTML =
      '<div class="pvb-field"><label class="pvb-field-label" for="pvb-name-input" data-required>Who should vote?</label>' +
      '<div class="pvb-chips" id="pvb-chips"><input class="pvb-chip-in" id="pvb-name-input" name="voterNames" type="text" maxlength="31" placeholder="Add a first name" autocomplete="off">' +
      '<button type="button" class="pvb-chip-add" id="pvb-add-name">Add</button></div>' +
      '<span class="pvb-field-hint"><span>Up to 5 people. Each gets their own vote.</span></span>' +
      '<span class="pvb-field-error" id="pvb-voter-names-error"></span></div>' +
      '<div class="pvb-field"><label class="pvb-field-label" for="pvb-note">Add a note</label>' +
      '<textarea class="pvb-field-input pvb-field-textarea" id="pvb-note" name="note" maxlength="280" rows="2" placeholder="Which one works for the living room?"></textarea>' +
      '<span class="pvb-field-hint"><span></span><span class="pvb-char-counter" id="pvb-char-counter">0/280</span></span></div>' +
      '<div class="pvb-field" id="pvb-pcs"><div class="pvb-pcs-h"><span class="pvb-field-label">Pieces to share</span><span id="pvb-pcs-n"></span></div>' +
      '<div class="pvb-pcs-row" id="pvb-pcs-row"></div>' +
      '<span class="pvb-field-hint"><span>Only the pieces you pick are sent. Your wishlist stays the same.</span></span></div>' +
      '<div class="pvb-mo"><button type="button" class="pvb-mo-h" id="pvb-mo-h" aria-expanded="false"><span><b>More options</b><i>Hide prices, group link, name</i></span>' + icon('chev', 18, 18) + '</button>' +
      '<div class="pvb-mo-b" id="pvb-mo-b" hidden>' +
      '<div class="pvb-field"><label class="pvb-field-label" for="pvb-board-name">Name this wishlist</label>' +
      '<input class="pvb-field-input" type="text" id="pvb-board-name" name="boardName" maxlength="60" placeholder="Living Room Ideas"></div>' +
      '<div class="pvb-field pvb-field-toggle" id="pvb-group-field"' + (config.allowGroupLinks ? '' : ' style="display:none"') + '><label class="pvb-toggle-row"><span class="pvb-toggle-text">Also make a group link</span>' +
      '<input type="checkbox" name="groupVoting" id="pvb-group-voting" class="pvb-toggle-input"><span class="pvb-toggle-switch"></span></label>' +
      '<span class="pvb-toggle-hint" id="pvb-group-hint">Anyone with it can vote once.</span></div>' +
      '<div class="pvb-field pvb-field-toggle"' + (config.allowHidePrices ? '' : ' style="display:none"') + '><label class="pvb-toggle-row"><span class="pvb-toggle-text">Hide prices from voters</span>' +
      '<input type="checkbox" name="hidePrices" id="pvb-hide-prices" class="pvb-toggle-input"' + (config.hidePricesDefault ? ' checked' : '') + '><span class="pvb-toggle-switch"></span></label>' +
      '<span class="pvb-toggle-hint">They see the pieces, not the prices.</span></div></div></div>' +
      '<p class="pvb-sh-as" id="pvb-owner-as"' + (known ? '' : ' style="display:none"') + '>Sending as <b></b> · <button type="button" id="pvb-owner-change">Change</button></p>' +
      '<div id="pvb-owner-edit"' + (known ? ' style="display:none"' : '') + '>' +
      '<div class="pvb-field"><label class="pvb-field-label" for="pvb-owner-name" data-required>Your first name</label>' +
      '<input class="pvb-field-input" type="text" id="pvb-owner-name" name="ownerFirstName" maxlength="40" required>' +
      '<span class="pvb-field-error" id="pvb-owner-first-name-error"></span></div>' +
      '<div class="pvb-field"><label class="pvb-field-label" for="pvb-owner-email"' + (emailRequired ? ' data-required' : '') + '>Your email</label>' +
      '<input class="pvb-field-input" type="email" id="pvb-owner-email" name="ownerEmail" maxlength="254"' + (emailRequired ? ' required' : '') + '>' +
      '<span class="pvb-field-error" id="pvb-owner-email-error"></span></div></div>' +
      '<div class="pvb-share-error" id="pvb-general-error"></div><div class="pvb-share-limit-note" id="pvb-limit-note"></div><div class="pvb-ineligible-list" id="pvb-ineligible"></div>';
    body.appendChild(form);
    body.appendChild(el('div', 'pvb-share-channels', { id: 'pvb-channels' }));
    panel.appendChild(body);

    var footer = el('div', 'pvb-share-footer', { id: 'pvb-footer' });
    var submit = el('button', 'pvb-share-submit', { type: 'submit', form: 'pvb-share-form', id: 'pvb-submit' });
    submit.textContent = 'Create Link';
    footer.appendChild(submit);
    panel.appendChild(footer);
    overlay.appendChild(panel);
    drawer.appendChild(overlay);

    sheetOverlay = overlay;
    formElement = form;
    submitButton = submit;
    $('pvb-owner-name').value = ownerName;
    $('pvb-owner-email').value = config.customerEmail || '';
    if (known) form.querySelector('.pvb-sh-as b').textContent = config.customerFirstName;

    overlay.addEventListener('click', function (e) { if (e.target === overlay) closeSheet(); });
    closeBtn.addEventListener('click', closeSheet);
    back.addEventListener('click', function () { goStep(1); });
    $('pvb-note').addEventListener('input', function () { $('pvb-char-counter').textContent = this.value.length + '/280'; });
    $('pvb-owner-change').addEventListener('click', function () {
      $('pvb-owner-as').style.display = 'none';
      $('pvb-owner-edit').style.display = '';
      $('pvb-owner-name').focus();
    });
    $('pvb-mo-h').addEventListener('click', function () {
      var open = this.getAttribute('aria-expanded') !== 'true';
      this.setAttribute('aria-expanded', open ? 'true' : 'false');
      $('pvb-mo-b').hidden = !open;
    });
    var nameIn = $('pvb-name-input');
    nameIn.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); addName(); }
      else if (e.key === 'Backspace' && !nameIn.value && S.names.length) { S.names.pop(); renderChips(); }
    });
    nameIn.addEventListener('input', function () {
      if (nameIn.value.indexOf(',') !== -1) addName(false);
      else clearFieldErrors();
    });
    $('pvb-add-name').addEventListener('click', function () { addName(); nameIn.focus(); });
    $('pvb-group-voting').addEventListener('change', updateSubmitText);
    form.querySelectorAll('input, textarea').forEach(function (i) { i.addEventListener('focus', handleInputFocus); });
    form.addEventListener('submit', function (e) { e.preventDefault(); submitShare(); });
    document.addEventListener('keydown', function (e) {
      if (sheetOverlay && sheetOverlay.dataset.open === 'true') {
        if (e.key === 'Escape') { e.stopPropagation(); closeSheet(); }
        if (e.key === 'Tab') trapFocus(e);
      }
    });
    return sheetOverlay;
  }

  function $(id) { return sheetOverlay.querySelector('#' + id); }
  function nid(v) { return pvb.toNumericId(v); }

  // ---- Step 1: names as chips ----
  function renderChips() {
    var box = $('pvb-chips');
    box.querySelectorAll('.pvb-chip').forEach(function (c) { c.remove(); });
    var input = $('pvb-name-input');
    S.names.forEach(function (n, i) {
      var c = el('span', 'pvb-chip');
      c.appendChild(document.createTextNode(n));
      var x = el('button', '', { type: 'button', 'aria-label': 'Remove ' + n });
      x.innerHTML = icon('x', 12, 12);
      x.addEventListener('click', function () { S.names.splice(i, 1); renderChips(); });
      c.appendChild(x);
      box.insertBefore(c, input);
    });
    var full = S.names.length >= 5;
    input.style.display = full ? 'none' : '';
    $('pvb-add-name').disabled = full;
    var g = $('pvb-group-voting');
    g.disabled = full;
    if (full) g.checked = false;
    $('pvb-group-field').classList.toggle('pvb-toggle-disabled', full);
    $('pvb-group-hint').textContent = full ? 'Remove a name to add a group link.' : 'Anyone with it can vote once.';
    updateSubmitText();
  }

  // Turns typed text into chips. A comma ends a name; unless `all`, the text after the last comma stays typed.
  function addName(all) {
    var input = $('pvb-name-input');
    var parts = input.value.split(',');
    var keep = all === false ? parts.pop() : '';
    var good = true;
    parts.forEach(function (raw) {
      var v = raw.trim().slice(0, 30);
      if (!v || !good) return;
      if (S.names.length >= 5) { showFieldError('voterNames', 'Up to 5 people.'); good = false; return; }
      if (S.names.some(function (n) { return n.toLowerCase() === v.toLowerCase(); })) {
        showFieldError('voterNames', 'Use a different name for each person.');
        good = false;
        return;
      }
      S.names.push(v);
    });
    input.value = good ? keep.replace(/^\s+/, '') : input.value;
    if (good) clearFieldErrors();
    renderChips();
    return good;
  }

  function updateSubmitText() {
    var g = $('pvb-group-voting');
    var n = (S.names.length || 1) + (g && g.checked ? 1 : 0);
    submitButton.textContent = n === 1 ? 'Create Link' : 'Create ' + n + ' Links';
  }

  // ---- Step 1: pieces to share (this share only, the wishlist is never changed) ----
  function renderPieces() {
    var row = $('pvb-pcs-row');
    row.innerHTML = '';
    var all = its();
    all.forEach(function (it) {
      var id = nid(it.variantId);
      var b = el('button', 'pvb-pc', { type: 'button', 'aria-pressed': S.picked[id] ? 'true' : 'false', 'aria-label': 'Piece' });
      b.dataset.vid = id;
      var im = el('span', 'pvb-pc-img');
      b.appendChild(im);
      var ck = el('span', 'pvb-pc-ck');
      ck.innerHTML = icon('check', 12, 12);
      b.appendChild(ck);
      b.addEventListener('click', function () {
        if (S.picked[id] && pickedCount() === 1) return;
        S.picked[id] = !S.picked[id];
        b.setAttribute('aria-pressed', S.picked[id] ? 'true' : 'false');
        countPieces();
      });
      row.appendChild(b);
      pvb.fetchProduct(it.handle).then(function (p) {
        if (!p) return;
        b.setAttribute('aria-label', p.title || 'Piece');
        var v = pvb.findVariant(p, it.variantId);
        var u = pvb.safeImageUrl((v && v.featured_image && v.featured_image.src) || p.featured_image);
        if (!u) return;
        var i = el('img');
        i.src = pvb.sized ? pvb.sized(u, 160) : u;
        i.alt = '';
        im.appendChild(i);
      });
    });
    countPieces();
  }
  function pickedCount() {
    return its().filter(function (it) { return S.picked[nid(it.variantId)]; }).length;
  }
  function countPieces() {
    $('pvb-pcs-n').textContent = pickedCount() + ' of ' + its().length;
  }

  // ---- Open / close ----
  function showPiece() {
    var body = sheetOverlay.querySelector('.pvb-share-body');
    var old = body.querySelector('.pvb-share-piece');
    if (old) old.remove();
    if (!src || src.source || !src.items.length) return;
    var it = src.items[0];
    var row = el('div', 'pvb-share-piece');
    var img = el('span', 'pvb-sp-img');
    var txt = el('span', 'pvb-sp-t');
    var t = el('b');
    var v = el('i');
    txt.appendChild(t);
    txt.appendChild(v);
    var n = el('em');
    n.textContent = src.items.length === 1 ? '1 Piece' : src.items.length + ' Pieces';
    row.appendChild(img);
    row.appendChild(txt);
    row.appendChild(n);
    body.insertBefore(row, body.firstChild);
    pvb.fetchProduct(it.handle).then(function (p) {
      if (!p) return;
      t.textContent = p.title || '';
      var variant = pvb.findVariant(p, it.variantId);
      v.textContent = variant && variant.title && variant.title !== 'Default Title' ? variant.title : '';
      var url = pvb.safeImageUrl((variant && variant.featured_image && variant.featured_image.src) || p.featured_image);
      if (url) {
        var im = el('img');
        im.src = url;
        im.alt = '';
        img.appendChild(im);
      }
    });
  }

  function openSheet(e) {
    if (sheetIsOpen) return;
    src = e && e.detail && e.detail.items ? e.detail : null;
    loadConfig();
    buildSheet();
    showPiece();
    resetForm();
    S.picked = {};
    var want = src && src.picked && src.picked.length ? src.picked.map(nid) : null;
    its().forEach(function (it) {
      var id = nid(it.variantId);
      S.picked[id] = !want || want.indexOf(id) !== -1;
    });
    if (!pickedCount()) its().forEach(function (it) { S.picked[nid(it.variantId)] = true; });
    var multi = its().length > 1 && (!src || src.source);
    $('pvb-pcs').style.display = multi ? '' : 'none';
    renderPieces();
    renderChips();
    sheetOverlay.dataset.open = 'true';
    sheetIsOpen = true;
    goStep(1);
    lastFocusedElement = document.activeElement;
    sheetOverlay.querySelector('.pvb-share-panel').focus();
    pvb.lockScroll();
    pvb.dispatchEvent('pvb:share-open', { count: its().length });
    pvb.publishEvent('share_open', { count: its().length });
  }

  function resetForm() {
    S.names = [];
    currentShareData = null;
    formElement.reset();
    // reset() clears the values set from script
    $('pvb-owner-name').value = config.customerFirstName || getOwnerName();
    $('pvb-owner-email').value = config.customerEmail || '';
    $('pvb-char-counter').textContent = '0/280';
    $('pvb-hide-prices').checked = config.hidePricesDefault;
    $('pvb-mo-b').hidden = true;
    $('pvb-mo-h').setAttribute('aria-expanded', 'false');
    clearFieldErrors();
    ['pvb-general-error', 'pvb-limit-note', 'pvb-ineligible'].forEach(function (id) { $(id).dataset.visible = 'false'; });
  }

  function closeSheet() {
    if (!sheetOverlay || !sheetIsOpen) return;
    sheetOverlay.dataset.open = 'false';
    sheetIsOpen = false;
    pvb.unlockScroll();
    if (lastFocusedElement) { lastFocusedElement.focus(); lastFocusedElement = null; }
  }

  // Step 1 = form, step 2 = send
  function goStep(n) {
    var one = n === 1;
    formElement.style.display = one ? '' : 'none';
    $('pvb-channels').dataset.visible = one ? 'false' : 'true';
    $('pvb-footer').style.display = one ? '' : 'none';
    sheetOverlay.querySelector('.pvb-sh-back').style.display = one ? 'none' : '';
    sheetOverlay.querySelector('.pvb-share-how').style.display = one ? '' : 'none';
    sheetOverlay.querySelector('.pvb-sh-eyebrow').textContent = 'Step ' + n + ' of 2';
    sheetOverlay.querySelector('.pvb-share-title').textContent = one ? "Who's helping you decide?" : sendTitle();
    sheetOverlay.querySelector('.pvb-share-body').scrollTop = 0;
  }

  function sendTitle() {
    var n = currentShareData ? currentShareData.links.filter(function (l) { return l.kind === 'personal'; }).map(function (l) { return l.name; }) : [];
    if (n.length === 1) return 'Send it to ' + n[0];
    if (n.length === 2) return 'Send it to ' + n[0] + ' and ' + n[1];
    return 'Send it to ' + n.length + ' people';
  }

  function trapFocus(e) {
    var panel = sheetOverlay.querySelector('.pvb-share-panel');
    var focusable = Array.prototype.filter.call(panel.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), a[href]'), function (n) { return n.offsetParent !== null; });
    var firstEl = focusable[0];
    var lastEl = focusable[focusable.length - 1];
    if (!firstEl) return;
    if (e.shiftKey && document.activeElement === firstEl) { e.preventDefault(); lastEl.focus(); }
    else if (!e.shiftKey && document.activeElement === lastEl) { e.preventDefault(); firstEl.focus(); }
  }

  // ---- Validation ----
  function clearFieldErrors() {
    if (!formElement) return;
    formElement.querySelectorAll('.pvb-field-error').forEach(function (n) {
      n.textContent = '';
      n.dataset.visible = 'false';
    });
    formElement.querySelectorAll('[aria-invalid]').forEach(function (n) { n.removeAttribute('aria-invalid'); });
  }

  function showFieldError(fieldName, message) {
    var errorEl = document.getElementById('pvb-' + fieldName.replace(/([A-Z])/g, '-$1').toLowerCase() + '-error');
    if (errorEl) { errorEl.textContent = message; errorEl.dataset.visible = 'true'; }
    var input = formElement.querySelector('[name="' + fieldName + '"]');
    if (input) input.setAttribute('aria-invalid', 'true');
    if (fieldName === 'ownerFirstName' || fieldName === 'ownerEmail') $('pvb-owner-edit').style.display = '';
  }

  function validateForm() {
    clearFieldErrors();
    var ok = addName();
    if (!S.names.length) { showFieldError('voterNames', "Add at least one person's name."); ok = false; }
    if (!pickedCount()) { showGeneralError('Pick at least one piece to share.'); ok = false; }
    var ownerName = formElement.querySelector('[name="ownerFirstName"]').value.trim();
    if (!ownerName) { showFieldError('ownerFirstName', 'Enter your name'); ok = false; }
    var emailInput = formElement.querySelector('[name="ownerEmail"]');
    var emailValue = emailInput.value.trim();
    if (emailInput.required && !emailValue) { showFieldError('ownerEmail', 'Enter your email'); ok = false; }
    else if (emailValue && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailValue)) { showFieldError('ownerEmail', 'Enter a valid email'); ok = false; }
    return ok;
  }

  function scrollToFirstError() {
    var f = formElement.querySelector('[aria-invalid="true"]');
    if (!f) return;
    f.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setTimeout(function () { f.focus(); }, 300);
  }

  // ---- Submit ----
  function setBusy(on) {
    isSubmitting = on;
    submitButton.disabled = on;
    submitButton.dataset.loading = on ? 'true' : '';
    if (on) submitButton.textContent = 'Creating...';
    else updateSubmitText();
  }

  function submitShare() {
    if (isSubmitting) return;
    if (!validateForm()) { scrollToFirstError(); return; }
    setBusy(true);
    $('pvb-general-error').dataset.visible = 'false';
    $('pvb-ineligible').dataset.visible = 'false';

    // Only the pieces ticked; over the limit, the newest ones
    var items = its().filter(function (it) { return S.picked[nid(it.variantId)]; });
    var limitNote = $('pvb-limit-note');
    if (items.length > config.maxItemsPerBoard) {
      items = items.slice(-config.maxItemsPerBoard);
      limitNote.textContent = 'Sharing your newest ' + config.maxItemsPerBoard + ' pieces.';
      limitNote.dataset.visible = 'true';
    } else {
      limitNote.dataset.visible = 'false';
    }

    var f = formElement;
    var payload = {
      voterNames: S.names.slice(),
      ownerFirstName: f.querySelector('[name="ownerFirstName"]').value.trim(),
      ownerEmail: f.querySelector('[name="ownerEmail"]').value.trim() || null,
      name: f.querySelector('[name="boardName"]').value.trim() || null,
      note: f.querySelector('[name="note"]').value.trim() || null,
      groupVoting: f.querySelector('[name="groupVoting"]').checked,
      hidePrices: f.querySelector('[name="hidePrices"]').checked,
      items: items.map(function (item) { return { variantId: item.variantId }; }),
      source: src && src.source,
      listRef: src && src.listRef
    };

    fetch(root() + 'apps/board/api/boards', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      .then(function (r) { return r.json().then(function (data) { return { status: r.status, data: data }; }); })
      .then(function (result) {
        setBusy(false);
        if (result.status === 201) handleSuccess(result.data, payload);
        else handleError(result.data);
      })
      .catch(function () {
        setBusy(false);
        showGeneralError('Something went wrong.');
      });
  }

  function root() { return (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/'; }

  function handleSuccess(res, payload) {
    saveOwnerName(payload.ownerFirstName);
    // Pieces the server left out (the list page shows a line, the drawer only reports it)
    var skipped = (res.skipped || []).length;
    var shared = payload.items.length - skipped;
    var links = res.links || [];
    saveShareToHistory({
      voterNames: payload.voterNames,
      voterAvatars: links.filter(function (l) { return l.kind === 'personal'; }).map(function (l) { return l.avatarKey; }).filter(Boolean),
      hasGroupLink: payload.groupVoting,
      resultsUrl: res.resultsUrl,
      count: shared
    });
    currentShareData = {
      boardId: res.boardRef,
      links: links,
      ownerFirstName: payload.ownerFirstName,
      note: payload.note,
      itemCount: shared,
      skipped: skipped,
      expiresAt: res.expiresAt,
      notify: res.notify !== false
    };
    pvb.dispatchEvent('pvb:shared', { count: shared, resultsUrl: res.resultsUrl, skipped: skipped });
    if (skipped && !src) pvb.dispatchEvent('pvb:info', { code: 'SHARE_SKIPPED' });
    renderSend(0);
    goStep(2);
  }

  function handleError(data) {
    var err = data.error || data;
    if (err.code === 'invalid' && err.fields) { clearFieldErrors(); for (var field in err.fields) showFieldError(field, err.fields[field]); return; }
    if (err.code === 'ineligible' && err.items) { showIneligibleItems(err.items); return; }
    if (err.code === 'limit') { showGeneralError(err.message || 'Too many shares.'); return; }
    if (err.code === 'disabled') { showGeneralError('Sharing is turned off right now.'); return; }
    showGeneralError('Something went wrong. Try again in a moment.');
  }

  function showGeneralError(message) {
    var errorEl = $('pvb-general-error');
    errorEl.textContent = message;
    errorEl.dataset.visible = 'true';
  }

  function reasonText(reason) {
    if (reason === 'excluded_tag' || reason === 'gift_card') return 'Not available for sharing';
    if (reason === 'not_available') return 'Sold out';
    if (reason === 'product_not_active' || reason === 'not_found') return 'No longer available';
    return 'Not available';
  }

  // "Leave Out" only unticks the piece for this share; nothing is removed from the wishlist
  function showIneligibleItems(items) {
    var box = $('pvb-ineligible');
    box.innerHTML = "<p>Some pieces can't be shared right now:</p>";
    items.forEach(function (item) {
      var id = nid(item.variantId);
      var found = its().filter(function (i) { return nid(i.variantId) === id; })[0];
      var row = el('div', 'pvb-ineligible-item');
      row.innerHTML = '<span class="pvb-ineligible-title">A saved piece</span><span class="pvb-ineligible-reason">' + pvb.escapeHtml(reasonText(item.reason)) + '</span><button type="button" class="pvb-ineligible-remove">Leave Out</button>';
      if (found && found.handle) {
        pvb.fetchProduct(found.handle).then(function (p) {
          if (p && p.title) row.querySelector('.pvb-ineligible-title').textContent = p.title;
        });
      }
      row.querySelector('button').onclick = function () {
        S.picked[id] = false;
        row.remove();
        renderPieces();
        if (!box.querySelector('.pvb-ineligible-item')) box.dataset.visible = 'false';
      };
      box.appendChild(row);
    });
    box.dataset.visible = 'true';
  }

  // ---- Step 2: send ----
  function buildShareMessage(link) {
    var count = currentShareData.itemCount;
    var pieces = count === 1 ? '1 piece' : count + ' pieces';
    var shop = config.shopName.trim();
    var me = currentShareData.ownerFirstName;
    var m = link && link.kind === 'personal' && link.name
      ? me + ' wants your take on ' + pieces + ' from ' + shop + ', ' + link.name + '.'
      : me + ' wants your vote on ' + pieces + ' from ' + shop + '.';
    if (currentShareData.note) m += ' "' + currentShareData.note + '"';
    return m;
  }

  function tile(iconId, label, cls, fn) {
    var b = el('button', 'pvb-sh-tile', { type: 'button' });
    b.innerHTML = '<span class="pvb-sh-ic' + (cls ? ' ' + cls : '') + '">' + icon(iconId, 24, 24) + '</span><span class="pvb-sh-tilelbl">' + label + '</span>';
    b.addEventListener('click', fn);
    return b;
  }

  function toastIn(text) {
    var t = $('pvb-sh-toast');
    t.textContent = text;
    t.dataset.on = 'true';
    clearTimeout(toastIn.t);
    toastIn.t = setTimeout(function () { t.dataset.on = 'false'; }, 2000);
  }

  function renderSend(idx) {
    var data = currentShareData;
    var links = data.links;
    var link = links[idx] || links[0];
    var box = $('pvb-channels');
    box.innerHTML = '';
    if (data.skipped && src && src.source) {
      var sk = el('p', 'pvb-share-limit-note', { 'data-visible': 'true' });
      sk.textContent = data.skipped === 1 ? "1 piece can't be shared and was left out." : data.skipped + " pieces can't be shared and were left out.";
      box.appendChild(sk);
    }

    // Person switcher (one link each, plus the group link)
    if (links.length > 1) {
      var sw = el('div', 'pvb-sw', { role: 'tablist' });
      links.forEach(function (l, i) {
        var b = el('button', 'pvb-sw-b', { type: 'button', role: 'tab', 'aria-selected': i === idx ? 'true' : 'false' });
        b.textContent = l.kind === 'group' ? 'Group Link' : l.name;
        b.addEventListener('click', function () { renderSend(i); });
        sw.appendChild(b);
      });
      box.appendChild(sw);
    }

    var tiles = el('div', 'pvb-sh-tiles');
    var emailBox = el('div', 'pvb-sh-emails');
    emailBox.style.display = 'none';
    tiles.appendChild(tile('wa', 'WhatsApp', 'pvb-sh-ic-wa', function () { shareChannel('whatsapp', link); }));
    tiles.appendChild(tile('sms', 'Messages', '', function () { shareChannel('sms', link); }));
    tiles.appendChild(tile('mail', 'Email', '', function () {
      emailBox.style.display = emailBox.style.display === 'none' ? '' : 'none';
    }));
    tiles.appendChild(tile('link', 'Copy Link', '', function () { copyLink(link); }));
    box.appendChild(tiles);

    // Email choices
    var subject = data.ownerFirstName + ' wants your vote';
    var body = buildShareMessage(link) + ' ' + link.url;
    var q = 'subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
    [['Open in Gmail', function () { window.open('https://mail.google.com/mail/?view=cm&fs=1&su=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body), '_blank'); }],
     ['Open in Outlook', function () { window.open('https://outlook.live.com/mail/0/deeplink/compose?' + q, '_blank'); }],
     ['Default email app', function () { window.location.href = 'mailto:?' + q; }]].forEach(function (o) {
      var r = el('button', 'pvb-sh-row', { type: 'button' });
      r.innerHTML = '<span>' + o[0] + '</span>' + icon('chev', 18, 18, '#82736C');
      r.addEventListener('click', function () { o[1](); sendChannelEvent('email', data.boardId); });
      emailBox.appendChild(r);
    });
    var cm = el('button', 'pvb-sh-row', { type: 'button' });
    cm.innerHTML = '<span>Copy message</span><em>Paste anywhere</em>';
    cm.addEventListener('click', function () {
      copyText(subject + '\n\n' + body, function () { toastIn('Message copied'); });
      sendChannelEvent('copy', data.boardId);
    });
    emailBox.appendChild(cm);
    box.appendChild(emailBox);

    // Link box
    var lb = el('div', 'pvb-sh-linkbox');
    lb.innerHTML = icon('link', 16, 16, '#82736C') + '<span class="pvb-sh-linkurl">' + pvb.escapeHtml(link.url.replace(/^https?:\/\//, '')) + '</span>';
    var cb = el('button', 'pvb-sh-copybtn', { type: 'button', 'aria-label': 'Copy Link' });
    cb.textContent = 'Copy';
    cb.addEventListener('click', function () { copyLink(link); });
    lb.appendChild(cb);
    box.appendChild(lb);

    if (navigator.share) {
      var more = el('button', 'pvb-sh-more', { type: 'button' });
      more.textContent = 'More Ways to Share';
      more.addEventListener('click', function () { shareNative(link); });
      box.appendChild(more);
    }

    // Lock line + info card
    var days = data.expiresAt ? Math.max(1, Math.ceil((new Date(data.expiresAt) - Date.now()) / 864e5)) : 0;
    var lock = el('p', 'pvb-sh-lock');
    lock.textContent = 'Private link.' + (days ? ' It expires in ' + days + (days === 1 ? ' day.' : ' days.') : '');
    box.appendChild(lock);

    var who = link.kind === 'personal' && link.name ? link.name + "'s" : 'their';
    var info = el('p', 'pvb-sh-info');
    info.appendChild(document.createTextNode("You'll see " + who + ' votes in '));
    var a = el('a', '', { href: root() + 'apps/board/my-boards' });
    a.textContent = 'My Second Opinions';
    info.appendChild(a);
    info.appendChild(document.createTextNode(data.notify ? (link.kind === 'personal' && link.name ? ", and we'll email you when " + link.name + " is done." : ", and we'll email you when voting is done.") : '.'));
    box.appendChild(info);

    var done = el('button', 'pvb-sh-donefill', { type: 'button' });
    done.textContent = 'Done';
    done.addEventListener('click', closeSheet);
    box.appendChild(done);
    box.appendChild(el('div', 'pvb-sh-toast', { id: 'pvb-sh-toast', role: 'status' }));
    sheetOverlay.querySelector('.pvb-share-title').textContent = sendTitle();
  }

  function copyLink(link) {
    copyText(link.url, function () { toastIn('Link copied'); });
    sendChannelEvent('copy', currentShareData.boardId);
  }

  function shareChannel(channel, link) {
    var fullText = buildShareMessage(link) + ' ' + link.url;
    sendChannelEvent(channel, currentShareData.boardId);
    if (channel === 'whatsapp') window.open('https://wa.me/?text=' + encodeURIComponent(fullText), '_blank');
    else window.location.href = 'sms:?&body=' + encodeURIComponent(fullText);
  }

  function shareNative(link) {
    navigator.share({ title: config.shopName, text: buildShareMessage(link), url: link.url })
      .then(function () { sendChannelEvent('native', currentShareData.boardId); })
      .catch(function () {});
  }

  function sendChannelEvent(channel, boardId) {
    fetch(root() + 'apps/board/api/e', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ type: 'share_channel', boardId: boardId, meta: { channel: channel } }),
      keepalive: true
    }).catch(function () {});
  }

  function copyText(text, ok) {
    var fallback = function () {
      var ta = el('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      try { if (document.execCommand('copy')) ok(); } catch (e) { /* copy blocked */ }
      document.body.removeChild(ta);
    };
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(ok, fallback);
    else fallback();
  }

  window.addEventListener('pvb:share-request', openSheet);
})();
