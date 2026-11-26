/**
 * Wishlist page (app proxy, theme layout).
 * View A: lists + projects. View B: one list (?list=<id>).
 * Data: #pvb-wl-data (base64 JSON from the server); guests read localStorage.
 */
(function () {
  "use strict";

  var root = document.querySelector(".pvb-wl");
  var dataEl = document.getElementById("pvb-wl-data");
  if (!root || !dataEl) return;

  var data;
  try {
    var bin = atob(dataEl.textContent.trim());
    data = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, function (c) { return c.charCodeAt(0); })));
  } catch (e) {
    return;
  }

  var GUEST_KEY = "pvb:board:v1";
  var BATCH = 6;
  var shopRoot = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || "/";
  var loggedIn = !!data.loggedIn;
  var lists = loggedIn ? data.lists || [] : [guestList()];
  var products = {};
  var pending = {};
  var boards = null;
  // Variants confirmed via Select Variant this visit; scroll of View B before View C
  var CHOSEN_KEY = "pvb:wl-chosen";
  var chosen = {};
  try { chosen = JSON.parse(sessionStorage.getItem(CHOSEN_KEY) || "{}") || {}; } catch (e) { chosen = {}; }
  var scrollB = 0;
  var extraLoad = null;

  document.title = "My Wishlist | " + (root.getAttribute("data-shop") || data.shopName || "");

  // ---------- helpers ----------

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function api(path, method, body) {
    var opts = { method: method || "GET", headers: { Accept: "application/json" } };
    if (body) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    return fetch(shopRoot + "apps/board/api/" + path, opts)
      .then(function (r) { return r.json(); })
      .catch(function () { return { ok: false, error: "network" }; });
  }

  function guestList() {
    var items = [];
    try {
      var b = JSON.parse(localStorage.getItem(GUEST_KEY) || "{}");
      if (b && Array.isArray(b.items)) {
        items = b.items.filter(function (it) {
          return it && typeof it === "object" && /^\d+$/.test(String(it.variantId)) && /^[a-z0-9][a-z0-9-]*$/.test(String(it.handle || ""));
        });
      }
    } catch (e) { /* ignore */ }
    return { id: "default", name: "My Wishlist", items: items };
  }

  function findList(id) {
    for (var i = 0; i < lists.length; i++) if (lists[i].id === id) return lists[i];
    return null;
  }

  function pieces(n) {
    return n + (n === 1 ? " piece" : " pieces");
  }

  function money(cents) {
    var cur = (window.Shopify && window.Shopify.currency && window.Shopify.currency.active) || data.currency || "USD";
    try {
      return new Intl.NumberFormat(document.documentElement.lang || "en", { style: "currency", currency: cur }).format(cents / 100);
    } catch (e) {
      return (cents / 100).toFixed(2);
    }
  }

  function fetchProduct(handle) {
    if (!handle) return Promise.resolve(null);
    if (handle in products) return Promise.resolve(products[handle]);
    if (pending[handle]) return pending[handle];
    pending[handle] = fetch(shopRoot + "products/" + encodeURIComponent(handle) + ".js")
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; })
      .then(function (p) { products[handle] = p; delete pending[handle]; return p; });
    return pending[handle];
  }

  // Fetch in batches of BATCH so a long list does not flood the network
  function fetchAll(handles, onEach) {
    var queue = handles.slice();
    function next() {
      var batch = queue.splice(0, BATCH);
      if (!batch.length) return Promise.resolve();
      return Promise.all(batch.map(function (h) { return fetchProduct(h).then(function (p) { onEach(h, p); }); })).then(next);
    }
    return next();
  }

  function variantOf(p, vid) {
    if (!p || !p.variants) return null;
    for (var i = 0; i < p.variants.length; i++) if (String(p.variants[i].id) === String(vid)) return p.variants[i];
    return null;
  }

  function imgUrl(p, v) {
    var src = (v && v.featured_image && v.featured_image.src) || (p && p.featured_image) || "";
    if (!src) return "";
    if (src.indexOf("//") === 0) src = "https:" + src;
    return src + (src.indexOf("?") > -1 ? "&" : "?") + "width=500";
  }

  function addToCart(ids) {
    return fetch(shopRoot + "cart/add.js", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ items: ids.map(function (id) { return { id: Number(id), quantity: 1 }; }) })
    }).then(function (r) { return r.ok; }).catch(function () { return false; });
  }

  // ---------- routing ----------

  function currentListId() {
    return new URLSearchParams(location.search).get("list");
  }

  function go(listId, handle) {
    var url = location.pathname + (listId ? "?list=" + encodeURIComponent(listId) : "") +
      (handle ? "&item=" + encodeURIComponent(handle) : "");
    if (handle) scrollB = window.scrollY;
    history.pushState({ list: listId || null }, "", url);
    render();
    window.scrollTo(0, 0);
  }

  // Lazy chunks served by the app (versioned URL)
  function chunk(name, v, global) {
    return new Promise(function (resolve, reject) {
      var sc = document.createElement("script");
      sc.src = shopRoot + "apps/board/wishlist/" + name + ".js?v=" + (v || "");
      sc.onload = function () { resolve(window[global]); };
      sc.onerror = function () { reject(new Error("load")); };
      document.head.appendChild(sc);
    });
  }

  // Select Variant popup, View C and the list modal
  function extra() {
    if (!extraLoad) extraLoad = chunk("extra", data.extraV, "__pvbWlExtra").catch(function (e) { extraLoad = null; throw e; });
    return extraLoad;
  }

  // Public list actions and share sheet
  var shareLoad = null;
  function share() {
    if (!shareLoad) shareLoad = chunk("share", data.shareV, "__pvbWlShare").catch(function (e) { shareLoad = null; throw e; });
    return shareLoad;
  }

  window.addEventListener("popstate", function () {
    var back = !new URLSearchParams(location.search).get("item");
    render();
    // Back from View C: keep View B where it was (cards have fixed heights)
    if (back && currentListId()) window.scrollTo(0, scrollB);
  });

  function render() {
    var id = currentListId();
    var list = id ? findList(id) : null;
    var handle = new URLSearchParams(location.search).get("item");
    if (list && handle) {
      root.innerHTML = '<p class="pvb-wl-muted">Loading…</p>';
      extra().then(function (X) { X.view(list, handle); }, function () {
        history.replaceState({ list: list.id }, "", location.pathname + "?list=" + encodeURIComponent(list.id));
        renderList(list);
      });
    } else if (list) renderList(list);
    else renderLists();
  }

  // ---------- View A ----------

  function header(title, right) {
    return '<div class="pvb-wl-head"><h1 class="pvb-wl-title">' + esc(title) + "</h1>" + right + "</div>";
  }

  function renderLists() {
    var who = loggedIn ? root.getAttribute("data-first-name") || "" : "Guest Shopper";
    var html = header("My Wishlist", '<span class="pvb-wl-who">' + esc(who) + "</span>") +
      '<p class="pvb-wl-muted pvb-wl-n">' + lists.length + (lists.length === 1 ? " list" : " lists") + "</p>";
    html += '<div class="pvb-wl-cards">';
    lists.forEach(function (l) {
      var thumbs = l.items.slice(0, 2).map(function (it) {
        return '<span class="pvb-wl-thumb" data-thumb="' + esc(it.handle) + '"></span>';
      }).join("");
      html += '<div class="pvb-wl-card"><div class="pvb-wl-thumbs">' + thumbs + "</div>" +
        '<h2 class="pvb-wl-name">' + esc(l.name) + "</h2>" +
        '<p class="pvb-wl-count">' + pieces(l.items.length) + "</p>" +
        '<button class="pvb-wl-btn" data-open="' + esc(l.id) + '">View List</button></div>';
    });
    if (loggedIn) {
      html += '<form class="pvb-wl-card pvb-wl-new" data-create>' +
        '<label class="pvb-wl-name" for="pvb-wl-newname">Create New List</label>' +
        '<input id="pvb-wl-newname" class="pvb-wl-input" maxlength="40" placeholder="List name" required>' +
        '<p class="pvb-wl-err" role="alert"></p>' +
        '<button class="pvb-wl-btn" type="submit">Create</button></form>';
    }
    html += "</div>";
    if (loggedIn) {
      html += '<section class="pvb-wl-projects"><h2 class="pvb-wl-sub">Projects</h2><div data-projects>' +
        '<p class="pvb-wl-muted">Loading…</p></div></section>';
    } else {
      html += '<div class="pvb-wl-login"><span>Log in to keep your wishlist across devices.</span>' +
        '<a class="pvb-wl-btn" href="' + shopRoot + 'account/login?return_url=' + encodeURIComponent(location.pathname) + '">Log In</a></div>';
    }
    root.innerHTML = html;
    root.querySelectorAll("[data-thumb]").forEach(function (el) {
      fetchProduct(el.getAttribute("data-thumb")).then(function (p) {
        var src = imgUrl(p, null);
        if (src) el.innerHTML = '<img src="' + esc(src) + '" alt="" loading="lazy">';
      });
    });
    if (loggedIn) loadProjects();
  }

  function loadProjects() {
    var box = root.querySelector("[data-projects]");
    var draw = function () {
      if (!box || !box.isConnected) return;
      // Shares made on this page come first (share chunk; the my-boards index lags)
      var S = window.__pvbWlShare;
      var all = S ? S.merge(boards || []) : boards || [];
      if (!all.length) {
        box.innerHTML = '<p class="pvb-wl-muted">No shared boards yet.</p>';
        return;
      }
      box.innerHTML = all.slice(0, 5).map(function (b) {
        var names = b.voterNames && b.voterNames.length ? "Shared with " + b.voterNames.join(", ") : "Shared, waiting for votes";
        return '<div class="pvb-wl-project"><span><strong>' + esc(names) + "</strong> · " + pieces(b.itemCount || 0) + "</span>" +
          '<a class="pvb-wl-link" href="' + esc(b.resultsUrl) + '">View Results</a></div>';
      }).join("");
    };
    if (boards) return draw();
    api("my-boards?limit=5").then(function (d) {
      boards = d.ok && d.data && Array.isArray(d.data.boards) ? d.data.boards : [];
      draw();
    });
  }

  function createList(form) {
    var input = form.querySelector("input");
    var err = form.querySelector(".pvb-wl-err");
    var name = input.value.trim();
    if (!name) return;
    var btn = form.querySelector("button");
    btn.disabled = true;
    btn.textContent = "Saving…";
    api("wishlist/list", "POST", { name: name }).then(function (d) {
      btn.disabled = false;
      btn.textContent = "Create";
      if (d.ok && d.data && d.data.list) {
        lists.push({ id: d.data.list.id, name: d.data.list.name, items: [] });
        renderLists();
        return;
      }
      err.textContent = d.error === "LIST_NAME_TAKEN" ? "You already have a list with that name." :
        d.error === "LIST_LIMIT" ? "You have reached the list limit." :
        d.error === "INVALID_NAME" ? "Use 1 to 40 characters." : "Something went wrong. Try again.";
    });
  }

  // ---------- View B ----------

  function renderList(list) {
    var opts = lists.map(function (l) {
      return '<option value="' + esc(l.id) + '"' + (l.id === list.id ? " selected" : "") + ">" + esc(l.name) + (l.pub ? " · Public" : "") + "</option>";
    }).join("");
    var shareBtns = list.pub ?
      '<button data-share="sheet">Share</button><button data-share="rotate">New Link</button><button data-share="priv">Make Private</button>' :
      '<button data-share="pub">Make Public</button>';
    var kebab = loggedIn ?
      '<div class="pvb-wl-menu"><button class="pvb-wl-icon" aria-label="List options" aria-haspopup="true" aria-expanded="false" data-kebab>&#8942;</button>' +
      '<div class="pvb-wl-pop" hidden>' + shareBtns + '<button data-rename>Rename</button>' +
      (list.id === "default" ? "" : "<button data-delete>Delete</button>") + "</div></div>" : "";
    var opinion = '<button class="pvb-wl-btn pvb-wl-ghost" data-share="opinion">Get a Second Opinion</button>';
    var html = '<div class="pvb-wl-bar"><button class="pvb-wl-back" data-back>&lsaquo; Back</button>' +
      '<label class="pvb-wl-sr" for="pvb-wl-switch">Switch list</label>' +
      '<select id="pvb-wl-switch" class="pvb-wl-select" data-switch>' + opts + "</select>" + kebab +
      (list.items.length ? opinion + '<button class="pvb-wl-btn pvb-wl-all" data-all>Add All to Cart</button>' : "") + "</div>" +
      '<p class="pvb-wl-muted" data-total>' + pieces(list.items.length) + "</p>" +
      '<p class="pvb-wl-note" role="status" data-note></p>';
    if (!list.items.length) {
      html += '<div class="pvb-wl-empty"><p>This list is empty. Browse pieces you love.</p>' +
        '<a class="pvb-wl-btn" href="' + shopRoot + 'collections/all">Browse Pieces</a></div>';
    } else {
      html += '<div class="pvb-wl-grid">' + list.items.map(function (it) {
        return '<div class="pvb-wl-item is-loading" data-vid="' + esc(it.variantId) + '" data-handle="' + esc(it.handle) + '">' +
          '<button class="pvb-wl-x" aria-label="Remove" data-remove>&times;</button>' +
          '<div class="pvb-wl-img"></div><p class="pvb-wl-ptitle">&nbsp;</p>' +
          (it.saveType === "smart" ? '<p class="pvb-wl-smart">Saved for you</p>' : "") + '<p class="pvb-wl-var">&nbsp;</p>' +
          '<p class="pvb-wl-price">&nbsp;</p>' +
          (loggedIn ? '<button class="pvb-wl-lists" data-lists>Lists</button>' : "") +
          '<button class="pvb-wl-btn pvb-wl-add" disabled>Add to Cart</button></div>';
      }).join("") + "</div>" +
        '<div class="pvb-wl-sticky">' + opinion + '<button class="pvb-wl-btn" data-all>Add All to Cart</button></div>';
    }
    root.innerHTML = html;
    var handles = list.items.map(function (it) { return it.handle; });
    fetchAll(handles, function (h) {
      root.querySelectorAll(".pvb-wl-item").forEach(function (c) {
        if (c.getAttribute("data-handle") === h) fillCard(c);
      });
    }).then(function () { total(list); });
  }

  // "N pieces · $total" (in-stock saved variants, shop currency)
  function total(list) {
    var el = root.querySelector("[data-total]");
    if (!el) return;
    var sum = 0;
    list.items.forEach(function (it) {
      var v = variantOf(products[it.handle], it.variantId);
      if (v && v.available) sum += v.price;
    });
    el.textContent = pieces(list.items.length) + " · " + money(sum);
  }

  function fillCard(card) {
    var p = products[card.getAttribute("data-handle")];
    var v = variantOf(p, card.getAttribute("data-vid"));
    card.classList.remove("is-loading");
    var btn = card.querySelector(".pvb-wl-add");
    if (!p) {
      card.querySelector(".pvb-wl-ptitle").textContent = "No longer available";
      btn.textContent = "Out of Stock";
      return;
    }
    var src = imgUrl(p, v);
    var url = shopRoot + "products/" + p.handle + (v ? "?variant=" + v.id : "");
    card.querySelector(".pvb-wl-img").innerHTML = src ? '<a data-view href="' + esc(url) + '"><img src="' + esc(src) + '" alt="' + esc(p.title) + '" loading="lazy"></a>' : "";
    card.querySelector(".pvb-wl-ptitle").innerHTML = '<a data-view href="' + esc(url) + '">' + esc(p.title) + "</a>";
    var multi = p.variants.length > 1;
    card.querySelector(".pvb-wl-var").innerHTML = esc(v && v.title !== "Default Title" ? v.title : "") +
      (multi ? ' <button class="pvb-wl-change" data-select>Change</button>' : "");
    var price = v ? v.price : p.price;
    var cmp = v ? v.compare_at_price : p.compare_at_price;
    card.querySelector(".pvb-wl-price").innerHTML = esc(money(price)) + (cmp > price ? " <s>" + esc(money(cmp)) + "</s>" : "");
    var ok = !!(v && v.available);
    // Several variants: choose first (the saved one is preselected)
    var pick = multi && !chosen[currentListId() + ":" + card.getAttribute("data-vid")];
    btn.disabled = !ok && !pick;
    btn.textContent = pick ? "Select Variant" : ok ? "Add to Cart" : "Out of Stock";
    btn.toggleAttribute("data-select", pick);
    card.setAttribute("data-ok", ok ? "1" : "0");
  }

  function note(text) {
    var el = root.querySelector("[data-note]");
    if (el) el.textContent = text;
  }

  function addAll(btn) {
    var cards = root.querySelectorAll(".pvb-wl-item");
    var ids = [];
    var oos = 0;
    cards.forEach(function (c) {
      if (c.getAttribute("data-ok") === "1") ids.push(c.getAttribute("data-vid"));
      else oos++;
    });
    if (!ids.length) return note("These pieces are out of stock.");
    btn.disabled = true;
    addToCart(ids).then(function (ok) {
      if (!ok) { btn.disabled = false; return note("Could not add to cart. Try again."); }
      if (oos) {
        note(pieces(oos) + (oos === 1 ? " is" : " are") + " out of stock.");
        setTimeout(function () { location.href = shopRoot + "cart"; }, 1500);
      } else {
        location.href = shopRoot + "cart";
      }
    });
  }

  function removeItem(card) {
    var list = findList(currentListId());
    var vid = card.getAttribute("data-vid");
    if (!list) return;
    var item = list.items.filter(function (it) { return String(it.variantId) === vid; })[0];
    var drop = function () {
      list.items = list.items.filter(function (it) { return String(it.variantId) !== vid; });
      renderList(list);
    };
    if (!loggedIn) {
      if (window.__pvb && window.__pvb.removeItem) window.__pvb.removeItem(vid, item && item.productId);
      else {
        try { localStorage.setItem(GUEST_KEY, JSON.stringify({ items: list.items.filter(function (it) { return String(it.variantId) !== vid; }) })); } catch (e) { /* ignore */ }
      }
      return drop();
    }
    card.style.opacity = ".4";
    api("wishlist/item", "DELETE", { variantId: vid, productId: item && item.productId, listId: list.id }).then(function (d) {
      if (d.ok) drop();
      else { card.style.opacity = ""; note("Could not remove. Try again."); }
    });
  }

  // Same picker as the storefront hearts (pvb-list-picker.js via core)
  function openLists(btn) {
    var card = btn.closest(".pvb-wl-item");
    var p = products[card.getAttribute("data-handle")];
    var v = variantOf(p, card.getAttribute("data-vid"));
    var list = findList(currentListId());
    var it = list && list.items.filter(function (x) { return String(x.variantId) === card.getAttribute("data-vid"); })[0];
    if (!it || !window.__pvb || !window.__pvb.openPicker) return note("Lists are not available right now.");
    window.__pvb.openPicker({
      variantId: it.variantId, productId: it.productId, handle: it.handle,
      title: p ? p.title : it.handle, variantTitle: v && v.title !== "Default Title" ? v.title : ""
    }, {}, btn).catch(function () { note("Lists are not available right now."); });
  }

  // Keep page lists in step with picker changes
  window.addEventListener("pvb:lists-changed", function (e) {
    var d = e.detail || {};
    var item = d.item || {};
    var vid = String(item.variantId);
    (d.changes || []).forEach(function (c) {
      var l = findList(c.id);
      if (!l) {
        l = { id: c.id, name: (d.names && d.names[c.id]) || "New List", items: [] };
        lists.push(l);
      }
      l.items = l.items.filter(function (x) { return String(x.variantId) !== vid; });
      if (c.add) l.items.push({ variantId: vid, productId: String(item.productId || ""), handle: item.handle });
    });
    render();
  });

  // ---------- events ----------

  root.addEventListener("click", function (e) {
    // Card image/title: in-page product view (new tab still opens the PDP)
    var a = e.target.closest("a[data-view]");
    if (a && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      go(currentListId(), a.closest(".pvb-wl-item").getAttribute("data-handle"));
      return;
    }
    var t = e.target.closest("button");
    if (!t) return;
    var list = findList(currentListId());
    if (t.hasAttribute("data-open")) go(t.getAttribute("data-open"));
    else if (t.hasAttribute("data-back")) go(null);
    else if (t.hasAttribute("data-remove")) removeItem(t.closest(".pvb-wl-item"));
    else if (t.hasAttribute("data-all")) addAll(t);
    else if (t.hasAttribute("data-lists")) openLists(t);
    else if (t.hasAttribute("data-kebab")) {
      var pop = t.nextElementSibling;
      pop.hidden = !pop.hidden;
      t.setAttribute("aria-expanded", String(!pop.hidden));
    } else if (t.hasAttribute("data-select")) {
      extra().then(function (X) { X.select(t.closest(".pvb-wl-item"), t); }, function () { note("Try again."); });
    } else if ((t.hasAttribute("data-rename") || t.hasAttribute("data-delete")) && list) {
      // Rename/Delete modal lives in the lazy chunk
      var act = t.hasAttribute("data-rename") ? "rename" : "remove";
      extra().then(function (X) { X[act](list); }, function () { note("Try again."); });
    } else if (t.hasAttribute("data-share") && list) {
      var how = t.getAttribute("data-share");
      var pop2 = t.closest(".pvb-wl-pop");
      if (pop2) pop2.hidden = true;
      share().then(function (S) { S[how](list); }, function () { note("Try again."); });
    }
    else if (t.classList.contains("pvb-wl-add")) {
      t.disabled = true;
      addToCart([t.closest(".pvb-wl-item").getAttribute("data-vid")]).then(function (ok) {
        t.textContent = ok ? "Added" : "Try Again";
        t.disabled = ok;
      });
    }
  });

  // Warm the lazy chunk on intent (hover/focus/touch on its triggers)
  ["pointerover", "focusin", "touchstart"].forEach(function (ev) {
    root.addEventListener(ev, function (e) {
      if (!extraLoad && e.target.closest && e.target.closest("[data-select], a[data-view], [data-kebab]")) extra().catch(function () {});
      if (!shareLoad && e.target.closest && e.target.closest("[data-kebab], [data-share]")) share().catch(function () {});
    }, { passive: true });
  });

  root.addEventListener("change", function (e) {
    if (e.target.hasAttribute("data-switch")) go(e.target.value);
  });

  root.addEventListener("submit", function (e) {
    if (e.target.hasAttribute("data-create")) { e.preventDefault(); createList(e.target); }
  });

  // Internals for wishlist-extra.js
  window.__pvbWl = {
    root: root, data: data, loggedIn: loggedIn, shopRoot: shopRoot, products: products, chosen: chosen,
    esc: esc, api: api, money: money, fetchProduct: fetchProduct, variantOf: variantOf, imgUrl: imgUrl,
    addToCart: addToCart, findList: findList, currentListId: currentListId, fillCard: fillCard,
    total: total, note: note, openLists: openLists, guestKey: GUEST_KEY,
    pieces: pieces, renderList: renderList, render: render, go: go, extra: extra,
    // Remember a confirmed variant (key "listId:variantId") for this browser session
    choose: function (key) {
      chosen[key] = true;
      try { sessionStorage.setItem(CHOSEN_KEY, JSON.stringify(chosen)); } catch (e) { /* ignore */ }
    },
    dropList: function (id) { lists = lists.filter(function (l) { return l.id !== id; }); }
  };

  history.replaceState({ list: currentListId() }, "", location.href);
  render();
})();
