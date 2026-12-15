/**
 * Settings model on pvb_settings metaobject.
 * One entry per shop, handle "main".
 *
 * Keeps all 15 original exports with the same names, arguments and return shapes.
 * Routes do not need changes.
 */

import { getAdminClient } from "../services/admin-token.server.js";
import { getByHandle, upsert } from "../lib/store.server.js";
import { DEFAULT_COPY, LIMITS } from "./settings.shared.js";
import { DEFAULT_PASS_CHIPS, DEFAULT_MAYBE_CHIPS } from "./reasons.shared.js";
import { encrypt } from "../utils/crypto.server.js";
import { addBuyerTag } from "../services/customer-tag.server.js";
import { recordCall } from "../lib/timing.server.js";

// Default setup guide state
const DEFAULT_SETUP_GUIDE = {
  dismissed: false,
  steps: {
    themeButton: false,
    klaviyoConnected: false,
    reasonChipsReviewed: false,
    copyCustomized: false,
    sidekickEnabled: false,
  },
};

// Re-export so server-only callers that already import from here keep working.
export { DEFAULT_COPY, LIMITS };

// ---------------------------------------------------------------------------
// In-memory cache (60s TTL)
// ---------------------------------------------------------------------------

const CACHE_TTL_MS = 60_000;

/**
 * @type {Map<string, {data: object, expires: number}>}
 */
const settingsCache = new Map();

/**
 * Clear cached settings for a shop. Used by tests and uninstall webhook.
 */
export function clearSettingsCache(shop) {
  settingsCache.delete(shop);
}

/**
 * Get cached settings or null if expired/missing.
 */
function getCached(shop) {
  const entry = settingsCache.get(shop);
  if (!entry) return null;
  if (Date.now() > entry.expires) {
    settingsCache.delete(shop);
    return null;
  }
  return entry.data;
}

/**
 * Set cache for a shop.
 */
function setCache(shop, data) {
  settingsCache.set(shop, {
    data,
    expires: Date.now() + CACHE_TTL_MS,
  });
}

// ---------------------------------------------------------------------------
// Default settings (returned when no metaobject exists)
// ---------------------------------------------------------------------------

function getDefaultSettings() {
  return {
    enabled: false,
    boardExpiryDays: 30,
    maxItemsPerBoard: 12,
    maxSharesPerDay: 10,
    notificationsEnabled: true,
    askReasons: true,
    excludeTag: "pvb-exclude",
    buyerTag: "pvb-board-buyer",
    allowHidePrices: true,
    hidePricesDefault: false,
    allowGroupLinks: true,
    copy: { ...DEFAULT_COPY },
    reasonChips: {
      pass: DEFAULT_PASS_CHIPS.map((c) => ({ ...c })),
      maybe: DEFAULT_MAYBE_CHIPS.map((c) => ({ ...c })),
    },
    setupGuide: { ...DEFAULT_SETUP_GUIDE, steps: { ...DEFAULT_SETUP_GUIDE.steps } },
    klaviyoKeyEncrypted: null,
    klaviyoKeyLast4: null,
    klaviyoConnectedAt: null,
    // Pixel fields
    pixelId: null,
    pixelSyncedAt: null,
    pixelKey: null,
    pixelIngestUrl: null,
    // Wishlist limits
    wishlistMaxItems: 200,
    wishlistMaxLists: 10,
    // Where every "Browse Pieces" link goes (path or https link)
    browseLink: "/collections/all",
    // Smart Save: off until the merchant turns it on
    smartSaveEnabled: false,
    smartSaveThreshold: 3,
    // Second Opinion launch: New badge until this date (YYYY-MM-DD), prompt after saves
    newBadgeUntil: "2027-01-26",
    momentPromptEnabled: true,
    // Wishlist alerts: off until the merchant turns them on
    wishlistAlertsEnabled: false,
    priceDropMinPercent: 10,
    lowStockThreshold: 5,
    alertCooldownDays: 7,
    // Storefront sync fields
    storefrontSyncedVersion: null,
    storefrontSyncedAt: null,
    updatedAt: null,
  };
}

/**
 * Merge stored row with defaults.
 * copy keys with empty-string values fall back to DEFAULT_COPY.
 * reasonChips defaults to the standard chip lists.
 */
function mergeWithDefaults(row) {
  const defaults = getDefaultSettings();

  if (!row) return defaults;

  // Merge copy: use defaults for empty strings
  const savedCopy = row.copy && typeof row.copy === "object" ? row.copy : {};
  const mergedCopy = {
    ...DEFAULT_COPY,
    ...Object.fromEntries(
      Object.entries(savedCopy).filter(
        ([k, v]) => k in DEFAULT_COPY && typeof v === "string" && v.trim() !== ""
      )
    ),
  };

  // Merge reasonChips
  let reasonChips = defaults.reasonChips;
  if (row.reasonChips && typeof row.reasonChips === "object") {
    const saved = row.reasonChips;
    if (Array.isArray(saved.pass) && Array.isArray(saved.maybe)) {
      reasonChips = { pass: saved.pass, maybe: saved.maybe };
    }
  }

  // Merge setupGuide
  const savedGuide = row.setupGuide && typeof row.setupGuide === "object" ? row.setupGuide : {};
  const setupGuide = {
    ...DEFAULT_SETUP_GUIDE,
    ...savedGuide,
    steps: {
      ...DEFAULT_SETUP_GUIDE.steps,
      ...(savedGuide.steps || {}),
    },
  };

  return {
    ...defaults,
    ...row,
    copy: mergedCopy,
    reasonChips,
    setupGuide,
  };
}

// ---------------------------------------------------------------------------
// Main getSettings
// ---------------------------------------------------------------------------

/**
 * Returns settings for a shop merged with defaults.
 * Uses in-memory cache (60s TTL) for performance.
 * Does NOT create the metaobject if it doesn't exist.
 */
export async function getSettings(shop) {
  // Check cache first
  const cached = getCached(shop);
  if (cached) {
    recordCall("getSettings:cache_hit", 0);
    return cached;
  }

  // Read from metaobject (getByHandle records its own timing)
  const admin = await getAdminClient(shop);
  const row = await getByHandle(admin, "pvb_settings", "main");

  const merged = mergeWithDefaults(row);
  setCache(shop, merged);
  return merged;
}

/**
 * Get setup guide state, merging saved with defaults.
 */
export async function getSetupGuide(shop) {
  const settings = await getSettings(shop);
  return settings.setupGuide;
}

/**
 * Update a single setup guide step.
 */
export async function updateSetupGuideStep(shop, stepKey, value) {
  const current = await getSetupGuide(shop);
  current.steps[stepKey] = value;
  return saveSettings(shop, { setupGuide: current });
}

/**
 * Dismiss the setup guide.
 */
export async function dismissSetupGuide(shop) {
  const current = await getSetupGuide(shop);
  current.dismissed = true;
  return saveSettings(shop, { setupGuide: current });
}

// ---------------------------------------------------------------------------
// Validation functions (pure, unchanged)
// ---------------------------------------------------------------------------

/**
 * Pure validation function.
 * @param {Record<string, unknown>} input – flat object from formData
 * @returns {{ data: object, errors: Record<string, string> }}
 */
export function validateSettings(input) {
  const errors = {};
  const data = {};

  // Booleans — switches send "on" when checked, absent (null) when not.
  const parseBool = (v) => v === "on" || v === "true" || v === true;
  data.enabled = parseBool(input.enabled);
  data.notificationsEnabled = parseBool(input.notificationsEnabled);
  data.askReasons = parseBool(input.askReasons);

  // Integers within ranges.
  const validateInt = (key, raw, [min, max]) => {
    const trimmed = String(raw ?? "").trim();
    const n = parseInt(trimmed, 10);
    if (!Number.isInteger(n) || String(n) !== trimmed || n < min || n > max) {
      errors[key] = `Must be a whole number between ${min} and ${max}.`;
      return null;
    }
    return n;
  };
  data.boardExpiryDays = validateInt("boardExpiryDays", input.boardExpiryDays, LIMITS.boardExpiryDays);
  data.maxItemsPerBoard = validateInt("maxItemsPerBoard", input.maxItemsPerBoard, LIMITS.maxItemsPerBoard);
  data.maxSharesPerDay = validateInt("maxSharesPerDay", input.maxSharesPerDay, LIMITS.maxSharesPerDay);

  // excludeTag — letters, numbers, hyphens, underscores only.
  const tag = String(input.excludeTag ?? "").trim();
  if (tag.length > LIMITS.excludeTagMaxLength) {
    errors.excludeTag = `Must be ${LIMITS.excludeTagMaxLength} characters or fewer.`;
  } else if (tag !== "" && !/^[a-zA-Z0-9_-]+$/.test(tag)) {
    errors.excludeTag = "Only letters, numbers, hyphens, and underscores are allowed.";
  } else {
    data.excludeTag = tag;
  }

  // buyerTag — same rules as excludeTag, empty = don't tag
  const buyerTagVal = String(input.buyerTag ?? "").trim();
  if (buyerTagVal.length > LIMITS.excludeTagMaxLength) {
    errors.buyerTag = `Must be ${LIMITS.excludeTagMaxLength} characters or fewer.`;
  } else if (buyerTagVal !== "" && !/^[a-zA-Z0-9_-]+$/.test(buyerTagVal)) {
    errors.buyerTag = "Only letters, numbers, hyphens, and underscores are allowed.";
  } else {
    data.buyerTag = buyerTagVal;
  }

  // copy — only known keys; trimmed; within max length.
  const copy = {};
  for (const key of Object.keys(DEFAULT_COPY)) {
    const val = String(input[`copy.${key}`] ?? "").trim();
    if (val.length > LIMITS.copyMaxLength) {
      errors[`copy.${key}`] = `Must be ${LIMITS.copyMaxLength} characters or fewer.`;
    } else {
      copy[key] = val;
    }
  }
  // Reject unknown copy keys.
  for (const key of Object.keys(input)) {
    if (key.startsWith("copy.") && !(key.slice(5) in DEFAULT_COPY)) {
      errors[key] = "Unknown copy key.";
    }
  }
  data.copy = copy;

  return { data, errors };
}

/**
 * Validate general settings (a subset of fields).
 */
export function validateGeneralSettings(input) {
  const errors = {};
  const data = {};

  const parseBool = (v) => v === "on" || v === "true" || v === true;
  data.enabled = parseBool(input.enabled);
  data.allowHidePrices = parseBool(input.allowHidePrices);
  data.hidePricesDefault = parseBool(input.hidePricesDefault);
  data.allowGroupLinks = parseBool(input.allowGroupLinks);

  const validateInt = (key, raw, [min, max]) => {
    const trimmed = String(raw ?? "").trim();
    const n = parseInt(trimmed, 10);
    if (!Number.isInteger(n) || String(n) !== trimmed || n < min || n > max) {
      errors[key] = `Must be a whole number between ${min} and ${max}.`;
      return null;
    }
    return n;
  };
  data.boardExpiryDays = validateInt("boardExpiryDays", input.boardExpiryDays, LIMITS.boardExpiryDays);
  data.maxItemsPerBoard = validateInt("maxItemsPerBoard", input.maxItemsPerBoard, LIMITS.maxItemsPerBoard);
  data.maxSharesPerDay = validateInt("maxSharesPerDay", input.maxSharesPerDay, LIMITS.maxSharesPerDay);

  // Wishlist limits
  if (input.wishlistMaxItems !== undefined) {
    data.wishlistMaxItems = validateInt("wishlistMaxItems", input.wishlistMaxItems, LIMITS.wishlistMaxItems);
  }
  if (input.wishlistMaxLists !== undefined) {
    data.wishlistMaxLists = validateInt("wishlistMaxLists", input.wishlistMaxLists, LIMITS.wishlistMaxLists);
  }

  // Browse link: a store path or an https link; empty resets to all products
  if (input.browseLink !== undefined && input.browseLink !== null) {
    const v = String(input.browseLink).trim();
    if (!v) data.browseLink = "/collections/all";
    else if (v.length <= 200 && (/^\/(?!\/)[\w\-./%?=&]*$/.test(v) || /^https:\/\/[^\s"'<>]+$/i.test(v))) data.browseLink = v;
    else errors.browseLink = "Use a path like /collections/all or a full https:// link.";
  }

  // Smart Save
  if (input.smartSaveEnabled !== undefined) {
    data.smartSaveEnabled = parseBool(input.smartSaveEnabled);
  }
  if (input.smartSaveThreshold !== undefined) {
    data.smartSaveThreshold = validateInt("smartSaveThreshold", input.smartSaveThreshold, LIMITS.smartSaveThreshold);
  }

  // Second Opinion launch
  if (input.newBadgeUntil !== undefined && input.newBadgeUntil !== null) {
    const v = String(input.newBadgeUntil).trim();
    if (v === "" || /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))) data.newBadgeUntil = v;
    else errors.newBadgeUntil = "Use a date like 2027-01-26, or leave empty to hide the badge.";
  }
  if (input.momentPromptEnabled !== undefined) {
    data.momentPromptEnabled = parseBool(input.momentPromptEnabled);
  }

  // Wishlist alerts
  if (input.wishlistAlertsEnabled !== undefined) {
    data.wishlistAlertsEnabled = parseBool(input.wishlistAlertsEnabled);
  }
  for (const key of ["priceDropMinPercent", "lowStockThreshold", "alertCooldownDays"]) {
    if (input[key] !== undefined) {
      data[key] = validateInt(key, input[key], LIMITS[key]);
    }
  }

  const tag = String(input.excludeTag ?? "").trim();
  if (tag.length > LIMITS.excludeTagMaxLength) {
    errors.excludeTag = `Must be ${LIMITS.excludeTagMaxLength} characters or fewer.`;
  } else if (tag !== "" && !/^[a-zA-Z0-9_-]+$/.test(tag)) {
    errors.excludeTag = "Only letters, numbers, hyphens, and underscores are allowed.";
  } else {
    data.excludeTag = tag;
  }

  return { data, errors };
}

/**
 * Validate vote page copy settings.
 */
export function validateVotePageSettings(input) {
  const errors = {};
  const copy = {};

  for (const key of Object.keys(DEFAULT_COPY)) {
    const val = String(input[`copy.${key}`] ?? "").trim();
    if (val.length > LIMITS.copyMaxLength) {
      errors[`copy.${key}`] = `Must be ${LIMITS.copyMaxLength} characters or fewer.`;
    } else {
      copy[key] = val;
    }
  }

  const parseBool = (v) => v === "on" || v === "true" || v === true;
  const data = {
    copy,
    askReasons: parseBool(input.askReasons),
  };

  return { data, errors };
}

/**
 * Validate notification settings.
 */
export function validateNotificationSettings(input) {
  const errors = {};
  const data = {};

  const parseBool = (v) => v === "on" || v === "true" || v === true;
  data.notificationsEnabled = parseBool(input.notificationsEnabled);

  return { data, errors };
}

/**
 * Validate customer/tagging settings.
 */
export function validateCustomerSettings(input) {
  const errors = {};
  const data = {};

  const buyerTagVal = String(input.buyerTag ?? "").trim();
  if (buyerTagVal.length > LIMITS.excludeTagMaxLength) {
    errors.buyerTag = `Must be ${LIMITS.excludeTagMaxLength} characters or fewer.`;
  } else if (buyerTagVal !== "" && !/^[a-zA-Z0-9_-]+$/.test(buyerTagVal)) {
    errors.buyerTag = "Only letters, numbers, hyphens, and underscores are allowed.";
  } else {
    data.buyerTag = buyerTagVal;
  }

  return { data, errors };
}

// Chip validation limits
const CHIP_LIMITS = {
  maxActivePerList: 8,
  labelMinLength: 2,
  labelMaxLength: 24,
  codeMaxLength: 30,
};

const CHIP_LABEL_PATTERN = /^[a-zA-Z0-9 &'-]+$/;

function generateCode(label, existingCodes) {
  let base = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, CHIP_LIMITS.codeMaxLength - 2);
  if (!base) base = "chip";

  let code = base;
  let suffix = 2;
  while (existingCodes.has(code)) {
    code = `${base}_${suffix}`;
    suffix++;
    if (suffix > 99) break;
  }
  return code.slice(0, CHIP_LIMITS.codeMaxLength);
}

/**
 * Validate and transform reasonChips input.
 */
export function validateReasonChips(input, currentChips) {
  const errors = {};
  const data = { pass: [], maybe: [] };

  for (const listKey of ["pass", "maybe"]) {
    const inputList = input?.[listKey];
    if (!Array.isArray(inputList)) {
      errors[`reasonChips.${listKey}`] = "Must be an array.";
      continue;
    }

    const existingMap = new Map();
    for (const chip of currentChips?.[listKey] || []) {
      if (chip.code) existingMap.set(chip.code, chip);
    }

    const newCodes = new Set();
    let activeCount = 0;

    for (let i = 0; i < inputList.length; i++) {
      const chip = inputList[i];
      const prefix = `reasonChips.${listKey}[${i}]`;

      const label = String(chip?.label ?? "").trim();
      if (label.length < CHIP_LIMITS.labelMinLength) {
        errors[`${prefix}.label`] = `Label must be at least ${CHIP_LIMITS.labelMinLength} characters.`;
        continue;
      }
      if (label.length > CHIP_LIMITS.labelMaxLength) {
        errors[`${prefix}.label`] = `Label must be ${CHIP_LIMITS.labelMaxLength} characters or fewer.`;
        continue;
      }
      if (!CHIP_LABEL_PATTERN.test(label)) {
        errors[`${prefix}.label`] = "Only letters, numbers, spaces, &, -, and ' are allowed.";
        continue;
      }

      let code = chip?.code;
      const isNew = !code || !existingMap.has(code);

      if (isNew) {
        code = generateCode(label, new Set([...existingMap.keys(), ...newCodes]));
      }

      if (newCodes.has(code)) {
        errors[`${prefix}.code`] = "Duplicate code in list.";
        continue;
      }
      newCodes.add(code);

      const active = chip?.active === true || chip?.active === "true";
      if (active) {
        activeCount++;
        if (activeCount > CHIP_LIMITS.maxActivePerList) {
          errors[`${prefix}.active`] = `Maximum ${CHIP_LIMITS.maxActivePerList} active chips per list.`;
          continue;
        }
      }

      data[listKey].push({ code, label, active });
    }
  }

  return { data, errors };
}

// ---------------------------------------------------------------------------
// Save settings (upsert to metaobject)
// ---------------------------------------------------------------------------

/**
 * Save settings to pvb_settings metaobject.
 * Creates the entry on first save; if create fails (TAKEN), reads and updates.
 * Partial writes: only sends changed fields.
 */
export async function saveSettings(shop, data) {
  const admin = await getAdminClient(shop);

  // Always include shop field
  const toSave = { shop, ...data };

  // Upsert (metaobjectUpsert creates if missing, updates if exists)
  const result = await upsert(admin, "pvb_settings", "main", toSave);

  // Update cache with merged result
  const merged = mergeWithDefaults(result);
  setCache(shop, merged);

  return result;
}

/**
 * Saves the Klaviyo private API key (encrypted).
 */
export async function saveKlaviyoKey(shop, plainKey) {
  const encrypted = encrypt(plainKey);
  if (!encrypted) {
    throw new Error("Encryption failed - check APP_ENCRYPTION_KEY");
  }

  const last4 = plainKey.slice(-4);

  return saveSettings(shop, {
    klaviyoKeyEncrypted: encrypted,
    klaviyoKeyLast4: last4,
    klaviyoConnectedAt: new Date(),
  });
}

/**
 * Removes the Klaviyo key from settings.
 */
export async function removeKlaviyoKey(shop) {
  return saveSettings(shop, {
    klaviyoKeyEncrypted: null,
    klaviyoKeyLast4: null,
    klaviyoConnectedAt: null,
  });
}

// ---------------------------------------------------------------------------
// Pixel state helpers (for pixel.server.js)
// ---------------------------------------------------------------------------

/**
 * Get pixel-related fields from settings.
 */
export async function getPixelState(shop) {
  const settings = await getSettings(shop);
  return {
    pixelId: settings.pixelId,
    pixelSyncedAt: settings.pixelSyncedAt,
    pixelKey: settings.pixelKey,
    pixelIngestUrl: settings.pixelIngestUrl,
  };
}

/**
 * Save pixel-related fields.
 */
export async function savePixelState(shop, fields) {
  return saveSettings(shop, fields);
}

// ---------------------------------------------------------------------------
// Storefront sync state helpers (for storefront-config.server.js)
// ---------------------------------------------------------------------------

/**
 * Get storefront sync state.
 */
export async function getStorefrontSyncState(shop) {
  const settings = await getSettings(shop);
  return {
    storefrontSyncedVersion: settings.storefrontSyncedVersion,
    storefrontSyncedAt: settings.storefrontSyncedAt,
  };
}

/**
 * Save storefront sync state.
 */
export async function saveStorefrontSyncState(shop, fields) {
  return saveSettings(shop, fields);
}

// ---------------------------------------------------------------------------
// Tag past board buyers (attributed Shopify orders, no event store)
// ---------------------------------------------------------------------------

/**
 * Tag past board buyers: customers on orders with the _pvb_board cart attribute
 * (last 60 days, from the admin board snapshot) get the buyer tag.
 * @returns {Promise<{ updated: number, guests: number, failed: number, skipped?: boolean }>}
 */
export async function tagPastBoardBuyers(shop, admin) {
  const settings = await getSettings(shop);
  if (!settings.buyerTag) {
    return { updated: 0, guests: 0, failed: 0, skipped: true };
  }

  const { getBoardSnapshot } = await import("../services/board-snapshot.server.js");
  const snapshot = await getBoardSnapshot(shop, { force: true });
  const customerIds = new Set();
  let guests = 0;
  for (const o of snapshot.attributedOrders) {
    if (o.customerId) customerIds.add(o.customerId);
    else guests++;
  }

  let updated = 0;
  let failed = 0;
  for (const customerId of customerIds) {
    const tagResult = await addBuyerTag(admin, customerId, settings.buyerTag);
    if (tagResult.ok) updated++;
    else failed++;
  }
  return { updated, guests, failed };
}

// Setup guide "theme button seen": time of the latest button impression,
// written at most once per hour per shop (in setup_guide on pvb_settings)
const BUTTON_SEEN_WRITE_MS = 60 * 60 * 1000;
const buttonSeenWrites = new Map();

/**
 * Remember that the storefront button was seen (from a button_impression event).
 * @param {string} shop
 * @returns {Promise<boolean>} true when written
 */
export async function markButtonSeen(shop) {
  const now = Date.now();
  if (now - (buttonSeenWrites.get(shop) || 0) < BUTTON_SEEN_WRITE_MS) return false;
  // Block parallel writes now; keep the hour only when the write worked
  buttonSeenWrites.set(shop, now);
  try {
    const current = await getSetupGuide(shop);
    await saveSettings(shop, { setupGuide: { ...current, buttonSeenAt: new Date(now).toISOString() } });
    return true;
  } catch (err) {
    buttonSeenWrites.delete(shop);
    throw err;
  }
}
