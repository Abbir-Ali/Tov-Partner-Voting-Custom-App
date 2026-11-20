/**
 * Request timing helper for performance measurement.
 * Uses AsyncLocalStorage for safe concurrent request tracking.
 * Also provides per-request memoization for expensive computations.
 */

import { AsyncLocalStorage } from "async_hooks";
import { log } from "../utils/log.server.js";

const asyncStorage = new AsyncLocalStorage();

/**
 * Scrub tokens from error messages to avoid leaking secrets in logs.
 * Tokens are 32-char lowercase alphanumeric.
 */
function scrubTokens(str) {
  if (typeof str !== "string") return str;
  return str.replace(/\b[a-z0-9]{32}\b/g, "[token]");
}

/**
 * Start timing a request. Wrap the handler in this.
 * @param {string} route - Route identifier
 * @param {Function} fn - Async function to run
 * @returns {Promise<*>} - Result of fn
 */
export async function withTiming(route, fn) {
  const context = {
    route,
    start: performance.now(),
    calls: [],
    memo: new Map(), // Per-request memoization cache
  };
  return asyncStorage.run(context, async () => {
    let error = null;
    try {
      return await fn();
    } catch (err) {
      error = err;
      // Log route.error with scrubbed message and first stack line
      const stack = err.stack || "";
      const firstStackLine = stack.split("\n").find((l) => l.trim().startsWith("at ")) || "";
      log.error("route.error", {
        route: context.route,
        name: err.name || "Error",
        message: scrubTokens(err.message || ""),
        stack: scrubTokens(firstStackLine.trim()),
      });
      throw err;
    } finally {
      const totalMs = Math.round(performance.now() - context.start);
      const callCount = context.calls.length;
      const callMs = Math.round(context.calls.reduce((sum, c) => sum + c.ms, 0));

      // Log through log.server.js so it lands in logs/app.log
      log.info("timing.summary", {
        route: context.route,
        totalMs,
        callCount,
        callMs,
        calls: context.calls.map((c) => ({ name: c.name, ms: Math.round(c.ms) })),
        error: error ? error.name : null,
      });
    }
  });
}

/**
 * Record an API call in the current request context.
 * @param {string} name - Call name (e.g., "getByHandle:pvb_voter")
 * @param {number} ms - Duration in milliseconds
 */
export function recordCall(name, ms) {
  const context = asyncStorage.getStore();
  if (context) {
    context.calls.push({ name, ms });
  }
}

/**
 * Memoize a value for the current request.
 * Returns cached value if key exists, otherwise calls fn and caches result.
 * @param {string} key - Cache key
 * @param {Function} fn - Async function to compute value
 * @returns {Promise<*>} - Cached or computed value
 */
export async function memoize(key, fn) {
  const context = asyncStorage.getStore();
  if (!context) {
    // No timing context, just compute
    return fn();
  }
  if (context.memo.has(key)) {
    return context.memo.get(key);
  }
  const promise = fn();
  context.memo.set(key, promise);
  return promise;
}

/**
 * Get a memoized value if it exists (without computing).
 * @param {string} key - Cache key
 * @returns {*|undefined} - Cached value or undefined
 */
export function getMemoized(key) {
  const context = asyncStorage.getStore();
  if (!context) return undefined;
  return context.memo.get(key);
}

// Legacy exports for compatibility (no-ops when not in withTiming)
export function startTiming() {}
export function endTiming() {}
