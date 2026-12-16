import { authenticate } from "../shopify.server.js";
import { getAdminClient } from "../services/admin-token.server.js";
import { getSettings } from "../models/settings.server.js";
import { getExcluded } from "../services/excluded.server.js";
import { addItem, resolveHandles, removeItem, changeVariant, updateSaverIndex, isInAnyList } from "../models/wishlist.server.js";
import { fetchVariants } from "../services/products.server.js";
import { withTiming } from "../lib/timing.server.js";
import { checkWrite } from "../lib/rate-limit.server.js";
import { log } from "../utils/log.server.js";
import { fireWishlistAdded } from "../services/notify.server.js";
import { ID_PATTERN, HANDLE_PATTERN, LIST_ID_PATTERN, ITEM_LIST_ID_PATTERN, SAVE_TYPES, isPlainObject } from "../lib/validation.shared.js";

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_BODY_BYTES = 4 * 1024;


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

function json(body, status = 200, extraHeaders = {}) {
  return Response.json(body, {
    status,
    headers: { ...NO_STORE, ...extraHeaders },
  });
}

// POST /apps/board/wishlist/item - add item
// DELETE /apps/board/wishlist/item - remove item
// PATCH /apps/board/wishlist/item - change saved variant (Select Variant)
export const action = async ({ request }) => {
  const method = request.method;

  if (method === "PATCH") {
    return handleChange(request);
  }

  if (method === "POST") {
    return handleAdd(request);
  }

  if (method === "DELETE") {
    return handleRemove(request);
  }

  return json(
    { ok: false, error: "method_not_allowed", code: "METHOD_NOT_ALLOWED" },
    405,
    { Allow: "POST, DELETE, PATCH" }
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
    if (!checkWrite(customerId)) {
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
    if (!isPlainObject(body)) {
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

    // Excluded products (tag or gift card) are never saved
    const excl = await getExcluded(admin, shop, settings);
    if (excl.has(productId)) return json({ ok: false, error: "excluded", code: "EXCLUDED" }, 400);

    // Client sent no handle: fill it from the variant
    const entry = { variantId, productId, handle, saveType };
    if (!handle) await resolveHandles(admin, [entry]);

    // Add item
    const result = await addItem(
      admin,
      customerGid,
      entry,
      listId || "default",
      maxItems,
      excl
    );

    if (!result.ok) {
      const status = result.error === "LIST_NOT_FOUND" ? 404 :
                     (result.error === "CONFLICT_RETRY" || result.error === "WRITE_GUARD") ? 409 :
                     result.error === "UPSTREAM" ? 503 : 400;
      return json({ ok: false, error: result.error, code: result.error }, status);
    }

    // Update saver index async (only on first add to any list)
    if (result.data.added) {
      const numericProductId = String(productId).replace(/^gid:\/\/shopify\/Product\//, "");
      // Check if this is the first entry of this variant (saver index tracks products, not variants per list)
      isInAnyList(admin, customerGid, variantId).then(({ listIds }) => {
        // If the variant is only in one list now (the one we just added to), update saver index
        if (listIds.length === 1) {
          updateSaverIndex(admin, numericProductId, customerGid, String(variantId), "add").catch(() => {});
        }
      }).catch(() => {});

      // Klaviyo event, fire and forget: never changes the response
      // A move out of Saved for You is not a new save
      if (!result.data.moved) fireWishlistAdded(shop, admin, customerGid, { variantId, listId: result.data.listId || listId || "default", saveType }).catch(() => {});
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
    if (!checkWrite(customerId)) {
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
    if (!isPlainObject(body)) {
      return json({ ok: false, error: "invalid", code: "INVALID_JSON" }, 400);
    }

    const vid = toNumeric(body.variantId);
    const pid = toNumeric(body.productId);
    const listId = body.listId || "default";

    if (!vid || !ID_PATTERN.test(vid)) {
      return json({ ok: false, error: "invalid", code: "INVALID_ITEM", field: "variantId" }, 400);
    }
    if (!ITEM_LIST_ID_PATTERN.test(listId)) {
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
                     (result.error === "CONFLICT_RETRY" || result.error === "WRITE_GUARD") ? 409 :
                     result.error === "UPSTREAM" ? 503 : 400;
      return json({ ok: false, error: result.error, code: result.error }, status);
    }

    // Update saver index async (only on last remove from all lists)
    if (result.data.removed && pid && ID_PATTERN.test(pid)) {
      // Check if the variant is still in any list
      isInAnyList(admin, customerGid, vid).then(({ inAnyList }) => {
        if (!inAnyList) {
          updateSaverIndex(admin, pid, customerGid, vid, "remove").catch(() => {});
        }
      }).catch(() => {});
    }

    return json({ ok: true, data: result.data });
  });
}

const CHANGE_STATUS = {
  LIST_NOT_FOUND: 404,
  ITEM_NOT_FOUND: 404,
  VARIANT_MISMATCH: 400,
  INVALID_ITEM: 400,
  CONFLICT_RETRY: 409,
  WRITE_GUARD: 409,
  UPSTREAM: 503,
};

// Body { listId, variantId, newVariantId }. The new variant must exist and
// belong to the same product. Lock + compareDigest live in the model.
async function handleChange(request) {
  return withTiming("PATCH /wishlist/item", async () => {
    await authenticate.public.appProxy(request);

    const url = new URL(request.url);
    const shop = url.searchParams.get("shop") ?? "";
    const customerId = url.searchParams.get("logged_in_customer_id") || null;

    if (!shop) return json({ ok: false, error: "setup", code: "SETUP" }, 503);
    if (!customerId) return json({ ok: false, error: "not_logged_in", code: "AUTH_GUEST" }, 401);
    if (!checkWrite(customerId)) {
      log.warn("wishlist.rate_limited");
      return json({ ok: false, error: "rate_limited", code: "RATE_LIMITED" }, 429);
    }

    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.includes("application/json")) {
      return json({ ok: false, error: "invalid", code: "INVALID_CONTENT_TYPE" }, 400);
    }

    let body;
    try {
      const rawText = await request.text();
      if (new TextEncoder().encode(rawText).length > MAX_BODY_BYTES) {
        return json({ ok: false, error: "invalid", code: "BODY_TOO_LARGE" }, 400);
      }
      body = JSON.parse(rawText);
    } catch {
      return json({ ok: false, error: "invalid", code: "INVALID_JSON" }, 400);
    }
    if (!isPlainObject(body)) return json({ ok: false, error: "invalid", code: "INVALID_JSON" }, 400);

    const vid = toNumeric(body.variantId);
    const newVid = toNumeric(body.newVariantId);
    const listId = body.listId || "default";
    if (!vid || !ID_PATTERN.test(vid)) {
      return json({ ok: false, error: "invalid", code: "INVALID_ITEM", field: "variantId" }, 400);
    }
    if (!newVid || !ID_PATTERN.test(newVid)) {
      return json({ ok: false, error: "invalid", code: "INVALID_ITEM", field: "newVariantId" }, 400);
    }
    if (!ITEM_LIST_ID_PATTERN.test(listId)) {
      return json({ ok: false, error: "invalid", code: "INVALID_ITEM", field: "listId" }, 400);
    }

    try {
      const admin = await getAdminClient(shop);
      const settings = await getSettings(shop);
      if (!settings.enabled) return json({ ok: false, error: "disabled", code: "DISABLED" }, 404);

      // Unknown variant: 400 before touching the wishlist
      let newPid = null;
      if (newVid !== vid) {
        const gid = `gid://shopify/ProductVariant/${newVid}`;
        const variants = await fetchVariants(admin, [gid]);
        newPid = toNumeric(variants.get(gid)?.productId);
        if (!newPid) return json({ ok: false, error: "VARIANT_NOT_FOUND", code: "VARIANT_NOT_FOUND" }, 400);
        if ((await getExcluded(admin, shop, settings)).has(newPid)) return json({ ok: false, error: "excluded", code: "EXCLUDED" }, 400);
      }

      const customerGid = `gid://shopify/Customer/${customerId}`;
      const result = await changeVariant(admin, customerGid, listId, vid, newVid, newPid);
      if (!result.ok) {
        return json({ ok: false, error: result.error, code: result.error }, CHANGE_STATUS[result.error] || 400);
      }

      // Saver index follows the variant (async, after response)
      if (result.data.changed) {
        const pid = result.data.productId;
        updateSaverIndex(admin, pid, customerGid, newVid, "add").catch(() => {});
        isInAnyList(admin, customerGid, vid).then(({ inAnyList }) => {
          if (!inAnyList) updateSaverIndex(admin, pid, customerGid, vid, "remove").catch(() => {});
        }).catch(() => {});
      }

      return json({ ok: true, data: result.data });
    } catch (err) {
      if (err instanceof Response) throw err;
      log.error("wishlist.change_upstream", { code: err?.code || "unknown" });
      return json({ ok: false, error: "upstream", code: "UPSTREAM" }, 503);
    }
  });
}
