import crypto from "node:crypto";

/**
 * Returns a 192-bit URL-safe random token.
 * Lowercased because Shopify metaobject handles are always lowercase.
 * @returns {string} 32-char base64url token (lowercase)
 */
export function newToken() {
  return crypto.randomBytes(24).toString("base64url").toLowerCase();
}

/**
 * Returns a stable sha256 hex key namespaced by kind.
 * @param {string} shop  - myshopify domain
 * @param {"customer"|"email"} kind
 * @param {string} value - customer GID or lowercased email
 */
export function creatorKey(shop, kind, value) {
  return crypto
    .createHash("sha256")
    .update(`${shop}:${kind}:${value}`)
    .digest("hex");
}

/**
 * Returns first 8 chars of sha256 hash for safe logging.
 * Tokens are secrets; use this ref instead of the token itself.
 * @param {string} token - The secret token
 * @returns {string} 8-char hex prefix
 */
export function tokenRef(token) {
  if (!token) return "none";
  return crypto.createHash("sha256").update(token).digest("hex").slice(0, 8);
}
