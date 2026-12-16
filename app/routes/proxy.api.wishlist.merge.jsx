import { authenticate } from "../shopify.server.js";
import { getAdminClient } from "../services/admin-token.server.js";
import { getSettings } from "../models/settings.server.js";
import { getExcluded } from "../services/excluded.server.js";
import { mergeItems, resolveHandles, updateSaverIndex } from "../models/wishlist.server.js";
import { withTiming } from "../lib/timing.server.js";
import { checkWrite } from "../lib/rate-limit.server.js";
import { log } from "../utils/log.server.js";
import { ID_PATTERN, HANDLE_PATTERN, isPlainObject } from "../lib/validation.shared.js";

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_BODY_BYTES = 50 * 1024;
const MAX_MERGE_ITEMS = 400;


function toNumeric(id) {
  if (!id) return "";
  const s = String(id);
  const m = s.match(/(\d+)$/);
  return m ? m[1] : s;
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
    if (!checkWrite(customerId)) {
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
    if (!isPlainObject(body)) {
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
      if (!isPlainObject(item)) continue;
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

    // Excluded products (tag or gift card) are skipped; the rest still merge
    const excl = await getExcluded(admin, shop, settings);
    const allowed = validItems.filter((i) => !excl.has(i.productId));
    // Nothing allowed: nothing is written, and the guest copy is done (it would never merge)
    if (allowed.length === 0) return json({ ok: true, data: { merged: 0, mergedItems: [], excluded: validItems.length } });

    await resolveHandles(admin, allowed);
    const result = await mergeItems(admin, customerGid, allowed, maxItems, excl);

    if (!result.ok) {
      const status = result.error === "CONFLICT_RETRY" ? 409 :
                     result.error === "UPSTREAM" ? 503 : 400;
      return json({ ok: false, error: result.error, code: result.error }, status);
    }

    // Update saver index for first adds only (async, sequential, no extra reads)
    const firstAdds = (result.data.mergedItems || []).filter((i) => i.firstAdd);
    if (firstAdds.length) {
      (async () => {
        for (const item of firstAdds) {
          await updateSaverIndex(admin, item.productId, customerGid, item.variantId, "add");
        }
      })().catch(() => {});
    }

    return json({ ok: true, data: { merged: result.data.merged, duplicates: result.data.duplicates, count: result.data.count } });
  });
};
