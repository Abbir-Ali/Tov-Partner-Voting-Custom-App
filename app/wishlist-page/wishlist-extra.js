/**
 * Wishlist page, lazy part: Select Variant popup (View B) and the
 * in-page product view (View C, ?list=<id>&item=<handle>).
 * Loaded on first use from /apps/board/wishlist/extra.js; uses window.__pvbWl.
 */
import CSS from "./wishlist-extra.css";

(function () {
  "use strict";

  if (window.__pvbWlExtra) return;
  var W = window.__pvbWl;
  if (!W) return;
  var esc = W.esc;
  var products = {};
  // Full product (.js) loaded only when a modal or the product view needs it
  function fetchProduct(handle) {
    if (!handle) return Promise.resolve(null);
    if (!(handle in products)) {
      products[handle] = fetch(W.shopRoot + "products/" + encodeURIComponent(handle) + ".js")
        .then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
    }
    return products[handle];
  }

  if (!document.getElementById("pvb-wx-css")) {
    var st = document.createElement("style");
    st.id = "pvb-wx-css";
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  // ---------- options ----------

  function optsOf(v) {
    return v ? (v.options || [v.option1, v.option2, v.option3]).filter(function (x) { return x != null; }) : [];
  }

  function bySel(p, sel) {
    return p.variants.filter(function (v) {
      return optsOf(v).every(function (o, i) { return o === sel[i]; });
    })[0] || null;
  }

  // Sold out when no available variant matches this value with the other picks
  function available(p, sel, idx, value) {
    return p.variants.some(function (v) {
      var o = optsOf(v);
      return v.available && o[idx] === value && o.every(function (x, i) { return i === idx || x === sel[i]; });
    });
  }

  function pillsHtml(p, sel, tiles) {
    return p.options.map(function (opt, idx) {
      var name = typeof opt === "string" ? opt : opt.name;
      var values = opt.values || p.variants.map(function (v) { return optsOf(v)[idx]; })
        .filter(function (x, i, a) { return x != null && a.indexOf(x) === i; });
      return '<div class="pvb-wx-g" role="group" aria-label="' + esc(name) + '"><p>' + esc(name) + '</p><div class="pvb-wx-ps">' +
        values.map(function (val) {
          var on = sel[idx] === val;
          var na = !available(p, sel, idx, val);
          var pic = "";
          if (tiles) {
            var t = sel.slice();
            t[idx] = val;
            var iv = bySel(p, t) || p.variants.filter(function (v) { return optsOf(v)[idx] === val; })[0];
            var u = W.imgUrl(p, iv, 200);
            pic = u ? '<img src="' + esc(u) + '" alt="">' : "";
          }
          return '<button type="button" class="pvb-wx-p' + (na ? " is-na" : "") + '" data-o="' + idx + '" data-v="' + esc(val) +
            '" aria-pressed="' + on + '">' + pic + "<span>" + esc(val) + "</span>" + (na ? '<span class="wl-sr"> (sold out)</span>' : "") + "</button>";
        }).join("") + "</div></div>";
    }).join("");
  }

  function priceHtml(v) {
    if (!v) return "";
    return '<span class="' + (v.compare_at_price > v.price ? "pvb-sp" : "") + '">' + esc(W.money(v.price)) + "</span>" + (v.compare_at_price > v.price ? "<s>" + esc(W.money(v.compare_at_price)) + "</s>" : "") +
      (v.available ? "" : " · Sold Out");
  }

  // Wire pills in box; onPick(variant) runs after each change
  function bindPills(box, p, sel, onPick, tiles) {
    box.innerHTML = pillsHtml(p, sel, tiles);
    box.addEventListener("click", function (e) {
      var b = e.target.closest("[data-o]");
      if (!b) return;
      var o = b.getAttribute("data-o");
      sel[+o] = b.getAttribute("data-v");
      box.innerHTML = pillsHtml(p, sel, tiles);
      var again = box.querySelector('[data-o="' + o + '"][aria-pressed="true"]');
      if (again) again.focus();
      onPick(bySel(p, sel));
    });
  }

  // ---------- Select Variant popup ----------

  function trapFocus(wrap, close) {
    return function (e) {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.key !== "Tab") return;
      var f = wrap.querySelectorAll("button:not(:disabled)");
      var first = f[0];
      var last = f[f.length - 1];
      if (!wrap.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
  }

  // Save the new variant on the list item (server when logged in, local for guests)
  function saveVariant(list, oldVid, v) {
    var newVid = String(v.id);
    var apply = function (merged) {
      list.items = merged
        ? list.items.filter(function (it) { return String(it.variantId) !== oldVid; })
        : list.items.map(function (it) {
          return String(it.variantId) === oldVid ? Object.assign({}, it, { variantId: newVid }) : it;
        });
    };
    if (!W.loggedIn) {
      // The theme layer (swapVariant) already saved the guest board
      if (window.__pvb && window.__pvb.swapVariant) return Promise.resolve({ ok: true, merged: false });
      var merged = list.items.some(function (it) { return String(it.variantId) === newVid; });
      apply(merged);
      try { localStorage.setItem(W.guestKey, JSON.stringify({ items: list.items })); } catch (e) { /* ignore */ }
      return Promise.resolve({ ok: true, merged: merged });
    }
    return W.api("wishlist/item", "PATCH", { listId: list.id, variantId: oldVid, newVariantId: newVid }).then(function (d) {
      if (!d.ok) return { ok: false };
      apply(!!(d.data && d.data.merged));
      return { ok: true, merged: !!(d.data && d.data.merged) };
    });
  }

  // Swap a saved piece to another variant: this page, the theme layer (drawer, hearts, badge) and the server.
  // Instant; rolls back with onFail when the server refuses. Returns true when the piece merged into an existing one.
  function changeVariant(list, vid, p, picked, onFail) {
    var newVid = String(picked.id);
    var before = list.items.slice();
    var dup = before.some(function (it) { return String(it.variantId) === newVid; });
    list.items = dup ? before.filter(function (it) { return String(it.variantId) !== vid; })
      : before.map(function (it) { return String(it.variantId) === vid ? Object.assign({}, it, { variantId: newVid }) : it; });
    W.choose(list.id + ":" + newVid);
    W.seed(newVid, p, picked);
    var P = window.__pvb || {};
    // Another list may still hold the old variant: its heart and the count stay as they are
    var keep = W.lists().some(function (l) { return l !== list && l.items.some(function (it) { return String(it.variantId) === vid; }); });
    var undo = P.swapVariant ? P.swapVariant(vid, newVid, dup, keep) : function () {};
    saveVariant(list, vid, picked).then(function (r) {
      if (r.ok) {
        var names = (p.options || []).map(function (o) { return o.name || o; });
        if (P.toast) P.toast((names.length === 1 ? names[0] : "Options") + " updated");
        return;
      }
      list.items = before;
      undo();
      onFail();
    });
    return dup;
  }

  // The full product (all variants and options) is loaded on demand
  function select(card, origin) {
    if (document.querySelector(".pvb-wx")) return;
    fetchProduct(card.getAttribute("data-handle")).then(function (p) {
      if (p && !document.querySelector(".pvb-wx")) openSelect(card, origin, p);
    });
  }

  function openSelect(card, origin, p) {
    var list = W.findList(W.currentListId());
    var vid = card.getAttribute("data-vid");
    if (!list) return;
    var sel = optsOf(W.variantOf(p, vid) || p.variants[0]);
    var picked = bySel(p, sel);
    var change = !!(origin && origin.classList.contains("wl-change"));

    var wrap = document.createElement("div");
    wrap.className = "wl-modal pvb-wx";
    wrap.innerHTML = '<div class="wl-dialog pvb-wx-d" role="dialog" aria-modal="true" aria-labelledby="pvb-wx-h" tabindex="-1">' +
      '<h2 id="pvb-wx-h" class="wl-sub">Select Variant</h2><p class="pvb-wx-pr">' + esc(p.title) + "</p>" +
      '<div data-pills></div><p class="pvb-wx-pr" data-price>' + priceHtml(picked) + "</p>" +
      '<p class="wl-err" role="alert"></p>' +
      '<div class="wl-actions"><button type="button" class="pvb-wl-btn pvb-wl-ghost" data-x>Cancel</button>' +
      '<button type="button" class="pvb-wl-btn" data-done>' + (change ? "Save" : "Add to Cart") + '</button></div></div>';
    document.body.appendChild(wrap);
    // A tile image that fails to load falls back to the product image, once
    wrap.addEventListener("error", function (e) {
      var i = e.target;
      if (i.tagName === "IMG" && !i.dataset.f) { i.dataset.f = 1; i.src = W.imgUrl(p, null); }
    }, true);

    var close = function () {
      wrap.remove();
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("popstate", close);
      var back = origin && origin.isConnected ? origin : card.querySelector(".wl-add");
      if (back) back.focus();
    };
    var onKey = trapFocus(wrap, close);
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("popstate", close);
    var done = wrap.querySelector("[data-done]");

    bindPills(wrap.querySelector("[data-pills]"), p, sel, function (v) {
      picked = v;
      wrap.querySelector("[data-price]").innerHTML = priceHtml(v);
      done.disabled = !v || (!change && !v.available);
    }, true);
    done.disabled = !picked || (!change && !picked.available);

    wrap.addEventListener("click", function (e) {
      if (e.target === wrap || e.target.closest("[data-x]")) return close();
      if (!e.target.closest("[data-done]") || !picked) return;
      var buy = function (id) {
        if (!change) W.addToCart([id], +card.querySelector(".wl-qty span").textContent);
      };
      if (String(picked.id) === vid) {
        W.choose(list.id + ":" + vid);
        close();
        W.fillCard(card);
        buy(vid);
        return;
      }
      // Instant: show the new variant now; the save runs in the background and rolls back on failure
      var newVid = String(picked.id);
      var dup = changeVariant(list, vid, p, picked, function () {
        W.renderList(list);
        W.note("Could not save the variant. Try again.");
      });
      close();
      if (dup) card.remove();
      else { card.setAttribute("data-vid", newVid); W.fillCard(card); }
      W.total(list);
      buy(newVid);
    });
    (wrap.querySelector('[aria-pressed="true"]') || done).focus();
  }

  // ---------- View C: in-page product view ----------

  var onLists, onFit;

  function view(list, handle) {
    var root = W.root;
    var item = list.items.filter(function (it) { return it.handle === handle; })[0];
    fetchProduct(handle).then(function (p) {
      // Back pressed while loading: View B is already shown
      var q = new URLSearchParams(location.search);
      if (q.get("item") !== handle || W.currentListId() !== list.id) return;
      if (!p || !item) {
        // Deep link to a missing item: show the list instead of leaving the site
        history.replaceState({ list: list.id }, "", location.pathname + "?list=" + encodeURIComponent(list.id));
        W.renderList(list);
        return;
      }
      var sel = optsOf(W.variantOf(p, item.variantId) || p.variants[0]);
      var v = bySel(p, sel);
      var nm = function (u) { return String(u).replace(/^https?:/, "").split("?")[0]; };
      var imgs = (p.images || []).slice(0, 12);
      // The chosen variant's photo must be in the gallery, even when the product lists it late or not at all
      var vs0 = v && W.imgSrc(p, v);
      if (vs0 && imgs.map(nm).indexOf(nm(vs0)) < 0) imgs = [vs0].concat(imgs.slice(0, 11));
      var url = W.shopRoot + "products/" + p.handle;
      var cur = 0;
      var chev = function (d, l) { return '<button type="button" class="pvb-wc-ar" data-d="' + d + '" aria-label="' + l + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + (d < 0 ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6") + '"/></svg></button>'; };
      var arrows = chev(-1, "Previous image") + chev(1, "Next image");
      var nLists = function () {
        return W.lists().filter(function (l) { return !l.sys && l.items.some(function (it) { return String(it.variantId) === String(item.variantId); }); }).length;
      };
      var listsLabel = function (n) {
        if (n > 1) return n + " Lists";
        var l = W.lists().filter(function (x) { return !x.sys && x.items.some(function (it) { return String(it.variantId) === String(item.variantId); }); })[0];
        return l ? l.name : "Saved for You";
      };
      root.innerHTML = '<div class="wl-bar"><button class="wl-back" data-back-c>&lsaquo; Back to ' + esc(list.name) + "</button></div>" +
        '<div class="pvb-wc"><div class="pvb-wc-md"><div class="pvb-wc-m"><div class="pvb-wc-gal" tabindex="0" aria-label="Images">' +
        imgs.map(function (src, i) {
          var fi = { featured_image: src };
          return '<img src="' + esc(W.imgUrl(fi, null, 800)) + '" srcset="' + esc(W.imgSet(fi, null, [500, 800, 1200])) + '" sizes="(min-width:750px) 45vw, 100vw" alt="' + esc(p.title) + " " + (i + 1) + '"' + (i ? ' loading="lazy"' : "") + ">";
        }).join("") + "</div>" + (imgs.length > 1 ? arrows : "") + "</div>" +
        (imgs.length > 1 ? '<div class="pvb-wc-th">' + imgs.map(function (src, i) {
          return '<button type="button" data-img="' + i + '" aria-label="Image ' + (i + 1) + '" aria-current="' + (i === 0) + '"><img src="' +
            esc(W.imgUrl({ featured_image: src }, null, 160)) + '" alt=""></button>';
        }).join("") + "</div>" : "") + "</div>" +
        '<div class="pvb-wc-i"><h1>' + esc(p.title) + '</h1><p class="pvb-wx-pr" data-price>' + priceHtml(v) + "</p>" +
        (p.variants.length > 1 ? "<div data-pills></div>" : "") +
        '<div class="pvb-wc-q"><div class="wl-qty"><button type="button" aria-label="Fewer" data-vq="-1">&minus;</button><span aria-live="polite" data-qn>1</span><button type="button" aria-label="More" data-vq="1">+</button></div>' +
        '<button class="pvb-wl-btn" data-cart>Add to Cart</button></div><p class="wl-note" role="status" data-note></p>' +
        '<div class="pvb-wc-l"><a class="pvb-wl-btn pvb-wl-ghost" data-pdp href="' + esc(url) + '">View Full Details</a>' +
        (W.loggedIn ? '<span class="wl-sl"><span class="wl-sv">Saved in</span><button class="wl-lchip" data-lists-c aria-label="Add to or move between lists"><span>' + esc(listsLabel(nLists())) + "</span>" + W.caret + "</button></span>" : "") + "</div></div></div>";

      var gal = root.querySelector(".pvb-wc-gal");
      var th = root.querySelector(".pvb-wc-th") || document.createElement("div");
      var cart = root.querySelector("[data-cart]");
      // Distance from one thumbnail to the next (size + gap)
      function railStep() {
        var bs = th.querySelectorAll("button");
        if (bs.length < 2) return 0;
        var col = getComputedStyle(th).flexDirection === "column";
        return col ? bs[1].offsetTop - bs[0].offsetTop : bs[1].offsetLeft - bs[0].offsetLeft;
      }
      // Size the rail to a whole number of thumbnails, so no half thumbnail shows at either end
      function fit() {
        var st = railStep();
        if (!st) return;
        var col = getComputedStyle(th).flexDirection === "column";
        th.style.height = th.style.width = "";
        var mn = root.querySelector(".pvb-wc-m");
        var room = (col ? mn.clientHeight : mn.clientWidth) - 6 + 8;
        var n = Math.max(1, Math.floor(room / st));
        if (n >= imgs.length) return;
        th.style[col ? "height" : "width"] = n * st - 8 + 6 + "px";
        th.style.alignSelf = "start";
      }
      function mark(i) {
        cur = i;
        root.querySelectorAll("[data-img]").forEach(function (b) {
          var on = +b.getAttribute("data-img") === i;
          b.setAttribute("aria-current", String(on));
          if (on) {
            // Rail is vertical on wide screens, a row on phones
            // The rail moves in whole thumbnails: show a window that starts on one (see fit)
            var st = railStep();
            if (st) {
              var col = getComputedStyle(th).flexDirection === "column";
              var win = Math.max(1, Math.round(((col ? th.clientHeight : th.clientWidth) - 6 + 8) / st));
              var first = Math.max(0, Math.min(imgs.length - win, i - Math.floor(win / 2)));
              th.scrollTo(col ? { top: first * st, behavior: "smooth" } : { left: first * st, behavior: "smooth" });
            }
          }
        });
        root.querySelectorAll("[data-d]").forEach(function (a) { a.disabled = i + +a.getAttribute("data-d") < 0 || i + +a.getAttribute("data-d") >= imgs.length; });
      }
      function show(i, now) {
        i = Math.max(0, Math.min(imgs.length - 1, i));
        gal.scrollTo({ left: i * gal.clientWidth, behavior: now ? "auto" : "smooth" });
        mark(i);
      }
      // Re-fit whenever the main image changes size (it loads late, or the window resizes)
      if (onFit) onFit.disconnect();
      onFit = new ResizeObserver(function () { fit(); mark(cur); });
      onFit.observe(root.querySelector(".pvb-wc-m"));
      fit();
      mark(0);
      // Swipe / drag scrolls the gallery; keep the thumbnails in step
      var tick;
      gal.addEventListener("scroll", function () {
        cancelAnimationFrame(tick);
        tick = requestAnimationFrame(function () {
          var i = Math.round(gal.scrollLeft / (gal.clientWidth || 1));
          if (i !== cur) mark(i);
        });
      }, { passive: true });
      gal.addEventListener("keydown", function (e) {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); show(cur + (e.key === "ArrowRight" ? 1 : -1)); }
      });
      function pick(nv) {
        v = nv;
        root.querySelector("[data-price]").innerHTML = priceHtml(v);
        cart.disabled = !(v && v.available);
        cart.textContent = v && !v.available ? "Out of Stock" : "Add to Cart";
        root.querySelector("[data-pdp]").href = url + (v ? "?variant=" + v.id : "");
        var at = v ? imgs.map(nm).indexOf(nm(W.imgSrc(p, v))) : -1;
        // First pick (the saved variant): jump there once the gallery has its width
        if (at > -1) { if (first) { first = false; requestAnimationFrame(function () { show(at, true); }); } else show(at); }
      }
      var first = true;
      var pills = root.querySelector("[data-pills]");
      pick(v);
      // A color picked here is saved, like Change color on the card
      if (pills) {
        bindPills(pills, p, sel, function (nv) {
          pick(nv);
          if (!nv || String(nv.id) === String(item.variantId)) return;
          var old = String(item.variantId);
          var was = item;
          var prev = W.variantOf(p, old);
          changeVariant(list, old, p, nv, function () {
            // Back to the saved variant, so the next pick starts from what the server holds
            item = was;
            if (prev) { optsOf(prev).forEach(function (x, k) { sel[k] = x; }); pills.innerHTML = pillsHtml(p, sel, true); pick(prev); }
            var lb = root.querySelector("[data-lists-c] span");
            if (lb) lb.textContent = listsLabel(nLists());
            W.note("Could not save the variant. Try again.");
          });
          item = list.items.filter(function (it) { return String(it.variantId) === String(nv.id); })[0] || item;
          var b = root.querySelector("[data-lists-c] span");
          if (b) b.textContent = listsLabel(nLists());
        }, true);
      }
      if (onLists) window.removeEventListener("pvb:lists-changed", onLists);
      onLists = function () {
        var b = root.querySelector("[data-lists-c] span");
        if (b) b.textContent = listsLabel(nLists());
      };
      window.addEventListener("pvb:lists-changed", onLists);

      root.querySelector(".pvb-wc").addEventListener("click", function (e) {
        var t = e.target.closest("button");
        if (!t) return;
        if (t.hasAttribute("data-vq")) {
          var qn = root.querySelector("[data-qn]");
          qn.textContent = Math.min(99, Math.max(1, +qn.textContent + +t.getAttribute("data-vq")));
          if (cart.textContent === "Added") { cart.textContent = "Add to Cart"; cart.disabled = false; }
        } else if (t.hasAttribute("data-img")) show(+t.getAttribute("data-img"));
        else if (t.hasAttribute("data-d")) show(cur + +t.getAttribute("data-d"));
        else if (t.hasAttribute("data-cart") && v) {
          cart.disabled = true;
          W.addToCart([v.id], +root.querySelector("[data-qn]").textContent).then(function (ok) {
            cart.disabled = ok;
            cart.textContent = ok ? "Added" : "Try Again";
          });
        } else if (t.hasAttribute("data-lists-c") && window.__pvb && window.__pvb.openPicker) {
          window.__pvb.openPicker({
            variantId: item.variantId, productId: item.productId, handle: handle, title: p.title,
            variantTitle: (W.variantOf(p, item.variantId) || {}).title || ""
          }, {}, t).catch(function () { /* picker optional */ });
        }
      });
      root.querySelector("[data-back-c]").addEventListener("click", function () { history.back(); });
      // Recommended pieces (own chunk, only on the piece view)
      W.recs().then(function (R) { R.show(root, p); }, function () { /* optional */ });
    });
  }

  // ---------- Rename / Delete list modal (custom, focus trap, Escape) ----------

  function modal(title, bodyHtml, confirmLabel, onConfirm, opts) {
    opts = opts || {};
    var lastFocus = document.activeElement;
    var wrap = document.createElement("div");
    wrap.className = "wl-modal";
    wrap.innerHTML = '<div class="wl-dialog' + (opts.danger ? " is-danger" : "") + '" role="dialog" aria-modal="true" aria-labelledby="wl-mt">' +
      '<button class="wl-xc" data-cancel aria-label="Close">&times;</button>' +
      (opts.eyebrow ? '<p class="wl-eye">' + esc(opts.eyebrow) + "</p>" : "") +
      '<h2 id="wl-mt" class="wl-sub">' + esc(title) + "</h2>" + bodyHtml +
      '<p class="wl-err" role="alert"></p><div class="wl-actions">' +
      (opts.single ? "" : '<button class="pvb-wl-btn pvb-wl-ghost" data-cancel>Cancel</button>') +
      '<button class="pvb-wl-btn" data-ok>' + esc(confirmLabel) + "</button></div></div>";
    document.body.appendChild(wrap);
    var close = function () {
      window.removeEventListener("popstate", close);
      wrap.remove();
      document.removeEventListener("keydown", onKey, true);
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    };
    var onKey = trapFocus(wrap, close);
    document.addEventListener("keydown", onKey, true);
    // Browser Back closes the modal
    window.addEventListener("popstate", close);
    wrap.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && e.target.type === "text") wrap.querySelector("[data-ok]").click();
    });
    wrap.addEventListener("click", function (e) {
      if (e.target === wrap || e.target.closest("[data-cancel]")) close();
      else if (e.target.closest("[data-ok]")) {
        var okBtn = e.target.closest("[data-ok]");
        if (okBtn.disabled) return;
        okBtn.disabled = true;
        okBtn.textContent = "Saving…";
        onConfirm(wrap, function () { close(); }, function () {
          okBtn.disabled = false;
          okBtn.textContent = confirmLabel;
        });
      }
    });
    (wrap.querySelector("input") || wrap.querySelector("[data-ok]")).focus();
    return wrap;
  }

  // Create (no list) or rename a list; the switch sets private / public
  function edit(list) {
    var body = '<label class="wl-lbl">List name<input class="wl-input" maxlength="40" value="' + esc(list ? list.name : "") + '"></label>' +
      '<label class="wl-tg"><span><b>Private list</b><small>Only visible to you and people you invite</small></span>' +
      '<input class="wl-s" type="checkbox" role="switch"' + (list && list.pub ? "" : " checked") + "></label>";
    modal(list ? "Rename List" : "New List", body, "Save List", function (w, close, retry) {
      var name = w.querySelector("input").value.trim();
      var pub = !w.querySelector("[role=switch]").checked;
      // Checks the shopper can fix stay in the dialog; the rest is instant and rolls back
      var bad = !name || name.length > 40 ? "Use 1 to 40 characters." :
        W.lists().some(function (x) { return x !== list && x.name.toLowerCase() === name.toLowerCase(); }) ? "You already have a list with that name." :
          !list && W.lists().filter(function (x) { return !x.sys; }).length >= W.max() ? "You have reached the list limit." : "";
      if (bad) { w.querySelector(".wl-err").textContent = bad; return retry(); }
      var l = list || { id: "tmp" + Date.now(), name: name, items: [] };
      var old = list ? list.name : "";
      var prev = W.currentListId();
      l.name = name;
      close();
      if (list) { if (l.pub && !pub) { W.renderList(l); W.share().then(function (S) { S.priv(l); }, function () { W.note("Try again."); }); } else W.renderList(l); }
      else { W.addList(l); W.go(l.id); }
      var call = list ? (name === old ? Promise.resolve({ ok: true }) : W.api("wishlist/list", "PATCH", { id: l.id, name: name })) :
        W.api("wishlist/list", "POST", { name: name });
      call.then(function (d) {
        if (!d.ok || (!list && !(d.data && d.data.list))) {
          var why = { LIST_NAME_TAKEN: "You already have a list with that name.", LIST_LIMIT: "You have reached the list limit.",
            INVALID_NAME: "Use 1 to 40 characters." }[d.error] || "Could not save the list. Try again.";
          if (list) { l.name = old; W.renderList(l); } else { W.dropList(l.id); W.go(prev); }
          return W.note(why);
        }
        if (!list) {
          l.id = d.data.list.id;
          l.name = d.data.list.name;
          history.replaceState({ list: l.id }, "", location.pathname + "?list=" + encodeURIComponent(l.id));
        }
        if (list && l.pub && !pub) return;
        if (pub === !!l.pub) return;
        W.api("wishlist/list", "PATCH", { id: l.id, visibility: pub ? "public" : "private" }).then(function (v) {
          if (v.ok && v.data && v.data.list) { l.pub = v.data.list.shareHandle || null; W.renderList(l); }
          else W.note("Could not change who can see this list.");
        });
      });
    }, { eyebrow: "Create or Rename" });
  }

  // "Move to" menu on a piece card: pick a list (or create one) and the piece moves there
  function move(card, chip) {
    var foot = chip.closest(".wl-foot");
    var open = foot.querySelector(".wl-mm");
    if (open) return open.remove();
    var cur = W.findList(W.currentListId());
    var vid = card.getAttribute("data-vid");
    if (!cur) return;
    var ls = W.lists().filter(function (l) { return !l.sys; });
    var full = ls.length >= W.max();
    var m = document.createElement("div");
    m.className = "wl-mm";
    m.setAttribute("role", "menu");
    m.innerHTML = "<p>Move to</p>" + ls.map(function (l) {
      return '<button type="button" role="menuitem" data-to="' + esc(l.id) + '"' + (l.id === cur.id ? ' aria-current="true"' : "") + "><span>" + esc(l.name) + "</span>" +
        (l.id === cur.id ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 13l4 4L19 7"/></svg>' : "") + "</button>";
    }).join("") + (full ? "<small>" + ls.length + " of " + ls.length + " lists. Delete an empty one to make room.</small>" : '<button type="button" class="wl-mn1" data-new>+ New List</button>');
    foot.appendChild(m);
    function away(e) { if (!m.contains(e.target) && !chip.contains(e.target)) shut(); }
    function shut() { m.remove(); document.removeEventListener("click", away, true); }
    setTimeout(function () { document.addEventListener("click", away, true); });
    m.addEventListener("keydown", function (e) { if (e.key === "Escape") { e.stopPropagation(); shut(); chip.focus(); } });
    var first = m.querySelector("button");
    if (first) first.focus();

    function to(id, name) {
      var pvb = window.__pvb;
      if (!pvb || !pvb._server || !pvb._server.setLists) return W.note("Lists are not available right now.");
      var it = cur.items.filter(function (x) { return String(x.variantId) === vid; })[0];
      if (!it) return;
      var has = {}, names = {};
      W.lists().forEach(function (l) { names[l.id] = l.name; has[l.id] = l.items.some(function (x) { return String(x.variantId) === vid; }); });
      var ch = cur.sys ? [{ id: id, add: true }] : [{ id: id, add: true }, { id: cur.id, add: false }];
      pvb._server.setLists(it, has, ch);
      pvb.dispatchEvent("pvb:lists-changed", { item: it, changes: ch, names: names });
      pvb.toast("Moved to " + name, id);
      shut();
    }
    m.addEventListener("click", function (e) {
      var b = e.target.closest("button");
      if (!b) return;
      if (b.hasAttribute("data-to")) {
        if (b.getAttribute("data-to") !== cur.id) to(b.getAttribute("data-to"), b.textContent);
        else shut();
      } else if (b.hasAttribute("data-new")) {
        b.outerHTML = '<form class="wl-mf" novalidate><input maxlength="40" placeholder="List name" aria-label="New list name"><button type="submit" class="pvb-wl-btn">Create and Move</button></form><p class="wl-mfe" role="alert"></p>';
        var f = m.querySelector("form"), inp = f.firstChild, msg = m.querySelector(".wl-mfe");
        inp.focus();
        inp.addEventListener("input", function () { inp.classList.remove("is-bad"); msg.textContent = ""; });
        f.addEventListener("submit", function (ev) {
          ev.preventDefault();
          var name = inp.value.trim();
          var bad = function (t) { inp.classList.add("is-bad"); msg.textContent = t; inp.focus(); };
          if (!name) return bad("Type a name first");
          if (ls.some(function (l) { return l.name.toLowerCase() === name.toLowerCase(); })) return bad("You already have a list with that name.");
          f.lastChild.disabled = true;
          W.api("wishlist/list", "POST", { name: name }).then(function (d) {
            var l = d && d.ok && d.data && d.data.list;
            if (!l) { f.lastChild.disabled = false; return bad("Could not create the list. Try again."); }
            W.addList({ id: l.id, name: l.name, items: [] });
            to(l.id, l.name);
          });
        });
      }
    });
  }

  // modal is reused by the share chunk
  window.__pvbWlExtra = { select: select, view: view, edit: edit, modal: modal, move: move };
})();
