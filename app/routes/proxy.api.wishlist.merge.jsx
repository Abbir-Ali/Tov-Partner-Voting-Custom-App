import { authenticate } from "../shopify.server.js";
import { getAdminClient } from "../services/admin-token.server.js";
import { getSettings } from "../models/settings.server.js";
import { mergeItems, updateSaverIndex } from "../models/wishlist.server.js";
import { withTiming } from "../lib/timing.server.js";
import { log } from "../utils/log.server.js";

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_BODY_BYTES = 50 * 1024;
const MAX_MERGE_ITEMS = 400;

// Input validation patterns
const ID_PATTERN = /^\d{1,20}$/;
const HANDLE_PATTERN = /^[a-z0-9][a-z0-9-]{0,254}$/;

// Rate limit (shared with item route via import would be better, but keep simple)
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX = 60;
const rateLimitCounters = new Map();

function toNumeric(id) {
  if (!id) return "";
  const s = String(id);
  const m = s.match(/(\d+)$/);
  return m ? m[1] : s;
}

function checkRateLimit(customerId) {
  const now = Date.now();
  let entry = rateLimitCounters.get(customerId);
  if (!entry || now - entry.windowStart >= RATE_LIMIT_WINDOW_MS) {
    entry = { windowStart: now, count: 0 };
    rateLimitCounters.set(customerId, entry);
  }
  if (entry.count >= RATE_LIMIT_MAX) return false;
  entry.count++;
  return true;
}

function json(body, status = 200, extraHeaders = {}) {
  return Response.json(body, {
    status,
    headers: { ...NO_STORE, ...extraHeaders },
  });
}

// POST /apps/board/wishlist/merge - merge guest items
export const action = async ({ request }) => {
  if (request.method !== "POST") {
    return json(
      { ok: false, error: "method_not_allowed", code: "METHOD_NOT_ALLOWED" },
      405,
      { Allow: "POST" }
    );
  }

  return withTiming("POST /wishlist/merge", async () => {
    await authenticate.public.appProxy(request);

    const url = new URL(request.url);
    const shop = url.searchParams.get("shop") ?? "";
    const customerId = url.searchParams.get("logged_in_customer_id") || null;

    if (!shop) {
      return json({ ok: false, error: "setup", code: "SETUP" }, 503);
    }

    if (!customerId) {
      return json({ ok: false, error: "not_logged_in", code: "AUTH_GUEST" }, 401);
    }

    // Rate limit (merge counts as one write)
    if (!checkRateLimit(customerId)) {
      log.warn("wishlist.rate_limited", { customerId: customerId.slice(-6) });
      return json({ ok: false, error: "rate_limited", code: "RATE_LIMITED" }, 429);
    }

    const customerGid = `gid://shopify/Customer/${customerId}`;

    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.includes("application/json")) {
      return json({ ok: false, error: "invalid", code: "INVALID_CONTENT_TYPE" }, 400);
    }

    let rawText;
    try {
      rawText = await request.text();
    } catch {
      return json({ ok: false, error: "invalid", code: "INVALID_BODY" }, 400);
    }

    if (new TextEncoder().encode(rawText).length > MAX_BODY_BYTES) {
      return json({ ok: false, error: "invalid", code: "BODY_TOO_LARGE" }, 400);
    }

    let body;
    try {
      body = JSON.parse(rawText);
    } catch {
      return json({ ok: false, error: "invalid", code: "INVALID_JSON" }, 400);
    }

    let { items } = body;

    if (!Array.isArray(items) || items.length === 0) {
      return json({ ok: false, error: "invalid", code: "INVALID_ITEMS" }, 400);
    }

    // Cap items array
    if (items.length > MAX_MERGE_ITEMS) {
      items = items.slice(0, MAX_MERGE_ITEMS);
    }

    // Validate and normalize each item
    const validItems = [];
    for (const item of items) {
      const vid = toNumeric(item.variantId);
      const pid = toNumeric(item.productId);
      const handle = String(item.handle || "").toLowerCase();

      if (!vid || !ID_PATTERN.test(vid)) continue;
      if (!pid || !ID_PATTERN.test(pid)) continue;
      if (handle && !HANDLE_PATTERN.test(handle)) continue;

      validItems.push({
        variantId: vid,
        productId: pid,
        handle,
        addedAt: item.addedAt,
        saveType: item.saveType === "smart" ? "smart" : "manual",
      });
    }

    if (validItems.length === 0) {
      return json({ ok: false, error: "invalid", code: "INVALID_ITEMS" }, 400);
    }

    const admin = await getAdminClient(shop);
    const settings = await getSettings(shop);

    if (!settings.enabled) {
      return json({ ok: false, error: "disabled", code: "DISABLED" }, 404);
    }

    const maxItems = settings.wishlistMaxItems || 200;

    const result = await mergeItems(admin, customerGid, validItems, maxItems);

    if (!result.ok) {
      const status = result.error === "CONFLICT_RETRY" ? 409 :
                     result.error === "UPSTREAM" ? 503 : 400;
      return json({ ok: false, error: result.error, code: result.error }, status);
    }

    // Update saver index for merged items (async, after response)
    if (result.data.merged > 0 && result.data.mergedItems) {
      for (const item of result.data.mergedItems) {
        updateSaverIndex(admin, item.productId, customerGid, item.variantId, "add").catch(() => {});
      }
    }

    return json({ ok: true, data: { merged: result.data.merged, duplicates: result.data.duplicates, count: result.data.count } });
  });
};
