import { authenticate } from "../shopify.server.js";
import { getAdminClient } from "../services/admin-token.server.js";
import { getSettings } from "../models/settings.server.js";
import {
  createList,
  renameList,
  deleteList,
  getLists,
} from "../models/wishlist.server.js";
import { withTiming } from "../lib/timing.server.js";
import { checkWrite } from "../lib/rate-limit.server.js";
import { log } from "../utils/log.server.js";
import { LIST_ID_PATTERN } from "../lib/validation.shared.js";

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_BODY_BYTES = 4 * 1024;

function json(body, status = 200, extraHeaders = {}) {
  return Response.json(body, {
    status,
    headers: { ...NO_STORE, ...extraHeaders },
  });
}

// GET /apps/board/wishlist/list - get all lists
export const loader = async ({ request }) => {
  return withTiming("GET /wishlist/list", async () => {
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

    const result = await getLists(admin, customerGid);

    if (!result.ok) {
      return json({ ok: false, error: result.error, code: result.error }, 500);
    }

    return json({
      ok: true,
      data: {
        lists: result.data.lists,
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
  return withTiming("POST /wishlist/list", async () => {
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

    if (!checkWrite(customerId)) {
      log.warn("list.rate_limited", { customerId: customerId.slice(-6) });
      return json({ ok: false, error: "rate_limited", code: "RATE_LIMITED" }, 429);
    }

    const customerGid = `gid://shopify/Customer/${customerId}`;

    // Content-type guard
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.includes("application/json")) {
      return json({ ok: false, error: "invalid", code: "INVALID_CONTENT_TYPE" }, 400);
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
  return withTiming("PATCH /wishlist/list", async () => {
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

    if (!checkWrite(customerId)) {
      log.warn("list.rate_limited", { customerId: customerId.slice(-6) });
      return json({ ok: false, error: "rate_limited", code: "RATE_LIMITED" }, 429);
    }

    const customerGid = `gid://shopify/Customer/${customerId}`;

    // Content-type guard
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.includes("application/json")) {
      return json({ ok: false, error: "invalid", code: "INVALID_CONTENT_TYPE" }, 400);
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

    const { id, name, visibility } = body;

    // Block visibility changes for now
    if (visibility !== undefined) {
      return json({ ok: false, error: "not_yet", code: "NOT_YET" }, 400);
    }

    if (typeof id !== "string" || !LIST_ID_PATTERN.test(id)) {
      return json({ ok: false, error: "invalid", code: "INVALID_LIST_ID" }, 400);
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

async function handleDelete(request) {
  return withTiming("DELETE /wishlist/list", async () => {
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

    if (!checkWrite(customerId)) {
      log.warn("list.rate_limited", { customerId: customerId.slice(-6) });
      return json({ ok: false, error: "rate_limited", code: "RATE_LIMITED" }, 429);
    }

    const customerGid = `gid://shopify/Customer/${customerId}`;

    // Content-type guard
    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.includes("application/json")) {
      return json({ ok: false, error: "invalid", code: "INVALID_CONTENT_TYPE" }, 400);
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

    // Note: saver index updates should be handled for removed items
    // but deleteList removes all items at once, so we skip for now
    // (the items are gone from lists, saver index will be stale until next add/remove)

    return json({ ok: true, data: result.data });
  });
}
