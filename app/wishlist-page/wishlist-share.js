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
    confirmed("Delete " + list.name + "?", "The " + W.pieces(list.items.length) + " in it will be removed. This can't be undone.", "Delete List",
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

  // Shares made on this page, newest first, until my-boards returns them
  var recent = [];
  function resultsPath(u) {
    var m = String(u || "").match(/\/results\/\w+\/\w+/);
    return m ? m[0] : u;
  }
  function merge(boards) {
    return recent.concat(boards.filter(function (b) {
      return !recent.some(function (r) { return resultsPath(r.resultsUrl) === resultsPath(b.resultsUrl); });
    }));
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
    try {
      var h = JSON.parse(localStorage.getItem("pvb:shares:v1"))[0];
      recent.unshift({ voterNames: h.voterNames, itemCount: h.count, resultsUrl: h.resultsUrl });
    } catch (e) { /* no history */ }
    projects();
  });

  // Projects list (shared boards) at the bottom of the page
  var boards = null;
  function projects() {
    var box = W.root.querySelector("[data-projects]");
    if (!box) return;
    var draw = function () {
      var all = merge(boards || []);
      box.innerHTML = all.length ? all.slice(0, 5).map(function (b) {
        var v = b.voterNames || [];
        return '<div class="wl-project"><span><strong>' + esc(v.length ? "Shared with " + v.join(", ") : "Shared, waiting for votes") + "</strong> · " + W.pieces(b.itemCount || 0) + "</span>" +
          '<a class="wl-link" href="' + esc(b.resultsUrl) + '">View Results</a></div>';
      }).join("") : '<p class="pvb-wl-muted">No shared boards yet.</p>';
    };
    if (boards) return draw();
    W.api("my-boards?limit=5").then(function (d) {
      boards = d.ok && d.data && Array.isArray(d.data.boards) ? d.data.boards : [];
      draw();
    });
  }

  window.__pvbWlShare = { pub: makePublic, priv: makePrivate, rotate: rotate, sheet: sheet, opinion: opinion, merge: merge, remove: remove, projects: projects };
})();
