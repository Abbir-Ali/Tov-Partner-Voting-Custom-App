/**
 * Wishlist lazy chunk: "You might also like" row under the piece view.
 * Loaded on demand from /apps/board/wishlist/recs.js (only on the piece view).
 * Source: Shopify's own recommendations (storefront, no Admin API). Cards come from a theme
 * section (Section Rendering API) when one is set, else from the app's own card.
 * Uses window.__pvbWl and the theme layer window.__pvb.
 */
import CSS from "./wishlist-recs.css";

(function () {
  "use strict";

  var W = window.__pvbWl;
  if (!W) return;
  var esc = W.esc;
  var TTL = 3600000;

  // Settings come from the Wishlist app embed (data attributes on the drawer element)
  function cfg() {
    var d = (document.querySelector("[data-pvb-drawer]") || { dataset: {} }).dataset;
    var on = function (v) { return v !== "0"; };
    var n = parseInt(d.recsMax, 10);
    return {
      on: on(d.recsOn),
      title: d.recsTitle || "You might also like",
      max: Math.min(12, Math.max(4, n || 8)),
      intent: d.recsIntent === "complementary" ? "complementary" : "related",
      ratio: ["adapt", "portrait", "square"].indexOf(d.recsRatio) > -1 ? d.recsRatio : "portrait",
      swatches: on(d.recsSwatches),
      hover: on(d.recsHover),
      section: d.recsSection === undefined ? "tov-wishlist-recommended-items" : String(d.recsSection).replace(/[^a-z0-9_-]/gi, "")
    };
  }

  function getJson(url) {
    return fetch(url, { headers: { Accept: "application/json" } }).then(function (r) { return r.ok ? r.json() : null; }, function () { return null; });
  }

  // Trimmed products for one product and intent, kept for the session
  function load(pid, intent) {
    // Prices and stock depend on the market, so the key carries the country and currency
    var cur = (window.Shopify && window.Shopify.currency && window.Shopify.currency.active) || "";
    var key = "pvb:recs:v1:" + W.shopRoot + cur + ":" + pid + ":" + intent;
    try {
      var c = JSON.parse(sessionStorage.getItem(key) || "null");
      if (c && Date.now() - c.ts < TTL) return Promise.resolve(c.p);
    } catch (e) { /* fetch below */ }
    return getJson(W.shopRoot + "recommendations/products.json?product_id=" + pid + "&limit=16&intent=" + intent).then(function (d) {
      var list = (d && d.products || []).map(function (p) {
        return {
          id: String(p.id), h: p.handle, t: p.title, u: p.url || "", a: !!p.available, p: p.price, c: p.compare_at_price || 0,
          i: p.featured_image || "", v: (p.variants || []).filter(function (v) { return v.available; }).map(function (v) { return String(v.id); }),
          av: (p.variants || []).map(function (v) { return String(v.id); })
        };
      });
      // A failed request is not remembered as "nothing to recommend"
      if (d) try { sessionStorage.setItem(key, JSON.stringify({ ts: Date.now(), p: list })); } catch (e) { /* ignore */ }
      return list;
    });
  }

  // Pieces already in any list (or Saved for You), the current piece, sold out and excluded ones are left out
  function keep(list, curId) {
    var saved = {};
    W.lists().forEach(function (l) { l.items.forEach(function (it) { saved[String(it.productId)] = 1; }); });
    var ex = window.__pvb && window.__pvb.isExcluded;
    return list.filter(function (p) { return p.a && p.id !== String(curId) && !saved[p.id] && !(ex && ex(p.h)); });
  }

  function addAssets(doc) {
    [].slice.call(doc.querySelectorAll("link[rel=stylesheet], script[src]")).forEach(function (n) {
      var isLink = n.tagName === "LINK";
      var url = isLink ? n.href : n.src;
      var have = [].slice.call(document.querySelectorAll(isLink ? "link[rel=stylesheet]" : "script[src]")).some(function (x) { return (isLink ? x.href : x.src) === url; });
      if (!url || have) return;
      var el = document.createElement(n.tagName.toLowerCase());
      if (isLink) { el.rel = "stylesheet"; el.href = url; } else { el.src = url; el.defer = true; }
      document.head.appendChild(el);
    });
  }

  // The theme's own cards, fetched as a section; null when the section is missing or empty
  function themeCards(pid, intent, section, ok) {
    var url = W.shopRoot + "recommendations/products?product_id=" + pid + "&limit=16&intent=" + intent + "&section_id=" + encodeURIComponent(section);
    return fetch(url).then(function (r) { return r.ok ? r.text() : ""; }, function () { return ""; }).then(function (html) {
      if (!html) return null;
      var doc = new DOMParser().parseFromString(html, "text/html");
      var items = [].slice.call(doc.querySelectorAll(".pvb-recs__item")).filter(function (n) { return ok[n.getAttribute("data-product-id")]; });
      return items.length ? { items: items, doc: doc } : null;
    });
  }

  var HEART = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.3l-1.2-1.1C6.2 15 3.5 12.6 3.5 9.4 3.5 6.9 5.4 5 7.9 5c1.5 0 2.9.7 3.8 1.8h.6C13.2 5.7 14.6 5 16.1 5c2.5 0 4.4 1.9 4.4 4.4 0 3.2-2.7 5.6-7.3 9.8z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>';

  // The app's own card: image, title, price and a heart
  function ownCard(p) {
    var sale = p.c > p.p;
    var img = p.i ? (p.i.indexOf("//") === 0 ? "https:" + p.i : p.i) : "";
    var set = function (w) { return img + (img.indexOf("?") > -1 ? "&" : "?") + "width=" + w; };
    return '<article class="wl-rc-c" data-product-id="' + esc(p.id) + '" data-handle="' + esc(p.h) + '">' +
      '<a class="wl-rc-m" href="' + esc(W.shopRoot + "products/" + p.h) + '" data-rec>' +
      (img ? '<img src="' + esc(set(400)) + '" srcset="' + esc(set(300) + " 300w, " + set(600) + " 600w") + '" sizes="(min-width:750px) 25vw, 72vw" alt="' + esc(p.t) + '" loading="lazy">' : "") + "</a>" +
      '<button type="button" class="wl-rc-h" data-heart aria-label="Save ' + esc(p.t) + '">' + HEART + "</button>" +
      '<p class="wl-rc-t"><a href="' + esc(W.shopRoot + "products/" + p.h) + '" data-rec>' + esc(p.t) + "</a></p>" +
      '<p class="wl-rc-p"><span class="' + (sale ? "is-sale" : "") + '">' + esc(W.money(p.p)) + "</span>" + (sale ? "<s>" + esc(W.money(p.c)) + "</s>" : "") + "</p></article>";
  }

  var CARET = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M';

  function shell(c) {
    var box = document.createElement("section");
    box.className = "wl-rc";
    box.setAttribute("data-ratio", c.ratio);
    box.setAttribute("aria-label", c.title);
    if (!c.swatches) box.classList.add("no-sw");
    // Quick View needs theme popup scripts that only collection pages load
    box.classList.add("no-qv");
    if (!c.hover) box.classList.add("no-hv");
    box.innerHTML = '<div class="wl-rc-hd"><h2>' + esc(c.title) + '</h2><div class="wl-rc-ar" hidden>' +
      '<button type="button" data-rc="-1" aria-label="Previous pieces">' + CARET + '15 6l-6 6 6 6"/></svg></button>' +
      '<button type="button" data-rc="1" aria-label="Next pieces">' + CARET + '9 6l6 6-6 6"/></svg></button></div></div>' +
      '<div class="wl-rc-tr" role="list">' + [0, 1, 2, 3].map(function () {
        return '<div class="wl-rc-c wl-rc-sk" role="listitem"><span class="sk-b wl-rc-sm"></span><span class="sk-b" style="width:70%;height:14px"></span><span class="sk-b" style="width:35%;height:14px"></span></div>';
      }).join("") + "</div>";
    return box;
  }

  function ev(name, data) {
    if (window.__pvb && window.__pvb.publishEvent) window.__pvb.publishEvent(name, data);
  }

  function carousel(box, all, theme, total, max) {
    var tr = box.querySelector(".wl-rc-tr");
    var ar = box.querySelector(".wl-rc-ar");
    tr.innerHTML = "";
    // The rest wait in spare and fill the row as pieces are saved
    var spare = all.slice(max);
    function mk(n) {
      var li = document.createElement("div");
      li.className = "wl-rc-i";
      li.setAttribute("role", "listitem");
      if (theme) li.appendChild(n); else li.innerHTML = n;
      var pid = (li.querySelector("[data-product-id]") || li).getAttribute("data-product-id") || (li.firstChild && li.firstChild.getAttribute && li.firstChild.getAttribute("data-product-id"));
      if (pid) li.setAttribute("data-pid", pid);
      return li;
    }
    all.slice(0, max).forEach(function (n) { tr.appendChild(mk(n)); });
    // Arrows only when there is more to scroll in that direction (never on phones: swipe)
    function arrows() {
      var max = tr.scrollWidth - tr.clientWidth;
      ar.hidden = max < 4;
      ar.querySelector('[data-rc="-1"]').style.visibility = tr.scrollLeft > 4 ? "" : "hidden";
      ar.querySelector('[data-rc="1"]').style.visibility = tr.scrollLeft < max - 4 ? "" : "hidden";
    }
    tr.addEventListener("scroll", arrows, { passive: true });
    var ro = new ResizeObserver(arrows);
    ro.observe(tr);
    arrows();
    box.addEventListener("click", function (e) {
      var b = e.target.closest("[data-rc]");
      if (b) {
        tr.scrollBy({ left: +b.getAttribute("data-rc") * tr.clientWidth * 0.85, behavior: "smooth" });
        return;
      }
      var li = e.target.closest(".wl-rc-i");
      if (!li) return;
      var h = e.target.closest("[data-heart]");
      if (h) {
        var p = total[li.getAttribute("data-pid")];
        var vid = p && (p.v[0] || p.av[0]);
        if (vid && window.__pvb && window.__pvb.tapHeart) window.__pvb.tapHeart({ variantId: vid, productId: p.id, handle: p.h, title: p.t }, h);
        return;
      }
      if (e.target.closest("a[href]")) ev("rec_click", { productId: li.getAttribute("data-pid") || undefined });
    });
    // A piece saved from the row leaves the row (it is in the wishlist now)
    var byVid = {};
    Object.keys(total).forEach(function (id) { total[id].av.forEach(function (v) { byVid[v] = id; }); });
    var onSaved = function (e) {
      var vid = e.detail && String(e.detail.variantId);
      var li = vid && byVid[vid] && tr.querySelector('.wl-rc-i[data-pid="' + byVid[vid] + '"]');
      if (!li) return;
      ev("rec_save", { productId: byVid[vid] });
      li.classList.add("is-out");
      setTimeout(function () {
        li.remove();
        // Backfill from the candidates that are still free to show
        var ex = window.__pvb && window.__pvb.isExcluded;
        while (spare.length) {
          var nl = mk(spare.shift());
          var sp = total[nl.getAttribute("data-pid")];
          if (sp && ((ex && ex(sp.h)) || W.lists().some(function (l) { return l.items.some(function (it) { return String(it.productId) === sp.id; }); }))) continue;
          nl.classList.add("is-in");
          tr.appendChild(nl);
          requestAnimationFrame(function () { nl.classList.remove("is-in"); });
          break;
        }
        if (!tr.children.length) { box.classList.add("is-out"); setTimeout(function () { box.remove(); }, 260); } else arrows();
      }, 260);
    };
    window.addEventListener("pvb:saved", onSaved);
    var gone = new MutationObserver(function () {
      if (!box.isConnected) { window.removeEventListener("pvb:saved", onSaved); ro.disconnect(); gone.disconnect(); }
    });
    gone.observe(box.parentNode, { childList: true });
  }

  // Mount the row after the piece view. p = product (/products/x.js) of the open piece.
  function show(host, p) {
    var c = cfg();
    if (!c.on || !p || !p.id) return;
    var style = document.getElementById("pvb-wl-recs-css");
    if (!style) {
      style = document.createElement("style");
      style.id = "pvb-wl-recs-css";
      style.textContent = CSS;
      document.head.appendChild(style);
    }
    var old = host.querySelector(".wl-rc");
    if (old) old.remove();
    var box = shell(c);
    host.appendChild(box);
    var other = c.intent === "related" ? "complementary" : "related";
    var pid = String(p.id);

    // The excluded list must be known before anything is picked
    var ready = (window.__pvb && window.__pvb.exReady) || Promise.resolve();
    ready.then(function () { return load(pid, c.intent); }).then(function (a) {
      var first = keep(a, pid);
      if (first.length >= 2) return { intent: c.intent, list: first, all: a };
      return load(pid, other).then(function (b) { return { intent: other, list: keep(b, pid), all: b }; });
    }).then(function (r) {
      if (!box.isConnected) return;
      var list = r.list;
      if (list.length < 2) { box.remove(); return; }
      var total = {};
      list.forEach(function (x) { total[x.id] = x; });
      var okIds = {};
      list.forEach(function (x) { okIds[x.id] = 1; });
      var done = function (cards, theme) {
        if (!box.isConnected) return;
        carousel(box, cards, theme, total, c.max);
        ev("rec_shown", { count: Math.min(cards.length, c.max) });
      };
      var own = function () { done(list.map(ownCard), false); };
      if (!c.section) return own();
      themeCards(pid, r.intent, c.section, okIds).then(function (t) {
        if (t && t.items.length >= 2) { addAssets(t.doc); done(t.items, true); } else own();
      }).catch(own);
    }).catch(function () { box.remove(); });
  }

  window.__pvbWlRecs = { show: show };
})();
