/**
 * Shared event processing logic.
 * Used by both proxy.api.e.jsx (App Proxy) and pixel.e.jsx (public CORS).
 */
import { createHash } from "crypto";
import { trackMany } from "../lib/analytics.server.js";
import { markButtonSeen } from "../models/settings.server.js";
import { log } from "../utils/log.server.js";


const MAX_BODY_BYTES = 2 * 1024; // 2 KB
const MAX_EVENTS_PER_REQUEST = 10;
const RATE_LIMIT_VISITOR = 120; // per visitorHash per shop per 10 min
const RATE_LIMIT_ANON = 300; // per shop per 10 min for anonymous events
const RATE_LIMIT_MINUTES = 10;


// Log once per process if salt is missing
let saltWarningLogged = false;

/**
 * Hash clientId with shop and salt server-side.
 * Returns null if clientId or salt is missing.
 */
export function hashClientId(shop, clientId) {
  const salt = process.env.APP_EVENT_SALT;
  if (!salt) {
    if (!saltWarningLogged) {
      log.warn("events.no_salt", {});
      saltWarningLogged = true;
    }
    return null;
  }
  if (!clientId) return null;
  return createHash("sha256")
    .update(shop + clientId + salt)
    .digest("hex");
}

/**
 * Parse and validate request body.
 * @returns {{ ok: boolean, body?: object, reason?: string }}
 */
export async function parseEventBody(request) {
  let rawText;
  try {
    rawText = await request.text();
  } catch {
    return { ok: false, reason: "read_failed" };
  }

  if (new TextEncoder().encode(rawText).length > MAX_BODY_BYTES) {
    return { ok: false, reason: "body_too_large" };
  }

  let body;
  try {
    body = JSON.parse(rawText);
  } catch {
    return { ok: false, reason: "parse_failed" };
  }

  return { ok: true, body };
}

// In-memory rate limit per process: key -> { windowStart, count }
const rateWindows = new Map();
const RATE_WINDOWS_MAX = 20000;

// All client events per shop, whatever the visitor (fresh client ids can't bypass it)
const RATE_LIMIT_SHOP_TOTAL = 1200;

function overLimit(key, max) {
  const now = Date.now();
  let w = rateWindows.get(key);
  if (!w || now - w.windowStart >= RATE_LIMIT_MINUTES * 60 * 1000) {
    // Evict the oldest entries (Map keeps insertion order) instead of resetting everyone
    if (!w && rateWindows.size >= RATE_WINDOWS_MAX) {
      let n = Math.ceil(RATE_WINDOWS_MAX / 10);
      for (const k of rateWindows.keys()) {
        if (n-- <= 0) break;
        rateWindows.delete(k);
      }
    }
    w = { windowStart: now, count: 0 };
    rateWindows.delete(key);
    rateWindows.set(key, w);
  }
  w.count++;
  return w.count > max;
}

/**
 * Process an array of client events (pixel or results page): rate limit, then
 * track through the analytics layer (schema checks, no tokens or emails).
 * @returns {Promise<number>} Number of events accepted
 */
export async function processEvents(shop, events) {
  if (events.length > MAX_EVENTS_PER_REQUEST) {
    log.warn("events.dropped", { shop, reason: "too_many_events" });
    return 0;
  }

  const accepted = [];
  for (const evt of events) {
    if (!evt || typeof evt !== "object" || typeof evt.type !== "string") continue;

    // Hash the client id server-side; only the hash is used
    const clientId = typeof evt.clientId === "string" ? evt.clientId : null;
    const visitorHash = hashClientId(shop, clientId);

    // Rate limit: a shop-wide cap, then per visitor if hashed or per shop for anonymous events
    if (overLimit(`t:${shop}`, RATE_LIMIT_SHOP_TOTAL)) {
      log.warn("events.dropped", { shop, reason: "rate_limit_shop" });
      continue;
    }
    if (visitorHash ? overLimit(`v:${shop}:${visitorHash}`, RATE_LIMIT_VISITOR) : overLimit(`s:${shop}`, RATE_LIMIT_ANON)) {
      log.warn("events.dropped", { shop, reason: visitorHash ? "rate_limit_visitor" : "rate_limit_anon" });
      continue;
    }

    const meta = evt.meta && typeof evt.meta === "object" ? evt.meta : {};
    accepted.push({
      type: evt.type,
      boardRef: typeof evt.boardId === "string" ? evt.boardId : undefined,
      productId: meta.productId ?? evt.productId,
      variantId: meta.variantId ?? evt.variantId,
      sessionId: visitorHash || undefined,
      meta,
    });
  }

  const recorded = trackMany(shop, accepted, { client: true });
  if (accepted.some((e) => e.type === "button_impression")) {
    // Setup guide: "theme button seen" (one settings write per hour at most)
    markButtonSeen(shop).catch((err) => log.warn("events.button_seen_failed", { shop, code: err?.code || "unknown" }));
  }
  if (recorded > 0) log.info("events.ingested", { shop, count: recorded });
  return recorded;
}
