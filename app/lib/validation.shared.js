/**
 * Shared validation patterns for wishlist items.
 * Used by routes and models to ensure consistent validation.
 */

// Shopify handles: lowercase letters, numbers, hyphens; 1-255 chars
export const HANDLE_PATTERN = /^[a-z0-9][a-z0-9-]{0,254}$/;

// Shopify IDs: numeric, 1-20 digits (routes allow any length for flexibility)
export const ID_PATTERN = /^\d{1,20}$/;

// Real Shopify IDs are 10+ digits; use for model-level validation
export const REAL_ID_PATTERN = /^\d{10,}$/;

// List IDs: "default" or "l_" + 8 lowercase alphanumeric
export const LIST_ID_PATTERN = /^(default|l_[a-z0-9]{8})$/;

// Valid save types
export const SAVE_TYPES = ["manual", "smart"];
// Fixed system list that holds Smart Save pieces (not renamable, deletable or shareable)
export const SAVED_FOR_YOU_ID = "saved-for-you";
export const SAVED_FOR_YOU_NAME = "Saved for You";
// Item routes may also read and remove pieces of the system list
export const ITEM_LIST_ID_PATTERN = /^(default|saved-for-you|l_[a-z0-9]{8})$/;

/**
 * Validate a handle against Shopify's pattern.
 * @param {string} handle
 * @returns {boolean}
 */
export function isValidHandle(handle) {
  return HANDLE_PATTERN.test(handle);
}

/**
 * Validate an ID looks like a real Shopify ID (10+ digits).
 * @param {string} id
 * @returns {boolean}
 */
export function isRealShopifyId(id) {
  return REAL_ID_PATTERN.test(id);
}

/**
 * True for a parsed JSON object body (not null, not an array).
 * @param {unknown} value
 * @returns {boolean}
 */
export function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
