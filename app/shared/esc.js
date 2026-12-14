// HTML-escape text for markup built in the page bundles (vote, results, wishlist, My Boards).
export const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
