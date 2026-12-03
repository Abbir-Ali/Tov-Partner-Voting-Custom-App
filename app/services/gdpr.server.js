/**
 * Privacy (GDPR) webhook handlers: customer redact, customer data request, shop redact.
 * All collaborators are injected through `deps`, so the check script runs offline.
 * Logs hold counts and codes only: no customer id, email, name or shop data.
 *
 * @module gdpr.server
 */

import { log } from "../utils/log.server.js";

export const MAX_SHOP_DELETES = 250;
const PAGE_SIZE = 250;
const MAX_PAGES = 40;
const CUSTOMER_GID = "gid://shopify/Customer/";

/**
 * Real collaborators, loaded on first use so this module imports cheaply.
 * @returns {Promise<object>} deps
 */
export async function defaultDeps() {
  const store = await import("../lib/store.server.js");
  const { acquireLock } = await import("../lib/keyed-lock.server.js");
  const { invalidateBoardCache } = await import("../models/board.server.js");
  const { clearSettingsCache } = await import("../models/settings.server.js");
  const { clearBoardSnapshot } = await import("./board-snapshot.server.js");
  const { dropToken } = await import("./admin-token.server.js");
  const { dropPublicPages } = await import("../lib/public-page-cache.server.js");
  return {
    store,
    lock: acquireLock,
    caches: {
      invalidateBoard: invalidateBoardCache,
      clearSettings: clearSettingsCache,
      clearSnapshot: clearBoardSnapshot,
      dropToken,
      dropPublicPages,
    },
  };
}

/**
 * Admin client for a shop, or null when the app has no token (for example after uninstall).
 * @param {string} shop
 * @param {{ getAdminToken: Function, getAdminClient: Function }} [tokens] - injected in tests
 */
export async function getAdminOrNull(shop, tokens) {
  try {
    const t = tokens || (await import("./admin-token.server.js"));
    await t.getAdminToken(shop);
    return await t.getAdminClient(shop);
  } catch {
    return null;
  }
}

/** Numeric id and GID for a customer id from a webhook payload, or null when invalid. */
function parseCustomerId(customerId) {
  const num = String(customerId ?? "").replace(CUSTOMER_GID, "");
  if (!/^\d{1,20}$/.test(num)) return null;
  return { num, gid: `${CUSTOMER_GID}${num}` };
}

function plainId(id) {
  return String(id ?? "").replace(/^gid:\/\/shopify\/Product\//, "");
}

/** Every board of a customer, paged (no cap beyond a safe page limit). */
async function readCustomerBoards(store, admin, num) {
  const boards = [];
  let after = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const r = await store.findMany(admin, "pvb_board", { customerId: num }, { first: PAGE_SIZE, after });
    boards.push(...r.items);
    if (!r.pageInfo?.hasNextPage) break;
    after = r.pageInfo.endCursor;
  }
  return boards;
}

/** Voter rows of one board: personal voters by handle, group voters by board handle. */
async function readBoardVoters(store, admin, board) {
  const rows = new Map();
  for (const h of Array.isArray(board.voterHandles) ? board.voterHandles : []) {
    const v = await store.getByHandle(admin, "pvb_voter", h).catch(() => null);
    if (v) rows.set(v.handle, v);
  }
  try {
    const group = await store.findMany(admin, "pvb_voter", { boardHandle: board.handle }, { first: PAGE_SIZE });
    for (const v of group.items) rows.set(v.handle, v);
  } catch {
    // A handle outside the filter allow-list has no group voters
  }
  return [...rows.values()];
}

/**
 * Delete everything stored for one customer.
 * @param {Object} admin - Admin client
 * @param {string} shop
 * @param {string|number} customerId - Numeric id or GID
 * @param {Object} [deps] - See defaultDeps()
 * @returns {Promise<{ ok: boolean, skipped?: string, metafield: boolean, mirrors: number, savers: number, boards: number, voters: number, failed: number }>}
 */
export async function redactCustomer(admin, shop, customerId, deps) {
  const d = deps || (await defaultDeps());
  const { store, caches, lock } = d;
  const id = parseCustomerId(customerId);
  const result = { ok: true, metafield: false, mirrors: 0, savers: 0, boards: 0, voters: 0, failed: 0 };
  if (!id) return { ...result, ok: false, skipped: "bad_id" };

  const fail = (code, err) => {
    result.failed++;
    log.warn(code, { code: err?.code || "unknown" });
  };

  // Read first: the metafield tells us which mirrors and saver entries exist
  let wishlist = null;
  try {
    wishlist = await store.getCustomerWishlist(admin, id.gid);
  } catch (err) {
    fail("gdpr.read_failed", err);
  }
  const lists = Array.isArray(wishlist?.lists) ? wishlist.lists : [];

  // Public list mirrors (pvb_list): by handle from the metafield, plus any left by customer id
  const mirrorHandles = new Set(lists.map((l) => l.shareHandle).filter(Boolean));
  try {
    const found = await store.findMany(admin, "pvb_list", { customerId: id.num }, { first: PAGE_SIZE });
    for (const m of found.items) mirrorHandles.add(m.handle);
  } catch (err) {
    fail("gdpr.mirror_lookup_failed", err);
  }
  for (const handle of mirrorHandles) {
    try {
      const m = await store.getByHandle(admin, "pvb_list", handle);
      if (m && m.customerId === id.gid) {
        await store.remove(admin, "pvb_list", m.id);
        result.mirrors++;
      }
    } catch (err) {
      fail("gdpr.mirror_failed", err);
    }
  }
  if (mirrorHandles.size) caches.dropPublicPages([...mirrorHandles]);

  // Saver index: only this customer's own entries, read by handle
  const productIds = new Set(lists.flatMap((l) => (l.items || []).map((i) => plainId(i.productId))).filter(Boolean));
  for (const productId of productIds) {
    const release = await lock(`savers:${productId}`);
    try {
      const entry = await store.getByHandle(admin, "pvb_product_savers", productId);
      const savers = Array.isArray(entry?.savers) ? entry.savers : [];
      const kept = savers.filter((s) => String(s.customerId) !== id.num);
      if (entry && kept.length !== savers.length) {
        await store.update(admin, "pvb_product_savers", entry.id, { savers: kept, updatedAt: new Date() });
        result.savers += savers.length - kept.length;
      }
    } catch (err) {
      fail("gdpr.saver_failed", err);
    } finally {
      release();
    }
  }

  // Boards owned by the customer, with their voters
  try {
    const boards = await readCustomerBoards(store, admin, id.num);
    for (const board of boards) {
      try {
        for (const v of await readBoardVoters(store, admin, board)) {
          await store.remove(admin, "pvb_voter", v.id);
          result.voters++;
        }
        await store.remove(admin, "pvb_board", board.id);
        result.boards++;
        caches.invalidateBoard(shop, board.handle);
        caches.dropPublicPages([board.handle]);
      } catch (err) {
        fail("gdpr.board_failed", err);
      }
    }
  } catch (err) {
    fail("gdpr.boards_lookup_failed", err);
  }
  if (result.boards || result.voters) caches.clearSnapshot(shop);

  // Last, so a failed run still knows the product ids
  if (result.failed === 0) {
    try {
      result.metafield = await store.deleteCustomerWishlist(admin, id.gid);
    } catch (err) {
      fail("gdpr.metafield_failed", err);
    }
  }

  result.ok = result.failed === 0;
  log.info("gdpr.customer_redacted", {
    metafield: result.metafield,
    mirrors: result.mirrors,
    savers: result.savers,
    boards: result.boards,
    voters: result.voters,
    failed: result.failed,
  });
  return result;
}

/**
 * Collect what is stored for one customer. Nothing is stored or sent from here:
 * the caller logs counts only. No share tokens, voter first names only.
 * @returns {Promise<{ ok: boolean, skipped?: string, data?: object, counts?: object }>}
 */
export async function collectCustomerData(admin, shop, customerId, deps) {
  const d = deps || (await defaultDeps());
  const { store } = d;
  const id = parseCustomerId(customerId);
  if (!id) return { ok: false, skipped: "bad_id" };

  const wishlist = await store.getCustomerWishlist(admin, id.gid);
  const rawLists = Array.isArray(wishlist?.lists) ? wishlist.lists : [];
  const lists = rawLists.map((l) => ({
    name: l.name || "",
    visibility: l.visibility || "private",
    createdAt: l.createdAt || null,
    items: (l.items || []).map((i) => ({
      productId: String(i.productId || ""),
      variantId: String(i.variantId || ""),
      handle: String(i.handle || ""),
      addedAt: i.addedAt || null,
    })),
  }));
  const wishlistItems = [];
  const seen = new Set();
  for (const l of lists) {
    for (const i of l.items) {
      if (seen.has(i.variantId)) continue;
      seen.add(i.variantId);
      wishlistItems.push(i);
    }
  }

  const boards = [];
  for (const b of await readCustomerBoards(store, admin, id.num)) {
    const voters = await readBoardVoters(store, admin, b);
    boards.push({
      name: b.name || "",
      note: b.note || "",
      status: b.status || "",
      ownerFirstName: b.ownerFirstName || "",
      ownerEmail: b.ownerEmail || "",
      partnerFirstName: b.partnerFirstName || "",
      sharedAt: b.sharedAt || null,
      expiresAt: b.expiresAt || null,
      items: (Array.isArray(b.items) ? b.items : []).map((i) => ({
        productId: String(i.productId || ""),
        variantId: String(i.variantId || ""),
      })),
      voters: voters.map((v) => ({ firstName: v.firstName || "", completedAt: v.completedAt || null })),
    });
  }

  const data = { lists, wishlistItems, boards };
  const counts = { lists: lists.length, items: wishlistItems.length, boards: boards.length };
  log.info("gdpr.data_collected", counts);
  return { ok: true, data, counts };
}

// Shop redact order: children first
const SHOP_TYPES = ["pvb_voter", "pvb_board", "pvb_list", "pvb_product_savers", "pvb_settings"];

/**
 * Delete every app metaobject of the shop, then clear in-memory state.
 * At most `maxDeletes` deletes per call; `capped` is true when entries remain.
 * @returns {Promise<{ ok: boolean, deleted: object, total: number, capped: boolean, failed: number }>}
 */
export async function redactShop(admin, shop, deps, { maxDeletes = MAX_SHOP_DELETES } = {}) {
  const d = deps || (await defaultDeps());
  const { store, caches } = d;
  const deleted = {};
  let budget = maxDeletes;
  let capped = false;
  let failed = 0;
  const boardHandles = [];
  const listHandles = [];

  for (const type of SHOP_TYPES) {
    deleted[type] = 0;
    if (budget <= 0) {
      // Out of budget: only check whether anything is left
      const probe = await store.findMany(admin, type, {}, { first: 1 }).catch(() => ({ items: [] }));
      if (probe.items.length) capped = true;
      continue;
    }
    let after = null;
    for (let page = 0; page < MAX_PAGES && !capped; page++) {
      let r;
      try {
        r = await store.findMany(admin, type, {}, { first: Math.min(PAGE_SIZE, budget), after });
      } catch (err) {
        failed++;
        log.warn("gdpr.shop_read_failed", { type, code: err?.code || "unknown" });
        break;
      }
      for (const item of r.items) {
        if (budget <= 0) {
          capped = true;
          break;
        }
        try {
          await store.remove(admin, type, item.id);
          deleted[type]++;
          budget--;
          if (type === "pvb_board") boardHandles.push(item.handle);
          if (type === "pvb_list") listHandles.push(item.handle);
        } catch (err) {
          failed++;
          log.warn("gdpr.shop_delete_failed", { type, code: err?.code || "unknown" });
        }
      }
      if (capped || !r.pageInfo?.hasNextPage) break;
      if (budget <= 0) {
        capped = true;
        break;
      }
      after = r.pageInfo.endCursor;
    }
  }

  for (const h of boardHandles) caches.invalidateBoard(shop, h);
  if (boardHandles.length || listHandles.length) caches.dropPublicPages([...boardHandles, ...listHandles]);
  caches.clearSettings(shop);
  caches.clearSnapshot(shop);
  caches.dropToken(shop);

  const total = Object.values(deleted).reduce((n, c) => n + c, 0);
  log.info("gdpr.shop_redacted", { ...deleted, total, capped, failed });
  if (capped) log.warn("gdpr.shop_redact_capped", { total, max: maxDeletes });
  return { ok: failed === 0 && !capped, deleted, total, capped, failed };
}
