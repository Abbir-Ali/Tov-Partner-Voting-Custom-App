import crypto from "node:crypto";

/**
 * Returns a 32-char alphanumeric token (~165 bits entropy).
 * Uses [a-z0-9] only for safe metaobject handles.
 * @returns {string} 32-char lowercase alphanumeric token
 */
export function newToken() {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  const len = 32;
  let result = "";
  // Rejection sampling to avoid modulo bias
  while (result.length < len) {
    const byte = crypto.randomBytes(1)[0];
    // 256 / 36 = 7.1, so accept bytes < 252 (7 * 36) for uniform distribution
    if (byte < 252) {
      result += chars[byte % 36];
    }
  }
  return result;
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

/**
 * Timing-safe token comparison.
 * @param {string} a - First token
 * @param {string} b - Second token
 * @returns {boolean} True if tokens match
 */
export function tokensMatch(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  const enc = new TextEncoder();
  return crypto.timingSafeEqual(enc.encode(a), enc.encode(b));
}
