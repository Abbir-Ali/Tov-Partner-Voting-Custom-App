import { authenticate } from "../shopify.server.js";
import { getAdminClient } from "../services/admin-token.server.js";
import { getSettings } from "../models/settings.server.js";
import { addItem, removeItem, updateSaverIndex } from "../models/wishlist.server.js";
import { withTiming } from "../lib/timing.server.js";
import { log } from "../utils/log.server.js";

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_BODY_BYTES = 4 * 1024;

// Rate limit: 60 writes per customer per minute
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX = 60;

// Input validation patterns
const ID_PATTERN = /^\d{1,20}$/;
const HANDLE_PATTERN = /^[a-z0-9][a-z0-9-]{0,254}$/;
const LIST_ID_PATTERN = /^[a-z0-9_-]{1,32}$/;
const SAVE_TYPES = ["manual", "smart"];

// Normalize gid to numeric
function toNumeric(id) {
  if (!id) return "";
  const s = String(id);
  const m = s.match(/(\d+)$/);
  return m ? m[1] : s;
}

// Validate wishlist item input
function validateItem(body) {
  const vid = toNumeric(body.variantId);
  const pid = toNumeric(body.productId);
  const handle = String(body.handle || "").toLowerCase();
  const saveType = body.saveType || "manual";
  const listId = body.listId || "default";

  if (!vid || !ID_PATTERN.test(vid)) return { error: "variantId" };
  if (!pid || !ID_PATTERN.test(pid)) return { error: "productId" };
  if (handle && !HANDLE_PATTERN.test(handle)) return { error: "handle" };
  if (!SAVE_TYPES.includes(saveType)) return { error: "saveType" };
  if (!LIST_ID_PATTERN.test(listId)) return { error: "listId" };

  return { ok: true, data: { variantId: vid, productId: pid, handle, saveType, listId } };
}

// In-memory rate limit counters (per customer)
const rateLimitCounters = new Map();

function json(body, status = 200, extraHeaders = {}) {
  return Response.json(body, {
    status,
    headers: { ...NO_STORE, ...extraHeaders },
  });
}

function checkRateLimit(customerId) {
  const now = Date.now();
  let entry = rateLimitCounters.get(customerId);

  if (!entry || now - entry.windowStart >= RATE_LIMIT_WINDOW_MS) {
    entry = { windowStart: now, count: 0 };
    rateLimitCounters.set(customerId, entry);
  }

  if (entry.count >= RATE_LIMIT_MAX) {
    return false;
  }

  entry.count++;
  return true;
}

// Clean up old rate limit entries periodically
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of rateLimitCounters) {
    if (now - entry.windowStart >= RATE_LIMIT_WINDOW_MS * 2) {
      rateLimitCounters.delete(key);
    }
  }
}, 60 * 1000);

// POST /apps/board/wishlist/item - add item
// DELETE /apps/board/wishlist/item - remove item
export const action = async ({ request }) => {
  const method = request.method;

  if (method === "POST") {
    return handleAdd(request);
  }

  if (method === "DELETE") {
    return handleRemove(request);
  }

  return json(
    { ok: false, error: "method_not_allowed", code: "METHOD_NOT_ALLOWED" },
    405,
    { Allow: "POST, DELETE" }
  );
};

async function handleAdd(request) {
  return withTiming("POST /wishlist/item", async () => {
    // Authenticate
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

    // Rate limit
    if (!checkRateLimit(customerId)) {
      log.warn("wishlist.rate_limited", { customerId: customerId.slice(-6) });
      return json({ ok: false, error: "rate_limited", code: "RATE_LIMITED" }, 429);
    }

    const customerGid = `gid://shopify/Customer/${customerId}`;

    // Content-type guard
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.includes("application/json")) {
      return json(
        { ok: false, error: "invalid", code: "INVALID_CONTENT_TYPE" },
        400
      );
    }

    // Read and validate body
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

    // Validate item
    const validation = validateItem(body);
    if (!validation.ok) {
      return json({ ok: false, error: "invalid", code: "INVALID_ITEM", field: validation.error }, 400);
    }
    const { variantId, productId, handle, saveType, listId } = validation.data;

    // Get admin client and settings
    const admin = await getAdminClient(shop);
    const settings = await getSettings(shop);

    if (!settings.enabled) {
      return json({ ok: false, error: "disabled", code: "DISABLED" }, 404);
    }

    const maxItems = settings.wishlistMaxItems || 200;

    // Add item
    const result = await addItem(
      admin,
      customerGid,
      { variantId, productId, handle, saveType },
      listId || "default",
      maxItems
    );

    if (!result.ok) {
      const status = result.error === "LIST_NOT_FOUND" ? 404 :
                     result.error === "CONFLICT_RETRY" ? 409 :
                     result.error === "UPSTREAM" ? 503 : 400;
      return json({ ok: false, error: result.error, code: result.error }, status);
    }

    // Update saver index async (don't wait)
    if (result.data.added) {
      const numericProductId = String(productId).replace(/^gid:\/\/shopify\/Product\//, "");
      updateSaverIndex(admin, numericProductId, customerGid, String(variantId), "add").catch(() => {
        // Logged in updateSaverIndex
      });
    }

    return json({ ok: true, data: result.data });
  });
}

async function handleRemove(request) {
  return withTiming("DELETE /wishlist/item", async () => {
    // Authenticate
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

    // Rate limit
    if (!checkRateLimit(customerId)) {
      log.warn("wishlist.rate_limited", { customerId: customerId.slice(-6) });
      return json({ ok: false, error: "rate_limited", code: "RATE_LIMITED" }, 429);
    }

    const customerGid = `gid://shopify/Customer/${customerId}`;

    // Content-type guard
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.includes("application/json")) {
      return json(
        { ok: false, error: "invalid", code: "INVALID_CONTENT_TYPE" },
        400
      );
    }

    // Read and validate body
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

    const vid = toNumeric(body.variantId);
    const pid = toNumeric(body.productId);
    const listId = body.listId || "default";

    if (!vid || !ID_PATTERN.test(vid)) {
      return json({ ok: false, error: "invalid", code: "INVALID_ITEM", field: "variantId" }, 400);
    }
    if (!LIST_ID_PATTERN.test(listId)) {
      return json({ ok: false, error: "invalid", code: "INVALID_ITEM", field: "listId" }, 400);
    }

    // Get admin client and settings
    const admin = await getAdminClient(shop);
    const settings = await getSettings(shop);

    if (!settings.enabled) {
      return json({ ok: false, error: "disabled", code: "DISABLED" }, 404);
    }

    // Remove item
    const result = await removeItem(admin, customerGid, vid, listId);

    if (!result.ok) {
      const status = result.error === "LIST_NOT_FOUND" ? 404 :
                     result.error === "CONFLICT_RETRY" ? 409 :
                     result.error === "UPSTREAM" ? 503 : 400;
      return json({ ok: false, error: result.error, code: result.error }, status);
    }

    // Update saver index async (don't wait)
    if (result.data.removed && pid && ID_PATTERN.test(pid)) {
      updateSaverIndex(admin, pid, customerGid, vid, "remove").catch(
        () => {
          // Logged in updateSaverIndex
        }
      );
    }

    return json({ ok: true, data: result.data });
  });
}
