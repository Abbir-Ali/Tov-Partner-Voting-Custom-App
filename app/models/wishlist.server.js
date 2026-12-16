/**
 * Wishlist model for logged-in customers.
 *
 * Storage: customer metafield $app.wishlist (JSON).
 * Uses metafieldsSet with compareDigest for optimistic concurrency.
 * Keyed lock per customer prevents local races.
 *
 * @module wishlist.server
 */

import crypto from "node:crypto";
import { fetchVariants } from "../services/products.server.js";
import { acquireLock } from "../lib/keyed-lock.server.js";
import { recordCall } from "../lib/timing.server.js";
import { log } from "../utils/log.server.js";
import { HANDLE_PATTERN, REAL_ID_PATTERN, SAVED_FOR_YOU_ID, SAVED_FOR_YOU_NAME } from "../lib/validation.shared.js";
import { scheduleMirrors, removeMirror } from "./list-mirror.server.js";
import { dropWishlistPages } from "../lib/public-page-cache.server.js";

const MAX_RETRIES = 3;
const DEFAULT_MAX_ITEMS = 200;
const DEFAULT_MAX_LISTS = 10;

/**
 * Smart Save pieces live only in the system list "Saved for You". Moves any
 * `smart` item found in another list into it (idempotent) and drops the system
 * list when it is empty. Returns true when something moved (caller may persist).
 */
function normalizeSaved(wl) {
  if (!wl || !Array.isArray(wl.lists)) return false;
  let sfy = wl.lists.find((l) => l.id === SAVED_FOR_YOU_ID);
  let moved = false;
  for (const l of wl.lists) {
    if (l.id === SAVED_FOR_YOU_ID) continue;
    const keep = [];
    for (const i of l.items || []) {
      if (i.saveType !== "smart") { keep.push(i); continue; }
      moved = true;
      if (!sfy) {
        const now = new Date().toISOString();
        sfy = { id: SAVED_FOR_YOU_ID, name: SAVED_FOR_YOU_NAME, system: true, visibility: "private", createdAt: now, updatedAt: now, items: [] };
        wl.lists.push(sfy);
      }
      if (!sfy.items.some((x) => x.variantId === i.variantId)) sfy.items.push(i);
    }
    l.items = keep;
  }
  if (sfy && !sfy.items.length) wl.lists = wl.lists.filter((l) => l.id !== SAVED_FOR_YOU_ID);
  return moved;
}

// Find the system list, creating it when missing
function savedList(wl) {
  let sfy = wl.lists.find((l) => l.id === SAVED_FOR_YOU_ID);
  if (!sfy) {
    const now = new Date().toISOString();
    sfy = { id: SAVED_FOR_YOU_ID, name: SAVED_FOR_YOU_NAME, system: true, visibility: "private", createdAt: now, updatedAt: now, items: [] };
    wl.lists.push(sfy);
  }
  return sfy;
}

// Pieces held by each wishlist object when it was read (after normalizing), for the write guard
const readTotals = new WeakMap();
const totalItems = (wl) => wl.lists.reduce((n, l) => n + l.items.length, 0);
// Pieces that count toward the limit: excluded products are hidden, so they do not count
const visibleItems = (wl, exclude) => (exclude
  ? wl.lists.reduce((n, l) => n + l.items.filter((i) => !exclude.has(i.productId)).length, 0)
  : totalItems(wl));

// A copy of the wishlist without excluded pieces, for reads that show or count them.
// Never written back: the stored list keeps them, so removing the tag brings them back.
export function hideExcluded(wl, exclude) {
  if (!exclude || !wl?.lists) return wl;
  return { ...wl, lists: wl.lists.map((l) => ({ ...l, items: l.items.filter((i) => !exclude.has(i.productId)) })) };
}

// Digest races are retryable (409); any other write error is a hard failure (503)
function failCode(lastError) {
  if (lastError === "WRITE_GUARD") return "WRITE_GUARD";
  return lastError === "DIGEST_MISMATCH" ? "CONFLICT_RETRY" : "UPSTREAM";
}

// Name validation: 1-40 chars, no control characters
const NAME_MIN = 1;
const NAME_MAX = 40;
// Match any control char (C0 0x00-0x1F, C1 0x7F-0x9F)
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_RE = /[\x00-\x1F\x7F-\x9F]/;

/**
 * Generate a new list ID: l_ + 8 lowercase alphanumeric chars.
 */
function newListId() {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let result = "";
  while (result.length < 8) {
    const byte = crypto.randomBytes(1)[0];
    if (byte < 252) {
      result += chars[byte % 36];
    }
  }
  return "l_" + result;
}

/**
 * Generate a new listRef: 16-char base64url.
 */
function newListRef() {
  return crypto.randomBytes(12).toString("base64url");
}

/**
 * Validate and normalize a list name.
 * @returns {{ ok: true, name: string } | { ok: false, reason: string }}
 */
function validateName(raw) {
  if (typeof raw !== "string") {
    return { ok: false, reason: "name must be a string" };
  }
  const name = raw.trim();
  if (name.length < NAME_MIN) {
    return { ok: false, reason: "name too short" };
  }
  if (name.length > NAME_MAX) {
    return { ok: false, reason: "name too long (max 40)" };
  }
  if (CONTROL_CHAR_RE.test(name)) {
    return { ok: false, reason: "name contains invalid characters" };
  }
  return { ok: true, name };
}

// Default list shape
const DEFAULT_WISHLIST = {
  v: 1,
  lists: [
    {
      id: "default",
      name: "My Wishlist",
      visibility: "private",
      listRef: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      items: [],
    },
  ],
};

/**
 * Get customer wishlist metafield.
 * @param {Object} admin - Admin client
 * @param {string} customerId - Customer GID
 * @returns {Promise<{data: Object|null, compareDigest: string|null}>}
 */
async function getWishlistWithDigest(admin, customerId) {
  const query = `
    query GetCustomerWishlist($id: ID!) {
      customer(id: $id) {
        id
        metafield(namespace: "$app", key: "wishlist") {
          value
          compareDigest
        }
      }
    }
  `;

  const start = performance.now();
  const res = await admin.graphql(query, { variables: { id: customerId } });
  const json = await res.json();
  const elapsed = Math.round(performance.now() - start);

  recordCall("wishlist:read", elapsed);

  if (json.errors?.length) {
    const errMsg = json.errors.map((e) => e.message).join("; ");
    throw new Error(`GraphQL error: ${errMsg}`);
  }

  const mf = json.data?.customer?.metafield;
  if (!mf?.value) {
    return { data: null, compareDigest: null };
  }

  try {
    const data = JSON.parse(mf.value);
    const valid = isValidWishlistShape(data);
    const migrated = valid && normalizeSaved(data);
    if (valid) readTotals.set(data, totalItems(data));
    return { data, compareDigest: mf.compareDigest, migrated };
  } catch {
    return { data: null, compareDigest: null };
  }
}

/**
 * Write customer wishlist metafield with optimistic concurrency.
 * @param {Object} admin - Admin client
 * @param {string} customerId - Customer GID
 * @param {Object} wishlist - Wishlist data
 * @param {string|null} compareDigest - Expected digest (null for create)
 * @param {{ noMirror?: boolean, maxDrop?: number }} [opts] - noMirror: caller handles public list mirrors; maxDrop: net pieces this write may drop (default 1)
 * @returns {Promise<{ok: boolean, data?: Object, error?: string}>}
 */
async function setWishlistWithDigest(admin, customerId, wishlist, compareDigest, opts = {}) {
  // An empty Saved for You list is never stored
  wishlist.lists = wishlist.lists.filter((l) => l.id !== SAVED_FOR_YOU_ID || l.items.length);

  // Write guard: refuse a write that removes more pieces than the request asked for
  const before = readTotals.get(wishlist);
  if (before !== undefined) {
    const drop = before - totalItems(wishlist);
    const allowed = opts.maxDrop ?? 1;
    if (drop > allowed) {
      log.error("wishlist.write_guard", { customerId: customerId.slice(-8), before, after: before - drop, allowed });
      return { ok: false, error: "WRITE_GUARD" };
    }
  }
  const mutation = `
    mutation SetCustomerWishlist($metafields: [MetafieldsSetInput!]!) {
      metafieldsSet(metafields: $metafields) {
        metafields {
          id
          value
          compareDigest
        }
        userErrors {
          field
          message
          code
        }
      }
    }
  `;

  const input = {
    ownerId: customerId,
    namespace: "$app",
    key: "wishlist",
    type: "json",
    value: JSON.stringify(wishlist),
    compareDigest: compareDigest, // null for create, triggers STALE_OBJECT on parallel create
  };

  const start = performance.now();
  const res = await admin.graphql(mutation, {
    variables: { metafields: [input] },
  });
  const json = await res.json();
  const elapsed = Math.round(performance.now() - start);

  recordCall("wishlist:write", elapsed);

  if (json.errors?.length) {
    const errMsg = json.errors.map((e) => e.message).join("; ");
    throw new Error(`GraphQL error: ${errMsg}`);
  }

  const userErrors = json.data?.metafieldsSet?.userErrors || [];
  if (userErrors.length > 0) {
    // STALE_OBJECT = compareDigest mismatch (per shopify.dev MetafieldsSetUserErrorCode)
    const staleError = userErrors.find((e) => e.code === "STALE_OBJECT");
    if (staleError) {
      return { ok: false, error: "DIGEST_MISMATCH" };
    }
    log.error("wishlist.user_error", { code: userErrors[0]?.code || "unknown" });
    return { ok: false, error: "UPSTREAM" };
  }

  // Public lists: drop cached pages now, update their mirrors after the response
  dropWishlistPages(wishlist);
  if (!opts.noMirror) scheduleMirrors(admin, wishlist);

  const mf = json.data?.metafieldsSet?.metafields?.[0];
  return {
    ok: true,
    data: mf?.value ? JSON.parse(mf.value) : wishlist,
    compareDigest: mf?.compareDigest,
  };
}

/**
 * Check if wishlist data has valid v=1 shape.
 * @param {Object} data - Parsed metafield value
 * @returns {boolean}
 */
function isValidWishlistShape(data) {
  return (
    data &&
    typeof data === "object" &&
    data.v === 1 &&
    Array.isArray(data.lists) &&
    data.lists.length > 0 &&
    data.lists[0].id &&
    Array.isArray(data.lists[0].items)
  );
}

/**
 * Ensure the default list has a listRef (for future sharing).
 * Returns true if a listRef was added (caller should write).
 */
function ensureDefaultListRef(wishlist) {
  const defList = wishlist.lists.find((l) => l.id === "default");
  if (defList && !defList.listRef) {
    defList.listRef = newListRef();
    return true;
  }
  return false;
}

/**
 * Build a default wishlist shape.
 */
function buildDefaultWishlist() {
  return {
    ...DEFAULT_WISHLIST,
    lists: [
      {
        ...DEFAULT_WISHLIST.lists[0],
        items: [], // a fresh array per customer
        listRef: newListRef(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ],
  };
}

/**
 * Fill empty handles from the variant (Admin API). Mutates the given wishlist
 * so the reader sees them now, then saves them in the background.
 * Variants that no longer resolve are left empty (callers show a fallback card).
 */
const UNRESOLVED_MS = 5 * 60 * 1000;
const unresolved = new Map(); // variantId -> retry-after time (deleted variants)

export async function resolveHandles(admin, items) {
  const now = Date.now();
  const need = items.filter((i) => i && !i.handle && i.variantId && !((unresolved.get(String(i.variantId)) || 0) > now));
  if (!need.length) return false;
  const gids = [...new Set(need.map((i) => `gid://shopify/ProductVariant/${String(i.variantId).match(/(\d+)$/)?.[1]}`))];
  let found;
  try { found = await fetchVariants(admin, gids); } catch { return false; }
  let changed = false;
  for (const i of need) {
    const h = found.get(`gid://shopify/ProductVariant/${String(i.variantId).match(/(\d+)$/)?.[1]}`)?.handle;
    if (h) { i.handle = h; changed = true; }
    else if (found.size || gids.length) unresolved.set(String(i.variantId), now + UNRESOLVED_MS);
  }
  if (unresolved.size > 500) unresolved.clear();
  return changed;
}

async function fillMissingHandles(admin, customerId, wishlist) {
  const all = wishlist.lists.flatMap((l) => l.items || []);
  if (!(await resolveHandles(admin, all))) return;
  editWishlist(admin, customerId, (wl) => {
    const byVid = new Map(all.filter((i) => i.handle).map((i) => [String(i.variantId), i.handle]));
    let write = false;
    for (const l of wl.lists) for (const i of l.items || []) {
      if (!i.handle && byVid.has(String(i.variantId))) { i.handle = byVid.get(String(i.variantId)); write = true; }
    }
    return { write, result: { ok: true } };
  }).catch(() => { log.warn("wishlist.handle_fill_failed", { code: "SAVE" }); });
}

/**
 * Get customer wishlist. Returns default shape if missing or malformed (no write).
 * @param {Object} admin - Admin client
 * @param {string} customerId - Customer GID
 * @returns {Promise<Object>} - Wishlist data
 */
export async function getWishlist(admin, customerId, exclude = null) {
  const { data, migrated } = await getWishlistWithDigest(admin, customerId);

  // Return existing data only if it has valid v=1 shape
  if (isValidWishlistShape(data)) {
    // Old Smart Save pieces moved into Saved for You: save that once, in the background
    if (migrated) editWishlist(admin, customerId, () => ({ write: true, result: { ok: true } })).catch(() => {});
    await fillMissingHandles(admin, customerId, data);
    return hideExcluded(data, exclude);
  }

  // Return default shape without creating (first add creates it)
  return buildDefaultWishlist();
}

/**
 * Validate item input for wishlist operations.
 * @param {Object} item - { variantId, productId, handle }
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
function validateItem(item) {
  if (!item) return { ok: false, reason: "item required" };
  
  const vid = String(item.variantId || "");
  const pid = String(item.productId || "");
  const handle = String(item.handle || "");
  
  // variantId and productId must be numeric and at least 10 digits
  if (!REAL_ID_PATTERN.test(vid)) {
    return { ok: false, reason: "variantId must be numeric (10+ digits)" };
  }
  if (!REAL_ID_PATTERN.test(pid)) {
    return { ok: false, reason: "productId must be numeric (10+ digits)" };
  }
  
  // handle uses the same shared pattern as the routes
  if (handle && !HANDLE_PATTERN.test(handle)) {
    return { ok: false, reason: "handle must be valid Shopify handle" };
  }
  
  return { ok: true };
}

/**
 * Add an item to a list. Idempotent: returns added: false if already present.
 * @param {Object} admin - Admin client
 * @param {string} customerId - Customer GID
 * @param {Object} item - { variantId, productId, handle, saveType }
 * @param {string} listId - List ID (default: "default")
 * @param {number} maxItems - Max items limit
 * @returns {Promise<{ok: boolean, data?: Object, error?: string}>}
 */
export async function addItem(admin, customerId, item, listId = "default", maxItems = DEFAULT_MAX_ITEMS, exclude = null) {
  // Validate item
  const validation = validateItem(item);
  if (!validation.ok) {
    return { ok: false, error: "INVALID_ITEM", details: validation.reason };
  }
  
  const release = await acquireLock(`wishlist:${customerId}`);

  try {
    let lastError;

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      const { data: wishlist, compareDigest } = await getWishlistWithDigest(admin, customerId);

      // Initialize if missing or malformed
      const wl = isValidWishlistShape(wishlist) ? wishlist : buildDefaultWishlist();

      // Find the list
      const list = wl.lists.find((l) => l.id === listId);
      if (!list) {
        return { ok: false, error: "LIST_NOT_FOUND" };
      }

      const vid = String(item.variantId);
      const smart = item.saveType === "smart";

      // Smart Save: always into Saved for You. A piece may sit there and in a list at once.
      let target = list;
      if (smart) {
        target = savedList(wl);
      }

      // A hand save takes the piece out of Saved for You (it moves to the chosen list)
      const sfy = smart ? null : wl.lists.find((l) => l.id === SAVED_FOR_YOU_ID);
      const sfyIdx = sfy ? sfy.items.findIndex((i) => i.variantId === vid) : -1;

      // Check if already present (idempotent)
      const existing = target.items.find((i) => i.variantId === vid);
      if (existing && sfyIdx === -1) {
        return {
          ok: true,
          data: { count: target.items.length, listId: target.id, added: false },
        };
      }

      if (!existing) {
        // Check limit (total items across all lists; a move does not add a piece)
        if (visibleItems(wl, exclude) >= maxItems && sfyIdx === -1) {
          return { ok: false, error: "LIST_FULL" };
        }

        // Ensure default listRef if needed (on first write)
        ensureDefaultListRef(wl);

        // Add the item
        target.items.push({
          variantId: vid,
          productId: String(item.productId),
          handle: String(item.handle || ""),
          addedAt: new Date().toISOString(),
          saveType: smart ? "smart" : "manual",
          // A move keeps the Select Variant state of the same piece
          ...(!smart && wl.lists.some((l) => l.items.some((i) => i.variantId === vid && i.u)) ? { u: 1 } : {}),
        });
      }
      if (sfyIdx !== -1) sfy.items.splice(sfyIdx, 1);
      target.updatedAt = new Date().toISOString();

      // Write with optimistic concurrency
      const result = await setWishlistWithDigest(admin, customerId, wl, compareDigest);

      if (result.ok) {
        log.info(sfyIdx !== -1 ? "wishlist.smart_moved" : "wishlist.item_added", { customerId: customerId.slice(-8), listId: target.id });
        return {
          ok: true,
          data: { count: target.items.length, listId: target.id, added: !existing, ...(sfyIdx !== -1 ? { moved: true } : {}) },
        };
      }

      if (result.error === "DIGEST_MISMATCH") {
        lastError = "DIGEST_MISMATCH";
        log.warn("wishlist.digest_mismatch", { attempt: attempt + 1 });
        continue;
      }

      lastError = result.error;
      break;
    }

    log.error("wishlist.add_failed", { error: lastError });
    return { ok: false, error: failCode(lastError) };
  } finally {
    release();
  }
}

/**
 * Change the saved variant of an item in one list (Select Variant).
 * The new variant must belong to the same product (caller looks it up).
 * Same variant is a no-op. If the list already has the new variant,
 * the old entry is dropped (no duplicates).
 * @param {Object} admin - Admin client
 * @param {string} customerId - Customer GID
 * @param {string} listId - List ID
 * @param {string} variantId - Saved variant ID
 * @param {string} newVariantId - Chosen variant ID
 * @param {string} newProductId - Product of the chosen variant (numeric)
 * @returns {Promise<{ok: boolean, data?: Object, error?: string}>}
 */
export async function changeVariant(admin, customerId, listId, variantId, newVariantId, newProductId) {
  const vid = String(variantId);
  const nvid = String(newVariantId);
  if (!REAL_ID_PATTERN.test(nvid)) return { ok: false, error: "INVALID_ITEM" };
  if (vid === nvid) return { ok: true, data: { changed: false, listId } };

  const release = await acquireLock(`wishlist:${customerId}`);

  try {
    let lastError;

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      const { data: wishlist, compareDigest } = await getWishlistWithDigest(admin, customerId);
      if (!isValidWishlistShape(wishlist)) return { ok: false, error: "LIST_NOT_FOUND" };

      const list = wishlist.lists.find((l) => l.id === listId);
      if (!list) return { ok: false, error: "LIST_NOT_FOUND" };

      const item = list.items.find((it) => it.variantId === vid);
      if (!item) return { ok: false, error: "ITEM_NOT_FOUND" };
      if (String(item.productId) !== String(newProductId)) return { ok: false, error: "VARIANT_MISMATCH" };

      const duplicate = list.items.some((it) => it.variantId === nvid);
      list.items = duplicate
        ? list.items.filter((it) => it.variantId !== vid)
        : list.items.map((it) => (it.variantId === vid ? { ...it, variantId: nvid, u: undefined } : it));
      list.updatedAt = new Date().toISOString();

      const result = await setWishlistWithDigest(admin, customerId, wishlist, compareDigest);

      if (result.ok) {
        log.info("wishlist.variant_changed", { listId, merged: duplicate });
        return { ok: true, data: { changed: true, merged: duplicate, listId, productId: String(item.productId) } };
      }

      if (result.error === "DIGEST_MISMATCH") {
        lastError = "DIGEST_MISMATCH";
        log.warn("wishlist.digest_mismatch", { attempt: attempt + 1 });
        continue;
      }

      lastError = result.error;
      break;
    }

    log.error("wishlist.change_variant_failed", { error: lastError });
    return { ok: false, error: failCode(lastError) };
  } finally {
    release();
  }
}

/**
 * Remove an item from a list. Idempotent: returns removed: false if not present.
 * @param {Object} admin - Admin client
 * @param {string} customerId - Customer GID
 * @param {string} variantId - Variant ID to remove
 * @param {string} listId - List ID (default: "default")
 * @returns {Promise<{ok: boolean, data?: Object, error?: string}>}
 */
export async function removeItem(admin, customerId, variantId, listId = "default") {
  const release = await acquireLock(`wishlist:${customerId}`);

  try {
    let lastError;

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      const { data: wishlist, compareDigest } = await getWishlistWithDigest(admin, customerId);

      if (!wishlist) {
        return {
          ok: true,
          data: { count: 0, listId, removed: false },
        };
      }

      // Find the list
      const list = wishlist.lists.find((l) => l.id === listId);
      if (!list) {
        // Saved for You vanishes when empty: removing from it is then a no-op
        if (listId === SAVED_FOR_YOU_ID) return { ok: true, data: { count: 0, listId, removed: false } };
        return { ok: false, error: "LIST_NOT_FOUND" };
      }

      // Find the item (idempotent)
      const idx = list.items.findIndex((i) => i.variantId === String(variantId));
      if (idx === -1) {
        return {
          ok: true,
          data: { count: list.items.length, listId, removed: false },
        };
      }

      // Remove the item
      list.items.splice(idx, 1);
      list.updatedAt = new Date().toISOString();

      // Write with optimistic concurrency
      const result = await setWishlistWithDigest(admin, customerId, wishlist, compareDigest);

      if (result.ok) {
        log.info("wishlist.item_removed", { customerId: customerId.slice(-8), listId });
        return {
          ok: true,
          data: { count: list.items.length, listId, removed: true },
        };
      }

      if (result.error === "DIGEST_MISMATCH") {
        lastError = "DIGEST_MISMATCH";
        log.warn("wishlist.digest_mismatch", { attempt: attempt + 1 });
        continue;
      }

      lastError = result.error;
      break;
    }

    log.error("wishlist.remove_failed", { error: lastError });
    return { ok: false, error: failCode(lastError) };
  } finally {
    release();
  }
}

/**
 * Merge guest items into the default list.
 * @param {Object} admin - Admin client
 * @param {string} customerId - Customer GID
 * @param {Array} items - Guest items to merge
 * @param {number} maxItems - Max items limit
 * @returns {Promise<{ok: boolean, data?: Object, error?: string}>}
 */
export async function mergeItems(admin, customerId, items, maxItems = DEFAULT_MAX_ITEMS, exclude = null) {
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, error: "INVALID_ITEMS" };
  }

  // Validate all items and filter out invalid ones (but warn)
  const validItems = [];
  for (const item of items) {
    const validation = validateItem(item);
    if (validation.ok) {
      validItems.push(item);
    }
    // Invalid items are silently skipped (they came from guest storage)
  }

  if (validItems.length === 0) {
    return { ok: false, error: "INVALID_ITEMS" };
  }

  const release = await acquireLock(`wishlist:${customerId}`);

  try {
    let lastError;

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      const { data: wishlist, compareDigest } = await getWishlistWithDigest(admin, customerId);

      // Initialize if missing or malformed
      const wl = isValidWishlistShape(wishlist) ? wishlist : buildDefaultWishlist();

      const list = wl.lists.find((l) => l.id === "default");
      if (!list) {
        return { ok: false, error: "LIST_NOT_FOUND" };
      }

      // Ensure default listRef if needed
      ensureDefaultListRef(wl);

      // Track existing variant IDs
      const existingIds = new Set(list.items.map((i) => i.variantId));
      // Variants already in other lists; a merged item outside this set is a first add
      const otherIds = new Set(
        wl.lists.filter((l) => l.id !== "default").flatMap((l) => l.items.map((i) => i.variantId)),
      );
      let merged = 0;
      let stripped = 0; // pieces taken out of Saved for You by hand saves
      let duplicates = 0;
      const mergedItems = [];

      // Sort guest items by addedAt (oldest first to preserve order)
      const sortedItems = [...validItems].sort((a, b) => {
        const aTime = typeof a.addedAt === "number" ? a.addedAt : new Date(a.addedAt).getTime();
        const bTime = typeof b.addedAt === "number" ? b.addedAt : new Date(b.addedAt).getTime();
        return aTime - bTime;
      });

      for (const item of sortedItems) {
        const vid = String(item.variantId);

        const smartItem = item.saveType === "smart";
        if (!smartItem) {
          // A hand save of a piece already in My Wishlist still takes it out of Saved for You
          const sf0 = wl.lists.find((l) => l.id === SAVED_FOR_YOU_ID);
          if (sf0 && existingIds.has(vid)) {
            const n0 = sf0.items.length;
            sf0.items = sf0.items.filter((i) => i.variantId !== vid);
            stripped += n0 - sf0.items.length;
          }
        }
        // Smart pieces go to Saved for You (a copy in a list does not block it)
        const inSfy = (wl.lists.find((l) => l.id === SAVED_FOR_YOU_ID)?.items || []).some((x) => x.variantId === vid);
        if (smartItem ? inSfy : existingIds.has(vid)) {
          duplicates++;
          continue;
        }

        // Check total limit
        if (visibleItems(wl, exclude) >= maxItems) {
          break;
        }

        // Convert guest timestamp to ISO
        const addedAt =
          typeof item.addedAt === "number"
            ? new Date(item.addedAt).toISOString()
            : item.addedAt || new Date().toISOString();

        const newItem = {
          variantId: vid,
          productId: String(item.productId || ""),
          handle: String(item.handle || ""),
          addedAt,
          saveType: item.saveType || "manual",
        };

        if (smartItem) savedList(wl).items.push({ ...newItem, saveType: "smart" });
        else {
          list.items.push(newItem);
          // A hand save in the guest board takes the piece out of Saved for You
          const sf = wl.lists.find((l) => l.id === SAVED_FOR_YOU_ID);
          if (sf) {
            const n1 = sf.items.length;
            sf.items = sf.items.filter((i) => i.variantId !== vid);
            stripped += n1 - sf.items.length;
          }
        }
        if (!smartItem) existingIds.add(vid);
        merged++;
        mergedItems.push({ variantId: vid, productId: String(item.productId || ""), firstAdd: !otherIds.has(vid) });
      }

      // Skip write if nothing new was merged
      if (merged === 0 && stripped === 0) {
        log.info("wishlist.merge_no_new", { customerId: customerId.slice(-8), duplicates });
        return {
          ok: true,
          data: { merged: 0, duplicates, count: list.items.length, mergedItems: [] },
        };
      }

      list.updatedAt = new Date().toISOString();

      // Write with optimistic concurrency
      const result = await setWishlistWithDigest(admin, customerId, wl, compareDigest, { maxDrop: stripped });

      if (result.ok) {
        log.info("wishlist.merged", { customerId: customerId.slice(-8), merged, duplicates });
        return {
          ok: true,
          data: { merged, duplicates, count: list.items.length, mergedItems },
        };
      }

      if (result.error === "DIGEST_MISMATCH") {
        lastError = "DIGEST_MISMATCH";
        log.warn("wishlist.digest_mismatch", { attempt: attempt + 1 });
        continue;
      }

      lastError = result.error;
      break;
    }

    log.error("wishlist.merge_failed", { error: lastError });
    return { ok: false, error: failCode(lastError) };
  } finally {
    release();
  }
}


/**
 * Update the saver index for a product (async, after response).
 * Called for logged-in customers only.
 * @param {Object} admin - Admin client
 * @param {string} productId - Product ID (numeric string)
 * @param {string} customerId - Customer GID
 * @param {string} variantId - Variant ID
 * @param {string} action - "add" or "remove"
 */
export async function updateSaverIndex(admin, productId, customerId, variantId, action) {
  const release = await acquireLock(`savers:${productId}`);

  try {
    const { getByHandle, upsert } = await import("../lib/store.server.js");

    // Read existing entry
    const existing = await getByHandle(admin, "pvb_product_savers", productId);

    let savers = [];
    if (existing?.savers && Array.isArray(existing.savers)) {
      savers = existing.savers;
    }

    const customerId6 = customerId.replace(/^gid:\/\/shopify\/Customer\//, "");

    if (action === "add") {
      // Check if already present
      const alreadyPresent = savers.some(
        (s) => s.customerId === customerId6 && s.variantId === variantId
      );
      if (!alreadyPresent) {
        savers.push({
          customerId: customerId6,
          variantId,
          savedAt: new Date().toISOString(),
        });
      }
    } else if (action === "remove") {
      savers = savers.filter(
        (s) => !(s.customerId === customerId6 && s.variantId === variantId)
      );
    }

    await upsert(admin, "pvb_product_savers", productId, {
      productId: `gid://shopify/Product/${productId}`,
      savers,
      updatedAt: new Date(),
    });

    log.info("wishlist.saver_index_updated", { productId, action });
  } catch (err) {
    // Non-blocking: log and continue
    log.error("wishlist.saver_index_error", { productId, error: err.code || "unknown" });
  } finally {
    release();
  }
}


// ─── List CRUD ───────────────────────────────────────────────────────────────

/**
 * Create a new list.
 * @param {Object} admin - Admin client
 * @param {string} customerId - Customer GID
 * @param {string} name - List name
 * @param {number} maxLists - Max lists limit
 * @returns {Promise<{ok: boolean, data?: Object, error?: string}>}
 */
export async function createList(admin, customerId, name, maxLists = DEFAULT_MAX_LISTS) {
  const nameResult = validateName(name);
  if (!nameResult.ok) {
    return { ok: false, error: "INVALID_NAME", reason: nameResult.reason };
  }
  const cleanName = nameResult.name;

  const release = await acquireLock(`wishlist:${customerId}`);

  try {
    let lastError;

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      const { data: wishlist, compareDigest } = await getWishlistWithDigest(admin, customerId);
      const wl = isValidWishlistShape(wishlist) ? wishlist : buildDefaultWishlist();

      // Check list count limit
      // Saved for You is a system list and does not count toward the limit
      if (wl.lists.filter((l) => l.id !== SAVED_FOR_YOU_ID).length >= maxLists) {
        return { ok: false, error: "LIST_LIMIT" };
      }
      if (cleanName.toLowerCase() === SAVED_FOR_YOU_NAME.toLowerCase()) {
        return { ok: false, error: "LIST_NAME_TAKEN" };
      }

      // Check name uniqueness (case-insensitive)
      const lowerName = cleanName.toLowerCase();
      const duplicate = wl.lists.some((l) => l.name.toLowerCase() === lowerName);
      if (duplicate) {
        return { ok: false, error: "LIST_NAME_TAKEN" };
      }

      // Ensure default listRef if needed
      ensureDefaultListRef(wl);

      const now = new Date().toISOString();
      const newList = {
        id: newListId(),
        name: cleanName,
        visibility: "private",
        listRef: newListRef(),
        createdAt: now,
        updatedAt: now,
        items: [],
      };
      wl.lists.push(newList);

      const result = await setWishlistWithDigest(admin, customerId, wl, compareDigest);

      if (result.ok) {
        log.info("wishlist.list_created", { customerId: customerId.slice(-8), listId: newList.id });
        return {
          ok: true,
          data: {
            list: {
              id: newList.id,
              name: newList.name,
              visibility: newList.visibility,
              listRef: newList.listRef,
              count: 0,
              updatedAt: newList.updatedAt,
            },
          },
        };
      }

      if (result.error === "DIGEST_MISMATCH") {
        lastError = "DIGEST_MISMATCH";
        log.warn("wishlist.digest_mismatch", { attempt: attempt + 1 });
        continue;
      }

      lastError = result.error;
      break;
    }

    log.error("wishlist.list_create_failed", { error: lastError });
    return { ok: false, error: failCode(lastError) };
  } finally {
    release();
  }
}

/**
 * Rename a list.
 * @param {Object} admin - Admin client
 * @param {string} customerId - Customer GID
 * @param {string} listId - List ID
 * @param {string} name - New name
 * @returns {Promise<{ok: boolean, data?: Object, error?: string}>}
 */
export async function renameList(admin, customerId, listId, name) {
  const nameResult = validateName(name);
  if (!nameResult.ok) {
    return { ok: false, error: "INVALID_NAME", reason: nameResult.reason };
  }
  const cleanName = nameResult.name;

  const release = await acquireLock(`wishlist:${customerId}`);

  try {
    let lastError;

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      const { data: wishlist, compareDigest } = await getWishlistWithDigest(admin, customerId);

      if (!isValidWishlistShape(wishlist)) {
        return { ok: false, error: "LIST_NOT_FOUND" };
      }

      const list = wishlist.lists.find((l) => l.id === listId);
      if (!list) {
        return { ok: false, error: "LIST_NOT_FOUND" };
      }

      // Check name uniqueness (case-insensitive, excluding self)
      const lowerName = cleanName.toLowerCase();
      const duplicate = wishlist.lists.some(
        (l) => l.id !== listId && l.name.toLowerCase() === lowerName
      ) || lowerName === SAVED_FOR_YOU_NAME.toLowerCase();
      if (duplicate) {
        return { ok: false, error: "LIST_NAME_TAKEN" };
      }

      // Skip write if name unchanged
      if (list.name === cleanName) {
        return {
          ok: true,
          data: {
            list: {
              id: list.id,
              name: list.name,
              visibility: list.visibility,
              listRef: list.listRef,
              count: list.items.length,
              updatedAt: list.updatedAt,
            },
          },
        };
      }

      list.name = cleanName;
      list.updatedAt = new Date().toISOString();

      const result = await setWishlistWithDigest(admin, customerId, wishlist, compareDigest);

      if (result.ok) {
        log.info("wishlist.list_renamed", { customerId: customerId.slice(-8), listId });
        return {
          ok: true,
          data: {
            list: {
              id: list.id,
              name: list.name,
              visibility: list.visibility,
              listRef: list.listRef,
              count: list.items.length,
              updatedAt: list.updatedAt,
            },
          },
        };
      }

      if (result.error === "DIGEST_MISMATCH") {
        lastError = "DIGEST_MISMATCH";
        log.warn("wishlist.digest_mismatch", { attempt: attempt + 1 });
        continue;
      }

      lastError = result.error;
      break;
    }

    log.error("wishlist.list_rename_failed", { error: lastError });
    return { ok: false, error: failCode(lastError) };
  } finally {
    release();
  }
}

/**
 * Delete a list and its items.
 * @param {Object} admin - Admin client
 * @param {string} customerId - Customer GID
 * @param {string} listId - List ID
 * @returns {Promise<{ok: boolean, data?: Object, error?: string}>}
 */
export async function deleteList(admin, customerId, listId) {
  if (listId === "default") {
    return { ok: false, error: "DEFAULT_LIST" };
  }

  const release = await acquireLock(`wishlist:${customerId}`);

  try {
    let lastError;

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      const { data: wishlist, compareDigest } = await getWishlistWithDigest(admin, customerId);

      if (!isValidWishlistShape(wishlist)) {
        return { ok: false, error: "LIST_NOT_FOUND" };
      }

      const idx = wishlist.lists.findIndex((l) => l.id === listId);
      if (idx === -1) {
        return { ok: false, error: "LIST_NOT_FOUND" };
      }

      const removedList = wishlist.lists[idx];
      const removedItems = removedList.items.length;
      wishlist.lists.splice(idx, 1);

      // Items not kept in any other list; caller drops them from the saver index
      const keptIds = new Set(wishlist.lists.flatMap((l) => l.items.map((i) => i.variantId)));
      const orphanedItems = removedList.items
        .filter((i) => !keptIds.has(i.variantId))
        .map((i) => ({ variantId: i.variantId, productId: i.productId }));

      const result = await setWishlistWithDigest(admin, customerId, wishlist, compareDigest, { maxDrop: removedList.items.length });

      if (result.ok) {
        log.info("wishlist.list_deleted", { customerId: customerId.slice(-8), listId, removedItems });
        // A deleted public list must not stay reachable by its link
        if (removedList.shareHandle) {
          await removeMirror(admin, removedList.shareHandle).catch((err) => {
            log.error("wishlist.mirror_remove_failed", { code: err?.code || "unknown" });
          });
        }
        return {
          ok: true,
          data: { removedItems, orphanedItems },
        };
      }

      if (result.error === "DIGEST_MISMATCH") {
        lastError = "DIGEST_MISMATCH";
        log.warn("wishlist.digest_mismatch", { attempt: attempt + 1 });
        continue;
      }

      lastError = result.error;
      break;
    }

    log.error("wishlist.list_delete_failed", { error: lastError });
    return { ok: false, error: failCode(lastError) };
  } finally {
    release();
  }
}

/**
 * Read-modify-write the wishlist under the customer lock, with digest retry.
 * `edit(wishlist)` changes the object in place and returns
 * { write: boolean, result }. Mirrors are not scheduled (caller handles them).
 * @param {Object} admin - Admin client
 * @param {string} customerId - Customer GID
 * @param {(wishlist: Object) => {write: boolean, result: Object}} edit
 * @returns {Promise<Object>} edit's result, or { ok: false, error }
 */
export async function editWishlist(admin, customerId, edit) {
  const release = await acquireLock(`wishlist:${customerId}`);
  try {
    let lastError;
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      const { data: wishlist, compareDigest } = await getWishlistWithDigest(admin, customerId);
      if (!isValidWishlistShape(wishlist)) return { ok: false, error: "LIST_NOT_FOUND" };

      const step = edit(wishlist);
      if (!step.write) return step.result;

      const result = await setWishlistWithDigest(admin, customerId, wishlist, compareDigest, { noMirror: true });
      if (result.ok) return step.result;
      lastError = result.error;
      if (result.error !== "DIGEST_MISMATCH") break;
      log.warn("wishlist.digest_mismatch", { attempt: attempt + 1 });
    }
    log.error("wishlist.edit_failed", { error: lastError });
    return { ok: false, error: failCode(lastError) };
  } finally {
    release();
  }
}

// Shopper flags (Second Opinion intro seen, share flow opened). No items touched.
const FLAG_NAMES = ["intro", "seen"];
export async function setFlag(admin, customerId, flag) {
  if (!FLAG_NAMES.includes(flag)) return { ok: false, error: "INVALID" };
  return editWishlist(admin, customerId, (wl) => {
    if (wl.flags && wl.flags[flag]) return { write: false, result: { ok: true } };
    wl.flags = { ...(wl.flags || {}), [flag]: 1 };
    return { write: true, result: { ok: true } };
  });
}

// Select Variant state: `u: 1` on a hand-saved item whose variant was a default pick from a collection card.
// `on` false clears it. Only items that exist are touched; no item is added or removed.
export async function setUnpicked(admin, customerId, variantIds, on) {
  const ids = new Set(variantIds.map(String));
  return editWishlist(admin, customerId, (wl) => {
    let changed = false;
    for (const l of wl.lists) {
      for (const it of l.items) {
        if (!ids.has(it.variantId) || it.saveType === "smart" || Boolean(it.u) === on) continue;
        if (on) it.u = 1; else delete it.u;
        changed = true;
      }
    }
    return { write: changed, result: { ok: true } };
  });
}

/**
 * Get lists metadata.
 * @param {Object} admin - Admin client
 * @param {string} customerId - Customer GID
 * @param {string|null} variantId - When set, each list gets `has` for this variant
 * @returns {Promise<{ok: boolean, data?: Object, error?: string}>}
 */
export async function getLists(admin, customerId, variantId = null, exclude = null) {
  const { data: wishlist } = await getWishlistWithDigest(admin, customerId);
  const wl = hideExcluded(isValidWishlistShape(wishlist) ? wishlist : buildDefaultWishlist(), exclude);
  const vid = variantId ? String(variantId) : null;

  // The system list is not a target for the picker; `saved` tells the piece sits in it
  const lists = wl.lists.filter((l) => l.id !== SAVED_FOR_YOU_ID).map((l) => ({
    id: l.id,
    name: l.name,
    visibility: l.visibility,
    listRef: l.listRef,
    count: l.items.length,
    updatedAt: l.updatedAt || l.createdAt,
    thumbnails: l.items.slice(0, 2).map((i) => i.handle),
    // Per-list membership for the "Add to List" picker
    ...(vid ? { has: l.items.some((i) => i.variantId === vid) } : {}),
  }));

  const saved = !!vid && wl.lists.some((l) => l.id === SAVED_FOR_YOU_ID && l.items.some((i) => i.variantId === vid));
  return { ok: true, data: { lists, ...(saved ? { saved: true } : {}) } };
}

/**
 * Remove a variant from all lists (for picker "remove everywhere").
 * Does not touch the saver index; the caller must call
 * updateSaverIndex(..., "remove") with the returned productId.
 * @param {Object} admin - Admin client
 * @param {string} customerId - Customer GID
 * @param {string} variantId - Variant ID
 * @returns {Promise<{ok: boolean, data?: Object, error?: string}>}
 */
export async function removeEverywhere(admin, customerId, variantId) {
  const release = await acquireLock(`wishlist:${customerId}`);

  try {
    let lastError;
    let removedFromLists = [];
    let productId = null;

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      const { data: wishlist, compareDigest } = await getWishlistWithDigest(admin, customerId);

      if (!isValidWishlistShape(wishlist)) {
        return { ok: true, data: { removedFromLists: [], removedCount: 0 } };
      }

      removedFromLists = [];
      let totalRemoved = 0;

      for (const list of wishlist.lists) {
        const idx = list.items.findIndex((i) => i.variantId === String(variantId));
        if (idx !== -1) {
          if (!productId) {
            productId = list.items[idx].productId;
          }
          list.items.splice(idx, 1);
          list.updatedAt = new Date().toISOString();
          removedFromLists.push(list.id);
          totalRemoved++;
        }
      }

      if (totalRemoved === 0) {
        return { ok: true, data: { removedFromLists: [], removedCount: 0 } };
      }

      const result = await setWishlistWithDigest(admin, customerId, wishlist, compareDigest, { maxDrop: totalRemoved });

      if (result.ok) {
        log.info("wishlist.removed_everywhere", {
          customerId: customerId.slice(-8),
          variantId,
          count: totalRemoved,
        });
        return {
          ok: true,
          data: { removedFromLists, removedCount: totalRemoved, productId },
        };
      }

      if (result.error === "DIGEST_MISMATCH") {
        lastError = "DIGEST_MISMATCH";
        log.warn("wishlist.digest_mismatch", { attempt: attempt + 1 });
        continue;
      }

      lastError = result.error;
      break;
    }

    log.error("wishlist.remove_everywhere_failed", { error: lastError });
    return { ok: false, error: failCode(lastError) };
  } finally {
    release();
  }
}

/**
 * Check if a variant is in any list.
 * @param {Object} admin - Admin client
 * @param {string} customerId - Customer GID
 * @param {string} variantId - Variant ID
 * @returns {Promise<{inAnyList: boolean, inDefault: boolean, listIds: string[]}>}
 */
export async function isInAnyList(admin, customerId, variantId) {
  const { data: wishlist } = await getWishlistWithDigest(admin, customerId);

  if (!isValidWishlistShape(wishlist)) {
    return { inAnyList: false, inDefault: false, listIds: [] };
  }

  const vid = String(variantId);
  const listIds = [];
  let inDefault = false;

  for (const list of wishlist.lists) {
    if (list.items.some((i) => i.variantId === vid)) {
      listIds.push(list.id);
      if (list.id === "default") {
        inDefault = true;
      }
    }
  }

  return { inAnyList: listIds.length > 0, inDefault, listIds };
}
