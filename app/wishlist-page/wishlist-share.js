/**
 * Wishlist lazy chunk: the view-only Share List modal and the Second Opinion launcher.
 * Loaded on demand from /apps/board/wishlist/share.js. Uses window.__pvbWl and the
 * modal from the extra chunk.
 */
(function () {
  "use strict";

  var W = window.__pvbWl;
  if (!W) return;
  var esc = W.esc;

  function link(list) {
    return location.origin + W.shopRoot + "apps/board/list/" + list.pub;
  }

  // PATCH the list; on success store the new token and redraw View B
  function save(list, body) {
    return W.api("wishlist/list", "PATCH", body).then(function (d) {
      if (!d.ok || !d.data || !d.data.list) return false;
      list.pub = d.data.list.shareHandle || null;
      W.renderList(list);
      return true;
    });
  }

  // Confirm first, then run() (a promise of true/false); `after` runs once it worked
  function confirmed(title, text, label, run, after, opts) {
    W.extra().then(function (X) {
      X.modal(title, "<p>" + esc(text) + "</p>", label, function (w, close, retry) {
        run().then(function (ok) {
          if (!ok) { w.querySelector(".wl-err").textContent = "Something went wrong. Try again."; retry(); return; }
          close();
          after();
        });
      }, opts);
    }, function () { W.note("Try again."); });
  }

  function remove(list) {
    confirmed("Delete " + list.name + "?", (list.items.length ? "The " + W.pieces(list.items.length) + " in it will be removed." : "This list is empty.") + " This can't be undone.", "Delete List",
      function () {
        return W.api("wishlist/list", "DELETE", { id: list.id }).then(function (d) {
          if (d.ok) W.dropList(list.id);
          return d.ok;
        });
      }, function () { W.go(null); }, { danger: true });
  }

  var IC = {
    link: "M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
    copy: "M8 8h12v12H8zM16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8",
    wa: "M12 3.2a8.7 8.7 0 0 0-7.5 13.1L3.3 20.7l4.5-1.2A8.7 8.7 0 1 0 12 3.2zM9.2 7.9c.3-.6.6-.6.9-.6h.6c.2 0 .4 0 .6.5l.8 1.8c.1.2.1.4 0 .6l-.6.8c-.1.2-.1.4 0 .6.4.8 1 1.5 1.7 2 .3.3.7.5 1 .6.2.1.4.1.6-.1l.8-.9c.2-.2.4-.2.6-.1l1.7.8c.3.1.4.3.4.5 0 .8-.6 1.9-1.6 2.1-.9.2-2.1 0-3.9-1.1-1.7-1-3.1-2.6-3.8-4.2-.6-1.4-.3-2.6.2-3.3z",
    mail: "M4 6h16v12H4zM4 7l8 6 8-6",
    more: "M6 12h.01M12 12h.01M18 12h.01",
    x: "M7 7l10 10M17 7L7 17",
    refresh: "M20 11a8 8 0 0 0-14.9-3M4 4v4h4M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4"
  };
  function svg(k, n) {
    return '<svg width="' + n + '" height="' + n + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + IC[k] + '"/></svg>';
  }

  // The Share List button turns public first when needed: a spinner inside the button, same width
  var busy = false;
  function shareList(list, btn) {
    if (busy) return;
    if (list.pub) return sheet(list);
    busy = true;
    if (btn) { btn.style.minWidth = btn.offsetWidth + "px"; btn.classList.add("wl-spin"); btn.setAttribute("aria-busy", "true"); }
    save(list, { id: list.id, visibility: "public" }).then(function (ok) {
      busy = false;
      if (ok) return sheet(list);
      if (btn) { btn.classList.remove("wl-spin"); btn.removeAttribute("aria-busy"); }
      W.note("Could not make this list public. Try again.");
    });
  }

  // Public / Private switch: spinner in the switch, then a short notice
  function vis(list, btn) {
    if (busy) return;
    busy = true;
    if (btn) { btn.classList.add("wl-spin"); btn.setAttribute("aria-busy", "true"); }
    save(list, { id: list.id, visibility: list.pub ? "private" : "public" }).then(function (ok) {
      busy = false;
      if (!ok) { if (btn) { btn.classList.remove("wl-spin"); btn.removeAttribute("aria-busy"); } return W.note("Could not change this list. Try again."); }
      say(list.pub ? "List is public" : "List is private");
      var nb = W.root.querySelector(".wl-vis");
      if (nb) nb.focus();
    });
  }
  function say(t) {
    var pvb = window.__pvb;
    if (pvb && pvb.toast) pvb.toast(t); else W.note(t);
  }

  // Clipboard API; a blocked clipboard gives no toast and the Copy tile stays
  function copy(url, quiet) {
    var done = function () {
      say("Link copied to your clipboard");
    };
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(done, function () {});
    else if (!quiet) {
      var t = document.createElement("textarea");
      t.value = url;
      document.body.appendChild(t);
      t.select();
      var ok = false;
      try { ok = document.execCommand("copy"); } catch (e) { /* copy blocked */ }
      t.remove();
      if (ok) done();
    }
  }

  // The view-only link modal (same look as the Second Opinion send step)
  function sheet(list) {
    if (!list.pub) return;
    var url = link(list);
    var first = W.root.getAttribute("data-first-name") || "Someone";
    var text = first + " shared a list with you: " + list.name;
    var host = document.querySelector("[data-pvb-drawer]") || document.body;
    var ov = document.createElement("div");
    ov.className = "pvb-share-overlay";
    var cols = navigator.share ? "" : ' style="grid-template-columns:repeat(3,1fr)"';
    var tile = function (k, label, attr, cls) {
      return '<button type="button" class="pvb-sh-tile" ' + attr + '><span class="pvb-sh-ic ' + cls + '">' + svg(k, 24) + '</span><span class="pvb-sh-tilelbl">' + label + "</span></button>";
    };
    ov.innerHTML = '<div class="pvb-share-panel" role="dialog" aria-modal="true" aria-labelledby="pvb-sl-t" tabindex="-1"><div class="pvb-share-handle"></div>' +
      '<div class="pvb-share-header"><p class="pvb-eyebrow">View-only link</p><div class="pvb-sh-tt"><h2 class="pvb-share-title" id="pvb-sl-t">Share this list</h2>' +
      '<div class="pvb-sh-tr"><button type="button" class="pvb-ibtn" data-x aria-label="Close">' + svg("x", 16) + "</button></div></div></div>" +
      '<div class="pvb-share-body"><div class="pvb-sl">' +
      '<p class="pvb-sh-info">Anyone with the link can see the pieces. They can\'t vote or change anything.</p>' +
      '<div class="pvb-sh-tiles"' + cols + ">" + tile("copy", "Copy Link", "data-copy", "pvb-sh-ic-rose") + tile("wa", "WhatsApp", "data-wa", "pvb-sh-ic-wa") +
      tile("mail", "Email", "data-mail", "") + (navigator.share ? tile("more", "More", "data-native", "") : "") + "</div>" +
      '<div class="pvb-sh-linkbox">' + svg("link", 16) + '<span class="pvb-sh-linkurl" data-url></span><button type="button" class="pvb-ibtn" data-copy aria-label="Copy link">' + svg("copy", 16) + "</button></div>" +
      '<p class="pvb-field-hint" data-hint>Reset link: the old link stops working.</p>' +
      '<div class="pvb-sl-ask" data-ask hidden><p></p><div><button type="button" class="pvb-link" data-keep>Keep</button><button type="button" class="pvb-btn pvb-btn--rose pvb-btn--s" data-sl-go></button></div></div>' +
      '<p class="pvb-field-error" role="alert" data-err></p></div></div>' +
      '<div class="pvb-share-footer pvb-sl-foot"><button type="button" class="pvb-link pvb-sl-reset" data-reset>' + svg("refresh", 14) + 'Reset link</button><button type="button" class="pvb-btn pvb-btn--primary" data-x>Done</button></div></div>';
    host.appendChild(ov);
    var q = function (s) { return ov.querySelector(s); };
    var panel = q(".pvb-share-panel");
    var last = document.activeElement;
    var cur = url;
    var close = function () {
      document.removeEventListener("keydown", onKey, true);
      ov.dataset.open = "false";
      if (last && !last.isConnected) last = document.querySelector('[data-share="list"]');
      setTimeout(function () { ov.remove(); }, 300);
      if (last && last.focus) last.focus();
    };
    var onKey = function (e) {
      if (e.key === "Escape") { e.stopPropagation(); close(); }
      else if (e.key === "Tab") {
        var f = [].filter.call(panel.querySelectorAll("button:not([hidden])"), function (n) { return n.offsetParent; });
        if (!panel.contains(document.activeElement)) { e.preventDefault(); f[0].focus(); }
        else if (e.shiftKey && (document.activeElement === f[0] || document.activeElement === panel)) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    };
    document.addEventListener("keydown", onKey, true);
    q("[data-url]").textContent = url.replace(/^https?:\/\//, "");
    requestAnimationFrame(function () { ov.dataset.open = "true"; panel.focus(); });
    // The click that opened this is the gesture: the link is copied now
    copy(url, true);
    var err = q("[data-err]");
    var fail = function (m) { err.textContent = m; err.dataset.visible = "true"; };
    // Inline question in place of the row: Keep or confirm
    var ask = function (msg, label, run) {
      err.dataset.visible = "false";
      q("[data-reset]").hidden = true;
      q("[data-hint]").hidden = true;
      q("[data-ask]").hidden = false;
      q("[data-ask] p").textContent = msg;
      q("[data-sl-go]").textContent = label;
      q("[data-sl-go]").onclick = function () {
        var b = this;
        b.disabled = true;
        run().then(function (ok) {
          b.disabled = false;
          if (!ok) fail("Something went wrong. Try again.");
        });
      };
    };
    var back = function () { q("[data-ask]").hidden = true; q("[data-reset]").hidden = false; q("[data-hint]").hidden = false; };
    ov.addEventListener("click", function (e) {
      var t = e.target;
      if (t === ov || t.closest("[data-x]")) return close();
      if (t.closest("[data-copy]")) copy(cur);
      else if (t.closest("[data-wa]")) window.open("https://wa.me/?text=" + encodeURIComponent(text + " " + cur), "_blank", "noopener");
      else if (t.closest("[data-mail]")) location.href = "mailto:?subject=" + encodeURIComponent(text) + "&body=" + encodeURIComponent(text + "\n\n" + cur);
      else if (t.closest("[data-native]")) navigator.share({ title: list.name, text: text, url: cur }).catch(function () {});
      else if (t.closest("[data-keep]")) back();
      else if (t.closest("[data-reset]")) {
        ask("Reset the link? The old one stops working.", "Reset", function () {
          return save(list, { id: list.id, rotate: true }).then(function (ok) {
            if (!ok) return false;
            cur = link(list);
            q("[data-url]").textContent = cur.replace(/^https?:\/\//, "");
            back();
            copy(cur);
            return true;
          });
        });
      }
    });
  }

  // "Get a Second Opinion": the drawer's share sheet with this list's items (newest last)
  function opinion(list) {
    var pvb = window.__pvb;
    if (!pvb || !list.items.length) return W.note("Sharing is not available right now.");
    var open = function () {
      pvb.dispatchEvent("pvb:share-request", {
        items: list.items.map(function (it) { return { variantId: String(it.variantId), handle: it.handle }; }),
        source: "list",
        listRef: list.ref || null,
        // The flow lets the shopper switch list; Saved for You is never a source
        lists: W.lists().filter(function (l) { return !l.sys; }).map(function (l) { return { id: l.id, name: l.name, ref: l.ref || null, items: l.items }; }),
        current: list.id,
        order: [].map.call(W.root.querySelectorAll(".pvb-wl-item"), function (c) { return c.getAttribute("data-vid"); })
      });
    };
    if (window.__pvbShare) return open();
    pvb.loadAsset("share").then(open, function () { W.note("Something went wrong. Try again in a moment."); });
  }

  function all() {
    var cards = W.root.querySelectorAll(".pvb-wl-item");
    var ids = [];
    var oos = 0;
    cards.forEach(function (c) {
      if (c.getAttribute("data-ok") === "1") ids.push(c.getAttribute("data-vid"));
      else oos++;
    });
    if (!ids.length) return W.note("These pieces are out of stock.");
    var btns = W.root.querySelectorAll("[data-all]");
    function lock(v) { btns.forEach(function (b) { b.disabled = v; }); }
    lock(true);
    W.addToCart(ids).then(function (ok) {
      if (!ok) { lock(false); return W.note("Could not add to cart. Try again."); }
      if (oos) {
        W.note(W.pieces(oos) + (oos === 1 ? " is" : " are") + " out of stock.");
        setTimeout(function () { location.href = W.shopRoot + "cart"; }, 1500);
      } else {
        location.href = W.shopRoot + "cart";
      }
    });
  }

  // At the list limit: say so before any typing
  function limit() {
    W.extra().then(function (X) {
      X.modal("New List", '<p>You have ' + W.max() + ' lists, the maximum. Delete a list to make a new one.</p>', "Close", function (w, close) { close(); }, { eyebrow: "List Limit", single: true });
    });
  }

  window.__pvbWlShare = { list: shareList, vis: vis, opinion: opinion, remove: remove, all: all, limit: limit };
})();
