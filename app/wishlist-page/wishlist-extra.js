/**
 * Wishlist page, lazy part: Select Variant popup (View B) and the
 * in-page product view (View C, ?list=<id>&item=<handle>).
 * Loaded on first use from /apps/board/wishlist/extra.js; uses window.__pvbWl.
 */
(function () {
  "use strict";

  if (window.__pvbWlExtra) return;
  var W = window.__pvbWl;
  if (!W) return;
  var esc = W.esc;

  var CSS = ".pvb-wx.pvb-wx{z-index:2147483000}.pvb-wx .pvb-wx-d{max-height:90vh;overflow:auto}" +
    ".pvb-wx-g{display:flex;flex-direction:column;gap:8px}.pvb-wx-g p{margin:0;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.045em}" +
    ".pvb-wx-ps{display:flex;flex-wrap:wrap;gap:8px}" +
    ".pvb-wx-p{display:flex;flex-direction:column;align-items:center;gap:6px;width:92px;padding:6px 6px 8px;border-radius:14px;border:2px solid var(--d);background:var(--s);color:var(--n);font-weight:600;font-size:12px;line-height:1.2;cursor:pointer}" +
    ".pvb-wx-p img{width:100%;aspect-ratio:1/1;object-fit:cover;border-radius:10px;background:var(--ph)}" +
    ".pvb-wx-p[aria-pressed=true]{border-color:var(--a);box-shadow:0 0 0 1px var(--a)}" +
    ".pvb-wx-p.is-na{text-decoration:line-through;opacity:.55}" +
    ".pvb-wx-pr{font-size:15px;margin:0}.pvb-wx-pr s{color:var(--t);margin-left:6px}" +
    ".pvb-wx :focus-visible,.pvb-wc :focus-visible{outline:2px solid var(--a);outline-offset:2px}" +
    ".pvb-wc{display:grid;grid-template-columns:minmax(0,1fr);gap:24px}.pvb-wc>*{min-width:0}.pvb-wc-gal{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;border-radius:16px;background:var(--ph);scrollbar-width:none}.pvb-wc-gal::-webkit-scrollbar{display:none}" +
    ".pvb-wc-gal img{flex:0 0 100%;width:100%;aspect-ratio:1/1;object-fit:cover;scroll-snap-align:start}" +
    ".pvb-wc-m,.pvb-wc-tw{position:relative}.pvb-wc-ar{position:absolute;top:50%;width:40px;height:40px;margin-top:-20px;border:1px solid var(--d);border-radius:50%;background:var(--s);color:var(--n);font-size:20px;line-height:1;cursor:pointer;box-shadow:var(--sh)}.pvb-wc-ar[data-d=\"-1\"]{left:10px}.pvb-wc-ar[data-d=\"1\"]{right:10px}" +
    ".pvb-wc-tw{display:flex;align-items:center;gap:6px;margin-top:8px}.pvb-wc-tw .pvb-wc-ar{position:static;flex:none;width:28px;height:28px;margin:0;font-size:16px;box-shadow:none}" +
    ".pvb-wc-th{display:flex;gap:8px;flex:1;min-width:0;padding:3px;overflow-x:auto;scroll-snap-type:x proximity;scrollbar-width:none;-webkit-mask-image:linear-gradient(90deg,transparent,#000 14px,#000 calc(100% - 14px),transparent);mask-image:linear-gradient(90deg,transparent,#000 14px,#000 calc(100% - 14px),transparent)}.pvb-wc-th::-webkit-scrollbar{display:none}" +
    ".pvb-wc-th button{flex:0 0 64px;height:64px;padding:0;border:2px solid transparent;border-radius:10px;overflow:hidden;background:var(--ph);cursor:pointer;scroll-snap-align:center}" +
    ".pvb-wc-th button[aria-current=true]{border-color:var(--a)}.pvb-wc-th img{width:100%;height:100%;object-fit:cover}" +
    ".pvb-wc-l .pvb-wl-btn{text-decoration:none}.wl-lp{min-height:44px;padding:0 16px;border:1px solid var(--d);border-radius:999px;background:var(--s);color:var(--n);font-weight:700;font-size:13px;cursor:pointer}.wl-lp::after{content:\" ▾\"}" +
    ".pvb-wc-i{display:flex;flex-direction:column;gap:14px}.pvb-wc-i h1{font-family:'GT Ultra Fine',Georgia,serif;font-weight:400;font-size:32px;line-height:1.1;margin:0}" +
    ".pvb-wc-l{display:flex;gap:16px;flex-wrap:wrap;align-items:center}" +
    "@media (min-width:750px){.pvb-wc{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}}" +
    "@media (max-width:749px){.pvb-wx.pvb-wx{align-items:flex-end;padding:0}.pvb-wx .pvb-wx-d{max-width:none;border-radius:20px 20px 0 0}}";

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
            var u = W.imgUrl(p, iv);
            pic = u ? '<img src="' + esc(u) + '" alt="">' : "";
          }
          return '<button type="button" class="pvb-wx-p' + (na ? " is-na" : "") + '" data-o="' + idx + '" data-v="' + esc(val) +
            '" aria-pressed="' + on + '">' + pic + "<span>" + esc(val) + "</span>" + (na ? '<span class="wl-sr"> (sold out)</span>' : "") + "</button>";
        }).join("") + "</div></div>";
    }).join("");
  }

  function priceHtml(v) {
    if (!v) return "";
    return esc(W.money(v.price)) + (v.compare_at_price > v.price ? "<s>" + esc(W.money(v.compare_at_price)) + "</s>" : "") +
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

  // The full product (all variants and options) is loaded on demand
  function select(card, origin) {
    if (document.querySelector(".pvb-wx")) return;
    W.fetchProduct(card.getAttribute("data-handle")).then(function (p) {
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
      var before = list.items.slice();
      var dup = before.some(function (it) { return String(it.variantId) === newVid; });
      list.items = dup ? before.filter(function (it) { return String(it.variantId) !== vid; })
        : before.map(function (it) { return String(it.variantId) === vid ? Object.assign({}, it, { variantId: newVid }) : it; });
      W.choose(list.id + ":" + newVid);
      close();
      if (dup) card.remove();
      else { card.setAttribute("data-vid", newVid); W.fillCard(card); }
      W.total(list);
      buy(newVid);
      saveVariant(list, vid, picked).then(function (r) {
        if (r.ok) return;
        list.items = before;
        W.renderList(list);
        W.note("Could not save the variant. Try again.");
      });
    });
    (wrap.querySelector('[aria-pressed="true"]') || done).focus();
  }

  // ---------- View C: in-page product view ----------

  var onLists;

  function view(list, handle) {
    var root = W.root;
    var item = list.items.filter(function (it) { return it.handle === handle; })[0];
    W.fetchProduct(handle).then(function (p) {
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
      var imgs = (p.images || []).slice(0, 12);
      var url = W.shopRoot + "products/" + p.handle;
      var cur = 0;
      var nm = function (u) { return String(u).replace(/^https?:/, "").split("?")[0]; };
      var arrows = '<button type="button" class="pvb-wc-ar" data-d="-1" aria-label="Previous image">&lsaquo;</button><button type="button" class="pvb-wc-ar" data-d="1" aria-label="Next image">&rsaquo;</button>';
      var nLists = function () {
        return W.lists().filter(function (l) { return l.items.some(function (it) { return String(it.variantId) === String(item.variantId); }); }).length;
      };
      var listsLabel = function (n) { return "Saved in " + n + (n === 1 ? " List" : " Lists"); };
      root.innerHTML = '<div class="wl-bar"><button class="wl-back" data-back-c>&lsaquo; Back to ' + esc(list.name) + "</button></div>" +
        '<div class="pvb-wc"><div><div class="pvb-wc-m"><div class="pvb-wc-gal" tabindex="0" aria-label="Images">' +
        imgs.map(function (src, i) {
          return '<img src="' + esc(W.imgUrl({ featured_image: src }, null)) + '" alt="' + esc(p.title) + " " + (i + 1) + '" loading="lazy">';
        }).join("") + "</div>" + (imgs.length > 1 ? arrows : "") + "</div>" +
        (imgs.length > 1 ? '<div class="pvb-wc-tw"><button type="button" class="pvb-wc-ar" data-t="-1" aria-label="Scroll thumbnails back">&lsaquo;</button><div class="pvb-wc-th">' + imgs.map(function (src, i) {
          return '<button type="button" data-img="' + i + '" aria-label="Image ' + (i + 1) + '" aria-current="' + (i === 0) + '"><img src="' +
            esc(W.imgUrl({ featured_image: src }, null)) + '" alt=""></button>';
        }).join("") + '</div><button type="button" class="pvb-wc-ar" data-t="1" aria-label="Scroll thumbnails forward">&rsaquo;</button></div>' : "") + "</div>" +
        '<div class="pvb-wc-i"><h1>' + esc(p.title) + '</h1><p class="pvb-wx-pr" data-price>' + priceHtml(v) + "</p>" +
        (p.variants.length > 1 ? "<div data-pills></div>" : "") +
        '<button class="pvb-wl-btn" data-cart>Add to Cart</button><p class="wl-note" role="status" data-note></p>' +
        '<div class="pvb-wc-l"><a class="pvb-wl-btn pvb-wl-ghost" data-pdp href="' + esc(url) + '">View Full Details</a>' +
        (W.loggedIn ? '<button class="wl-lp" data-lists-c>' + listsLabel(nLists()) + "</button>" : "") + "</div></div></div>";

      var gal = root.querySelector(".pvb-wc-gal");
      var th = root.querySelector(".pvb-wc-th");
      var cart = root.querySelector("[data-cart]");
      function mark(i) {
        cur = i;
        root.querySelectorAll("[data-img]").forEach(function (b) {
          var on = +b.getAttribute("data-img") === i;
          b.setAttribute("aria-current", String(on));
          if (on) th.scrollTo({ left: b.offsetLeft - th.clientWidth / 2 + 32, behavior: "smooth" });
        });
      }
      function show(i) {
        i = Math.max(0, Math.min(imgs.length - 1, i));
        gal.scrollTo({ left: i * gal.clientWidth, behavior: "smooth" });
        mark(i);
      }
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
        if (at > -1) show(at);
      }
      var pills = root.querySelector("[data-pills]");
      if (pills) bindPills(pills, p, sel, pick, true);
      pick(v);
      if (onLists) window.removeEventListener("pvb:lists-changed", onLists);
      onLists = function () {
        var b = root.querySelector("[data-lists-c]");
        if (b) b.textContent = listsLabel(nLists());
      };
      window.addEventListener("pvb:lists-changed", onLists);

      root.querySelector(".pvb-wc").addEventListener("click", function (e) {
        var t = e.target.closest("button");
        if (!t) return;
        if (t.hasAttribute("data-img")) show(+t.getAttribute("data-img"));
        else if (t.hasAttribute("data-d")) show(cur + +t.getAttribute("data-d"));
        else if (t.hasAttribute("data-t")) th.scrollBy({ left: +t.getAttribute("data-t") * th.clientWidth * 0.8, behavior: "smooth" });
        else if (t.hasAttribute("data-cart") && v) {
          cart.disabled = true;
          W.addToCart([v.id]).then(function (ok) {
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
          !list && W.lists().length >= W.max() ? "You have reached the list limit." : "";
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

  // modal is reused by the share chunk
  window.__pvbWlExtra = { select: select, view: view, edit: edit, modal: modal };
})();
