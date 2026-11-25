/**
 * Shared rate limit for wishlist write operations.
 * Used by item, merge, list, and claim routes.
 */

import { log } from "../utils/log.server.js";

// 60 writes per customer per minute
const WINDOW_MS = 60 * 1000;
const MAX_WRITES = 60;

// In-memory counters per customer
const counters = new Map();

/**
 * Check and consume a write slot. Returns true if allowed, false if rate limited.
 * @param {string} customerId - Customer ID (numeric string or GID)
 * @returns {boolean}
 */
export function checkWrite(customerId) {
  const now = Date.now();
  let entry = counters.get(customerId);

  if (!entry || now - entry.windowStart >= WINDOW_MS) {
    entry = { windowStart: now, count: 0 };
    counters.set(customerId, entry);
  }

  if (entry.count >= MAX_WRITES) {
    log.warn("rate_limit.write_exceeded", { customerId: customerId.slice(-6) });
    return false;
  }

  entry.count++;
  return true;
}

// Public list page: 60 requests per IP per minute
export const PUBLIC_PAGE_MAX = 60;
const pageCounters = new Map();
const PAGE_COUNTERS_MAX = 10000;

/**
 * Client IP of an app proxy request. Shopify forwards the shopper's IP as the
 * first entry of X-Forwarded-For; X-Real-IP is a fallback for other proxies.
 * @param {Request} request
 * @returns {{ip: string, from: string}}
 */
export function clientIp(request) {
  const fwd = request.headers.get("x-forwarded-for");
  const parts = fwd ? fwd.split(",") : [];
  const first = parts.length ? parts[0].trim() : "";
  if (first) return { ip: first, from: `x-forwarded-for:${parts.length}` };
  const real = (request.headers.get("x-real-ip") || "").trim();
  if (real) return { ip: real, from: "x-real-ip" };
  return { ip: "unknown", from: "none" };
}

/**
 * Count one public list page request. Returns false when over the limit.
 * @param {string} ip
 * @returns {boolean}
 */
export function checkPublicPage(ip) {
  const now = Date.now();
  let entry = pageCounters.get(ip);
  // Bound memory if many addresses arrive in one window
  if (!entry && pageCounters.size >= PAGE_COUNTERS_MAX) pageCounters.clear();
  if (!entry || now - entry.windowStart >= WINDOW_MS) {
    entry = { windowStart: now, count: 0 };
    pageCounters.set(ip, entry);
  }
  entry.count++;
  return entry.count <= PUBLIC_PAGE_MAX;
}

// Cleanup old entries every 60s (unref so scripts can exit)
setInterval(() => {
  const now = Date.now();
  for (const map of [counters, pageCounters]) {
    for (const [key, entry] of map) {
      if (now - entry.windowStart >= WINDOW_MS * 2) map.delete(key);
    }
  }
}, 60 * 1000).unref?.();
