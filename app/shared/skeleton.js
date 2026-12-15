// Skeleton markup shared by the wishlist and My Second Opinions pages (server shells and client views).
// Real class names are reused so the real content lands in the same boxes (no layout shift).
const bar = (w, h, extra = "") => `<span class="sk-b" style="width:${w};height:${h};${extra}"></span>`;
const pill = (w) => bar(w, "44px", "border-radius:999px;flex:none");

// A wishlist piece card. `attrs` and `foot` are empty for a pure skeleton.
export const wlCard = (attrs, smart, foot) =>
  '<div class="pvb-wl-item is-loading"' + attrs + '><div class="pvb-wl-img"></div><div class="wl-row"><p class="pvb-wl-ptitle">&nbsp;</p><p class="pvb-wl-price">&nbsp;</p></div>' +
  (smart ? '<p class="wl-smart">Saved for you</p>' : "") + '<p class="pvb-wl-var">&nbsp;</p>' +
  '<div class="wl-buy"><div class="wl-qty"><button aria-label="Fewer" data-q="-1"' + (attrs ? "" : " disabled tabindex=\"-1\"") + '>&minus;</button><span aria-live="polite">1</span>' +
  '<button aria-label="More" data-q="1"' + (attrs ? "" : " disabled tabindex=\"-1\"") + '>+</button></div><button class="pvb-wl-btn wl-add" disabled>Add to Cart</button></div>' +
  '<div class="wl-foot">' + foot + "</div></div>";

const wlHead = (title) =>
  '<p class="wl-eye">Saved Collections</p><div class="pvb-wl-head"><h1 class="pvb-wl-title">' + title + '</h1><div class="wl-acts">' + pill("150px") + pill("120px") + "</div></div>";

// First paint of the wishlist page: the list view (one list) or the home (several lists)
export const wlShell = (home) =>
  '<div class="wl-skw" role="status" aria-busy="true" aria-label="Your wishlist">' + wlHead("Your Wishlist") +
  (home
    ? '<div class="wl-lg">' + [0, 1, 2, 3].map(() => '<div class="wl-lc"><span class="wl-co">' + '<span class="wl-cc"><span class="sk-b" style="width:100%;height:100%"></span></span>'.repeat(4) + "</span>" + bar("60%", "16px", "margin-top:10px") + bar("30%", "12px", "margin-top:10px") + "</div>").join("") + "</div>"
    : '<div class="pvb-wl-grid">' + [0, 1, 2, 3].map(() => wlCard("", false, "<span></span>")).join("") + "</div>") +
  "</div>";

// Piece detail view while its chunk and product load
export const wlViewShell = () =>
  '<div class="wl-skw" role="status" aria-busy="true" aria-label="Loading piece"><div class="wl-bar">' + bar("180px", "20px") + '</div><div class="wl-skv"><div><span class="sk-b sk-img"></span></div><div>' +
  bar("70%", "34px") + bar("30%", "18px") + bar("100%", "46px", "border-radius:999px") + bar("100%", "46px", "border-radius:999px") + "</div></div></div>";

// My Second Opinions first paint
export const mbShell = () =>
  '<div role="status" aria-busy="true" aria-label="Your Second Opinions"><p class="mb-eye">Shared Wishlists</p><div class="mb-head"><div><h1 class="mb-title">My Second Opinions</h1></div></div><div class="mb-grid">' +
  [0, 1, 2, 3].map(() => '<article class="mb-card"><div class="mb-top">' + bar("55%", "22px") + bar("70px", "22px", "border-radius:999px") + "</div>" + bar("40%", "13px") + bar("100%", "44px", "border-radius:12px") + '<div class="mb-acts">' + pill("130px") + pill("120px") + "</div></article>").join("") +
  "</div></div>";
