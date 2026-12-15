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
      '<symbol id="pvb-i-more" viewBox="0 0 24 24"><path d="M12 3.5v11M8 7.5l4-4 4 4M5.5 12v7.5h13V12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></symbol>' +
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
      if (document.activeElement === input) {
        input.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }, 300);
  }

  // Build share sheet DOM
  function buildSheet() {
    if (sheetOverlay) return sheetOverlay;
    ensureSprite();
    var drawer = document.querySelector('[data-pvb-drawer]');
    if (!drawer) return null;

    var prefillOwnerName = config.customerFirstName || getOwnerName();
    var prefillEmail = config.customerEmail || '';
    var emailRequired = !config.isLoggedIn;

    var overlay = el('div', 'pvb-share-overlay');
    overlay.dataset.open = 'false';

    var panel = el('div', 'pvb-share-panel', { role: 'dialog', 'aria-modal': 'true', tabindex: '-1' });
    panel.appendChild(el('div', 'pvb-share-handle'));

    // Header (will be updated dynamically)
    var header = el('div', 'pvb-share-header pvb-sh-main');
    var title = el('h2', 'pvb-share-title');
    title.textContent = 'Get a Second Opinion';
    header.appendChild(title);
    var closeBtn = el('button', 'pvb-share-close pvb-sh-close', { type: 'button', 'aria-label': 'Close' });
    closeBtn.innerHTML = icon('x', 16, 16, '#3F3D3E');
    header.appendChild(closeBtn);
    panel.appendChild(header);

    var body = el('div', 'pvb-share-body');
    var form = el('form', 'pvb-share-form', { id: 'pvb-share-form', novalidate: '' });
    var howLink = el('button', 'pvb-share-how', { type: 'button', 'data-pvb-how': '' });
    howLink.textContent = 'How It Works';
    body.appendChild(howLink);

    // Names list section
    var namesSection = el('div', 'pvb-field pvb-names-section');
    var namesLabel = el('label', 'pvb-field-label');
    namesLabel.dataset.required = '';
    namesLabel.textContent = 'Who should vote?';
    namesSection.appendChild(namesLabel);
    namesSection.appendChild(el('div', 'pvb-names-list', { id: 'pvb-names-list' }));
    namesSection.appendChild(el('span', 'pvb-field-error', { id: 'pvb-voter-names-error' }));
    var addBtn = el('button', 'pvb-names-add', { type: 'button', id: 'pvb-add-name' });
    addBtn.textContent = 'Add Another Person';
    namesSection.appendChild(addBtn);
    form.appendChild(namesSection);

    // Note field
    var noteField = el('div', 'pvb-field');
    var noteLabelEl = el('label', 'pvb-field-label', { for: 'pvb-note' });
    noteLabelEl.textContent = 'Add a note';
    noteField.appendChild(noteLabelEl);
    var noteInput = el('textarea', 'pvb-field-input pvb-field-textarea', { id: 'pvb-note', name: 'note', maxlength: '280', rows: '2' });
    noteField.appendChild(noteInput);
    var hintSpan = el('span', 'pvb-field-hint');
    hintSpan.innerHTML = '<span></span><span class="pvb-char-counter">0/280</span>';
    noteField.appendChild(hintSpan);
    form.appendChild(noteField);

    // Board name
    var boardNameField = el('div', 'pvb-field');
    var boardNameLabel = el('label', 'pvb-field-label', { for: 'pvb-board-name' });
    boardNameLabel.textContent = 'Name this wishlist';
    boardNameField.appendChild(boardNameLabel);
    var boardNameInput = el('input', 'pvb-field-input', { type: 'text', id: 'pvb-board-name', name: 'boardName', maxlength: '60', placeholder: 'Living Room Ideas' });
    boardNameField.appendChild(boardNameInput);
    form.appendChild(boardNameField);

    // Group link toggle
    var groupField = el('div', 'pvb-field pvb-field-toggle', { id: 'pvb-group-field' });
    if (!config.allowGroupLinks) groupField.style.display = 'none';
    groupField.innerHTML =
      '<label class="pvb-toggle-row"><span class="pvb-toggle-text">Also make a group link</span>' +
      '<input type="checkbox" name="groupVoting" id="pvb-group-voting" class="pvb-toggle-input">' +
      '<span class="pvb-toggle-switch"></span></label>' +
      '<span class="pvb-toggle-hint" id="pvb-group-hint">Anyone with it can vote once.</span>';
    form.appendChild(groupField);

    // Hide prices toggle
    var hidePricesField = el('div', 'pvb-field pvb-field-toggle', { id: 'pvb-hide-prices-field' });
    if (!config.allowHidePrices) hidePricesField.style.display = 'none';
    hidePricesField.innerHTML =
      '<label class="pvb-toggle-row"><span class="pvb-toggle-text">Hide prices from voters</span>' +
      '<input type="checkbox" name="hidePrices" id="pvb-hide-prices" class="pvb-toggle-input"' + (config.hidePricesDefault ? ' checked' : '') + '>' +
      '<span class="pvb-toggle-switch"></span></label>' +
      '<span class="pvb-toggle-hint">They see the pieces, not the prices.</span>';
    form.appendChild(hidePricesField);

    // Owner name
    var ownerField = el('div', 'pvb-field');
    var ownerLabel = el('label', 'pvb-field-label', { for: 'pvb-owner-name' });
    ownerLabel.dataset.required = '';
    ownerLabel.textContent = 'Your first name';
    ownerField.appendChild(ownerLabel);
    var ownerInput = el('input', 'pvb-field-input', { type: 'text', id: 'pvb-owner-name', name: 'ownerFirstName', maxlength: '40', required: '' });
    ownerInput.value = prefillOwnerName;
    ownerField.appendChild(ownerInput);
    ownerField.appendChild(el('span', 'pvb-field-error', { id: 'pvb-owner-first-name-error' }));
    form.appendChild(ownerField);

    // Owner email
    var emailField = el('div', 'pvb-field');
    var emailLabel = el('label', 'pvb-field-label', { for: 'pvb-owner-email' });
    if (emailRequired) emailLabel.dataset.required = '';
    emailLabel.textContent = 'Your email';
    emailField.appendChild(emailLabel);
    var emailInput = el('input', 'pvb-field-input', { type: 'email', id: 'pvb-owner-email', name: 'ownerEmail', maxlength: '254' });
    if (emailRequired) emailInput.required = true;
    emailInput.value = prefillEmail;
    emailField.appendChild(emailInput);
    emailField.appendChild(el('span', 'pvb-field-error', { id: 'pvb-owner-email-error' }));
    form.appendChild(emailField);

    form.appendChild(el('div', 'pvb-share-error', { id: 'pvb-general-error' }));
    form.appendChild(el('div', 'pvb-share-limit-note', { id: 'pvb-limit-note' }));
    form.appendChild(el('div', 'pvb-ineligible-list', { id: 'pvb-ineligible' }));
    body.appendChild(form);

    // Channels section (single-link flow)
    body.appendChild(el('div', 'pvb-share-channels', { id: 'pvb-channels' }));
    // Links screen (multi-link flow)
    body.appendChild(el('div', 'pvb-links-screen', { id: 'pvb-links-screen' }));
    // Sent confirmation
    var sentSection = el('div', 'pvb-share-sent', { id: 'pvb-sent' });
    sentSection.dataset.visible = 'false';
    sentSection.innerHTML =
      '<div class="pvb-sent-icon">' + icon('check', 28, 28, '#485B59') + '</div>' +
      '<h3 class="pvb-sent-title">Sent to <span id="pvb-sent-name"></span></h3>' +
      '<p class="pvb-sent-text" id="pvb-sent-body"></p>' +
      '<div class="pvb-sent-buttons"><button type="button" class="pvb-sent-share-again">Share Again</button>' +
      '<button type="button" class="pvb-sent-done">Done</button></div>' +
      '<a href="#" class="pvb-sent-more" id="pvb-sent-more">More ways to share</a>';
    body.appendChild(sentSection);

    panel.appendChild(body);

    // Footer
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

    // Event listeners
    overlay.addEventListener('click', function (e) { if (e.target === overlay) closeSheet(); });
    closeBtn.addEventListener('click', closeSheet);
    sentSection.querySelector('.pvb-sent-done').addEventListener('click', closeSheet);
    sentSection.querySelector('.pvb-sent-share-again').addEventListener('click', handleShareAgain);
    sentSection.querySelector('.pvb-sent-more').addEventListener('click', function(e) {
      e.preventDefault();
      showSendScreen(currentShareData.links[0]);
    });

    noteInput.addEventListener('input', function () {
      body.querySelector('.pvb-char-counter').textContent = noteInput.value.length + '/280';
    });

    addNameField();
    addBtn.addEventListener('click', function() {
      addNameField();
      updateGroupToggleState();
      updateSubmitButtonText();
    });

    var groupToggle = document.getElementById('pvb-group-voting');
    if (groupToggle) groupToggle.addEventListener('change', updateSubmitButtonText);

    form.querySelectorAll('input, textarea').forEach(function (input) {
      input.addEventListener('focus', handleInputFocus);
    });
    form.addEventListener('submit', function (e) { e.preventDefault(); submitShare(); });

    document.addEventListener('keydown', function (e) {
      if (sheetOverlay && sheetOverlay.dataset.open === 'true') {
        if (e.key === 'Escape') { e.stopPropagation(); closeSheet(); }
        if (e.key === 'Tab') trapFocus(e);
      }
    });

    return sheetOverlay;
  }

  // Names list functions
  function addNameField() {
    var list = document.getElementById('pvb-names-list');
    if (!list) return;
    var count = list.querySelectorAll('.pvb-name-row').length;
    if (count >= 5) return;

    var row = el('div', 'pvb-name-row');
    var input = el('input', 'pvb-field-input pvb-name-input', {
      type: 'text', name: 'voterName',
      placeholder: count === 0 ? 'Their first name' : 'First name',
      maxlength: '30'
    });
    row.appendChild(input);

    if (count > 0) {
      var removeBtn = el('button', 'pvb-name-remove', { type: 'button', 'aria-label': 'Remove' });
      removeBtn.innerHTML = '&times;';
      removeBtn.addEventListener('click', function() {
        row.remove();
        updateGroupToggleState();
        updateSubmitButtonText();
      });
      row.appendChild(removeBtn);
    }
    list.appendChild(row);
    updateAddButtonState();
    input.focus();
    input.addEventListener('input', function() {
      updateSubmitButtonText();
      var errorEl = document.getElementById('pvb-voter-names-error');
      if (errorEl && errorEl.textContent.indexOf('different name') !== -1) {
        errorEl.textContent = '';
        errorEl.dataset.visible = 'false';
      }
    });
  }

  function updateAddButtonState() {
    var list = document.getElementById('pvb-names-list');
    var addBtn = document.getElementById('pvb-add-name');
    if (!list || !addBtn) return;
    addBtn.style.display = list.querySelectorAll('.pvb-name-row').length >= 5 ? 'none' : '';
  }

  function updateGroupToggleState() {
    var list = document.getElementById('pvb-names-list');
    var groupField = document.getElementById('pvb-group-field');
    var groupInput = document.getElementById('pvb-group-voting');
    var groupHint = document.getElementById('pvb-group-hint');
    if (!list || !groupField || !groupInput) return;
    var count = list.querySelectorAll('.pvb-name-row').length;
    if (count >= 5) {
      groupInput.checked = false;
      groupInput.disabled = true;
      groupField.classList.add('pvb-toggle-disabled');
      if (groupHint) groupHint.textContent = 'Remove a name to add a group link.';
    } else {
      groupInput.disabled = false;
      groupField.classList.remove('pvb-toggle-disabled');
      if (groupHint) groupHint.textContent = 'Anyone with it can vote once.';
    }
  }

  function getVoterNames() {
    var list = document.getElementById('pvb-names-list');
    if (!list) return [];
    var names = [];
    list.querySelectorAll('.pvb-name-input').forEach(function(input) {
      var name = input.value.trim();
      if (name) names.push(name);
    });
    return names;
  }

  function updateSubmitButtonText() {
    if (!submitButton) return;
    var names = getVoterNames();
    var groupOn = document.getElementById('pvb-group-voting');
    var linkCount = names.length + (groupOn && groupOn.checked ? 1 : 0);
    if (linkCount === 0) linkCount = 1;
    submitButton.textContent = linkCount === 1 ? 'Create Link' : 'Create ' + linkCount + ' Links';
  }

  // Open / close
  // Product page: which piece is being shared (not for the drawer board or a list)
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
    sheetOverlay.dataset.open = 'true';
    sheetIsOpen = true;
    resetToForm();
    lastFocusedElement = document.activeElement;
    sheetOverlay.querySelector('.pvb-share-panel').focus();
    pvb.lockScroll();
    updateSubmitButtonText();
    pvb.dispatchEvent('pvb:share-open', { count: its().length });
    pvb.publishEvent('share_open', { count: its().length });
  }

  function closeSheet() {
    if (!sheetOverlay || !sheetIsOpen) return;
    sheetOverlay.dataset.open = 'false';
    sheetIsOpen = false;
    pvb.unlockScroll();
    if (lastFocusedElement) { lastFocusedElement.focus(); lastFocusedElement = null; }
  }

  function resetToForm() {
    formElement.style.display = '';
    sheetOverlay.querySelector('#pvb-channels').dataset.visible = 'false';
    sheetOverlay.querySelector('#pvb-links-screen').dataset.visible = 'false';
    sheetOverlay.querySelector('#pvb-sent').dataset.visible = 'false';
    sheetOverlay.querySelector('#pvb-general-error').dataset.visible = 'false';
    sheetOverlay.querySelector('#pvb-ineligible').dataset.visible = 'false';
    sheetOverlay.querySelector('#pvb-footer').style.display = '';
    setHeader('Get a Second Opinion', false);
    clearFieldErrors();
  }

  function setHeader(title, showBack, backFn) {
    var header = sheetOverlay.querySelector('.pvb-share-header');
    var closeBtn = header.querySelector('.pvb-sh-close');
    var existingBack = header.querySelector('.pvb-sh-back');
    if (existingBack) existingBack.remove();

    if (showBack) {
      var backBtn = el('button', 'pvb-share-close pvb-sh-back', { type: 'button', 'aria-label': 'Back' });
      backBtn.innerHTML = icon('back', 16, 16, '#3F3D3E');
      backBtn.addEventListener('click', backFn);
      header.insertBefore(backBtn, header.firstChild);
      closeBtn.style.display = '';
    }

    header.querySelector('.pvb-share-title').textContent = title;
  }

  function trapFocus(e) {
    var panel = sheetOverlay.querySelector('.pvb-share-panel');
    var focusable = panel.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled])');
    var firstEl = focusable[0];
    var lastEl = focusable[focusable.length - 1];
    if (e.shiftKey && document.activeElement === firstEl) { e.preventDefault(); lastEl.focus(); }
    else if (!e.shiftKey && document.activeElement === lastEl) { e.preventDefault(); firstEl.focus(); }
  }

  // Validation
  function clearFieldErrors() {
    if (!formElement) return;
    formElement.querySelectorAll('.pvb-field-error').forEach(function (el) {
      el.textContent = '';
      el.dataset.visible = 'false';
    });
    formElement.querySelectorAll('.pvb-field-input').forEach(function (el) {
      el.removeAttribute('aria-invalid');
    });
  }

  function showFieldError(fieldName, message) {
    var errorEl = document.getElementById('pvb-' + fieldName.replace(/([A-Z])/g, '-$1').toLowerCase() + '-error');
    if (errorEl) { errorEl.textContent = message; errorEl.dataset.visible = 'true'; }
    var input = formElement.querySelector('[name="' + fieldName + '"]');
    if (input) input.setAttribute('aria-invalid', 'true');
  }

  function scrollToFirstError() {
    var firstError = formElement.querySelector('[aria-invalid="true"]');
    if (firstError) {
      firstError.scrollIntoView({ block: 'center', behavior: 'smooth' });
      setTimeout(function() { firstError.focus(); }, 300);
    }
  }

  function validateForm() {
    clearFieldErrors();
    var isValid = true;
    var names = getVoterNames();
    if (names.length === 0) { showFieldError('voterNames', "Add at least one person's name."); isValid = false; }
    else {
      var seen = {};
      for (var i = 0; i < names.length; i++) {
        var lower = names[i].toLowerCase();
        if (seen[lower]) { showFieldError('voterNames', 'Use a different name for each person.'); isValid = false; break; }
        seen[lower] = true;
      }
    }
    var ownerName = formElement.querySelector('[name="ownerFirstName"]').value.trim();
    if (!ownerName) { showFieldError('ownerFirstName', 'Enter your name'); isValid = false; }
    var emailInput = formElement.querySelector('[name="ownerEmail"]');
    var emailValue = emailInput.value.trim();
    if (emailInput.required && !emailValue) { showFieldError('ownerEmail', 'Enter your email'); isValid = false; }
    else if (emailValue && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailValue)) { showFieldError('ownerEmail', 'Enter a valid email'); isValid = false; }
    return isValid;
  }

  // Submit share
  function submitShare() {
    if (isSubmitting) return;
    if (!validateForm()) { scrollToFirstError(); return; }
    isSubmitting = true;
    submitButton.disabled = true;
    submitButton.dataset.loading = 'true';
    submitButton.textContent = 'Creating...';
    sheetOverlay.querySelector('#pvb-general-error').dataset.visible = 'false';
    sheetOverlay.querySelector('#pvb-ineligible').dataset.visible = 'false';

    var allItems = its();
    var items = allItems;
    var limitNote = sheetOverlay.querySelector('#pvb-limit-note');

    // Share the newest maxItemsPerBoard items
    if (allItems.length > config.maxItemsPerBoard) {
      items = allItems.slice(-config.maxItemsPerBoard);
      if (limitNote) {
        limitNote.textContent = 'Sharing your newest ' + config.maxItemsPerBoard + ' pieces.';
        limitNote.dataset.visible = 'true';
      }
    } else if (limitNote) {
      limitNote.dataset.visible = 'false';
    }

    var voterNames = getVoterNames();
    var groupVoting = formElement.querySelector('[name="groupVoting"]').checked;
    var payload = {
      voterNames: voterNames,
      ownerFirstName: formElement.querySelector('[name="ownerFirstName"]').value.trim(),
      ownerEmail: formElement.querySelector('[name="ownerEmail"]').value.trim() || null,
      name: formElement.querySelector('[name="boardName"]').value.trim() || null,
      note: formElement.querySelector('[name="note"]').value.trim() || null,
      groupVoting: groupVoting,
      hidePrices: formElement.querySelector('[name="hidePrices"]').checked,
      items: items.map(function (item) { return { variantId: item.variantId }; }),
      source: src && src.source,
      listRef: src && src.listRef
    };

    var apiUrl = ((window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/') + 'apps/board/api/boards';
    fetch(apiUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      .then(function (response) { return response.json().then(function (data) { return { status: response.status, data: data }; }); })
      .then(function (result) {
        isSubmitting = false;
        submitButton.disabled = false;
        submitButton.dataset.loading = '';
        updateSubmitButtonText();
        if (result.status === 201) handleSuccess(result.data, payload);
        else handleError(result.data);
      })
      .catch(function () {
        isSubmitting = false;
        submitButton.disabled = false;
        submitButton.dataset.loading = '';
        updateSubmitButtonText();
        showGeneralError('Something went wrong.');
      });
  }

  // Success handler
  function handleSuccess(responseData, payload) {
    saveOwnerName(payload.ownerFirstName);
    // Pieces the server left out (the list page shows a line, the drawer only reports it)
    var skipped = (responseData.skipped || []).length;
    // Pieces on the board: what was sent minus what was left out
    var shared = payload.items.length - skipped;
    var voterAvatars = (responseData.links || [])
      .filter(function(l) { return l.kind === 'personal'; })
      .map(function(l) { return l.avatarKey; })
      .filter(Boolean);
    saveShareToHistory({
      voterNames: payload.voterNames,
      voterAvatars: voterAvatars,
      hasGroupLink: payload.groupVoting,
      resultsUrl: responseData.resultsUrl,
      count: shared
    });
    currentShareData = {
      boardId: responseData.boardRef,
      links: responseData.links || [],
      shareUrl: responseData.shareUrl,
      ownerFirstName: payload.ownerFirstName,
      note: payload.note,
      itemCount: shared
    };
    pvb.dispatchEvent('pvb:shared', { count: shared, resultsUrl: responseData.resultsUrl, skipped: skipped });
    // The count is on pvb:shared (detail.skipped)
    if (skipped && !src) pvb.dispatchEvent('pvb:info', { code: 'SHARE_SKIPPED' });
    if (currentShareData.links.length === 1 && currentShareData.links[0].kind === 'personal') {
      showSendScreen(currentShareData.links[0]);
    } else {
      showLinksScreen();
    }
  }

  // Error handler
  function handleError(data) {
    var err = data.error || data;
    if (err.code === 'invalid' && err.fields) { clearFieldErrors(); for (var field in err.fields) showFieldError(field, err.fields[field]); return; }
    if (err.code === 'ineligible' && err.items) { showIneligibleItems(err.items); return; }
    if (err.code === 'limit') { showGeneralError(err.message || 'Too many shares.'); return; }
    if (err.code === 'disabled') { showGeneralError('Sharing is turned off right now.'); return; }
    showGeneralError('Something went wrong. Try again in a moment.');
  }

  function getReasonText(reason) {
    if (reason === 'excluded_tag' || reason === 'gift_card') return 'Not available for sharing';
    if (reason === 'not_available') return 'Sold out';
    if (reason === 'product_not_active' || reason === 'not_found') return 'No longer available';
    return 'Not available';
  }

  function showGeneralError(message) {
    var errorEl = sheetOverlay.querySelector('#pvb-general-error');
    errorEl.textContent = message;
    errorEl.dataset.visible = 'true';
  }

  function showIneligibleItems(items) {
    var container = sheetOverlay.querySelector('#pvb-ineligible');
    container.innerHTML = "<p>Some pieces can't be shared right now:</p>";
    items.forEach(function (item) {
      var numericId = pvb.toNumericId(item.variantId);
      var boardItems = its();
      var title = 'A saved piece';
      var boardItem = null;
      for (var i = 0; i < boardItems.length; i++) {
        if (pvb.toNumericId(boardItems[i].variantId) === numericId) { boardItem = boardItems[i]; break; }
      }
      if (boardItem && boardItem.handle) {
        pvb.fetchProduct(boardItem.handle).then(function (product) {
          if (product && product.title) {
            var titleEl = itemDiv.querySelector('.pvb-ineligible-title');
            if (titleEl) titleEl.textContent = product.title;
          }
        });
      }
      var itemDiv = el('div', 'pvb-ineligible-item');
      itemDiv.dataset.variantId = numericId;
      var reason = getReasonText(item.reason);
      itemDiv.innerHTML =
        '<span class="pvb-ineligible-title">' + pvb.escapeHtml(title) + '</span>' +
        '<span class="pvb-ineligible-reason">' + pvb.escapeHtml(reason) + '</span>' +
        '<button type="button" class="pvb-ineligible-remove">Remove</button>';
      itemDiv.querySelector('button').onclick = function () {
        // List share: drop from this share only, not from the drawer board
        if (src) src.items = src.items.filter(function (i) { return pvb.toNumericId(i.variantId) !== numericId; });
        else pvb.removeItem(numericId);
        itemDiv.remove();
        if (!container.querySelector('.pvb-ineligible-item')) container.dataset.visible = 'false';
      };
      container.appendChild(itemDiv);
    });
    container.dataset.visible = 'true';
  }

  // Share message builder
  function buildShareMessage(link) {
    var count = currentShareData.itemCount;
    var pieces = count === 1 ? '1 piece' : count + ' pieces';
    var shopName = config.shopName.trim();
    var message;
    if (link && link.kind === 'personal' && link.name) {
      message = currentShareData.ownerFirstName + ' wants your take on ' + pieces + ' from ' + shopName + ', ' + link.name + '.';
    } else {
      message = currentShareData.ownerFirstName + ' wants your vote on ' + pieces + ' from ' + shopName + '.';
    }
    if (currentShareData.note) message += ' "' + currentShareData.note + '"';
    return message;
  }

  // Single-person send screen (phone 1 design)
  function showSendScreen(link) {
    formElement.style.display = 'none';
    sheetOverlay.querySelector('#pvb-footer').style.display = 'none';
    sheetOverlay.querySelector('#pvb-links-screen').dataset.visible = 'false';
    sheetOverlay.querySelector('#pvb-sent').dataset.visible = 'false';

    var channels = sheetOverlay.querySelector('#pvb-channels');
    channels.innerHTML = '';
    setHeader('Send to ' + link.name, false);

    // Icon tiles grid
    var tiles = el('div', 'pvb-sh-tiles');
    var isTouch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    var hasShare = !!navigator.share;

    // WhatsApp tile
    tiles.appendChild(makeTile('wa', 'WhatsApp', '#25D366', '#FFFFFF', function() { shareChannel('whatsapp', link); }));
    // Messages tile (touch only)
    if (isTouch) tiles.appendChild(makeTile('sms', 'Messages', '#FFFFFF', '#3F3D3E', function() { shareChannel('sms', link); }));
    // Email tile
    tiles.appendChild(makeTile('mail', 'Email', '#FFFFFF', '#3F3D3E', function() { showEmailStep(link); }));
    // More tile (if navigator.share)
    if (hasShare) tiles.appendChild(makeTile('more', 'More', '#FFFFFF', '#3F3D3E', function() { shareNative(link); }));
    channels.appendChild(tiles);

    // Link box
    var linkBox = el('div', 'pvb-sh-linkbox');
    linkBox.innerHTML = icon('link', 16, 16, '#82736C') +
      '<span class="pvb-sh-linkurl">' + pvb.escapeHtml(link.url.replace(/^https?:\/\//, '').substring(0, 35)) + '...</span>' +
      '<button type="button" class="pvb-sh-copybtn" aria-label="Copy Link">Copy Link</button>';
    var copyBtn = linkBox.querySelector('.pvb-sh-copybtn');
    copyBtn.addEventListener('click', function() {
      copyText(link.url, copyBtn, 'Copy Link');
      sendChannelEvent('copy', currentShareData.boardId);
    });
    channels.appendChild(linkBox);

    // Note
    var note = el('p', 'pvb-sh-note');
    note.textContent = "Only " + link.name + "'s link. It opens their own voting page.";
    channels.appendChild(note);

    // Done button (outline)
    var doneBtn = el('button', 'pvb-sh-doneghost', { type: 'button' });
    doneBtn.textContent = 'Done';
    doneBtn.addEventListener('click', closeSheet);
    channels.appendChild(doneBtn);

    channels.dataset.visible = 'true';
  }

  function makeTile(iconId, label, bg, color, onClick) {
    var tile = el('button', 'pvb-sh-tile', { type: 'button', 'aria-label': label });
    var icWrap = el('span', 'pvb-sh-ic');
    icWrap.style.background = bg;
    if (bg === '#25D366') icWrap.classList.add('pvb-sh-ic-wa');
    icWrap.innerHTML = icon(iconId, iconId === 'wa' ? 26 : 24, iconId === 'wa' ? 26 : 24, color);
    tile.appendChild(icWrap);
    var lbl = el('span', 'pvb-sh-tilelbl');
    lbl.textContent = label;
    tile.appendChild(lbl);
    tile.addEventListener('click', onClick);
    return tile;
  }

  // Email step (phone 2 design - replaces screen)
  function showEmailStep(link) {
    var channels = sheetOverlay.querySelector('#pvb-channels');
    channels.innerHTML = '';
    setHeader('Send by email', true, function() { showSendScreen(link); });

    var noteEl = el('p', 'pvb-sh-note');
    noteEl.textContent = "Pick where you write email. We'll fill in the message and link.";
    channels.appendChild(noteEl);

    var subject = currentShareData.ownerFirstName + ' wants your vote';
    var body = buildShareMessage(link) + ' ' + link.url;

    // Gmail row
    channels.appendChild(makeEmailRow('Open in Gmail', function() {
      window.open('https://mail.google.com/mail/?view=cm&fs=1&su=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body), '_blank');
      sendChannelEvent('email', currentShareData.boardId);
      showSentScreen(link);
    }));
    // Outlook row
    channels.appendChild(makeEmailRow('Open in Outlook', function() {
      window.open('https://outlook.live.com/mail/0/deeplink/compose?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body), '_blank');
      sendChannelEvent('email', currentShareData.boardId);
      showSentScreen(link);
    }));
    // Default email app
    channels.appendChild(makeEmailRow('Default email app', function() {
      window.location.href = 'mailto:?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
      sendChannelEvent('email', currentShareData.boardId);
      showSentScreen(link);
    }));
    // Copy message row (no chevron, has hint)
    var copyRow = el('button', 'pvb-sh-row pvb-sh-row-copy', { type: 'button' });
    copyRow.innerHTML = '<span class="pvb-sh-rowic">' + icon('copy', 18, 18, '#3F3D3E') + '</span>' +
      '<span class="pvb-sh-rowlbl">Copy message</span>' +
      '<span class="pvb-sh-rowhint">Paste anywhere</span>';
    copyRow.addEventListener('click', function() {
      var fullMsg = subject + '\n\n' + body;
      copyText(fullMsg, copyRow.querySelector('.pvb-sh-rowhint'), 'Paste anywhere');
      sendChannelEvent('copy', currentShareData.boardId);
    });
    channels.appendChild(copyRow);

    channels.dataset.visible = 'true';
  }

  function makeEmailRow(label, onClick) {
    var row = el('button', 'pvb-sh-row', { type: 'button' });
    row.innerHTML = '<span class="pvb-sh-rowic">' + icon('mail', 18, 18, '#3F3D3E') + '</span>' +
      '<span class="pvb-sh-rowlbl">' + label + '</span>' +
      icon('chev', 18, 18, '#82736C');
    row.addEventListener('click', onClick);
    return row;
  }

  // Avatar backgrounds (reuse from panel.js)
  var AVATAR_BG = {ava:'#F9D2D2',omar:'#E8EEF2',mei:'#F1ECE5',lily:'#F9D2D2',jay:'#DCE3E1',leo:'#F1ECE5',sara:'#F9D2D2',sam:'#DCE3E1'};

  // Group links screen (phone 3 design)
  function showLinksScreen() {
    formElement.style.display = 'none';
    sheetOverlay.querySelector('#pvb-footer').style.display = 'none';
    sheetOverlay.querySelector('#pvb-channels').dataset.visible = 'false';
    sheetOverlay.querySelector('#pvb-sent').dataset.visible = 'false';

    var linksScreen = sheetOverlay.querySelector('#pvb-links-screen');
    linksScreen.innerHTML = '';
    setHeader('Send the links', false);

    // Personal links first, then group
    var personal = currentShareData.links.filter(function(l) { return l.kind === 'personal'; });
    var group = currentShareData.links.filter(function(l) { return l.kind === 'group'; });

    // Ensure avatar sprite
    if (personal.length && !document.getElementById('pvb-av-ava')) {
      // panel.js injects the sprite; we'll just use colored circles as fallback
    }

    personal.forEach(function(link) {
      linksScreen.appendChild(makePersonRow(link));
    });

    group.forEach(function(link) {
      linksScreen.appendChild(makeGroupRow(link));
    });

    // Done button (filled)
    var doneBtn = el('button', 'pvb-sh-donefill', { type: 'button' });
    doneBtn.textContent = 'Done';
    doneBtn.addEventListener('click', closeSheet);
    linksScreen.appendChild(doneBtn);

    linksScreen.dataset.visible = 'true';
  }

  function makePersonRow(link) {
    var row = el('div', 'pvb-sh-prow');
    // Avatar
    var av = el('span', 'pvb-sh-av');
    var bg = AVATAR_BG[link.avatarKey] || '#F9D2D2';
    av.style.background = bg;
    // Try to use avatar sprite if available
    if (link.avatarKey && document.getElementById('pvb-av-' + link.avatarKey)) {
      av.innerHTML = '<svg viewBox="0 0 96 96" width="36" height="36" style="border-radius:999px"><use href="#pvb-av-' + link.avatarKey + '"/></svg>';
    }
    row.appendChild(av);
    // Name
    var name = el('span', 'pvb-sh-pname');
    name.textContent = link.name;
    row.appendChild(name);
    // Buttons
    row.appendChild(makeMiniBtn('wa', '#25D366', '#FFFFFF', 'WhatsApp', function() { shareChannel('whatsapp', link); }));
    row.appendChild(makeMiniBtn('mail', '#FFFFFF', '#3F3D3E', 'Email', function() { showEmailStepForPerson(link); }));
    var copyBtn = makeMiniBtn('link', '#FFFFFF', '#3F3D3E', 'Copy link', function() {
      copyBtn.innerHTML = icon('check', 18, 18, '#FFFFFF');
      copyBtn.style.background = '#485B59';
      copyBtn.style.boxShadow = 'none';
      sendChannelEvent('copy', currentShareData.boardId);
      copyText(link.url, null, null);
      setTimeout(function() {
        copyBtn.innerHTML = icon('link', 18, 18, '#3F3D3E');
        copyBtn.style.background = '#FFFFFF';
        copyBtn.style.boxShadow = '';
      }, 2000);
    });
    row.appendChild(copyBtn);
    if (navigator.share) row.appendChild(makeMiniBtn('more', '#FFFFFF', '#3F3D3E', 'More options', function() { shareNative(link); }));
    return row;
  }

  function makeGroupRow(link) {
    var row = el('div', 'pvb-sh-grow');
    // Link icon in circle
    var av = el('span', 'pvb-sh-gav');
    av.innerHTML = icon('link', 18, 18, '#3F3D3E');
    row.appendChild(av);
    // Text
    var textWrap = el('span', 'pvb-sh-gtxt');
    var lbl = el('span', 'pvb-sh-glbl');
    lbl.textContent = 'Group link';
    textWrap.appendChild(lbl);
    var hint = el('span', 'pvb-sh-ghint');
    hint.textContent = 'Anyone can vote once';
    textWrap.appendChild(hint);
    row.appendChild(textWrap);
    // Buttons
    row.appendChild(makeMiniBtn('wa', '#25D366', '#FFFFFF', 'WhatsApp', function() { shareChannel('whatsapp', link); }));
    var copyBtn = makeMiniBtn('link', '#FFFFFF', '#3F3D3E', 'Copy link', function() {
      copyBtn.innerHTML = icon('check', 18, 18, '#FFFFFF');
      copyBtn.style.background = '#485B59';
      sendChannelEvent('copy', currentShareData.boardId);
      copyText(link.url, null, null);
      setTimeout(function() {
        copyBtn.innerHTML = icon('link', 18, 18, '#3F3D3E');
        copyBtn.style.background = '#FFFFFF';
      }, 2000);
    });
    row.appendChild(copyBtn);
    if (navigator.share) row.appendChild(makeMiniBtn('more', '#FFFFFF', '#3F3D3E', 'More options', function() { shareNative(link); }));
    return row;
  }

  function makeMiniBtn(iconId, bg, color, label, onClick) {
    var btn = el('button', 'pvb-sh-mini', { type: 'button', 'aria-label': label });
    btn.style.background = bg;
    if (bg === '#25D366') btn.style.boxShadow = 'none';
    btn.innerHTML = icon(iconId, iconId === 'wa' ? 20 : 18, iconId === 'wa' ? 20 : 18, color);
    btn.addEventListener('click', onClick);
    return btn;
  }

  // Email step for person in group view
  function showEmailStepForPerson(link) {
    var linksScreen = sheetOverlay.querySelector('#pvb-links-screen');
    linksScreen.dataset.visible = 'false';
    var channels = sheetOverlay.querySelector('#pvb-channels');
    channels.innerHTML = '';
    setHeader('Send by email', true, function() {
      channels.dataset.visible = 'false';
      showLinksScreen();
    });

    var noteEl = el('p', 'pvb-sh-note');
    noteEl.textContent = "Pick where you write email. We'll fill in the message and link.";
    channels.appendChild(noteEl);

    var subject = currentShareData.ownerFirstName + ' wants your vote';
    var body = buildShareMessage(link) + ' ' + link.url;

    channels.appendChild(makeEmailRow('Open in Gmail', function() {
      window.open('https://mail.google.com/mail/?view=cm&fs=1&su=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body), '_blank');
      sendChannelEvent('email', currentShareData.boardId);
      showSentScreen(link);
    }));
    channels.appendChild(makeEmailRow('Open in Outlook', function() {
      window.open('https://outlook.live.com/mail/0/deeplink/compose?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body), '_blank');
      sendChannelEvent('email', currentShareData.boardId);
      showSentScreen(link);
    }));
    channels.appendChild(makeEmailRow('Default email app', function() {
      window.location.href = 'mailto:?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
      sendChannelEvent('email', currentShareData.boardId);
      showSentScreen(link);
    }));
    var copyRow = el('button', 'pvb-sh-row pvb-sh-row-copy', { type: 'button' });
    copyRow.innerHTML = '<span class="pvb-sh-rowic">' + icon('copy', 18, 18, '#3F3D3E') + '</span>' +
      '<span class="pvb-sh-rowlbl">Copy message</span>' +
      '<span class="pvb-sh-rowhint">Paste anywhere</span>';
    copyRow.addEventListener('click', function() {
      var fullMsg = subject + '\n\n' + body;
      copyText(fullMsg, copyRow.querySelector('.pvb-sh-rowhint'), 'Paste anywhere');
      sendChannelEvent('copy', currentShareData.boardId);
    });
    channels.appendChild(copyRow);

    channels.dataset.visible = 'true';
  }

  // Channel sharing helpers
  function shareChannel(channel, link) {
    var message = buildShareMessage(link);
    var fullText = message + ' ' + link.url;
    sendChannelEvent(channel, currentShareData.boardId);
    if (channel === 'whatsapp') {
      window.open('https://wa.me/?text=' + encodeURIComponent(fullText), '_blank');
      showSentScreen(link);
    } else if (channel === 'sms') {
      window.location.href = 'sms:?&body=' + encodeURIComponent(fullText);
      showSentScreen(link);
    }
  }

  function shareNative(link) {
    if (!navigator.share) return;
    var message = buildShareMessage(link);
    navigator.share({ title: config.shopName, text: message, url: link.url })
      .then(function() { sendChannelEvent('native', currentShareData.boardId); })
      .catch(function() {});
  }

  function sendChannelEvent(channel, boardId) {
    var apiUrl = ((window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/') + 'apps/board/api/e';
    fetch(apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ type: 'share_channel', boardId: boardId, meta: { channel: channel } }),
      keepalive: true
    }).catch(function () {});
  }

  function copyText(text, labelEl, originalText) {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text).then(function() {
        if (labelEl) { labelEl.textContent = 'Copied'; setTimeout(function() { labelEl.textContent = originalText; }, 2000); }
      }).catch(function() { copyFallback(text, labelEl, originalText); });
    } else {
      copyFallback(text, labelEl, originalText);
    }
  }

  function copyFallback(text, labelEl, originalText) {
    var ta = el('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); if (labelEl) { labelEl.textContent = 'Copied'; setTimeout(function() { labelEl.textContent = originalText; }, 2000); } }
    catch (e) { if (labelEl) labelEl.textContent = 'Failed'; }
    document.body.removeChild(ta);
  }

  // Share again handler
  function handleShareAgain() {
    if (!currentShareData) return;
    if (currentShareData.links.length > 1 || (currentShareData.links[0] && currentShareData.links[0].kind === 'group')) {
      showLinksScreen();
    } else {
      showSendScreen(currentShareData.links[0]);
    }
  }

  // Sent screen
  function showSentScreen(link) {
    formElement.style.display = 'none';
    sheetOverlay.querySelector('#pvb-channels').dataset.visible = 'false';
    sheetOverlay.querySelector('#pvb-footer').style.display = 'none';
    sheetOverlay.querySelector('#pvb-links-screen').dataset.visible = 'false';
    setHeader('Sent to ' + (link && link.name ? link.name : currentShareData.links[0].name), false);

    var sentSection = sheetOverlay.querySelector('#pvb-sent');
    var name = link && link.name ? link.name : currentShareData.links[0].name;
    document.getElementById('pvb-sent-name').textContent = name;
    document.getElementById('pvb-sent-body').textContent = "We'll let you know the moment " + name + " votes. Your wishlist stays saved here.";
    document.getElementById('pvb-sent-more').style.display = '';
    sentSection.dataset.visible = 'true';
  }

  // Initialize
  window.addEventListener('pvb:share-request', openSheet);
})();
