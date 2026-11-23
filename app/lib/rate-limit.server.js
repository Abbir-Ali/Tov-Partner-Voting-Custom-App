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

// Cleanup old entries every 60s
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of counters) {
    if (now - entry.windowStart >= WINDOW_MS * 2) {
      counters.delete(key);
    }
  }
}, 60 * 1000);
