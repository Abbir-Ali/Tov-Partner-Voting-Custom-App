/**
 * Wishlist lazy chunk: public lists (Make Public / Private, New Link) and the share sheet.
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

  function makePublic(list) {
    W.note("Making this list public…");
    save(list, { id: list.id, visibility: "public" }).then(function (ok) {
      if (!ok) return W.note("Could not make this list public. Try again.");
      sheet(list);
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

  function patch(list, body) {
    return function () { return save(list, body); };
  }

  function makePrivate(list) {
    confirmed("Make List Private", "Anyone with the link will no longer see this list.", "Make Private",
      patch(list, { id: list.id, visibility: "private" }), function () { W.note("This list is private now."); });
  }

  function rotate(list) {
    confirmed("Get a New Link", "Your current link will stop working. Share the new one with anyone who should still see this list.",
      "New Link", patch(list, { id: list.id, rotate: true }), function () { sheet(list); });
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

  // Clipboard API first; older copy command if it is blocked; else leave the link selected
  function copy(url, input, btn) {
    var done = function () { btn.textContent = "Copied"; };
    var fallback = function () {
      input.select();
      var ok = false;
      try { ok = document.execCommand("copy"); } catch (e) { /* link stays selected */ }
      btn.textContent = ok ? "Copied" : "Select and Copy";
    };
    if (navigator.clipboard) navigator.clipboard.writeText(url).then(done, fallback);
    else fallback();
  }

  function sheet(list) {
    if (!list.pub) return;
    var url = link(list);
    var first = W.root.getAttribute("data-first-name") || "Someone";
    var text = first + " shared a list with you: " + list.name;
    var body = '<p>Anyone with this link can see this list.</p>' +
      '<input class="wl-input" readonly aria-label="List link" value="' + esc(url) + '">' +
      '<div class="wl-sh">' +
      '<button type="button" class="pvb-wl-btn" data-copy>Copy Link</button>' +
      '<a class="pvb-wl-btn pvb-wl-ghost" target="_blank" rel="noopener" href="https://wa.me/?text=' +
      esc(encodeURIComponent(text + " " + url)) + '">WhatsApp</a>' +
      '<a class="pvb-wl-btn pvb-wl-ghost" href="mailto:?subject=' + esc(encodeURIComponent(text)) +
      "&amp;body=" + esc(encodeURIComponent(text + "\n\n" + url)) + '">Email</a>' +
      (navigator.share ? '<button type="button" class="pvb-wl-btn pvb-wl-ghost" data-native>Share</button>' : "") +
      "</div>";
    W.extra().then(function (X) {
      var wrap = X.modal("Share List", body, "Done", function (w, close) { close(); });
      var cancel = wrap.querySelector(".wl-actions [data-cancel]");
      if (cancel) cancel.remove();
      var input = wrap.querySelector("input");
      input.select();
      wrap.addEventListener("click", function (e) {
        var b = e.target.closest("button");
        if (!b) return;
        if (b.hasAttribute("data-copy")) copy(url, input, b);
        else if (b.hasAttribute("data-native")) navigator.share({ title: list.name, text: text, url: url }).catch(function () {});
      });
    }, function () { W.note("Try again."); });
  }

  // "Get a Second Opinion": the drawer's share sheet with this list's items (newest last)
  function opinion(list) {
    var pvb = window.__pvb;
    if (!pvb || !list.items.length) return W.note("Sharing is not available right now.");
    var open = function () {
      pvb.dispatchEvent("pvb:share-request", {
        items: list.items.map(function (it) { return { variantId: String(it.variantId), handle: it.handle }; }),
        source: "list",
        listRef: list.ref || null
      });
    };
    if (window.__pvbShare) return open();
    pvb.loadAsset("share").then(open, function () { W.note("Something went wrong. Try again in a moment."); });
  }

  // share.js saves the share to history before it fires pvb:shared
  // True while the open share sheet holds a list's items (drawer requests carry no items)
  var listShare = false;
  window.addEventListener("pvb:share-request", function (e) { listShare = !!(e.detail && e.detail.items); });

  // List share with pieces left out: one line on the done screen (share.js has no room for it)
  function skippedLine(n) {
    setTimeout(function () {
      var box = document.querySelector('#pvb-channels[data-visible="true"], #pvb-links-screen[data-visible="true"]');
      if (!box) return;
      var p = document.createElement("p");
      p.className = "pvb-share-limit-note";
      p.setAttribute("data-visible", "true");
      p.textContent = n === 1 ? "1 piece can't be shared and was left out." : n + " pieces can't be shared and were left out.";
      box.insertBefore(p, box.firstChild);
    }, 0);
  }

  window.addEventListener("pvb:shared", function (e) {
    if (listShare && e.detail && e.detail.skipped) skippedLine(e.detail.skipped);
  });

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
      X.modal("New List", '<p>You have ' + W.max() + ' lists, the maximum. Delete a list to make a new one.</p>', "Manage Lists", function (w, close) { close(); pick(); }, { eyebrow: "List Limit", single: true });
    });
  }

  // All Lists: search and open
  function pick() {
    W.extra().then(function (X) {
      var w = X.modal("All Lists", '<input class="wl-input" type="search" data-q placeholder="Search Lists" aria-label="Search lists" maxlength="40"><ul class="wl-pl"></ul>',
        "Close", function (m, close) { close(); }, { eyebrow: "Your Lists", single: true });
      var ul = w.querySelector(".wl-pl");
      var draw = function (q) {
        var low = q.toLowerCase().replace(/\s/g, "");
        var rows = W.lists().filter(function (l) { return l.name.toLowerCase().replace(/\s/g, "").indexOf(low) > -1; });
        ul.innerHTML = rows.length ? rows.map(function (l) {
          return '<li><button data-go="' + esc(l.id) + '"><span>' + esc(l.name) + "</span><b>" + l.items.length + "</b></button></li>";
        }).join("") : '<li class="wl-none">No lists match "' + esc(q.trim()) + '".</li>';
      };
      draw("");
      w.addEventListener("input", function (e) { if (e.target.hasAttribute("data-q")) draw(e.target.value); });
      w.addEventListener("click", function (e) {
        var b = e.target.closest("[data-go]");
        if (!b) return;
        w.querySelector("[data-cancel]").click();
        W.go(b.getAttribute("data-go"));
      });
    });
  }

  window.__pvbWlShare = { pub: makePublic, priv: makePrivate, rotate: rotate, sheet: sheet, opinion: opinion, remove: remove, all: all, limit: limit, pick: pick };
})();
