import { authenticate } from "../shopify.server.js";
import { getAdminClient } from "../services/admin-token.server.js";
import { getByHandle, update } from "../lib/store.server.js";
import { tokensMatch, tokenRef } from "../utils/tokens.server.js";
import { withTiming } from "../lib/timing.server.js";
import { checkWrite } from "../lib/rate-limit.server.js";
import { log } from "../utils/log.server.js";
import { listCustomerBoards } from "../models/board.server.js";

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_BODY_BYTES = 4 * 1024;

// Token format: 32-char lowercase alphanumeric (from newToken)
const TOKEN_REGEX = /^[a-z0-9]{32}$/;

// Claim-specific rate limit: 10 per minute (on top of shared 60/min)
const CLAIM_WINDOW_MS = 60 * 1000;
const CLAIM_MAX = 10;
const claimCounters = new Map();

function checkClaimRateLimit(customerId) {
  const now = Date.now();
  let entry = claimCounters.get(customerId);

  if (!entry || now - entry.windowStart >= CLAIM_WINDOW_MS) {
    entry = { windowStart: now, count: 0 };
    claimCounters.set(customerId, entry);
  }

  if (entry.count >= CLAIM_MAX) {
    return false;
  }

  entry.count++;
  return true;
}

// Clean up old claim rate limit entries
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of claimCounters) {
    if (now - entry.windowStart >= CLAIM_WINDOW_MS * 2) {
      claimCounters.delete(key);
    }
  }
}, 60 * 1000);

function json(body, status = 200, extraHeaders = {}) {
  return Response.json(body, {
    status,
    headers: { ...NO_STORE, ...extraHeaders },
  });
}

// GET /apps/board/api/my-boards (via App Proxy)
// Returns the customer's boards for the "Shared with..." row
export const loader = async ({ request }) => {
  return withTiming("GET /my-boards", async () => {
    await authenticate.public.appProxy(request);

    const url = new URL(request.url);
    const shop = url.searchParams.get("shop") ?? "";
    const pathPrefix = url.searchParams.get("path_prefix") ?? "";
    const customerId = url.searchParams.get("logged_in_customer_id") || null;
    const limitParam = url.searchParams.get("limit");
    const limit = limitParam ? parseInt(limitParam, 10) : 1;

    if (!shop) {
      return json({ ok: false, error: "setup", code: "SETUP" }, 503);
    }

    // Guest: cannot see boards
    if (!customerId) {
      return json({ ok: false, error: "not_logged_in", code: "AUTH_GUEST" }, 401);
    }

    // Page refresh after a new share: same owner-only data as the My Boards page
    const extended = url.searchParams.get("extended") === "1";
    // The drawer's My Second Opinions pill: first-name vote status per partner
    const withVotes = url.searchParams.get("votes") === "1";

    let boards;
    try {
      const admin = await getAdminClient(shop);
      ({ boards } = await listCustomerBoards({ admin, customerId, pathPrefix, limit, extended, shop, withVotes }));
    } catch (err) {
      log.error("my-boards.list_failed", { shop, code: err.code || "unknown" });
      return json({ ok: false, error: "server_error", code: "SERVER" }, 500);
    }

    log.info("my-boards.list", { shop, customerId, count: boards.length });

    return json({ ok: true, data: { boards } });
  });
};

// POST /apps/board/api/my-boards/claim
// Claim guest boards by handle + ownerToken pairs
export const action = async ({ request }) => {
  if (request.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed", code: "METHOD" }, 405);
  }

  // Check content-type
  const contentType = request.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    return json({ ok: false, error: "invalid_content_type", code: "CONTENT_TYPE" }, 400);
  }

  // Check body size
  const contentLength = parseInt(request.headers.get("content-length") || "0", 10);
  if (contentLength > MAX_BODY_BYTES) {
    return json({ ok: false, error: "body_too_large", code: "BODY_SIZE" }, 413);
  }

  return withTiming("POST /my-boards/claim", async () => {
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

    // Shared rate limit check
    if (!checkWrite(customerId)) {
      return json({ ok: false, error: "rate_limited", code: "RATE_LIMITED" }, 429);
    }

    // Claim-specific rate limit (additional layer)
    if (!checkClaimRateLimit(customerId)) {
      return json({ ok: false, error: "rate_limited", code: "RATE_LIMITED" }, 429);
    }

    const customerGid = `gid://shopify/Customer/${customerId}`;

    let body;
    try {
      body = await request.json();
    } catch {
      return json({ ok: false, error: "invalid_json", code: "INVALID_JSON" }, 400);
    }

    const { boards } = body;

    // Validate boards array: [{handle, ownerToken}, ...]
    if (!Array.isArray(boards) || boards.length === 0) {
      return json({ ok: false, error: "no_boards", code: "NO_BOARDS" }, 400);
    }
    if (boards.length > 10) {
      return json({ ok: false, error: "too_many_boards", code: "TOO_MANY" }, 400);
    }
    for (const item of boards) {
      if (!item || typeof item !== "object") {
        return json({ ok: false, error: "invalid_board_format", code: "INVALID_FORMAT" }, 400);
      }
      const { handle, ownerToken } = item;
      if (typeof handle !== "string" || !TOKEN_REGEX.test(handle)) {
        return json({ ok: false, error: "invalid_handle_format", code: "INVALID_HANDLE" }, 400);
      }
      if (typeof ownerToken !== "string" || !TOKEN_REGEX.test(ownerToken)) {
        return json({ ok: false, error: "invalid_token_format", code: "INVALID_TOKEN" }, 400);
      }
    }

    const admin = await getAdminClient(shop);
    let claimed = 0;
    let skipped = 0;
    const acceptedPaths = [];

    for (const { handle, ownerToken, path } of boards) {
      // Load board by handle
      const board = await getByHandle(admin, "pvb_board", handle);

      if (!board || board.shop !== shop) {
        log.info("my-boards.claim_not_found", { shop, handleRef: tokenRef(handle) });
        skipped++;
        continue;
      }

      // Timing-safe owner token check
      if (!tokensMatch(board.ownerToken, ownerToken)) {
        log.info("my-boards.claim_token_mismatch", { shop, handleRef: tokenRef(handle) });
        skipped++;
        continue;
      }

      // Build path if not provided
      const resultPath = path || `/results/${handle}/${ownerToken}`;

      if (board.customerId) {
        // Already owned - check if by this customer (still counts as accepted)
        if (board.customerId === customerGid || board.customerId === customerId) {
          acceptedPaths.push(resultPath);
        }
        log.info("my-boards.claim_already_owned", { shop, handleRef: tokenRef(handle) });
        skipped++;
        continue;
      }

      // Claim it (update requires metaobject GID)
      await update(admin, "pvb_board", board.id, { customerId: customerGid });
      log.info("my-boards.claimed", { shop, handleRef: tokenRef(handle), customerId });
      claimed++;
      acceptedPaths.push(resultPath);
    }

    log.info("my-boards.claim_result", { shop, customerId, claimed, skipped });

    return json({ ok: true, data: { claimed, skipped, acceptedPaths } });
  });
};
