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
  // Toolbar state: sort key (i = recently added, p/P = price up/down, n = name), in-stock filter
  var sortBy = "i";
  var stockOnly = false;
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

  function addToCart(ids, qty) {
    return fetch(shopRoot + "cart/add.js", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ items: ids.map(function (id) { return { id: Number(id), quantity: qty || 1 }; }) })
    }).then(function (r) { return r.ok; }).catch(function () { return false; });
  }

  // ---------- routing ----------

  function currentListId() {
    var id = new URLSearchParams(location.search).get("list");
    return findList(id) ? id : lists[0] && lists[0].id;
  }

  function go(listId, handle) {
    var url = location.pathname + (listId ? "?list=" + encodeURIComponent(listId) : "") +
      (handle ? "&item=" + encodeURIComponent(handle) : "");
    scrollB = handle ? window.scrollY : 0;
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
    var list = findList(currentListId());
    var handle = new URLSearchParams(location.search).get("item");
    if (list && handle) {
      root.innerHTML = '<p class="pvb-wl-muted">Loading…</p>';
      extra().then(function (X) { X.view(list, handle); }, function () {
        history.replaceState({ list: list.id }, "", location.pathname + "?list=" + encodeURIComponent(list.id));
        renderList(list);
      });
    } else if (list) renderList(list);
  }

  // ---------- Projects (shared boards) ----------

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

  // ---------- View B ----------

  var HEART = '<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 21 3.500 12.500a5 5 0 0 1 8.500-6 5 5 0 0 1 8.500 6z"/></svg>';
  var SORTS = { i: "Recently Added", p: "Price, Low to High", P: "Price, High to Low", n: "Name, A to Z" };

  function renderList(list) {
    var tabs = lists.map(function (l) {
      return '<button class="pvb-wl-tab" data-open="' + esc(l.id) + '"' + (l.id === list.id ? ' aria-current="true"' : "") + ">" +
        esc(l.name) + "<b>" + l.items.length + "</b></button>";
    }).join("") + (loggedIn ? '<button class="pvb-wl-tab pvb-wl-new" data-new>+ New List</button>' : "");
    var acts = loggedIn ?
      '<div class="pvb-wl-acts"><button data-rename>Rename</button>' +
      (list.pub ? '<button data-share="sheet">Share List</button><button data-share="priv">Make Private</button><button data-share="rotate">New Link</button>' :
        '<button data-share="pub">Make Public</button>') +
      (list.id === "default" ? "" : "<button data-delete>Delete</button>") + "</div>" : "";
    var opinion = '<button class="pvb-wl-btn" data-share="opinion">Get a Second Opinion</button>';
    var html = '<p class="pvb-wl-eye">Saved Collections</p><div class="pvb-wl-head"><h1 class="pvb-wl-title">Your Wishlist</h1>' + acts + "</div>" +
      '<div class="pvb-wl-tabs">' + tabs + "</div>" + '<p class="pvb-wl-note" role="status" data-note></p>';
    if (!list.items.length) {
      html += '<div class="pvb-wl-empty"><p>This list is empty. Browse pieces you love.</p>' +
        '<a class="pvb-wl-btn" href="' + shopRoot + 'collections/all">Browse Pieces</a></div>';
    } else {
      html += '<div class="pvb-wl-tool"><span class="pvb-wl-muted" data-total>' + pieces(list.items.length) + "</span>" +
        '<select class="pvb-wl-sort" data-sort aria-label="Sort">' + Object.keys(SORTS).map(function (k) {
          return '<option value="' + k + '"' + (k === sortBy ? " selected" : "") + ">Sort: " + SORTS[k] + "</option>";
        }).join("") + "</select>" +
        '<label class="pvb-wl-sw"><input type="checkbox" role="switch" data-stock' + (stockOnly ? " checked" : "") + ">In Stock Only</label>" +
        '<button class="pvb-wl-btn" data-all>Add All to Cart</button></div>' +
        '<div class="pvb-wl-ban"><span class="pvb-wl-heart">' + HEART + "</span><div><h2>Get a Second Opinion</h2>" +
        "<p>Share a private link with your partner so they can vote Love, Maybe, or Pass with no account.</p></div>" + opinion + "</div>" +
        '<div class="pvb-wl-grid">' + list.items.map(function (it, i) {
          return '<div class="pvb-wl-item is-loading" data-i="' + i + '" data-vid="' + esc(it.variantId) + '" data-handle="' + esc(it.handle) + '">' +
            '<div class="pvb-wl-img"></div><div class="pvb-wl-row"><p class="pvb-wl-ptitle">&nbsp;</p><p class="pvb-wl-price">&nbsp;</p></div>' +
            (it.saveType === "smart" ? '<p class="pvb-wl-smart">Saved for you</p>' : "") + '<p class="pvb-wl-var">&nbsp;</p>' +
            '<div class="pvb-wl-buy"><div class="pvb-wl-qty"><button aria-label="Fewer" data-q="-1">&minus;</button><span aria-live="polite">1</span>' +
            '<button aria-label="More" data-q="1">+</button></div><button class="pvb-wl-btn pvb-wl-add" disabled>Add to Cart</button></div>' +
            '<div class="pvb-wl-foot">' + (loggedIn ? '<button class="pvb-wl-lists" data-lists>Move to List</button>' : "<span></span>") +
            '<button class="pvb-wl-rm" data-remove>Remove</button></div></div>';
        }).join("") + "</div>" +
        '<div class="pvb-wl-sticky"><span data-total>' + pieces(list.items.length) + "</span>" + opinion + "</div>";
    }
    if (loggedIn) {
      html += '<section class="pvb-wl-projects"><h2 class="pvb-wl-sub">Projects</h2><div data-projects>' +
        '<p class="pvb-wl-muted">Loading…</p></div></section>';
    } else {
      html += '<div class="pvb-wl-login"><span>Log in to keep your wishlist across devices.</span>' +
        '<a class="pvb-wl-btn" href="' + shopRoot + 'account/login?return_url=' + encodeURIComponent(location.pathname) + '">Log In</a></div>';
    }
    root.innerHTML = html;
    if (loggedIn) loadProjects();
    fetchAll(list.items.map(function (it) { return it.handle; }), function (h) {
      root.querySelectorAll(".pvb-wl-item").forEach(function (c) {
        if (c.getAttribute("data-handle") === h) fillCard(c);
      });
    }).then(function () { total(list); applyView(); });
  }

  // Sort and in-stock filter on the cards already on screen (client side)
  function applyView(user) {
    var g = root.querySelector(".pvb-wl-grid");
    if (!g) return;
    var shown = 0;
    [].slice.call(g.children).sort(function (a, b) {
      var x = a.dataset;
      var y = b.dataset;
      if (sortBy === "n") return (x.n || "").localeCompare(y.n || "");
      if (sortBy === "i") return y.i - x.i;
      return (sortBy === "p" ? 1 : -1) * ((+x.p || 0) - (+y.p || 0));
    }).forEach(function (c) {
      c.hidden = stockOnly && c.dataset.ok === "0";
      shown += c.hidden ? 0 : 1;
      g.appendChild(c);
    });
    if (user) note(stockOnly && !shown ? "No pieces in stock in this list." : "");
  }

  // "N pieces · $total" (in-stock saved variants, shop currency)
  function total(list) {
    var sum = 0;
    list.items.forEach(function (it) {
      var v = variantOf(products[it.handle], it.variantId);
      if (v && v.available) sum += v.price;
    });
    root.querySelectorAll("[data-total]").forEach(function (el) {
      el.textContent = pieces(list.items.length) + " · " + money(sum);
    });
  }

  function fillCard(card) {
    var p = products[card.getAttribute("data-handle")];
    var v = variantOf(p, card.getAttribute("data-vid"));
    card.classList.remove("is-loading");
    var btn = card.querySelector(".pvb-wl-add");
    if (!p) {
      card.querySelector(".pvb-wl-ptitle").textContent = "No longer available";
      card.setAttribute("data-ok", "0");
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
    card.dataset.p = price;
    card.dataset.n = p.title.toLowerCase();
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
    if (t.hasAttribute("data-open")) { if (t.getAttribute("data-open") !== currentListId()) go(t.getAttribute("data-open")); }
    else if (t.hasAttribute("data-new")) extra().then(function (X) { X.edit(); }, function () { note("Try again."); });
    else if (t.hasAttribute("data-q")) {
      var n = t.parentNode.querySelector("span");
      n.textContent = Math.min(99, Math.max(1, +n.textContent + +t.getAttribute("data-q")));
    } else if (t.hasAttribute("data-remove")) removeItem(t.closest(".pvb-wl-item"));
    else if (t.hasAttribute("data-all")) addAll(t);
    else if (t.hasAttribute("data-lists")) openLists(t);
    else if (t.hasAttribute("data-select")) {
      extra().then(function (X) { X.select(t.closest(".pvb-wl-item"), t); }, function () { note("Try again."); });
    } else if (t.hasAttribute("data-rename") && list) {
      extra().then(function (X) { X.edit(list); }, function () { note("Try again."); });
    } else if (t.hasAttribute("data-delete") && list) {
      share().then(function (S) { S.remove(list); }, function () { note("Try again."); });
    } else if (t.hasAttribute("data-share") && list) {
      var how = t.getAttribute("data-share");
      share().then(function (S) { S[how](list); }, function () { note("Try again."); });
    }
    else if (t.classList.contains("pvb-wl-add")) {
      t.disabled = true;
      var card = t.closest(".pvb-wl-item");
      addToCart([card.getAttribute("data-vid")], +card.querySelector(".pvb-wl-qty span").textContent).then(function (ok) {
        t.textContent = ok ? "Added" : "Try Again";
        t.disabled = ok;
      });
    }
  });

  // Warm the lazy chunk on intent (hover/focus/touch on its triggers)
  ["pointerover", "focusin", "touchstart"].forEach(function (ev) {
    root.addEventListener(ev, function (e) {
      if (!extraLoad && e.target.closest && e.target.closest("[data-select], a[data-view], [data-rename], [data-new]")) extra().catch(function () {});
      if (!shareLoad && e.target.closest && e.target.closest("[data-share], [data-delete]")) share().catch(function () {});
    }, { passive: true });
  });

  root.addEventListener("change", function (e) {
    if (e.target.hasAttribute("data-sort")) { sortBy = e.target.value; applyView(); }
    if (e.target.hasAttribute("data-stock")) { stockOnly = e.target.checked; applyView(true); }
  });

  // Internals for wishlist-extra.js
  window.__pvbWl = {
    root: root, data: data, loggedIn: loggedIn, shopRoot: shopRoot, products: products, chosen: chosen,
    esc: esc, api: api, money: money, fetchProduct: fetchProduct, variantOf: variantOf, imgUrl: imgUrl,
    addToCart: addToCart, findList: findList, currentListId: currentListId, fillCard: fillCard,
    total: total, note: note, openLists: openLists, guestKey: GUEST_KEY,
    pieces: pieces, projects: loadProjects, renderList: renderList, render: render, go: go, extra: extra,
    // Remember a confirmed variant (key "listId:variantId") for this browser session
    choose: function (key) {
      chosen[key] = true;
      try { sessionStorage.setItem(CHOSEN_KEY, JSON.stringify(chosen)); } catch (e) { /* ignore */ }
    },
    addList: function (l) { lists.push(l); },
    dropList: function (id) { lists = lists.filter(function (l) { return l.id !== id; }); }
  };

  history.replaceState({ list: currentListId() }, "", location.href);
  render();
})();
