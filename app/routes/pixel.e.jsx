/**
 * Public pixel events endpoint: POST /pixel/e
 * CORS-enabled for Web Pixel (can't use App Proxy).
 * Validates shop is installed and pixelKey matches.
 */
import { timingSafeEqual } from "crypto";
import { getPixelState } from "../models/settings.server.js";
import { parseEventBody, processEvents } from "../services/events.server.js";
import { log } from "../utils/log.server.js";

// CORS headers for all responses
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
};

/**
 * Verify pixelKey matches for this shop.
 * Uses settings cache (60s TTL) so no Admin API call per event.
 * After uninstall, getPixelState may fail (no token); treat as invalid.
 * @returns {Promise<boolean>}
 */
async function verifyShopKey(shop, key) {
  if (!shop || !key) return false;

  let state;
  try {
    // Get pixelKey from cache (via settings model)
    state = await getPixelState(shop);
  } catch {
    // After uninstall: no token, can't read metaobject
    log.warn("events.pixel_no_token", { shop });
    return false;
  }
  if (!state?.pixelKey) return false;

  // Constant-time comparison to avoid timing oracle on the per-shop secret
  const enc = new TextEncoder();
  const a = enc.encode(state.pixelKey);
  const b = enc.encode(key);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

// Handle OPTIONS preflight
export const loader = async ({ request }) => {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  return new Response(null, { status: 405, headers: CORS_HEADERS });
};

// Handle POST events
export const action = async ({ request }) => {
  // CORS preflight handled by loader, but also accept OPTIONS here
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: CORS_HEADERS });
  }

  // Parse body
  const parsed = await parseEventBody(request);
  if (!parsed.ok) {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const body = parsed.body;

  // Extract shop and key from body
  const shop = typeof body.shop === "string" ? body.shop : null;
  const key = typeof body.key === "string" ? body.key : null;

  // Verify shop is installed and key matches
  const valid = await verifyShopKey(shop, key);
  if (!valid) {
    log.warn("events.pixel_auth_failed", { shop: shop || "unknown" });
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  // Accept single event or array; extract events data
  const events = Array.isArray(body.events)
    ? body.events
    : body.type
      ? [body]
      : [];

  try {
    await processEvents(shop, events);
  } catch {
    // Never expose errors to the pixel; always 204
    log.warn("events.process_failed", { shop, code: "unhandled" });
  }

  // Always respond 204 quickly
  return new Response(null, { status: 204, headers: CORS_HEADERS });
};
