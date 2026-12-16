/**
 * Board model on pvb_board metaobject.
 * Handle = shareToken (first voter's token for backward compat).
 *
 * H05b: boards and voters on metaobjects.
 */

import { timingSafeEqual, randomBytes } from "crypto";
import { getAdminClient } from "../services/admin-token.server.js";
import { getByHandle, create, update, findMany, remove } from "../lib/store.server.js";
import { newToken } from "../utils/tokens.server.js";
import { BOARD_LIMITS } from "./board.shared.js";
import { pickAvatar } from "./avatars.shared.js";
import { log } from "../utils/log.server.js";

export { BOARD_LIMITS };

// Board cache: 30s TTL, keyed by shop:handle
const boardCache = new Map();
const BOARD_CACHE_TTL = 30_000;

function getBoardCacheKey(shop, handle) {
  return `${shop}:${handle}`;
}

function getCachedBoard(shop, handle) {
  const key = getBoardCacheKey(shop, handle);
  const entry = boardCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts > BOARD_CACHE_TTL) {
    boardCache.delete(key);
    return null;
  }
  return entry.board;
}

function setCachedBoard(shop, handle, board) {
  const key = getBoardCacheKey(shop, handle);
  boardCache.set(key, { board, ts: Date.now() });
}

export function invalidateBoardCache(shop, handle) {
  const key = getBoardCacheKey(shop, handle);
  boardCache.delete(key);
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

// Letters, spaces, hyphens, apostrophes only (any script).
const NAME_RE = /^[\p{L} '-]+$/u;
// Wishlist listRef: base64url
const LIST_REF_RE = /^[A-Za-z0-9_-]{8,32}$/;

// Capitalize first letter if the whole string is lowercase
function capitalizeIfAllLower(str) {
  if (!str) return str;
  if (str === str.toLowerCase()) {
    return str.charAt(0).toUpperCase() + str.slice(1);
  }
  return str;
}

function normalizeGid(id) {
  if (typeof id !== "string") return null;
  const s = id.trim();
  if (s.startsWith("gid://shopify/ProductVariant/")) return s;
  if (/^\d+$/.test(s)) return `gid://shopify/ProductVariant/${s}`;
  return null;
}

/**
 * Check if a board is expired.
 */
function isExpired(board) {
  if (!board.expiresAt) return false;
  const exp = board.expiresAt instanceof Date ? board.expiresAt : new Date(board.expiresAt);
  return exp < new Date();
}

/**
 * Timing-safe token comparison.
 */
function tokensMatch(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  const enc = new TextEncoder();
  return timingSafeEqual(enc.encode(a), enc.encode(b));
}

/**
 * Generate a 16-char URL-safe board reference for public identification.
 * Used in cart attributes and analytics; never the shareToken.
 */
function newBoardRef() {
  return randomBytes(12).toString("base64url");
}

// ─── Validate ────────────────────────────────────────────────────────────────

/**
 * Validate the JSON body from POST /api/boards.
 * Returns { data, errors } where errors is { field: message }.
 * TOV voice: warm, plain, no jargon.
 *
 * @param {object} body
 * @param {object} settings - ShopSettings row (or defaults)
 * @param {{ isLoggedIn?: boolean }} [opts]
 */
export function validateCreateInput(body, settings, { isLoggedIn = false } = {}) {
  const errors = {};
  const data   = {};

  if (!body || typeof body !== "object") {
    return { data: {}, errors: { _body: "Expected a JSON object." } };
  }

  // name — optional, defaults to "My Board"
  const rawName = typeof body.name === "string" ? body.name.trim() : "";
  if (rawName.length > BOARD_LIMITS.nameMax) {
    errors.name = `Keep the board name under ${BOARD_LIMITS.nameMax} characters.`;
  } else {
    data.name = rawName || "My Wishlist";
  }

  // ownerFirstName — required, letters/spaces/hyphens/apostrophes
  const ownerFirstName = typeof body.ownerFirstName === "string"
    ? body.ownerFirstName.trim() : "";
  if (!ownerFirstName) {
    errors.ownerFirstName = "Your first name is required.";
  } else if (ownerFirstName.length > BOARD_LIMITS.firstNameMax) {
    errors.ownerFirstName = `Keep your name under ${BOARD_LIMITS.firstNameMax} characters.`;
  } else if (!NAME_RE.test(ownerFirstName)) {
    errors.ownerFirstName = "Only letters, spaces, hyphens, and apostrophes are allowed.";
  } else {
    data.ownerFirstName = capitalizeIfAllLower(ownerFirstName);
  }

  // voterNames — array of 1-5 names (new format) or partnerFirstName (legacy)
  const rawVoterNames = Array.isArray(body.voterNames) ? body.voterNames : null;
  const legacyPartner = typeof body.partnerFirstName === "string"
    ? body.partnerFirstName.trim() : "";

  if (rawVoterNames) {
    // New format: voterNames array
    const names = rawVoterNames
      .map((n) => (typeof n === "string" ? n.trim() : ""))
      .filter((n) => n.length > 0)
      .slice(0, 5);

    if (names.length === 0) {
      errors.voterNames = "Add at least one person's name.";
    } else {
      const seen = new Set();
      const validated = [];
      for (const name of names) {
        if (name.length > BOARD_LIMITS.firstNameMax) {
          errors.voterNames = `Keep names under ${BOARD_LIMITS.firstNameMax} characters.`;
          break;
        }
        if (!NAME_RE.test(name)) {
          errors.voterNames = "Only letters, spaces, hyphens, and apostrophes allowed.";
          break;
        }
        const lower = name.toLowerCase();
        if (seen.has(lower)) {
          errors.voterNames = "Use a different name for each person.";
          break;
        }
        seen.add(lower);
        validated.push(capitalizeIfAllLower(name));
      }
      if (!errors.voterNames) {
        data.voterNames = validated;
        data.partnerFirstName = validated[0]; // First name for backward compat
      }
    }
  } else if (legacyPartner) {
    // Legacy format: single partnerFirstName
    if (legacyPartner.length > BOARD_LIMITS.firstNameMax) {
      errors.partnerFirstName = `Keep your partner's name under ${BOARD_LIMITS.firstNameMax} characters.`;
    } else if (!NAME_RE.test(legacyPartner)) {
      errors.partnerFirstName = "Only letters, spaces, hyphens, and apostrophes allowed.";
    } else {
      data.partnerFirstName = capitalizeIfAllLower(legacyPartner);
      data.voterNames = [data.partnerFirstName];
    }
  } else {
    errors.partnerFirstName = "Your partner's first name is required.";
  }

  // note — optional
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (note.length > BOARD_LIMITS.noteMax) {
    errors.note = `Keep the note under ${BOARD_LIMITS.noteMax} characters.`;
  } else {
    data.note = note || null;
  }

  // ownerEmail — required when notifications are on OR the shopper is not logged in
  // (guests need an email for creator tracking even when notifications are off)
  const ownerEmail = typeof body.ownerEmail === "string"
    ? body.ownerEmail.trim().toLowerCase() : "";
  const emailRequired = settings.notificationsEnabled || !isLoggedIn;
  if (emailRequired) {
    if (!ownerEmail) {
      errors.ownerEmail = settings.notificationsEnabled
        ? "Add your email so we can let you know when voting is done."
        : "Add your email to share the wishlist.";
    } else if (ownerEmail.length > BOARD_LIMITS.emailMax) {
      errors.ownerEmail = "That email address is too long.";
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(ownerEmail)) {
      errors.ownerEmail = "That doesn't look like a valid email address.";
    } else {
      data.ownerEmail = ownerEmail;
    }
  } else {
    data.ownerEmail = ownerEmail || null;
  }

  // items — 1..maxItemsPerBoard; normalize GIDs; dedupe
  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (rawItems.length === 0) {
    errors.items = "Add at least one piece to your wishlist.";
  } else if (rawItems.length > settings.maxItemsPerBoard) {
    errors.items =
      `Your board can have up to ${settings.maxItemsPerBoard} pieces.`;
  } else {
    const seen    = new Set();
    const items   = [];
    let itemError = null;
    for (const item of rawItems) {
      const gid = normalizeGid(
        item && typeof item.variantId === "string" ? item.variantId : null
      );
      if (!gid) {
        itemError = "Each item needs a valid variantId.";
        break;
      }
      if (!seen.has(gid)) {
        seen.add(gid);
        items.push({ variantId: gid });
      }
    }
    if (itemError) {
      errors.items = itemError;
    } else {
      data.items = items;
    }
  }

  // source / listRef — analytics only; listRef is the list's public ref, logged-in owners only
  data.source = body.source === "list" ? "list" : "drawer";
  data.listRef = data.source === "list" && isLoggedIn && typeof body.listRef === "string" &&
    LIST_REF_RE.test(body.listRef) ? body.listRef : null;

  // groupVoting — optional boolean, but disabled if 5 personal voters or if setting is off
  const maxPersonalVoters = 5;
  const voterCount = data.voterNames ? data.voterNames.length : 1;
  if (!settings.allowGroupLinks) {
    // Server setting disables group links
    data.groupVoting = false;
  } else if (body.groupVoting === true && voterCount >= maxPersonalVoters) {
    // Can't have group link if already at max personal voters
    data.groupVoting = false;
  } else {
    data.groupVoting = body.groupVoting === true;
  }

  // hidePrices — optional boolean, but ignored if setting is off
  if (!settings.allowHidePrices) {
    data.hidePrices = false;
  } else {
    data.hidePrices = body.hidePrices === true;
  }

  // maxVoters — fixed at 5 (removed user input)
  data.maxVoters = 5;

  return { data, errors };
}

// ─── Create ──────────────────────────────────────────────────────────────────

/**
 * Create a board (status SHARED) on pvb_board metaobject.
 * \`data.items\` must already be enriched with \`productId\` and \`position\`.
 *
 * The board handle = first voter's token (shareToken) for backward compat.
 * Personal voters are stored in voter_handles JSON until H05b moves them to pvb_voter.
 *
 * @param {{ shop: string, data: object, customerId: string|null, settings: object }}
 * @returns {{ board: object, shareToken: string, ownerToken: string, groupToken: string|null }}
 */
export async function createBoard({ shop, data, customerId, settings }) {
  const admin = await getAdminClient(shop);

  const ownerToken = newToken();
  const groupToken = data.groupVoting ? newToken() : null;
  const boardRef   = newBoardRef();
  const now        = new Date();
  const expiresAt  = new Date(
    now.getTime() + settings.boardExpiryDays * 24 * 60 * 60 * 1000
  );

  // Pre-compute voter tokens and avatars
  const voterNames = data.voterNames || [data.partnerFirstName];
  const usedAvatars = [];
  const voterTokens = voterNames.map((name) => {
    const token = newToken();
    const avatarKey = pickAvatar(`${token}-${name}`, usedAvatars);
    usedAvatars.push(avatarKey);
    return { token, name, avatarKey };
  });

  // First voter's token = shareToken = board handle
  const shareToken = voterTokens[0].token;
  const voterHandles = voterTokens.map(({ token }) => token);

  if (!data.creatorKey) {
    throw new Error("createBoard called without data.creatorKey");
  }

  // Prepare items JSON (id = variantId for vote/display lookup)
  const itemsJson = data.items.map((item) => ({
    id: item.variantId,
    productId: item.productId,
    variantId: item.variantId,
    position: item.position,
  }));

  // Create the board metaobject (with final voterHandles upfront)
  const boardData = {
    shop,
    boardRef,
    ownerToken,
    creatorKey: data.creatorKey,
    customerId: customerId ?? null,
    ownerFirstName: data.ownerFirstName,
    ownerEmail: data.ownerEmail ?? null,
    partnerFirstName: data.partnerFirstName,
    name: data.name,
    note: data.note ?? null,
    status: "SHARED",
    sharedAt: now,
    expiresAt,
    createdAt: now,
    hidePrices: data.hidePrices ?? false,
    groupToken,
    maxVoters: data.maxVoters ?? 5,
    items: itemsJson,
    voterHandles,
    // Only list shares write these, so drawer boards never depend on the new fields
    ...(data.source === "list" ? { source: "list", listRef: data.listRef ?? null } : {}),
  };

  try {
    await create(admin, "pvb_board", shareToken, boardData);
  } catch (err) {
    log.error("board.create_failed", { shop, code: err.code || "create_error" });
    throw err;
  }

  // Create personal voters in parallel (H05b)
  const { createPersonalVoters } = await import("./voter.server.js");
  let createdVoters;
  try {
    createdVoters = await createPersonalVoters(shop, shareToken, voterTokens);
  } catch (err) {
    // Rollback: delete the board we just created
    log.error("board.voter_create_failed", { shop, code: err.code || "voter_error" });
    try {
      await remove(admin, "pvb_board", shareToken);
    } catch {
      // Ignore cleanup error
    }
    throw err;
  }

  // No update needed - voterHandles already set in initial create

  // Return shape kept stable for callers
  const board = {
    id: shareToken, // Handle as id per rule 1
    shop,
    boardRef,
    shareToken,
    ownerToken,
    groupToken,
    creatorKey: data.creatorKey,
    customerId,
    ownerFirstName: data.ownerFirstName,
    ownerEmail: data.ownerEmail,
    partnerFirstName: data.partnerFirstName,
    name: data.name,
    note: data.note,
    status: "SHARED",
    sharedAt: now,
    expiresAt,
    createdAt: now,
    hidePrices: data.hidePrices ?? false,
    maxVoters: data.maxVoters ?? 5,
    items: itemsJson,
    voterHandles,
  };

  return {
    board,
    shareToken,
    ownerToken,
    groupToken,
    voterTokens: createdVoters,
  };
}

// ─── Queries ─────────────────────────────────────────────────────────────────

/**
 * Number of boards this creator shared in the last 24 hours.
 * Uses creator_key filter (may undercount for ~3s due to index lag; accepted per rule 6).
 */
export async function countSharesToday(shop, ck) {
  const admin = await getAdminClient(shop);
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);

  // Filter by creator_key
  const result = await findMany(admin, "pvb_board", { creatorKey: ck }, { first: 250 });

  // Count boards created in the last 24 hours
  let count = 0;
  for (const board of result.items) {
    const createdAt = board.createdAt instanceof Date ? board.createdAt : new Date(board.createdAt);
    if (createdAt >= since) {
      count++;
    }
  }
  return count;
}

/**
 * Returns the board with its items for the given share token (handle).
 * Always filters by shop. Only SHARED and VOTED boards are returned.
 * Expired boards return null per rule 7.
 *
 * Uses 30s in-memory cache to reduce API calls on hot paths.
 *
 * @returns {Promise<object|null>}
 */
export async function getBoardByShareToken(shop, token) {
  if (typeof token !== "string" || !token) return null;

  // Check cache first
  const cached = getCachedBoard(shop, token);
  if (cached) {
    // Re-validate expiry on cached board
    if (isExpired(cached)) return null;
    return cached;
  }

  const admin = await getAdminClient(shop);
  const board = await getByHandle(admin, "pvb_board", token);

  if (!board) return null;
  if (board.shop !== shop) return null;
  if (!["SHARED", "VOTED"].includes(board.status)) return null;
  if (isExpired(board)) return null;

  // Add id = handle for compatibility
  const result = {
    ...board,
    id: token,
    shareToken: token,
  };

  // Cache the result
  setCachedBoard(shop, token, result);

  return result;
}

/**
 * Returns the board with its items and voters for the given owner token.
 * Used by the results page. Always filters by shop.
 * Only SHARED and VOTED boards are returned.
 *
 * Supports two formats (rule 3):
 * - New: handle + ownerToken (handle is passed, ownerToken checked timing-safe)
 * - Old: ownerToken only (uses owner_token filter as fallback)
 *
 * @param {string} shop
 * @param {string} token - ownerToken
 * @param {string} [handle] - board handle for new format
 * @returns {Promise<object|null>}
 */
export async function getBoardByOwnerToken(shop, token, handle = null) {
  if (typeof token !== "string" || !token) return null;

  const admin = await getAdminClient(shop);
  let board = null;

  if (handle) {
    // New format: load by handle, check owner token timing-safe
    board = await getByHandle(admin, "pvb_board", handle);
    if (!board || board.shop !== shop) return null;
    if (!tokensMatch(board.ownerToken, token)) return null;
  } else {
    // Old format: filter by owner_token (may have ~3s lag after creation)
    const result = await findMany(admin, "pvb_board", { ownerToken: token }, { first: 1 });
    board = result.items[0] || null;
    if (!board || board.shop !== shop) return null;
  }

  if (!["SHARED", "VOTED"].includes(board.status)) return null;
  if (isExpired(board)) return null;

  // Get voters using getBoardVoters helper (H05b)
  const { getBoardVoters } = await import("./voter.server.js");
  const voters = await getBoardVoters(admin, handle || board.shareToken, board.voterHandles || []);

  return {
    ...board,
    id: board.shareToken || handle,
    shareToken: board.shareToken || handle,
    voters: voters.map((v) => ({
      id: v.token,
      token: v.token,
      firstName: v.firstName,
      avatarKey: v.avatarKey,
      kind: v.kind || "PERSONAL",
      completedAt: v.completedAt || null,
    })),
  };
}

/**
 * Returns the board for the given group token.
 * Used by the group join page.
 *
 * Supports two formats (rule 3):
 * - New: handle + groupToken (handle is passed, groupToken checked timing-safe)
 * - Old: groupToken only (uses group_token filter as fallback)
 *
 * @param {string} shop
 * @param {string} token - groupToken
 * @param {string} [handle] - board handle for new format
 * @returns {Promise<object|null>}
 */
export async function getBoardByGroupToken(shop, token, handle = null) {
  if (typeof token !== "string" || !token) return null;

  const admin = await getAdminClient(shop);
  let board = null;

  if (handle) {
    // New format: load by handle, check group token timing-safe
    board = await getByHandle(admin, "pvb_board", handle);
    if (!board || board.shop !== shop) return null;
    if (!tokensMatch(board.groupToken, token)) return null;
  } else {
    // Old format: filter by group_token (may have ~3s lag after creation)
    const result = await findMany(admin, "pvb_board", { groupToken: token }, { first: 1 });
    board = result.items[0] || null;
    if (!board || board.shop !== shop) return null;
  }

  if (!["SHARED", "VOTED"].includes(board.status)) return null;
  if (isExpired(board)) return null;

  // Use board.handle as shareToken (metaobject handle = shareToken)
  const actualShareToken = board.handle || handle;
  return {
    ...board,
    id: actualShareToken,
    shareToken: actualShareToken,
  };
}

/**
 * Returns the board for the given board reference.
 * Used by order attribution to find the board from cart attribute.
 * Always filters by shop. Only SHARED and VOTED boards are returned.
 * Expired boards return null per rule 7.
 *
 * Uses boardRef filter (may have ~3s index lag; accepted per rule 6).
 *
 * @param {string} shop
 * @param {string} ref - boardRef value
 * @returns {Promise<object|null>}
 */
export async function getBoardByRef(shop, ref) {
  if (typeof ref !== "string" || !ref) return null;

  const admin = await getAdminClient(shop);
  const result = await findMany(admin, "pvb_board", { boardRef: ref }, { first: 1 });
  const board = result.items[0] || null;

  if (!board) return null;
  if (board.shop !== shop) return null;
  if (!["SHARED", "VOTED"].includes(board.status)) return null;
  if (isExpired(board)) return null;

  return {
    ...board,
    id: board.handle,
    shareToken: board.handle,
  };
}

/**
 * Set partnerOpenedAt to now if it is currently null.
 * boardHandle is the shareToken (metaobject handle).
 *
 * @returns {Promise<boolean>} true if updated, false if already set
 */
export async function setPartnerOpenedAt(shop, boardHandle) {
  const admin = await getAdminClient(shop);
  const board = await getByHandle(admin, "pvb_board", boardHandle);

  if (!board) return false;
  if (board.partnerOpenedAt) return false;

  await update(admin, "pvb_board", board.id, { partnerOpenedAt: new Date() });
  invalidateBoardCache(shop, board.shareToken || board.handle);
  return true;
}



/**
 * Close a board the owner replaced while still in the share flow (old links stop working).
 * Needs the board handle and its owner token (both are in the owner's results link).
 * @returns {Promise<boolean>} true when the board was closed
 */
export async function expireBoardByOwner(shop, handle, ownerToken) {
  if (typeof handle !== "string" || typeof ownerToken !== "string" || !handle || !ownerToken) return false;
  const admin = await getAdminClient(shop);
  const board = await getByHandle(admin, "pvb_board", handle);
  if (!board || board.shop !== shop || !tokensMatch(board.ownerToken, ownerToken)) return false;
  await update(admin, "pvb_board", board.id, { expiresAt: new Date() });
  invalidateBoardCache(shop, board.shareToken || board.handle || handle);
  return true;
}

/**
 * List boards for a customer (for "Shared with..." row).
 * Filters SHARED/VOTED, sorts by sharedAt desc, returns newest `limit` boards.
 * Loads voters only for returned boards (fast path when limit=1).
 * Skips boards with malformed data (logs handleRef).
 *
 * @param {object} opts
 * @param {object} opts.admin - Admin client
 * @param {string} opts.customerId - Numeric customer ID
 * @param {string} opts.pathPrefix - App proxy path prefix for URL building
 * @param {number} [opts.limit=1] - Max boards to return (1-10, default 1; 1-20 with extended)
 * @param {boolean} [opts.extended] - My Boards page fields: name, status, expiry, loved count,
 *   order date and the partner share link (owner only)
 * @param {boolean} [opts.withVotes] - add `vs`, the per-partner vote status (first names only)
 * @param {string} [opts.shop] - Shop domain (needed for the share link when extended)
 * @returns {Promise<{ boards: object[] }>}
 */
export async function listCustomerBoards({ admin, customerId, pathPrefix, limit = 1, extended = false, shop = "", withVotes = false }) {
  const { getBoardVoters } = await import("./voter.server.js");
  const { buildOwnerResultsUrl, buildVoterUrl, buildGroupUrl } = await import("../utils/urls.server.js");
  const { tokenRef } = await import("../utils/tokens.server.js");
  const { myBoardStatus, lovedPieceCount } = await import("./my-boards.shared.js");

  // Clamp limit to 1-10 (1-50 for the My Boards page, shown 24 at a time)
  const maxBoards = Math.max(1, Math.min(extended ? 50 : 10, limit));

  // Get boards by customer_id (filter uses numeric id)
  // Note: filter index has ~3s lag; very recent boards may be missing
  const result = await findMany(admin, "pvb_board", { customerId }, { first: extended ? 50 : 20 });

  // Sort by sharedAt desc (newest first) then take maxBoards
  const sorted = result.items
    .filter((b) => b.status === "SHARED" || b.status === "VOTED")
    // Owner check on the stored id too (the filter index is not a security boundary)
    .filter((b) => String(b.customerId || "").split("/").pop() === String(customerId))
    .sort((a, b) => {
      const aTime = a.sharedAt ? new Date(a.sharedAt).getTime() : 0;
      const bTime = b.sharedAt ? new Date(b.sharedAt).getTime() : 0;
      return bTime - aTime;
    })
    .slice(0, maxBoards);

  // Order dates (extended only): from the cached shop order snapshot; missing data means "no date"
  let orders = new Map();
  if (extended && sorted.length) {
    try {
      const { getBoardSnapshot } = await import("../services/board-snapshot.server.js");
      let timer;
      const snap = await Promise.race([
        getBoardSnapshot(shop),
        new Promise((resolve) => { timer = setTimeout(() => resolve(null), 4000); }),
      ]);
      clearTimeout(timer);
      if (snap && snap.orderByBoard) orders = snap.orderByBoard;
      else log.warn("listCustomerBoards.orders_timeout", {});
    } catch {
      log.warn("listCustomerBoards.orders_unavailable", {});
    }
  }

  // Build response - load voters only for the boards we return
  const boards = [];
  for (const board of sorted) {
    try {
      // Validate items array (skip malformed boards)
      if (!Array.isArray(board.items)) {
        log.warn("listCustomerBoards.skip_malformed", {
          handleRef: tokenRef(board.handle),
          reason: "items_not_array",
        });
        continue;
      }

      // A closed board (replaced before it was sent) is not live status
      if (withVotes && board.expiresAt && new Date(board.expiresAt) <= new Date()) continue;

      const voters = await getBoardVoters(admin, board.handle, board.voterHandles || []);
      const personalVoters = voters.filter((v) => v.kind === "PERSONAL");

      const row = {
        boardRef: board.boardRef,
        voterNames: personalVoters.map((v) => v.firstName).filter(Boolean),
        voterAvatars: personalVoters.map((v) => v.avatarKey).filter(Boolean),
        // Live status for the wishlist button (withVotes only): first name, loved count, pieces voted, finish time
        ...(withVotes ? { vs: personalVoters.filter((v) => v.firstName).map((v) => ({
          n: v.firstName,
          l: Object.values(v.votes || {}).filter((x) => x && x.verdict === "LOVE").length,
          d: Object.keys(v.votes || {}).length,
          t: board.items.length,
          c: v.completedAt ? new Date(v.completedAt).toISOString() : null,
        })) } : {}),
        hasGroupLink: !!board.groupToken,
        itemCount: board.items.length,
        sharedAt: board.sharedAt,
        resultsUrl: buildOwnerResultsUrl({
          pathPrefix,
          shareToken: board.handle,
          ownerToken: board.ownerToken,
        }),
      };
      if (extended) {
        const order = orders.get(board.boardRef);
        row.name = board.name || "My Wishlist";
        row.status = myBoardStatus(board, voters, !!order);
        row.expiresAt = board.expiresAt || null;
        row.orderedAt = order ? order.createdAt || null : null;
        row.lovedCount = lovedPieceCount(voters);
        // Partner link: group link if the board has one, else the first personal voter link
        const first = personalVoters[0];
        row.shareUrl = board.groupToken
          ? buildGroupUrl({ shop, pathPrefix, shareToken: board.handle, groupToken: board.groupToken })
          : first ? buildVoterUrl({ shop, pathPrefix, voterToken: first.token }) : null;
      }
      boards.push(row);
    } catch (err) {
      // Log and skip malformed boards
      log.warn("listCustomerBoards.skip_error", {
        handleRef: tokenRef(board.handle),
        error: err.message,
      });
    }
  }

  return { boards };
}
