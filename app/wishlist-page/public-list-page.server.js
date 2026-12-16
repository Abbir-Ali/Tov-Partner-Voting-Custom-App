/**
 * Public list page (/apps/board/list/<handle>), rendered inside the theme layout.
 * Server-rendered cards; a small inline script handles Add to Cart.
 * Shows only the owner's first name, the list name and its products.
 */

import { WISHLIST_CSS } from "./dist/wishlist-assets.server.js";

// Extra rules on top of the wishlist page CSS
const PAGE_CSS = ".pvb-pl-a{margin-top:auto;display:flex;flex-direction:column;gap:6px}" +
  ".pvb-pl-a .pvb-wl-btn{margin-top:0}.pvb-pl .pvb-wl-img a{display:block;height:100%}";

// Add to Cart only; everything else is plain links
export const PUBLIC_LIST_JS = `(function () {
  var root = document.querySelector(".pvb-pl");
  if (!root) return;
  var shopRoot = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || "/";
  // Pieces with the exclude tag are hidden here too (same handle list the theme loads)
  var pv = window.__pvb;
  Promise.resolve(pv && pv.exReady).then(function () {
    if (pv && pv.isExcluded) [].slice.call(root.querySelectorAll("[data-h]")).forEach(function (c) { if (pv.isExcluded(c.getAttribute("data-h"))) c.remove(); });
    paginate();
  });
  // 24 at a time: Showing X of N
  function paginate() {
  var cards = [].slice.call(root.querySelectorAll(".pvb-wl-item"));
  if (cards.length > 24) {
    var shown = 24;
    var box = document.createElement("div");
    box.className = "wl-more";
    box.innerHTML = '<p class="pvb-wl-muted" role="status"></p><button class="pvb-wl-btn pvb-wl-ghost" type="button">Load More</button>';
    root.querySelector(".pvb-wl-grid").after(box);
    var draw = function () {
      cards.forEach(function (c, i) { c.hidden = i >= shown; });
      box.hidden = shown >= cards.length;
      box.firstChild.textContent = "Showing " + Math.min(shown, cards.length) + " of " + cards.length;
    };
    box.lastChild.addEventListener("click", function () { shown += 24; draw(); });
    draw();
  }
  }
  document.title = root.getAttribute("data-title") + " | " + (root.getAttribute("data-shop") || "");
  root.addEventListener("click", function (e) {
    var b = e.target.closest("[data-add]");
    if (!b || b.disabled) return;
    b.disabled = true;
    fetch(shopRoot + "cart/add.js", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ items: [{ id: Number(b.getAttribute("data-add")), quantity: 1 }] })
    }).then(function (r) { return r.ok; }, function () { return false; }).then(function (ok) {
      if (ok && window.__pvb) window.__pvb.cartChanged();
      b.textContent = ok ? "Added" : "Try Again";
      b.disabled = ok;
    });
  });
})();`;

// HTML-escape and neutralise Liquid braces
function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/\{/g, "&#123;")
    .replace(/\}/g, "&#125;");
}

function money(amount, currencyCode) {
  const num = parseFloat(amount);
  if (Number.isNaN(num)) return "";
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: currencyCode || "USD" }).format(num);
  } catch {
    return num.toFixed(2);
  }
}

function numericId(gid) {
  const match = String(gid || "").match(/(\d+)$/);
  return match ? match[1] : "";
}

function pieces(n) {
  return n + (n === 1 ? " piece" : " pieces");
}

function sized(src) {
  return src + (src.includes("?") ? "&" : "?") + "width=500";
}

// Store-relative root for Markets; "/" stays "/", "/fr" becomes "/fr/"
const ROOT_ASSIGN = "{%- assign pvb_r = routes.root_url | append: '/' | replace: '//', '/' -%}";

function card(v) {
  if (!v) {
    return '<div class="pvb-wl-item"><div class="pvb-wl-img"></div>' +
      '<p class="pvb-wl-ptitle">This piece is no longer available</p></div>';
  }
  const vid = numericId(v.variantId);
  const url = `{{ pvb_r }}products/${esc(v.handle)}?variant=${vid}`;
  const variant = v.variantTitle && v.variantTitle !== "Default Title" ? v.variantTitle : "";
  const img = v.imageUrl
    ? `<a href="${url}"><img src="${esc(sized(v.imageUrl))}" alt="${esc(v.imageAlt || v.productTitle)}" loading="lazy"></a>`
    : "";
  const buy = v.availableForSale
    ? `<button class="pvb-wl-btn" data-add="${vid}">Add to Cart</button>`
    : `<button class="pvb-wl-btn" disabled>Out of Stock</button>`;
  return `<div class="pvb-wl-item" data-h="${esc(v.handle)}"><div class="pvb-wl-img">${img}</div>` +
    `<p class="pvb-wl-ptitle"><a href="${url}">${esc(v.productTitle)}</a></p>` +
    `<p class="pvb-wl-var">${esc(variant)}</p>` +
    `<p class="pvb-wl-price">${esc(money(v.price, v.currencyCode))}</p>` +
    `<div class="pvb-pl-a"><a class="pvb-wl-btn pvb-wl-ghost" href="${url}">View Product</a>${buy}</div></div>`;
}

function cta() {
  return '<div class="pvb-wl-login"><span>Save the pieces you love in one place.</span>' +
    '<a class="pvb-wl-btn" href="{{ pvb_r }}apps/board/wishlist">Start Your Own Wishlist</a></div>';
}

/**
 * @param {{ list: {ownerFirstName: string, name: string}, variants: Array<Object|null> }} args
 *   variants: in list order (from fetchVariants); null = no longer available
 * @returns {string} Liquid body
 */
export function buildPublicListPage({ list, variants }) {
  const title = list.ownerFirstName ? `${list.ownerFirstName}'s ${list.name}` : list.name;
  const body = variants.length
    ? `<div class="pvb-wl-grid">${variants.map(card).join("")}</div>`
    : '<div class="pvb-wl-empty"><p>This list is empty right now.</p></div>';

  return `<meta name="robots" content="noindex,nofollow">
<meta name="referrer" content="no-referrer">
${ROOT_ASSIGN}
{% raw %}<style>${WISHLIST_CSS}${PAGE_CSS}</style>{% endraw %}
<div class="pvb-wl pvb-pl" data-title="${esc(title)}" data-shop="{{ shop.name | escape }}">
<div class="pvb-wl-head"><h1 class="pvb-wl-title">${esc(title)}</h1></div>
<p class="pvb-wl-muted">${pieces(variants.length)}</p>
${body}
${cta()}
</div>
{% raw %}<script>${PUBLIC_LIST_JS}</script>{% endraw %}`;
}

/**
 * Friendly not-found page for unknown, private or rotated links.
 * Plain HTML, not Liquid: Shopify serves Liquid proxy responses as 200,
 * so only a plain response keeps the real 404 status.
 * @returns {string} Full HTML document
 */
export function buildPublicListNotFound(browse) {
  const href = esc(/^(\/(?!\/)|https:\/\/)/.test(browse || "") ? browse : "/collections/all");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta name="referrer" content="no-referrer">
<title>This list isn't available</title>
<style>body{margin:0;background:#FEFBF6}${WISHLIST_CSS}</style>
</head>
<body>
<div class="pvb-wl">
<div class="pvb-wl-empty"><h1 class="pvb-wl-title">This list isn't available</h1>
<p>The link may have changed, or the list is now private. Ask the person who shared it for a new link.</p>
<a class="pvb-wl-btn" href="${href}">Browse Pieces</a></div>
<div class="pvb-wl-login"><span>Save the pieces you love in one place.</span>
<a class="pvb-wl-btn" href="/apps/board/wishlist">Start Your Own Wishlist</a></div>
</div>
</body>
</html>`;
}
