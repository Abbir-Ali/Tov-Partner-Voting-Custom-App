/**
 * My Boards page (app proxy, theme layout). Light only.
 * Data: #pvb-mb-data (base64 JSON from the server): loggedIn, boards, failed, avatarBg.
 * Board fields come from api/my-boards?extended=1 (owner only).
 */
(function () {
  "use strict";

  var root = document.querySelector(".pvb-mb");
  var dataEl = document.getElementById("pvb-mb-data");
  if (!root || !dataEl) return;

  var data;
  try {
    var bin = atob(dataEl.textContent.trim());
    data = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, function (c) { return c.charCodeAt(0); })));
  } catch (e) {
    return;
  }

  var shopRoot = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || "/";
  var boards = data.boards || [];
  var failed = !!data.failed;
  var DAY = 86400000;
  var LABELS = { voted: "Voted", partly: "Partly Voted", waiting: "Waiting for Votes", ordered: "Ordered", expired: "Expired" };
  var ICONS = {
    plus: "M12 5v14M5 12h14",
    copy: "M9 9h11v11H9zM5 15V4h11",
    clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
    check: "M5 13l4 4L19 7"
  };

  document.title = "My Boards | " + (root.getAttribute("data-shop") || "");

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function ic(k) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + ICONS[k] + '"/></svg>';
  }

  function day(iso) {
    var d = new Date(iso);
    return isNaN(d) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  }

  function plural(n, w) {
    return n + " " + w + (n === 1 ? "" : "s");
  }

  function names(list) {
    if (list.length < 2) return list.join("");
    return list.slice(0, -1).join(", ") + " and " + list[list.length - 1];
  }

  // Last part of the strip: order date, or time left / ago
  function when(b) {
    if (b.status === "ordered") return ["check", "Ordered" + (b.orderedAt ? " " + day(b.orderedAt) : "")];
    if (!b.expiresAt) return ["clock", ""];
    var left = Math.ceil((new Date(b.expiresAt).getTime() - Date.now()) / DAY);
    if (isNaN(left)) return ["clock", ""];
    if (b.status === "expired") return ["clock", left > -1 ? "Expired today" : "Expired " + plural(-left, "day") + " ago"];
    return ["clock", left < 1 ? "Expires today" : "Expires in " + plural(left, "day")];
  }

  function faces(b) {
    var keys = (b.voterAvatars || []).slice(0, 5);
    if (!keys.length) return "";
    return '<div class="mb-faces">' + keys.map(function (k) {
      return '<span class="mb-face" style="background:' + esc((data.avatarBg || {})[k] || "") + '"><svg viewBox="0 0 96 96" aria-hidden="true"><use href="#pvb-av-' + esc(k) + '"/></svg></span>';
    }).join("") + "</div>";
  }

  function card(b, i) {
    var w = when(b);
    var who = names(b.voterNames || []);
    var url = String(b.resultsUrl || "");
    return '<article class="mb-card"><div class="mb-top"><div class="mb-name"><h2>' + esc(b.name) + '</h2><span class="mb-chip mb-' + esc(b.status) + '">' +
      esc(LABELS[b.status] || "") + "</span></div>" + faces(b) + "</div>" +
      '<p class="mb-sub">Shared ' + esc(day(b.sharedAt)) + (who ? " · " + esc(who) : "") + "</p>" +
      '<div class="mb-strip"><b' + (b.lovedCount > 0 ? ' class="mb-love"' : '') + '>Loved ' + (b.lovedCount | 0) + " of " + (b.itemCount | 0) + "</b><span>" + ic(w[0]) + esc(w[1]) + "</span></div>" +
      '<div class="mb-acts">' + (/^\/(?!\/)/.test(url) ? '<a class="mb-btn" href="' + esc(url) + '">View Results</a>' : "") +
      (b.shareUrl ? '<button class="mb-btn mb-ghost" data-copy="' + i + '">' + ic("copy") + "Copy Link</button>" : "") + "</div></article>";
  }

  function render() {
    var head = '<p class="mb-eye">Shared Second Opinions</p><div class="mb-head"><div><h1 class="mb-title">My Boards</h1>' +
      '<p class="mb-intro">Track partner votes, copy private links, or add agreed pieces to your cart.</p></div>' +
      '<div class="mb-acts"><a class="mb-pill" href="' + shopRoot + 'apps/board/wishlist">View Wishlist</a>' + (data.loggedIn ? '<button class="mb-btn" data-new>' + ic("plus") + "Create New Board</button>" : "") + "</div></div>" +
      '<p class="mb-note" role="status" data-note></p>';
    var body;
    if (!data.loggedIn) {
      body = '<div class="mb-box"><p>Log in to see your boards.</p><a class="mb-btn" href="' + shopRoot + "account/login?return_url=" + encodeURIComponent(location.pathname) + '">Log In</a></div>';
    } else if (failed) {
      body = '<div class="mb-box"><p>We could not load your boards. Try again in a moment.</p></div>';
    } else if (!boards.length) {
      body = '<div class="mb-box"><p>No boards yet. Share your saved pieces to get a second opinion.</p><a class="mb-btn" href="' + esc(data.browse || "/collections/all") + '">Browse Pieces</a><a class="mb-btn mb-ghost" href="' + shopRoot + 'apps/board/wishlist">Back to Your Wishlist</a></div>';
    } else {
      body = (boards.length > 6 ? '<input class="mb-q" type="search" data-q placeholder="Search by board or partner" aria-label="Search boards" maxlength="60" value="' + esc(lastQ) + '">' : "") +
        '<div class="mb-grid" data-grid></div><div class="mb-more" data-morebox hidden><p role="status"></p><button class="mb-btn mb-ghost" data-more>Load More</button></div>';
    }
    root.innerHTML = head + body;
    if (root.querySelector("[data-grid]")) fill(lastQ);
  }

  var shown = 24, lastQ = "";

  // Board cards that match the search (board name or partner first name)
  function fill(text) {
    if (text !== lastQ) shown = 24;
    var q = text.trim();
    var low = q.toLowerCase();
    var rows = boards.map(function (b, i) { return [b, i]; }).filter(function (r) {
      return !low || String(r[0].name || "").toLowerCase().indexOf(low) > -1 ||
        (r[0].voterNames || []).join(" ").toLowerCase().indexOf(low) > -1;
    });
    root.querySelector("[data-grid]").innerHTML = rows.length ? rows.slice(0, shown).map(function (r) { return card(r[0], r[1]); }).join("") :
      '<p class="mb-none">No boards match "' + esc(q) + '".</p>';
    // 24 at a time: Showing X of N
    var more = root.querySelector("[data-morebox]");
    more.hidden = rows.length <= shown;
    more.firstChild.textContent = "Showing " + Math.min(shown, rows.length) + " of " + rows.length;
    lastQ = text;
  }

  var timer;
  function note(text) {
    var el = root.querySelector("[data-note]");
    if (!el) return;
    el.textContent = text;
    clearTimeout(timer);
    timer = setTimeout(function () { el.textContent = ""; }, 2500);
  }

  function copy(text) {
    var done = function () { note("Link copied"); };
    var fail = function () { note("Could not copy the link."); };
    // Fallback for pages where the clipboard API is blocked: select a hidden field and copy
    var old = function () {
      var f = document.createElement("textarea");
      f.value = text;
      f.setAttribute("readonly", "");
      f.style.cssText = "position:fixed;opacity:0";
      document.body.appendChild(f);
      f.select();
      var ok = false;
      try { ok = document.execCommand("copy"); } catch (e) { /* blocked */ }
      f.remove();
      ok ? done() : fail();
    };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, old);
    else old();
  }

  // Create New Board: the same share flow as the drawer (shares the saved pieces)
  function create() {
    var pvb = window.__pvb;
    if (!pvb) return note("Sharing is not available right now.");
    var open = function () { pvb.dispatchEvent("pvb:share-request", {}); };
    if (window.__pvbShare) return open();
    pvb.loadAsset("share").then(open, function () { note("Something went wrong. Try again in a moment."); });
  }

  root.addEventListener("input", function (e) {
    if (e.target.hasAttribute("data-q")) fill(e.target.value);
  });

  root.addEventListener("click", function (e) {
    var t = e.target.closest("button");
    if (!t) return;
    if (t.hasAttribute("data-new")) create();
    else if (t.hasAttribute("data-more")) { shown += 24; fill(lastQ); }
    else if (t.hasAttribute("data-copy")) copy(boards[+t.getAttribute("data-copy")].shareUrl);
  });

  // A new share shows up after the board index catches up (about 3 s)
  window.addEventListener("pvb:shared", function () {
    setTimeout(function () {
      fetch(shopRoot + "apps/board/api/my-boards?extended=1&limit=50", { headers: { Accept: "application/json" } })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (d.ok && d.data && Array.isArray(d.data.boards)) { boards = d.data.boards; failed = false; render(); }
        })
        .catch(function () { /* keep the list */ });
    }, 3500);
  });

  render();
})();
