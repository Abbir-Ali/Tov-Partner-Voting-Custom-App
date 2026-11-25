/**
 * Public lists: make a list public or private, rotate its link, read it by link.
 * The share token is the pvb_list metaobject handle and is stored on the list
 * as `shareHandle` in the owner's wishlist metafield.
 *
 * @module public-list.server
 */

import { editWishlist, getWishlist } from "./wishlist.server.js";
import { createMirror, syncMirror, removeMirror, isStale, mirrorItems } from "./list-mirror.server.js";
import { getByHandle, gql } from "../lib/store.server.js";
import { newToken, tokenRef } from "../utils/tokens.server.js";
import { log } from "../utils/log.server.js";
import crypto from "node:crypto";

// Same format as newToken()
export const SHARE_HANDLE_PATTERN = /^[a-z0-9]{32}$/;
const FIRST_NAME_MAX = 40;

function findList(wishlist, listId) {
  return wishlist.lists.find((l) => l.id === listId) || null;
}

function meta(list) {
  return { id: list.id, visibility: list.visibility || "private", shareHandle: list.shareHandle || null };
}

async function ownerFirstName(admin, customerId) {
  try {
    const data = await gql(admin, "query OwnerName($id: ID!) { customer(id: $id) { firstName } }", { id: customerId });
    return String(data.customer?.firstName || "").trim().slice(0, FIRST_NAME_MAX);
  } catch {
    return "";
  }
}

function logFail(event, handle) {
  return (err) => log.error(event, { ref: tokenRef(handle), code: err?.code || "unknown" });
}

// editWishlist, but a throw also deletes the mirror just created for `handle`
async function editOrDrop(admin, customerId, handle, edit) {
  try {
    return await editWishlist(admin, customerId, edit);
  } catch (err) {
    await removeMirror(admin, handle).catch(logFail("list.mirror_remove_failed", handle));
    throw err;
  }
}

// The list may have changed between the first read and the metafield write
function syncLater(admin, list) {
  setTimeout(() => {
    syncMirror(admin, list, { force: true }).catch(logFail("list.mirror_failed", list.shareHandle));
  }, 0);
}

/**
 * Make a list public: create its mirror, then store shareHandle on the list.
 * @returns {Promise<{ok: boolean, data?: {list: Object, changed: boolean, listRef: string}, error?: string}>}
 */
export async function makePublic(admin, customerId, listId) {
  const wishlist = await getWishlist(admin, customerId);
  const current = findList(wishlist, listId);
  if (!current) return { ok: false, error: "LIST_NOT_FOUND" };
  if (current.visibility === "public" && current.shareHandle) {
    return { ok: true, data: { list: meta(current), changed: false, listRef: current.listRef } };
  }

  const handle = newToken();
  const listRef = current.listRef || crypto.randomBytes(12).toString("base64url");
  const firstName = await ownerFirstName(admin, customerId);
  await createMirror(admin, handle, { customerId, ownerFirstName: firstName, list: { ...current, listRef } });

  let saved = null;
  const result = await editOrDrop(admin, customerId, handle, (wl) => {
    const list = findList(wl, listId);
    if (!list) return { write: false, result: { ok: false, error: "LIST_NOT_FOUND" } };
    if (list.shareHandle) {
      return { write: false, result: { ok: true, data: { list: meta(list), changed: false, listRef: list.listRef } } };
    }
    list.visibility = "public";
    list.shareHandle = handle;
    if (!list.listRef) list.listRef = listRef;
    saved = { ...list, items: [...list.items] };
    return { write: true, result: { ok: true, data: { list: meta(list), changed: true, listRef: list.listRef } } };
  });

  if (!saved || !result.ok) {
    // Not stored on the list: the new mirror must not stay reachable
    await removeMirror(admin, handle).catch(logFail("list.mirror_remove_failed", handle));
    return result;
  }
  log.info("list.made_public", { ref: tokenRef(handle) });
  syncLater(admin, saved);
  return result;
}

/**
 * Make a list private: clear shareHandle, then delete the mirror at once.
 * @returns {Promise<{ok: boolean, data?: {list: Object, changed: boolean, listRef: string}, error?: string}>}
 */
export async function makePrivate(admin, customerId, listId) {
  let oldHandle = null;
  const result = await editWishlist(admin, customerId, (wl) => {
    const list = findList(wl, listId);
    if (!list) return { write: false, result: { ok: false, error: "LIST_NOT_FOUND" } };
    oldHandle = list.shareHandle || null;
    if (list.visibility !== "public" && !oldHandle) {
      return { write: false, result: { ok: true, data: { list: meta(list), changed: false, listRef: list.listRef } } };
    }
    list.visibility = "private";
    list.shareHandle = null;
    return { write: true, result: { ok: true, data: { list: meta(list), changed: true, listRef: list.listRef } } };
  });

  // The page also checks shareHandle, so the link is dead even if this delete fails
  if (result.ok && result.data.changed && oldHandle) {
    await removeMirror(admin, oldHandle).catch(logFail("list.mirror_remove_failed", oldHandle));
    log.info("list.made_private", { ref: tokenRef(oldHandle) });
  }
  return result;
}

/**
 * New link: create a mirror under a new token, switch the list to it,
 * then delete the old mirror.
 * @returns {Promise<{ok: boolean, data?: {list: Object, changed: boolean, listRef: string}, error?: string}>}
 */
export async function rotateLink(admin, customerId, listId) {
  const wishlist = await getWishlist(admin, customerId);
  const current = findList(wishlist, listId);
  if (!current) return { ok: false, error: "LIST_NOT_FOUND" };
  if (current.visibility !== "public" || !current.shareHandle) return { ok: false, error: "NOT_PUBLIC" };

  const oldHandle = current.shareHandle;
  const handle = newToken();
  const firstName = await ownerFirstName(admin, customerId);
  await createMirror(admin, handle, { customerId, ownerFirstName: firstName, list: current });

  let saved = null;
  const result = await editOrDrop(admin, customerId, handle, (wl) => {
    const list = findList(wl, listId);
    if (!list || list.shareHandle !== oldHandle) {
      return { write: false, result: { ok: false, error: "CONFLICT_RETRY" } };
    }
    list.shareHandle = handle;
    saved = { ...list, items: [...list.items] };
    return { write: true, result: { ok: true, data: { list: meta(list), changed: true, listRef: list.listRef } } };
  });

  if (!saved || !result.ok) {
    await removeMirror(admin, handle).catch(logFail("list.mirror_remove_failed", handle));
    return result;
  }
  await removeMirror(admin, oldHandle).catch(logFail("list.mirror_remove_failed", oldHandle));
  log.info("list.link_rotated", { ref: tokenRef(handle), oldRef: tokenRef(oldHandle) });
  syncLater(admin, saved);
  return result;
}

/**
 * Read a public list by its share token. Null when unknown, private or rotated.
 * Re-mirrors first when the mirror is older than the list.
 * @returns {Promise<null | {ownerFirstName: string, name: string, items: Array, listRef: string}>}
 */
export async function getPublicList(admin, handle) {
  if (typeof handle !== "string" || !SHARE_HANDLE_PATTERN.test(handle)) return null;

  const mirror = await getByHandle(admin, "pvb_list", handle);
  if (!mirror || mirror.visibility !== "public" || !mirror.customerId || !mirror.listRef) return null;

  // The owner's metafield decides: the list must still be public under this token
  const wishlist = await getWishlist(admin, mirror.customerId);
  const list = wishlist.lists.find((l) => l.listRef === mirror.listRef);
  if (!list || list.visibility !== "public" || list.shareHandle !== handle) return null;

  if (isStale(mirror, list)) {
    await syncMirror(admin, list, { force: true }).catch(logFail("list.mirror_failed", handle));
    log.info("list.remirrored_on_read", { ref: tokenRef(handle) });
  }

  return {
    ownerFirstName: mirror.ownerFirstName || "",
    name: list.name,
    items: mirrorItems(list.items),
    listRef: list.listRef,
  };
}
