import { authenticate } from "../shopify.server.js";
import { getAdminClient } from "../services/admin-token.server.js";
import { getSettings } from "../models/settings.server.js";
import { getExcluded } from "../services/excluded.server.js";
import {
  updateSaverIndex,
  createList,
  renameList,
  deleteList,
  getLists,
} from "../models/wishlist.server.js";
import { makePublic, makePrivate, rotateLink } from "../models/public-list.server.js";
import { track } from "../lib/analytics.server.js";
import { withTiming } from "../lib/timing.server.js";
import { checkWrite } from "../lib/rate-limit.server.js";
import { log } from "../utils/log.server.js";
import { fireWishlistShared } from "../services/notify.server.js";
import { ID_PATTERN, LIST_ID_PATTERN, isPlainObject } from "../lib/validation.shared.js";

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_BODY_BYTES = 4 * 1024;

function json(body, status = 200, extraHeaders = {}) {
  return Response.json(body, {
    status,
    headers: { ...NO_STORE, ...extraHeaders },
  });
}

// Run a handler; Admin API failures become 503, auth responses pass through
function guarded(label, fn) {
  return withTiming(label, async () => {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof Response) throw err;
      log.error("list.upstream_error", { route: label, code: err?.code || "unknown" });
      return json({ ok: false, error: "upstream", code: "UPSTREAM" }, 503);
    }
  });
}

/**
 * Shared checks for list writes: auth, shop, login, rate limit, JSON body.
 * @returns {Promise<{response: Response} | {shop: string, customerGid: string, body: Object}>}
 */
async function readWriteRequest(request) {
  await authenticate.public.appProxy(request);

  const url = new URL(request.url);
  const shop = url.searchParams.get("shop") ?? "";
  const customerId = url.searchParams.get("logged_in_customer_id") || null;

  if (!shop) {
    return { response: json({ ok: false, error: "setup", code: "SETUP" }, 503) };
  }
  if (!customerId) {
    return { response: json({ ok: false, error: "not_logged_in", code: "AUTH_GUEST" }, 401) };
  }
  if (!checkWrite(customerId)) {
    log.warn("list.rate_limited");
    return { response: json({ ok: false, error: "rate_limited", code: "RATE_LIMITED" }, 429) };
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    return { response: json({ ok: false, error: "invalid", code: "INVALID_CONTENT_TYPE" }, 400) };
  }

  let rawText;
  try {
    rawText = await request.text();
  } catch {
    return { response: json({ ok: false, error: "invalid", code: "INVALID_BODY" }, 400) };
  }
  if (new TextEncoder().encode(rawText).length > MAX_BODY_BYTES) {
    return { response: json({ ok: false, error: "invalid", code: "BODY_TOO_LARGE" }, 400) };
  }

  let body;
  try {
    body = JSON.parse(rawText);
  } catch {
    return { response: json({ ok: false, error: "invalid", code: "INVALID_JSON" }, 400) };
  }
  if (!isPlainObject(body)) {
    return { response: json({ ok: false, error: "invalid", code: "INVALID_JSON" }, 400) };
  }

  return { shop, customerGid: `gid://shopify/Customer/${customerId}`, body };
}

// GET /apps/board/wishlist/list - get all lists
export const loader = async ({ request }) => {
  return guarded("GET /wishlist/list", async () => {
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

    const customerGid = `gid://shopify/Customer/${customerId}`;
    const admin = await getAdminClient(shop);
    const settings = await getSettings(shop);

    if (!settings.enabled) {
      return json({ ok: false, error: "disabled", code: "DISABLED" }, 404);
    }

    // Optional ?variantId= adds per-list membership (picker)
    const variantParam = url.searchParams.get("variantId") || "";
    const variantId = ID_PATTERN.test(variantParam) ? variantParam : null;
    const result = await getLists(admin, customerGid, variantId, await getExcluded(admin, shop, settings));

    if (!result.ok) {
      return json({ ok: false, error: result.error, code: result.error }, 500);
    }

    return json({
      ok: true,
      data: {
        lists: result.data.lists,
        ...(result.data.saved ? { saved: true } : {}),
        maxLists: settings.wishlistMaxLists || 10,
      },
    });
  });
};

// POST /apps/board/wishlist/list - create list
// PATCH /apps/board/wishlist/list - rename list
// DELETE /apps/board/wishlist/list - delete list
export const action = async ({ request }) => {
  const method = request.method;

  if (method === "POST") {
    return handleCreate(request);
  }

  if (method === "PATCH") {
    return handleRename(request);
  }

  if (method === "DELETE") {
    return handleDelete(request);
  }

  return json(
    { ok: false, error: "method_not_allowed", code: "METHOD_NOT_ALLOWED" },
    405,
    { Allow: "GET, POST, PATCH, DELETE" }
  );
};

async function handleCreate(request) {
  return guarded("POST /wishlist/list", async () => {
    const req = await readWriteRequest(request);
    if (req.response) return req.response;
    const { shop, customerGid, body } = req;

    const { name } = body;
    if (typeof name !== "string") {
      return json({ ok: false, error: "invalid", code: "INVALID_NAME", reason: "name required" }, 400);
    }

    const admin = await getAdminClient(shop);
    const settings = await getSettings(shop);

    if (!settings.enabled) {
      return json({ ok: false, error: "disabled", code: "DISABLED" }, 404);
    }

    const maxLists = settings.wishlistMaxLists || 10;
    const result = await createList(admin, customerGid, name, maxLists);

    if (!result.ok) {
      const status =
        result.error === "LIST_LIMIT" ? 409 :
        result.error === "LIST_NAME_TAKEN" ? 409 :
        result.error === "INVALID_NAME" ? 400 :
        result.error === "CONFLICT_RETRY" ? 409 :
        result.error === "UPSTREAM" ? 503 : 400;
      return json({
        ok: false,
        error: result.error,
        code: result.error,
        reason: result.reason || undefined,
      }, status);
    }

    return json({ ok: true, data: result.data });
  });
}

async function handleRename(request) {
  return guarded("PATCH /wishlist/list", async () => {
    const req = await readWriteRequest(request);
    if (req.response) return req.response;
    const { shop, customerGid, body } = req;

    const { id, name, visibility, rotate } = body;

    if (typeof id !== "string" || !LIST_ID_PATTERN.test(id)) {
      return json({ ok: false, error: "invalid", code: "INVALID_LIST_ID" }, 400);
    }

    // Public / private, or a new share link
    if (visibility !== undefined || rotate !== undefined) {
      return handleSharing({ shop, customerGid, id, visibility, rotate });
    }

    if (typeof name !== "string") {
      return json({ ok: false, error: "invalid", code: "INVALID_NAME", reason: "name required" }, 400);
    }

    const admin = await getAdminClient(shop);
    const settings = await getSettings(shop);

    if (!settings.enabled) {
      return json({ ok: false, error: "disabled", code: "DISABLED" }, 404);
    }

    const result = await renameList(admin, customerGid, id, name);

    if (!result.ok) {
      const status =
        result.error === "LIST_NOT_FOUND" ? 404 :
        result.error === "LIST_NAME_TAKEN" ? 409 :
        result.error === "INVALID_NAME" ? 400 :
        result.error === "CONFLICT_RETRY" ? 409 :
        result.error === "UPSTREAM" ? 503 : 400;
      return json({
        ok: false,
        error: result.error,
        code: result.error,
        reason: result.reason || undefined,
      }, status);
    }

    return json({ ok: true, data: result.data });
  });
}

const SHARE_EVENTS = { public: "list_share_public", private: "list_unshare", rotate: "list_link_rotated" };

async function handleSharing({ shop, customerGid, id, visibility, rotate }) {
  const mode = rotate === true && visibility === undefined ? "rotate"
    : rotate === undefined && (visibility === "public" || visibility === "private") ? visibility
    : null;
  if (!mode) {
    return json({ ok: false, error: "invalid", code: "INVALID_VISIBILITY" }, 400);
  }

  const admin = await getAdminClient(shop);
  const settings = await getSettings(shop);
  // Making a list private stays possible while the app is off
  if (!settings.enabled && mode !== "private") {
    return json({ ok: false, error: "disabled", code: "DISABLED" }, 404);
  }

  const run = mode === "public" ? makePublic : mode === "private" ? makePrivate : rotateLink;
  const result = await run(admin, customerGid, id);

  if (!result.ok) {
    const status =
      result.error === "LIST_NOT_FOUND" ? 404 :
      result.error === "NOT_PUBLIC" ? 409 :
      result.error === "CONFLICT_RETRY" ? 409 :
      result.error === "UPSTREAM" ? 503 : 400;
    return json({ ok: false, error: result.error, code: result.error }, status);
  }

  const { list, changed, listRef } = result.data;
  if (changed) {
    // listRef only: never the share token
    track(shop, { type: SHARE_EVENTS[mode], listRef });
    // Klaviyo event, fire and forget: never changes the response
    if (mode === "public") fireWishlistShared(shop, admin, customerGid, { listId: id }).catch(() => {});
  }
  return json({ ok: true, data: { list } });
}

async function handleDelete(request) {
  return guarded("DELETE /wishlist/list", async () => {
    const req = await readWriteRequest(request);
    if (req.response) return req.response;
    const { shop, customerGid, body } = req;

    const { id } = body;

    if (typeof id !== "string" || !LIST_ID_PATTERN.test(id)) {
      return json({ ok: false, error: "invalid", code: "INVALID_LIST_ID" }, 400);
    }

    const admin = await getAdminClient(shop);
    const settings = await getSettings(shop);

    if (!settings.enabled) {
      return json({ ok: false, error: "disabled", code: "DISABLED" }, 404);
    }

    const result = await deleteList(admin, customerGid, id);

    if (!result.ok) {
      const status =
        result.error === "LIST_NOT_FOUND" ? 404 :
        result.error === "DEFAULT_LIST" ? 400 :
        result.error === "CONFLICT_RETRY" ? 409 :
        result.error === "UPSTREAM" ? 503 : 400;
      return json({ ok: false, error: result.error, code: result.error }, status);
    }

    // Drop items that left every list from the saver index (after response)
    const { orphanedItems, ...data } = result.data;
    dropFromSaverIndex(admin, customerGid, orphanedItems);

    return json({ ok: true, data });
  });
}

// Sequential so a large list does not burst the Admin API
function dropFromSaverIndex(admin, customerGid, items = []) {
  (async () => {
    for (const item of items) {
      if (!item.productId) continue;
      await updateSaverIndex(admin, item.productId, customerGid, item.variantId, "remove");
    }
  })().catch(() => {});
}
