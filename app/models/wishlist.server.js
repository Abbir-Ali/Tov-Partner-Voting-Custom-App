/**
 * Wishlist model for logged-in customers.
 *
 * Storage: customer metafield $app.wishlist (JSON).
 * Uses metafieldsSet with compareDigest for optimistic concurrency.
 * Keyed lock per customer prevents local races.
 *
 * @module wishlist.server
 */

import { acquireLock } from "../lib/keyed-lock.server.js";
import { recordCall } from "../lib/timing.server.js";
import { log } from "../utils/log.server.js";

const MAX_RETRIES = 3;
const DEFAULT_MAX_ITEMS = 200;

// Default list shape
const DEFAULT_WISHLIST = {
  v: 1,
  lists: [
    {
      id: "default",
      name: "My Wishlist",
      visibility: "private",
      shareHandle: null,
      createdAt: new Date().toISOString(),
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
    return {
      data: JSON.parse(mf.value),
      compareDigest: mf.compareDigest,
    };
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
 * @returns {Promise<{ok: boolean, data?: Object, error?: string}>}
 */
async function setWishlistWithDigest(admin, customerId, wishlist, compareDigest) {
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
 * Get customer wishlist. Returns default shape if missing or malformed (no write).
 * @param {Object} admin - Admin client
 * @param {string} customerId - Customer GID
 * @returns {Promise<Object>} - Wishlist data
 */
export async function getWishlist(admin, customerId) {
  const { data } = await getWishlistWithDigest(admin, customerId);

  // Return existing data only if it has valid v=1 shape
  if (isValidWishlistShape(data)) {
    return data;
  }

  // Return default shape without creating (first add creates it)
  return {
    ...DEFAULT_WISHLIST,
    lists: [
      {
        ...DEFAULT_WISHLIST.lists[0],
        createdAt: new Date().toISOString(),
      },
    ],
  };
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
export async function addItem(admin, customerId, item, listId = "default", maxItems = DEFAULT_MAX_ITEMS) {
  const release = await acquireLock(`wishlist:${customerId}`);

  try {
    let lastError;

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      const { data: wishlist, compareDigest } = await getWishlistWithDigest(admin, customerId);

      // Initialize if missing or malformed
      const wl = isValidWishlistShape(wishlist)
        ? wishlist
        : {
            ...DEFAULT_WISHLIST,
            lists: [
              {
                ...DEFAULT_WISHLIST.lists[0],
                createdAt: new Date().toISOString(),
              },
            ],
          };

      // Find the list
      const list = wl.lists.find((l) => l.id === listId);
      if (!list) {
        return { ok: false, error: "LIST_NOT_FOUND" };
      }

      // Check if already present (idempotent)
      const existing = list.items.find((i) => i.variantId === String(item.variantId));
      if (existing) {
        return {
          ok: true,
          data: { count: list.items.length, listId, added: false },
        };
      }

      // Check limit (total items across all lists)
      const totalItems = wl.lists.reduce((sum, l) => sum + l.items.length, 0);
      if (totalItems >= maxItems) {
        return { ok: false, error: "LIST_FULL" };
      }

      // Add the item
      list.items.push({
        variantId: String(item.variantId),
        productId: String(item.productId),
        handle: String(item.handle || ""),
        addedAt: new Date().toISOString(),
        saveType: item.saveType || "manual",
      });

      // Write with optimistic concurrency
      const result = await setWishlistWithDigest(admin, customerId, wl, compareDigest);

      if (result.ok) {
        log.info("wishlist.item_added", { customerId: customerId.slice(-8), listId });
        return {
          ok: true,
          data: { count: list.items.length, listId, added: true },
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
    return { ok: false, error: "CONFLICT_RETRY" };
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
    return { ok: false, error: "CONFLICT_RETRY" };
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
export async function mergeItems(admin, customerId, items, maxItems = DEFAULT_MAX_ITEMS) {
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, error: "INVALID_ITEMS" };
  }

  const release = await acquireLock(`wishlist:${customerId}`);

  try {
    let lastError;

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      const { data: wishlist, compareDigest } = await getWishlistWithDigest(admin, customerId);

      // Initialize if missing or malformed
      const wl = isValidWishlistShape(wishlist)
        ? wishlist
        : {
            ...DEFAULT_WISHLIST,
            lists: [
              {
                ...DEFAULT_WISHLIST.lists[0],
                createdAt: new Date().toISOString(),
              },
            ],
          };

      const list = wl.lists.find((l) => l.id === "default");
      if (!list) {
        return { ok: false, error: "LIST_NOT_FOUND" };
      }

      // Track existing variant IDs
      const existingIds = new Set(list.items.map((i) => i.variantId));
      let merged = 0;
      let duplicates = 0;
      const mergedItems = [];

      // Sort guest items by addedAt (oldest first to preserve order)
      const sortedItems = [...items].sort((a, b) => {
        const aTime = typeof a.addedAt === "number" ? a.addedAt : new Date(a.addedAt).getTime();
        const bTime = typeof b.addedAt === "number" ? b.addedAt : new Date(b.addedAt).getTime();
        return aTime - bTime;
      });

      for (const item of sortedItems) {
        const vid = String(item.variantId);

        if (existingIds.has(vid)) {
          duplicates++;
          continue;
        }

        // Check total limit
        const totalItems = wl.lists.reduce((sum, l) => sum + l.items.length, 0);
        if (totalItems >= maxItems) {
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

        list.items.push(newItem);
        existingIds.add(vid);
        merged++;
        mergedItems.push({ variantId: vid, productId: String(item.productId || "") });
      }

      // Skip write if nothing new was merged
      if (merged === 0) {
        log.info("wishlist.merge_no_new", { customerId: customerId.slice(-8), duplicates });
        return {
          ok: true,
          data: { merged: 0, duplicates, count: list.items.length, mergedItems: [] },
        };
      }

      // Write with optimistic concurrency
      const result = await setWishlistWithDigest(admin, customerId, wl, compareDigest);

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
    return { ok: false, error: "CONFLICT_RETRY" };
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
