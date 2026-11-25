/**
 * Public list mirror: the pvb_list metaobject (handle = share token)
 * holds a copy of one public list from the owner's wishlist metafield.
 * The metafield is the source of truth; the mirror is kept in step after writes.
 *
 * @module list-mirror.server
 */

import { acquireLock } from "../lib/keyed-lock.server.js";
import { getByHandle, create, update, remove } from "../lib/store.server.js";
import { tokenRef } from "../utils/tokens.server.js";
import { dropPublicPages } from "../lib/public-page-cache.server.js";
import { log } from "../utils/log.server.js";

const TYPE = "pvb_list";
const CACHE_MAX = 1000;

// handle -> list.updatedAt last written to the mirror (skips a read when nothing changed)
const lastMirrored = new Map();

function remember(handle, updatedAt) {
  if (lastMirrored.size >= CACHE_MAX) lastMirrored.clear();
  lastMirrored.set(handle, updatedAt);
}

// Metaobject date_time may drop milliseconds, so compare whole seconds
function seconds(value) {
  const ms = new Date(value || 0).getTime();
  return Number.isNaN(ms) ? 0 : Math.floor(ms / 1000);
}

/**
 * Only the fields the public page needs.
 * @param {Array} items - List items from the metafield
 */
export function mirrorItems(items = []) {
  return items.map((i) => ({
    productId: String(i.productId || ""),
    variantId: String(i.variantId || ""),
    handle: String(i.handle || ""),
    addedAt: i.addedAt || null,
  }));
}

/**
 * True when the mirror is older than the list.
 * @param {Object} mirror - Parsed pvb_list metaobject
 * @param {Object} list - List from the metafield
 */
export function isStale(mirror, list) {
  return seconds(mirror.updatedAt) < seconds(list.updatedAt || list.createdAt);
}

/**
 * Create the mirror for a list that is being made public.
 * @param {Object} admin - Admin client
 * @param {string} handle - New share token
 * @param {{ customerId: string, ownerFirstName: string, list: Object }} data
 */
export async function createMirror(admin, handle, { customerId, ownerFirstName, list }) {
  const updatedAt = list.updatedAt || list.createdAt || new Date().toISOString();
  const mirror = await create(admin, TYPE, handle, {
    customerId,
    name: list.name,
    visibility: "public",
    items: mirrorItems(list.items),
    ownerFirstName: ownerFirstName || "",
    listRef: list.listRef,
    createdAt: new Date(),
    updatedAt,
  });
  remember(handle, updatedAt);
  log.info("list.mirror_created", { ref: tokenRef(handle) });
  return mirror;
}

/**
 * Bring the mirror up to date with the list. Writes only name, items, updated_at.
 * @param {Object} admin - Admin client
 * @param {Object} list - List from the metafield (must have shareHandle)
 * @param {{ force?: boolean }} [opts] - force skips the in-memory check
 * @returns {Promise<"updated"|"fresh"|"missing">}
 */
export async function syncMirror(admin, list, { force = false } = {}) {
  const handle = list.shareHandle;
  const updatedAt = list.updatedAt || list.createdAt;
  if (!force && lastMirrored.get(handle) === updatedAt) return "fresh";

  const release = await acquireLock(`${TYPE}:${handle}`);
  try {
    const mirror = await getByHandle(admin, TYPE, handle);
    if (!mirror) return "missing";
    if (!isStale(mirror, list)) {
      remember(handle, updatedAt);
      return "fresh";
    }
    await update(admin, TYPE, mirror.id, {
      name: list.name,
      items: mirrorItems(list.items),
      updatedAt,
    });
    remember(handle, updatedAt);
    log.info("list.mirror_updated", { ref: tokenRef(handle) });
    return "updated";
  } finally {
    release();
  }
}

/**
 * Delete the mirror. Safe to call when it is already gone.
 * @param {Object} admin - Admin client
 * @param {string} handle - Share token
 */
export async function removeMirror(admin, handle) {
  if (!handle) return false;
  dropPublicPages([handle]);
  const release = await acquireLock(`${TYPE}:${handle}`);
  try {
    lastMirrored.delete(handle);
    const mirror = await getByHandle(admin, TYPE, handle);
    if (!mirror) return false;
    await remove(admin, TYPE, mirror.id);
    log.info("list.mirror_removed", { ref: tokenRef(handle) });
    return true;
  } finally {
    release();
  }
}

/**
 * After a wishlist write: update the mirror of each public list (not awaited).
 * @param {Object} admin - Admin client
 * @param {Object} wishlist - Wishlist just written
 */
export function scheduleMirrors(admin, wishlist) {
  const lists = (wishlist?.lists || []).filter((l) => l.visibility === "public" && l.shareHandle);
  for (const list of lists) {
    const snapshot = { ...list, items: [...list.items] };
    setTimeout(() => {
      syncMirror(admin, snapshot).catch((err) => {
        log.error("list.mirror_failed", { ref: tokenRef(snapshot.shareHandle), code: err?.code || "unknown" });
      });
    }, 0);
  }
}
