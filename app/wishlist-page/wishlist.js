import { esc } from "../shared/esc.js";
import { wlCard, wlViewShell } from "../shared/skeleton.js";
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
  // Spacing audit: a 4px grid over the page, on the dev store only
  if (/[?&]pvb_grid=1/.test(location.search) && /\.myshopify\.com$/.test(location.hostname)) root.classList.add("wl-grid");

  var data;
  try {
    var bin = atob(dataEl.textContent.trim());
    data = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, function (c) { return c.charCodeAt(0); })));
  } catch (e) {
    return;
  }

  // Header pill with live Second Opinion status (owner only). No data: plain link.
  var CHEV = '<svg class="wl-sc" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5h6L6 8z" fill="currentColor" stroke="none"/></svg>';
  var RCHEV = '<svg class="wl-sc" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function soPill() {
    var plain = '<a class="wl-mb" href="' + shopRoot + 'apps/board/my-boards">My Second Opinions</a>';
    if (!loggedIn || !data.so) return plain;
    var vs = [], voted = [];
    data.so.forEach(function (b) { (b.vs || []).forEach(function (v) { vs.push(v); if (v.d > 0) voted.push(v); }); });
    var av = function (v, c) { return '<i class="wl-a' + c + '">' + esc(v.n.charAt(0).toUpperCase()) + "</i>"; };
    var link = function (stack, top, sub) { return '<a class="wl-sop" href="' + shopRoot + 'apps/board/my-boards"><span class="wl-sa">' + stack + '</span><span class="wl-st"><b>My Second Opinions</b><small>' + sub + "</small></span>" + RCHEV + "</a>"; };
    if (!data.so.length) return '<button type="button" class="wl-sop wl-so0" data-so0><span class="wl-sa"><i class="wl-a0">+</i><i class="wl-a1"></i></span><span class="wl-st"><b>Get a Second Opinion</b><small>Ask someone to vote</small></span>' + RCHEV + "</button>";
    if (voted.length) {
      voted.sort(function (a, b) { return (b.c || "").localeCompare(a.c || ""); });
      var v0 = voted[0];
      var stack = av(voted[0], 2) + (voted[1] ? av(voted[1], 3) : "") + (voted.length > 2 ? '<i class="wl-a4">+' + (voted.length - 2) + "</i>" : "");
      return link(stack, 0, '<em class="wl-dot"></em>' + esc(v0.n) + " voted" + (v0.l > 0 && v0.t ? " " + v0.l + " of " + v0.t : ""));
    }
    var clock = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
    var who = vs.length === 1 ? esc(vs[0].n) : vs.length > 1 ? vs.length + " people" : "votes";
    return link(vs.length ? av(vs[0], 3) + (vs[1] ? av(vs[1], 3) : "") : '<i class="wl-a1"></i>', 0, clock + "Waiting for " + who);
  }

  var GUEST_KEY = "pvb:board:v1";
  var shopRoot = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || "/";
  var loggedIn = !!data.loggedIn;
  var lists = loggedIn ? data.lists || [] : [guestList()];
  // Guests: pieces with the exclude tag are hidden once the theme's handle list is in
  var pvX = window.__pvb;
  if (!loggedIn && pvX && pvX.exReady) pvX.exReady.then(function () {
    var g = guestList();
    if (g.items.length !== lists[0].items.length) { lists = [g]; render(); }
  });
  // Variants confirmed via Select Variant this visit; scroll of View B before View C
  var CHOSEN_KEY = "pvb:wl-chosen";
  var chosen = {};
  // Select Variant state: on the saved item (u) for shoppers, this device for guests
  var local = {};
  try { local = JSON.parse(localStorage.getItem("pvb:unpicked") || "{}") || {}; } catch (e) { /* ignore */ }
  try { chosen = JSON.parse(sessionStorage.getItem(CHOSEN_KEY) || "{}") || {}; } catch (e) { chosen = {}; }
  var scrollB = 0;
  // Toolbar state: sort key (i = recently added, p/P = price up/down, n = name), in-stock filter
  var sortBy = "i";
  var stockOnly = false;
  var PAGE = 24, lim = PAGE;

  document.title = "My Wishlist | " + (root.getAttribute("data-shop") || data.shopName || "");

  // ---------- helpers ----------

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
          return it && typeof it === "object" && /^\d+$/.test(String(it.variantId)) && /^[a-z0-9][a-z0-9-]*$/.test(String(it.handle || "")) &&
            !(window.__pvb && window.__pvb.isExcluded && window.__pvb.isExcluded(it.handle));
        });
      }
    } catch (e) { /* ignore */ }
    return { id: "default", name: "My Wishlist", items: items };
  }

  function findList(id) {
    for (var i = 0; i < lists.length; i++) if (lists[i].id === id) return lists[i];
    return null;
  }

  // At the list limit (Settings, default 10)
  function full() {
    return loggedIn && lists.filter(function (l) { return !l.sys; }).length >= (data.maxLists = data.maxLists || 10);
  }

  var MSG_RM = "Could not remove. Try again.";
  function qs(k) { return new URLSearchParams(location.search).get(k); }

  function isV(it, vid) { return String(it.variantId) === vid; }

  function newAttr() { return full() ? ' aria-disabled="true"' : ""; }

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

  // Card data comes from the server in one request per chunk (title, variant, image, shopper price)
  // Shared with the drawer (sessionStorage, 10 min) so a second visit paints at once
  var cardData = {}, cardsTs = Date.now();
  var liteCache = {};
  try {
    var stored = JSON.parse(sessionStorage.getItem("pvb:cards:v1") || "{}");
    if (stored.ts && Date.now() - stored.ts < 600000) { cardData = stored.cards || {}; cardsTs = stored.ts; }
  } catch (e) { /* ignore */ }
  // First page of the open list comes in the page payload (no request)
  var shopCountry = root.getAttribute("data-country") || "";
  var multi = !!root.getAttribute("data-multi") && !!shopCountry;
  (data.cards || []).forEach(function (c) { if (!cardData[c.v]) { if (multi) c.s = 1; cardData[c.v] = c; } });

  function lite(c) {
    if (liteCache[c.v]) return liteCache[c.v];
    var v = { id: c.v, title: c.vt || "Default Title", price: c.p, compare_at_price: c.c, available: c.a, featured_image: { src: c.i } };
    var vs = [v];
    if (c.f && String(c.f) !== String(c.v)) vs.unshift({ id: c.f });
    while (vs.length < c.n) vs.push({ id: 0 });
    return (liteCache[c.v] = { options: c.o, handle: c.h, title: c.t, featured_image: c.i, price: c.p, compare_at_price: c.c, variants: vs });
  }

  // Product for a card: the server card first, else the full product loaded on demand
  function pOf(vid) {
    var c = cardData[vid];
    return c && !c.gone ? lite(c) : null;
  }

  function loadCards(list) {
    root.querySelectorAll(".pvb-wl-item.is-loading").forEach(function (c) {
      if (cardData[c.getAttribute("data-vid")]) fillCard(c);
    });
    var ids = list.items.map(function (it) { return String(it.variantId); }).filter(function (id) { return !cardData[id] || cardData[id].s; });
    // First page (newest) goes alone, then the rest, so the visible cards paint first
    var first = list.items.slice(-lim).map(function (it) { return String(it.variantId); });
    var chunks = [ids.filter(function (id) { return first.indexOf(id) > -1; })];
    var rest = ids.filter(function (id) { return first.indexOf(id) < 0; });
    while (rest.length) chunks.push(rest.splice(0, 120));
    var country = (window.Shopify && window.Shopify.country) || "";
    var done = function () {
      var keep = {};
      for (var k in cardData) if (!cardData[k].s) keep[k] = cardData[k];
      try { sessionStorage.setItem("pvb:cards:v1", JSON.stringify({ ts: cardsTs, cards: keep })); } catch (e) { /* ignore */ }
    };
    if (!ids.length) { done(); return Promise.resolve(); }
    return Promise.all(chunks.filter(function (c) { return c.length; }).map(function (c) {
      return api("wishlist/cards?v=" + c.join(",") + (country ? "&country=" + encodeURIComponent(country) : "")).then(function (d) {
        var ok = d && d.ok;
        c.forEach(function (id) {
          if (ok) { var hit = d.cards.filter(function (x) { return x.v === id; })[0]; if (hit) cardData[id] = hit; }
          var card = root.querySelector('.pvb-wl-item[data-vid="' + id + '"]');
          if (!card) return;
          if (ok) fillCard(card);
          else if (!cardData[id]) cardFailed(card);
        });
        done();
      });
    }));
  }

  // Failed request: no blank card, a clear line with Try Again
  function cardFailed(card) {
    card.classList.remove("is-loading");
    card.querySelector(".pvb-wl-ptitle").textContent = "Could not load this piece";
    card.querySelector(".pvb-wl-var").innerHTML = '<button class="wl-change" data-retry>Try Again</button>';
  }

  function variantOf(p, vid) {
    if (!p || !p.variants) return null;
    for (var i = 0; i < p.variants.length; i++) if (String(p.variants[i].id) === String(vid)) return p.variants[i];
    return null;
  }

  // Variant image: its own media, else the image whose alt has the SKU, else the product image
  function imgSrc(p, v) {
    var s = v && v.featured_image && v.featured_image.src;
    (p && p.media || []).forEach(function (m) {
      if (!s && v && v.sku && (m.alt || "").indexOf(v.sku) > -1) s = m.src;
    });
    return s || (p && p.featured_image) || "";
  }

  function abs(u) { return u && u.indexOf("//") === 0 ? "https:" + u : u; }

  function imgUrl(p, v, w) {
    var src = imgSrc(p, v);
    if (!src) return "";
    src = abs(src);
    return src + (src.indexOf("?") > -1 ? "&" : "?") + "width=" + (w || 500);
  }
  // srcset for a card or gallery image (the CDN resizes by width)
  function imgSet(p, v, ws) {
    return ws.map(function (w) { return imgUrl(p, v, w) + " " + w + "w"; }).join(", ");
  }

  function addToCart(ids, qty) {
    return fetch(shopRoot + "cart/add.js", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ items: ids.map(function (id) { return { id: Number(id), quantity: qty || 1 }; }) })
    }).then(function (r) { if (r.ok && window.__pvb) window.__pvb.cartChanged(); return r.ok; }).catch(function () { return false; });
  }

  // ---------- routing ----------

  // The open list; none means the home (2+ lists and no valid ?list=)
  function currentListId() {
    var id = qs("list");
    return findList(id) ? id : lists.length === 1 ? lists[0].id : null;
  }

  function go(listId, handle) {
    var url = location.pathname + (listId ? "?list=" + encodeURIComponent(listId) : "") +
      (handle ? "&item=" + encodeURIComponent(handle) : "");
    scrollB = handle ? window.scrollY : 0;
    lim = PAGE;
    homeTried = false;
    history.pushState({ list: listId || null }, "", url);
    render();
    window.scrollTo(0, 0);
  }

  // Lazy chunks served by the app (versioned URL): extra = Select Variant, View C and the list modal; share = public list actions
  var loads = {};
  function lazy(name, v, global) {
    return loads[name] || (loads[name] = new Promise(function (resolve, reject) {
      var sc = document.createElement("script");
      sc.src = shopRoot + "apps/board/wishlist/" + name + ".js?v=" + (v || "");
      sc.onload = function () { resolve(window[global]); };
      sc.onerror = function () { reject(new Error("load")); };
      document.head.appendChild(sc);
    }).catch(function (e) { loads[name] = null; throw e; }));
  }
  function extra() { return lazy("extra", data.extraV, "__pvbWlExtra"); }
  function share() { return lazy("share", data.shareV, "__pvbWlShare"); }
  function recs() { return lazy("recs", data.recsV, "__pvbWlRecs"); }

  window.addEventListener("popstate", function () {
    var back = !qs("item");
    render();
    // Back from View C: keep View B where it was (cards have fixed heights)
    if (back && currentListId()) window.scrollTo(0, scrollB);
  });

  function render() {
    var list = findList(currentListId());
    // A list that is gone (deleted in another tab): back to the home
    if (!list && qs("list")) {
      history.replaceState({ list: null }, "", location.pathname);
      renderHome();
      return note("That list no longer exists.");
    }
    var handle = qs("item");
    if (list && handle) {
      root.innerHTML = wlViewShell();
      extra().then(function (X) { X.view(list, handle); }, function () {
        history.replaceState({ list: list.id }, "", location.pathname + "?list=" + encodeURIComponent(list.id));
        renderList(list);
      });
    } else if (list) renderList(list);
    else renderHome();
  }

  // ---------- Home: one card per list ----------

  var homeTried = false;
  function imgOf(it) {
    var c = cardData[it.variantId];
    return c ? (c.gone ? 0 : c.i || 0) : (data.img || {})[it.variantId];
  }
  // Collage: the newest 4 pieces that still exist (a gone piece is skipped, the next one is taken)
  function collage(l) {
    var out = [], miss = false;
    l.items.slice(-6).reverse().forEach(function (it) {
      var u = imgOf(it);
      if (u === undefined) miss = true;
      else if (u && out.length < 4) out.push(u);
    });
    return { imgs: out, miss: miss };
  }

  // One collage tile: an image (or an empty cell) plus an optional overlay
  function tile(u, over) {
    u = abs(u);
    return '<span class="wl-cc">' + (u ? '<img src="' + esc(u + (u.indexOf("?") > -1 ? "&" : "?") + "width=300") + '" alt="" loading="lazy">' : "") + over + "</span>";
  }

  // Saved for You: pinned landscape card above the grid (hidden when empty)
  function pinned(l) {
    if (!l || !l.items.length) return "";
    var n = l.items.length, c = collage(l), more = n > 4 ? n - 4 : 0, tiles = "";
    for (var i = 0; i < 4; i++) tiles += tile(c.imgs[i], i === 3 && more ? '<b class="wl-more-n">+' + more + "</b>" : "");
    var href = esc(location.pathname) + "?list=saved-for-you";
    return '<div class="wl-pin"><div class="wl-pin-l"><span class="wl-pin-h"><a class="wl-pin-a" href="' + href + '" data-go="saved-for-you" aria-label="Pinned: Saved for You, ' + pieces(n) + '">' +
      ic("p") + 'Saved for You</a>' +
      '<button type="button" class="wl-q" data-tip aria-expanded="false" aria-describedby="wl-tip" aria-label="About Saved for You">?</button>' +
      '<span class="wl-tip" id="wl-tip" role="tooltip">We save pieces you keep coming back to. Move them to a list to keep them.</span></span>' +
      '<span class="wl-pin-n">' + n + (n === 1 ? " Piece" : " Pieces") + '</span><span class="wl-pin-s">Pieces you viewed a few times</span></div>' +
      '<div class="wl-pin-t">' + tiles + '</div><a class="wl-pin-v" href="' + href + '" data-go="saved-for-you">View All &rarr;</a></div>';
  }

  function renderHome() {
    var miss = [];
    var pin = lists.filter(function (l) { return l.sys; })[0];
    if (pin && collage(pin).miss) miss = miss.concat(pin.items.slice(-6));
    var cards = lists.filter(function (l) { return !l.sys; }).map(function (l) {
      var c = collage(l);
      if (c.miss) miss = miss.concat(l.items.slice(-6));
      var n = l.items.length;
      var cells = !n ? '<span class="wl-cc wl-ce">' + ic("h") + "</span>" : "";
      for (var i = 0; i < 4 && n; i++) cells += tile(c.imgs[i], "");
      var label = esc(l.name) + ", " + pieces(n);
      return '<div class="wl-lc" data-lid="' + esc(l.id) + '"><a class="wl-lc-a" href="' + location.pathname + "?list=" + encodeURIComponent(l.id) + '" data-go="' + esc(l.id) + '" aria-label="' + label + '">' +
        '<span class="wl-co' + (n ? "" : " wl-e1") + '">' + cells + '</span><span class="wl-ln">' + esc(l.name) + '</span><span class="wl-lm">' + (n ? n + (n === 1 ? " Piece" : " Pieces") : "Empty") +
        (l.pub ? '<i class="wl-chip">' + ic("g") + "Public</i>" : "") + "</span></a>" +
        '<button class="wl-mn" data-menu aria-expanded="false" aria-label="List Options for ' + esc(l.name) + '">&hellip;</button>' +
        '<ul class="wl-ml" hidden><li><button data-rename>Rename</button></li><li><button data-share="list">Share List</button></li><li><button data-share="vis">' + (l.pub ? "Make Private" : "Make Public") + '</button></li>' +
        '<li><button data-share="opinion" data-pvb-so>Get a Second Opinion</button></li>' +
        (l.id === "default" ? "" : '<li><button data-delete class="wl-del">Delete</button></li>') + "</ul>" +
        '<div class="wl-ia">' + [["data-rename", "e", "Rename", ""], ['data-share="list"', "k", "Share list \u00B7 view only", ""], ['data-share="vis"', l.pub ? "g" : "l", l.pub ? "Public, tap to make private" : "Private, tap to make public", ""], l.id === "default" ? 0 : ["data-delete", "x", "Delete", " wl-del"]].map(function (a) {
          return a ? '<button type="button" class="wl-ib' + a[3] + '" ' + a[0] + ' title="' + a[2] + '" aria-label="' + a[2] + " " + esc(l.name) + '">' + ic(a[1]) + "</button>" : "";
        }).join("") + "</div></div>";
    }).join("");
    root.innerHTML = '<p class="wl-eye">Saved Collections</p><div class="pvb-wl-head"><h1 class="pvb-wl-title">Your Wishlist</h1>' +
      '<div class="wl-acts"><button class="wl-mb" data-new' + newAttr() + '>+ New List</button>' + soPill() + '</div></div>' +
      pinned(pin) + '<p class="wl-count">' + lists.filter(function (l) { return !l.sys; }).length + " of " + (data.maxLists || 10) + ' Lists</p><p class="wl-note" role="status" data-note></p><div class="wl-lg">' + cards +
      '<button class="wl-lc wl-lnew" data-new' + newAttr() + '><span>+</span>New List</button></div>';
    if (miss.length && !homeTried) {
      homeTried = true;
      loadCards({ items: miss }).then(function () { if (!currentListId()) renderHome(); }, function () {});
    }
  }

  // ---------- View B ----------

  // Line icons (24 grid); size comes from CSS
  var ICONS = {
    h: "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z",
    e: "M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z",
    l: "M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4",
    k: "M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
    s: "M18 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8.6 13.5l6.8 4M15.4 6.5l-6.8 4",
    t: "M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14",
    g: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18",
    p: "M16 18a2 2 0 0 1 2 2a2 2 0 0 1 2-2a2 2 0 0 1-2-2a2 2 0 0 1-2 2zm0-12a2 2 0 0 1 2 2a2 2 0 0 1 2-2a2 2 0 0 1-2-2a2 2 0 0 1-2 2zM9 18a6 6 0 0 1 6-6a6 6 0 0 1-6-6a6 6 0 0 1-6 6a6 6 0 0 1 6 6z",
    x: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"
  };
  // Public / Private switch pill; the share chunk flips it
  function visBtn(l) {
    var p = !!l.pub;
    return '<button type="button" class="wl-vis' + (p ? " is-pub" : "") + '" role="switch" aria-checked="' + p + '" data-share="vis" aria-label="Public list">' + ic(p ? "g" : "l") + "<b>" + (p ? "Public" : "Private") + '</b><span class="wl-sw2"></span></button>';
  }
  function rmi() { return '<button type="button" class="wl-rm wl-rmi" data-remove aria-label="Remove from wishlist">' + ic("x") + "</button>"; }
  function ic(k) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + ICONS[k] + '"/></svg>';
  }
  var SORTS = { i: "Recently Added", p: "Price, Low to High", P: "Price, High to Low", n: "Name, A to Z" };

  function renderList(list) {
    function pill(attr, icon, label, cls) {
      return "<button" + (cls ? ' class="' + cls + '"' : "") + " " + attr + ' title="' + label + '" aria-label="' + label + '">' + (icon ? ic(icon) : "") + "<i>" + label + "</i></button>";
    }
    var sys = !!list.sys;
    var acts = sys ? '<div class="wl-acts">' + soPill() + '</div>' : loggedIn ? '<div class="wl-acts">' + pill("data-rename", "e", "Rename") +
      visBtn(list) + pill('data-share="list"', "k", "Share List") +
      (list.id === "default" ? "" : pill("data-delete", "t", "Delete", "wl-del")) +
      (lists.length === 1 ? '<button class="wl-mb" data-new' + newAttr() + '>+ New List</button>' : "") +
      soPill() + '</div>' : "";
    var opinion = '<button class="pvb-wl-btn" data-share="opinion" data-pvb-so>' + ic("s") + "Get a Second Opinion</button>";
    var crumbs = loggedIn && lists.length > 1;
    var html = (crumbs ? '<nav class="wl-bc" aria-label="Breadcrumb"><a href="' + location.pathname + '" data-go="">Your Wishlist</a><span aria-hidden="true">/</span><span aria-current="page">' + esc(list.name) + "</span></nav>" : '<p class="wl-eye">Saved Collections</p>') +
      '<div class="pvb-wl-head"><h1 class="pvb-wl-title">' + (crumbs ? esc(list.name) : "Your Wishlist") + "</h1>" + acts + "</div>" +
      '<p class="wl-note" role="status" data-note></p>';
    if (!list.items.length) {
      html += '<div class="pvb-wl-empty"><p>This list is empty. Browse pieces you love.</p>' +
        '<a class="pvb-wl-btn" href="' + esc(data.browse || "/collections/all") + '">Browse Pieces</a></div>';
    } else {
      html += '<div class="wl-tool"><div class="wl-so">Sort<div class="wl-dd"><button type="button" class="wl-ddb" data-dd aria-haspopup="listbox" aria-expanded="false">' + SORTS[sortBy] + '</button><ul class="wl-ddl" role="listbox" aria-label="Sort" hidden>' + Object.keys(SORTS).map(function (k) {
          return '<li role="option" tabindex="-1" data-k="' + k + '" aria-selected="' + (k === sortBy) + '">' + SORTS[k] + "</li>";
        }).join("") + "</ul></div></div>" +
        '<label class="wl-sw"><input class="wl-s" type="checkbox" role="switch" data-stock' + (stockOnly ? " checked" : "") + ">In Stock Only</label>" +
        '<span class="pvb-wl-muted" data-total>' + pieces(list.items.length) + "</span>" +
        '<button class="pvb-wl-btn" data-all>Add All to Cart</button></div>' +
        (sys ? '<p class="pvb-wl-muted">Pieces you viewed a few times. Move one into a list to keep it.</p>' : '<div class="wl-ban"><span class="wl-heart">' + ic("h") + "</span><div><h2>Get a Second Opinion</h2>" +
        "<p>Share a private link so they can vote Love, Maybe or Pass. No account needed. <button class=\"wl-how\" data-pvb-how>How It Works</button></p></div>" + opinion + "</div>") +
        '<div class="pvb-wl-grid">' + list.items.map(function (it, i) {
          return wlCard(' data-smart="' + (it.saveType === "smart" ? 1 : 0) + '" data-i="' + i + '" data-vid="' + esc(it.variantId) + '" data-handle="' + esc(it.handle) + '"', it.saveType === "smart",
            (loggedIn ? '<span class="wl-sl"><button class="wl-lchip" data-lists title="' + esc(list.name) + '" aria-label="Move to another list, now in ' + esc(list.name) + '">' + ic("h") + "<span>" + esc(list.name) + "</span>" + CHEV + "</button></span>" + '<button class="wl-rm" data-remove aria-label="Remove">' + ic("x") + "</button>" : null));
        }).join("") + "</div>" +
        '<div class="wl-more" data-morebox' + (list.items.length > lim ? "" : " hidden") + '><p class="pvb-wl-muted" role="status" data-showing></p><button class="pvb-wl-btn wl-ghost" data-more>Load More</button></div>' +
        '<div class="wl-sticky"><span data-total>' + pieces(list.items.length) + '</span>' + (sys ? "" : opinion) + "</div>";
    }
    if (!loggedIn) {
      html += '<div class="pvb-wl-login"><span>Log in to keep your wishlist across devices.</span>' +
        '<a class="pvb-wl-btn" href="' + shopRoot + 'account/login?return_url=' + encodeURIComponent(location.pathname) + '">Log In</a></div>';
    }
    root.innerHTML = html;
    loadCards(list).then(function () { total(list); applyView(); });
    applyView();
  }

  // Sort and in-stock filter on the cards already on screen (client side)
  function applyView(user) {
    var g = root.querySelector(".pvb-wl-grid");
    if (!g) return;
    var shown = 0;
    var vis = 0;
    [].slice.call(g.children).sort(function (a, b) {
      var x = a.dataset;
      var y = b.dataset;
      if (sortBy === "n") return (x.n || "").localeCompare(y.n || "");
      if (sortBy === "i") return y.i - x.i;
      return (sortBy === "p" ? 1 : -1) * ((+x.p || 0) - (+y.p || 0));
    }).forEach(function (c) {
      var out = stockOnly && c.dataset.ok === "0";
      vis += out ? 0 : 1;
      c.hidden = out || vis > lim;
      shown += out ? 0 : 1;
      g.appendChild(c);
    });
    // 24 at a time: Showing X of N
    var mb = root.querySelector("[data-morebox]");
    if (mb) {
      mb.hidden = vis <= lim;
      mb.firstChild.textContent = "Showing " + Math.min(lim, vis) + " of " + vis;
    }
    if (user) note(stockOnly && !shown ? "No pieces in stock in this list." : "");
  }

  // "N pieces · $total" (in-stock saved variants, shop currency)
  function total(list) {
    var sum = 0;
    list.items.forEach(function (it) {
      var v = variantOf(pOf(it.variantId), it.variantId);
      if (v && v.available) sum += v.price;
    });
    root.querySelectorAll("[data-total]").forEach(function (el) {
      el.textContent = pieces(list.items.length) + " · " + money(sum);
    });
  }

  function fillCard(card) {
    var p = pOf(card.getAttribute("data-vid"));
    var v = variantOf(p, card.getAttribute("data-vid"));
    card.classList.remove("is-loading");
    var btn = card.querySelector(".wl-add");
    if (!p) {
      // Whole product gone: keep the name (from the handle) and say why on its own line
      card.querySelector(".pvb-wl-ptitle").textContent = (card.getAttribute("data-handle") || "").split("-").join(" ").replace(/\b\w/g, function (m) { return m.toUpperCase(); });
      card.querySelector(".pvb-wl-var").innerHTML = '<span class="wl-na">This piece is no longer available.</span>';
      card.setAttribute("data-ok", "0");
      btn.textContent = "Out of Stock";
      if (!loggedIn) card.querySelector(".pvb-wl-img").innerHTML = rmi();
      return;
    }
    var src = imgUrl(p, v);
    var url = shopRoot + "products/" + p.handle + (v ? "?variant=" + v.id : "");
    var smart = card.getAttribute("data-smart") === "1";
    var sale = (v ? v.compare_at_price : p.compare_at_price) > (v ? v.price : p.price);
    card.querySelector(".pvb-wl-img").innerHTML = (src ? '<a data-view href="' + esc(url) + '"><img src="' + esc(src) + '" srcset="' + esc(imgSet(p, v, [320, 640, 960])) + '" sizes="(min-width:1000px) 330px, 50vw" alt="' + esc(p.title) + '" loading="lazy"></a>' : "") + (smart ? '<span class="wl-sfy" tabindex="0" role="img" aria-label="Saved for you"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 18a2 2 0 0 1 2 2a2 2 0 0 1 2-2a2 2 0 0 1-2-2a2 2 0 0 1-2 2zm0-12a2 2 0 0 1 2 2a2 2 0 0 1 2-2a2 2 0 0 1-2-2a2 2 0 0 1-2 2zM9 18a6 6 0 0 1 6-6a6 6 0 0 1-6-6a6 6 0 0 1-6 6a6 6 0 0 1 6 6z"/></svg><span class="wl-svt" aria-hidden="true">Saved for you</span></span>' : "") + (sale ? '<span class="wl-badge' + (smart ? " wl-bn" : "") + '">Sale</span>' : "") + (loggedIn ? "" : rmi());
    card.querySelector(".pvb-wl-ptitle").innerHTML = '<a data-view href="' + esc(url) + '">' + esc(p.title) + "</a>";
    var multi = p.variants.length > 1;
    var on = p.options || [];
    var one = on.length === 1 ? on[0].toLowerCase() : "";
    var vtitle = v && v.title !== "Default Title" ? v.title.split(" / ").join(" · ") : "";
    card.querySelector(".pvb-wl-var").innerHTML = esc(vtitle) +
      (multi ? ' <button class="wl-change" data-select>Change ' + (one || "options") + "</button>" : "") +
      (multi && !(v && v.available) ? '<span class="wl-na">' + (one ? esc(v && v.title) + " is sold out. Choose another " + one + "." : "This option is sold out. Choose other options.") + "</span>" : "");
    var price = v ? v.price : p.price;
    var cmp = v ? v.compare_at_price : p.compare_at_price;
    var pe = card.querySelector(".pvb-wl-price");
    pe.classList.toggle("is-sale", cmp > price);
    pe.innerHTML = esc(money(price)) + (cmp > price ? " <s>" + esc(money(cmp)) + "</s>" : "");
    var ok = !!(v && v.available);
    // Several variants: only a variant saved from a collection heart (default pick, this device) asks to choose
    var pick = multi && unp(card.getAttribute("data-vid")) && !chosen[currentListId() + ":" + card.getAttribute("data-vid")];
    btn.disabled = !ok && !pick;
    btn.textContent = pick ? "Select Variant" : ok ? "Add to Cart" : "Out of Stock";
    btn.toggleAttribute("data-select", pick);
    card.setAttribute("data-ok", ok ? "1" : "0");
    card.dataset.p = price;
    card.dataset.n = p.title.toLowerCase();
  }

  function unp(vid) {
    return !!local[vid] || loggedIn && lists.some(function (l) { return l.items.some(function (x) { return x.u && isV(x, vid); }); });
  }
  function eachItem(vids, fn) {
    lists.forEach(function (l) { l.items.forEach(function (x) { if (vids.indexOf(String(x.variantId)) >= 0) fn(x); }); });
  }
  function saveLocal() {
    try { localStorage.setItem("pvb:unpicked", JSON.stringify(local)); } catch (e) { /* ignore */ }
  }
  // The shopper confirmed this variant: clear the state here and on the server
  function clearUnp(vid) {
    if (!unp(vid)) return;
    delete local[vid];
    saveLocal();
    if (!loggedIn) return;
    eachItem([vid], function (x) { delete x.u; });
    api("wishlist/flag", "POST", { flag: "picked", variantIds: [vid] });
  }
  // Logged in: entries from this device move to the server once the piece is in the read; the rest wait
  function moveLocal() {
    var ids = [];
    eachItem(Object.keys(local), function (x) { if (x.saveType !== "smart" && ids.indexOf(String(x.variantId)) < 0) ids.push(String(x.variantId)); });
    if (!loggedIn || !ids.length) return;
    api("wishlist/flag", "POST", { flag: "unpicked", variantIds: ids.slice(0, 50) }).then(function (d) {
      if (!d.ok) return;
      eachItem(ids, function (x) { x.u = 1; delete local[x.variantId]; });
      saveLocal();
      render();
    });
  }

  // Run fn with a lazy chunk, or tell the shopper to retry
  function use(load, fn) {
    load().then(fn, function () { note("Try again."); });
  }

  function note(text) {
    var el = root.querySelector("[data-note]");
    if (el) el.textContent = text;
  }

  function removeItem(card) {
    var list = findList(currentListId());
    var vid = card.getAttribute("data-vid");
    if (!list) return;
    var item = list.items.filter(function (it) { return isV(it, vid); })[0];
    var drop = function () {
      list.items = list.items.filter(function (it) { return !isV(it, vid); });
      renderList(list);
    };
    if (!loggedIn) {
      drop();
      if (window.__pvb && window.__pvb.removeItem) window.__pvb.removeItem(vid, item && item.productId);
      else try { localStorage.setItem(GUEST_KEY, JSON.stringify({ items: list.items })); } catch (e) { /* ignore */ }
      return;
    }
    // Instant: the card goes now; the request runs in the background and rolls back on failure
    var srv = window.__pvb && window.__pvb._server;
    if (!srv || !item) return note(MSG_RM);
    var has = {};
    lists.forEach(function (l) { has[l.id] = l.items.some(function (x) { return isV(x, vid); }); });
    drop();
    srv.lazy().then(function (L) { L.removeFrom(item, has, list); }, function () {
      list.items.push(item);
      renderList(list);
      note(MSG_RM);
    });
  }

  // Same picker as the storefront hearts (pvb-list-picker.js via core)
  // Keep the page true after any add or remove (picker, heart, drawer, Undo, other tab):
  // read the server's lists and redraw only when something changed
  var syncTimer, moved;
  function sig(a) {
    return JSON.stringify(a.map(function (l) {
      return [l.id, l.name, l.items.map(function (x) { return x.variantId + (x.u ? "u" : ""); })];
    }));
  }
  // The server read is a few seconds behind a write: show our own change at once,
  // then confirm with the server a little later
  function sync(ms) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(function () {
      (loggedIn ? api("wishlist") : Promise.resolve({})).then(function (d) {
        var next = [guestList()];
        if (loggedIn) {
          var ls = d.ok && d.data && d.data.lists;
          // Read failed: try once more
          if (!Array.isArray(ls)) return ms === 1500 ? 0 : sync(1500);
          // A save is still running: this read may be old, check again later
          if (window.__pvbSrvBusy && window.__pvbSrvBusy()) return sync(3000);
          next = ls.map(function (l) {
            var old = findList(l.id) || {};
            return {
              id: l.id, name: l.name, ref: l.listRef || old.ref, sys: l.id === "saved-for-you" ? 1 : 0,
              pub: l.visibility === "public" && l.shareHandle ? l.shareHandle : null,
              items: l.items.map(function (x) { return { variantId: x.variantId, productId: x.productId, handle: x.handle, saveType: x.saveType, u: x.u }; })
            };
          });
        }
        // Same data: keep the objects open dialogs hold
        if (sig(next) !== sig(lists)) { lists = next; render(); }
        if (loggedIn && !moved) { moved = true; moveLocal(); }
      });
    }, ms == null ? 4000 : ms);
  }
  function mine(e) {
    var d = e.detail || {};
    var v = String((d.item || d).variantId);
    var was = sig(lists);
    (d.changes || [{ id: "default" }]).forEach(function (c) {
      var l = findList(c.id);
      if (!l) return;
      l.items = l.items.filter(function (x) { return !isV(x, v); });
      if (c.add) l.items.push({ variantId: v, productId: String(d.item.productId || ""), handle: d.item.handle });
    });
    // A hand save moves the piece out of Saved for You; an empty one disappears
    if ((d.changes || []).some(function (c) { return c.add; })) {
      var sf = findList("saved-for-you");
      if (sf) sf.items = sf.items.filter(function (x) { return !isV(x, v); });
    }
    lists = lists.filter(function (l) { return !l.sys || l.items.length; });
    if (sig(lists) !== was) render();
    sync();
  }
  window.addEventListener("pvb:removed", mine);
  window.addEventListener("pvb:lists-changed", mine);
  window.addEventListener("pvb:saved", function () { sync(); });
  // A failed save or remove was rolled back: show the server's truth
  window.addEventListener("pvb:error", function () { sync(0); });
  document.addEventListener("visibilitychange", function () { if (!document.hidden) sync(0); });

  // ---------- events ----------

  root.addEventListener("click", function (e) {
    // Card image/title: in-page product view (new tab still opens the PDP)
    var g = e.target.closest("a[data-go]");
    if (g && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      go(g.getAttribute("data-go") || null);
      return;
    }
    // The card footer (chip, trash) never opens the piece view
    var a = e.target.closest(".wl-foot") ? null : e.target.closest("a[data-view]");
    if (a && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      go(currentListId(), a.closest(".pvb-wl-item").getAttribute("data-handle"));
      return;
    }
    var tipOn = root.querySelector("[data-tip][aria-expanded=true]");
    if (tipOn && !e.target.closest("[data-tip]")) tipOn.setAttribute("aria-expanded", "false");
    var t = e.target.closest("button");
    if (!t) return;
    if (t.hasAttribute("data-tip")) { t.setAttribute("aria-expanded", t.getAttribute("aria-expanded") === "true" ? "false" : "true"); return; }
    var lc = t.closest("[data-lid]");
    var list = findList(lc ? lc.getAttribute("data-lid") : currentListId());
    if (!t.hasAttribute("data-menu")) shut();
    if (t.hasAttribute("data-menu")) menu(t);
    else if (t.hasAttribute("data-more")) { lim += PAGE; applyView(); }
    else if (t.hasAttribute("data-retry")) renderList(findList(currentListId()));
    else if (t.hasAttribute("data-new")) { if (full()) use(share, function (S) { S.limit(); }); else use(extra, function (X) { X.edit(); }); }
    else if (t.hasAttribute("data-q")) {
      var n = t.parentNode.querySelector("span");
      n.textContent = Math.min(99, Math.max(1, +n.textContent + +t.getAttribute("data-q")));
      // A new quantity is a new add: the button is ready again
      var ab = t.closest(".pvb-wl-item").querySelector(".wl-add");
      if (ab.textContent === "Added") { ab.textContent = "Add to Cart"; ab.disabled = false; }
    } else if (t.hasAttribute("data-remove")) removeItem(t.closest(".pvb-wl-item"));
    else if (t.hasAttribute("data-all")) use(share, function (S) { S.all(); });
    else if (t.hasAttribute("data-lists")) use(extra, function (X) { X.move(t.closest(".pvb-wl-item"), t); });
    else if (t.hasAttribute("data-select")) {
      use(extra, function (X) { X.select(t.closest(".pvb-wl-item"), t); });
    } else if (t.hasAttribute("data-rename") && list) {
      use(extra, function (X) { X.edit(list); });
    } else if (t.hasAttribute("data-delete") && list) {
      use(share, function (S) { S.remove(list); });
    } else if (t.hasAttribute("data-so0")) {
      var tl = list && !list.sys ? list : lists.filter(function (l) { return !l.sys; })[0];
      if (tl) use(share, function (S) { S.opinion(tl); });
    } else if (t.hasAttribute("data-share") && list) {
      var how = t.getAttribute("data-share");
      use(share, function (S) { S[how](list, t); });
    }
    else if (t.classList.contains("wl-add")) {
      t.disabled = true;
      var card = t.closest(".pvb-wl-item");
      addToCart([card.getAttribute("data-vid")], +card.querySelector(".wl-qty span").textContent).then(function (ok) {
        t.textContent = ok ? "Added" : "Try Again";
        t.disabled = ok;
      });
    }
  });

  root.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    var q = root.querySelector("[data-tip][aria-expanded=true]");
    if (q) { q.setAttribute("aria-expanded", "false"); q.focus(); }
  });

  // List card menu (home): button + popover, closes on outside click or Escape
  function menu(b) {
    var l = b.nextSibling;
    var open = l.hidden;
    shut();
    l.hidden = !open;
    b.setAttribute("aria-expanded", open);
    if (open) l.querySelector("button").focus();
  }
  function shut() {
    root.querySelectorAll(".wl-ml").forEach(function (l) { l.hidden = true; l.previousSibling.setAttribute("aria-expanded", "false"); });
  }
  document.addEventListener("click", function (e) { if (!e.target.closest || !e.target.closest(".wl-lc")) shut(); });
  root.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && e.target.closest && e.target.closest(".wl-lc")) { var b = e.target.closest(".wl-lc").querySelector("[data-menu]"); shut(); if (b) b.focus(); }
  });

  // Warm the lazy chunk on intent (hover/focus/touch on its triggers)
  ["pointerover", "focusin", "touchstart"].forEach(function (ev) {
    root.addEventListener(ev, function (e) {
      var t = e.target.closest ? e.target : root;
      if (t.closest("[data-select], a[data-view], [data-rename], [data-new]")) extra().catch(function () {});
      if (t.closest("[data-share], [data-delete], [data-all]")) share().catch(function () {});
    }, { passive: true });
  });

  // Sort listbox: button + popover, arrows / Enter / Esc
  function ddOpen(open, focus) {
    var b = root.querySelector("[data-dd]");
    if (!b) return;
    var l = b.nextSibling;
    l.hidden = !open;
    b.setAttribute("aria-expanded", open);
    if (open) l.querySelector('[aria-selected="true"]').focus();
    else if (focus) b.focus();
  }
  function ddPick(o) {
    sortBy = o.getAttribute("data-k");
    ddOpen(false, true);
    applyView();
    var b = root.querySelector("[data-dd]");
    b.textContent = SORTS[sortBy];
    [].forEach.call(b.nextSibling.children, function (x) { x.setAttribute("aria-selected", x === o); });
  }
  root.addEventListener("keydown", function (e) {
    var o = e.target.closest && e.target.closest("[role=option]");
    if (e.target.hasAttribute && e.target.hasAttribute("data-dd") && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); ddOpen(true); return; }
    if (!o) return;
    var k = e.key;
    if (k === "ArrowDown" || k === "ArrowUp") { e.preventDefault(); var n = k === "ArrowDown" ? o.nextSibling : o.previousSibling; if (n) n.focus(); }
    else if (k === "Enter" || k === " ") { e.preventDefault(); ddPick(o); }
    else if (k === "Escape") { e.preventDefault(); ddOpen(false, true); }
    else if (k === "Tab") ddOpen(false);
  });
  document.addEventListener("click", function (e) {
    var o = e.target.closest("[role=option]");
    if (o && root.contains(o)) return ddPick(o);
    var b = root.querySelector("[data-dd]");
    if (!b) return;
    if (e.target.closest("[data-dd]") === b) ddOpen(b.nextSibling.hidden);
    else ddOpen(false);
  });

  root.addEventListener("change", function (e) {
    if (e.target.hasAttribute("data-stock")) { stockOnly = e.target.checked; applyView(true); }
  });

  // Internals for wishlist-extra.js
  window.__pvbWl = {
    root: root, loggedIn: loggedIn, shopRoot: shopRoot,
    esc: esc, api: api, money: money, variantOf: variantOf, imgUrl: imgUrl, imgSet: imgSet, imgSrc: imgSrc,
    addToCart: addToCart, findList: findList, currentListId: currentListId, fillCard: fillCard,
    total: total, note: note, guestKey: GUEST_KEY, lists: function () { return lists; }, max: function () { return data.maxLists; },
    pieces: pieces, share: share, go: go, extra: extra, recs: recs, caret: CHEV, ic: ic,
    // Redraw whichever view is open (home or the list page)
    renderList: function (l) { if (currentListId()) renderList(l); else renderHome(); },
    // Remember a confirmed variant (key "listId:variantId") for this browser session
    choose: function (key) {
      chosen[key] = true;
      clearUnp(key.slice(key.indexOf(":") + 1));
      try { sessionStorage.setItem(CHOSEN_KEY, JSON.stringify(chosen)); } catch (e) { /* ignore */ }
    },
    addList: function (l) { lists.push(l); },
    // Card data for a variant picked in Select Variant, so the card redraws at once
    seed: function (vid, p, v) {
      cardData[vid] = { v: String(vid), h: p.handle, t: p.title, vt: v.title === "Default Title" ? "" : v.title, i: (v.featured_image && v.featured_image.src) || p.featured_image || "", p: v.price, c: v.compare_at_price, a: v.available, n: p.variants.length, o: (p.options || []).map(function (o) { return o.name || o; }) };
    },
    dropList: function (id) { lists = lists.filter(function (l) { return l.id !== id; }); }
  };

  history.replaceState({ list: currentListId() }, "", location.href);
  render();
  sync(0);
})();
