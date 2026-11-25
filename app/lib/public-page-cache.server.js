/**
 * Short in-memory cache of public list page data, keyed by share token.
 * Cleared for a token on any write to the owner's wishlist and when its
 * mirror is removed (private, rotate, delete). Per server instance.
 *
 * @module public-page-cache.server
 */

export const PUBLIC_PAGE_TTL_MS = 60 * 1000;
const CACHE_MAX = 500;

// handle -> { data, expires }
const entries = new Map();
// handle -> drop count, so a load that started before a write is not stored
const generations = new Map();

/**
 * Cached data for `handle`, or the result of `load()` (cached when not null).
 * @param {string} handle - Share token
 * @param {() => Promise<any>} load - Builds the page data
 * @returns {Promise<{data: any, hit: boolean}>}
 */
export async function cachedPublicPage(handle, load) {
  const entry = entries.get(handle);
  if (entry && entry.expires > Date.now()) return { data: entry.data, hit: true };
  entries.delete(handle);

  const gen = generations.get(handle) || 0;
  const data = await load();
  // Not found is not cached, so a list made public shows at once
  if (data && (generations.get(handle) || 0) === gen) {
    if (entries.size >= CACHE_MAX) entries.clear();
    entries.set(handle, { data, expires: Date.now() + PUBLIC_PAGE_TTL_MS });
  }
  return { data, hit: false };
}

/**
 * Drop cached data for these share tokens.
 * @param {Array<string|null|undefined>} handles
 */
export function dropPublicPages(handles) {
  for (const h of handles) {
    if (!h) continue;
    entries.delete(h);
    if (generations.size >= CACHE_MAX * 4) generations.clear();
    generations.set(h, (generations.get(h) || 0) + 1);
  }
}

/**
 * Drop cached data for every public list in a wishlist.
 * @param {Object} wishlist - Wishlist just written
 */
export function dropWishlistPages(wishlist) {
  dropPublicPages((wishlist?.lists || []).map((l) => l.shareHandle));
}
