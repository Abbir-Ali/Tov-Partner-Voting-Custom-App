import { authenticate } from "../shopify.server.js";
import { getAdminClient } from "../services/admin-token.server.js";
import { getSettings } from "../models/settings.server.js";
import {
  validateCreateInput,
  createBoard,
  countSharesToday,
} from "../models/board.server.js";
import { fetchVariants, splitShareable } from "../services/products.server.js";
import { creatorKey } from "../utils/tokens.server.js";
import { buildOwnerResultsUrl, buildVoterUrl, buildGroupUrl } from "../utils/urls.server.js";
import { track } from "../lib/analytics.server.js";
import { withTiming } from "../lib/timing.server.js";
import { log } from "../utils/log.server.js";

const NO_STORE       = { "Cache-Control": "no-store" };
const MAX_BODY_BYTES = 20 * 1024;

function json(body, status = 200, extraHeaders = {}) {
  return Response.json(body, {
    status,
    headers: { ...NO_STORE, ...extraHeaders },
  });
}

// Action only — POST /apps/board/api/boards (via App Proxy → /proxy/api/boards)
export const action = async ({ request }) => {
  return withTiming("POST /boards", async () => {
  // Reject non-POST
  if (request.method !== "POST") {
    return json({ error: { code: "method_not_allowed" } }, 405, { Allow: "POST" });
  }

  // Authenticate the Shopify-signed proxy request (signature check only)
  await authenticate.public.appProxy(request);

  const url        = new URL(request.url);
  const shop       = url.searchParams.get("shop") ?? "";
  const pathPrefix = url.searchParams.get("path_prefix") ?? "";
  const customerId = url.searchParams.get("logged_in_customer_id") || null;
  const isLoggedIn = !!customerId;

  if (!shop) {
    return json({ error: { code: "setup" } }, 503);
  }

  // Get admin client via client credentials token
  const admin = await getAdminClient(shop);

  // Check feature flag
  const settings = await getSettings(shop);
  if (!settings.enabled) {
    return json({ error: { code: "disabled" } }, 404);
  }

  // Content-type guard
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    return json(
      { error: { code: "invalid", message: "Content-Type must be application/json." } },
      400
    );
  }

  // Read body as text, check actual UTF-8 byte length, then parse
  let rawText;
  try {
    rawText = await request.text();
  } catch {
    return json({ error: { code: "invalid", message: "Could not read request body." } }, 400);
  }
  if (new TextEncoder().encode(rawText).length > MAX_BODY_BYTES) {
    return json({ error: { code: "invalid", message: "Request body is too large." } }, 400);
  }

  let body;
  try {
    body = JSON.parse(rawText);
  } catch {
    return json({ error: { code: "invalid", message: "Could not parse JSON body." } }, 400);
  }

  // 1. Validate fields (email required for guests even when notifications off)
  const { data, errors } = validateCreateInput(body, settings, { isLoggedIn });
  if (Object.keys(errors).length > 0) {
    log.error("board.create_rejected", { shop, code: "invalid" });
    return json({ error: { code: "invalid", fields: errors } }, 400);
  }

  // 2. Daily share limit — DB only, before hitting the Admin API
  // Creator: namespaced by kind so customer IDs and emails never collide
  const ck = isLoggedIn
    ? creatorKey(shop, "customer", customerId)
    : creatorKey(shop, "email",    data.ownerEmail);
  data.creatorKey = ck;

  const count = await countSharesToday(shop, ck);
  if (count >= settings.maxSharesPerDay) {
    log.error("board.create_rejected", { shop, code: "limit" });
    return json(
      {
        error: {
          code:    "limit",
          message: "You've shared the most boards allowed today. Try again tomorrow.",
        },
      },
      429
    );
  }

  // 3. Fetch variant details from the Admin API
  const variantGids = data.items.map((i) => i.variantId);
  let variants;
  try {
    variants = await fetchVariants(admin, variantGids);
  } catch (err) {
    // Log only the sanitized code, never err.message (may leak stack/PII).
    log.error("board.create_upstream", { code: err.code ?? "unknown" });
    return json(
      {
        error: {
          code:    "upstream",
          message: "We couldn't check those pieces right now. Try again in a moment.",
        },
      },
      502
    );
  }

  // 4. Eligibility: share the rest and report what was left out; refuse only if nothing is left
  const { items: shareable, skipped } = splitShareable(data.items, variants, settings);
  if (shareable.length === 0) {
    log.error("board.create_rejected", { shop, code: "ineligible" });
    return json({ error: { code: "ineligible", items: skipped } }, 400);
  }
  if (skipped.length > 0) log.info("board.items_skipped", { shop, skipped: skipped.length });
  data.items = shareable;

  // 5. Enrich items with productId and position
  data.items = data.items.map((item, i) => ({
    variantId: item.variantId,
    productId: variants.get(item.variantId).productId,
    position:  i,
  }));

  // 6. Create the board
  const { board, shareToken, ownerToken, groupToken, voterTokens } = await createBoard({
    shop, data, customerId, settings,
  });

  log.info("board.created", { shop, items: data.items.length, group: !!groupToken });

  // Record analytics event
  track(shop, { type: "board_shared", boardRef: board.boardRef });
  if (data.source === "list") {
    track(shop, {
      type: "list_to_board",
      boardRef: board.boardRef,
      listRef: data.listRef || undefined,
      meta: { itemCount: data.items.length },
    });
  }

  // Build links array for response
  // voterTokens returns { token, firstName, avatarKey } from createPersonalVoters
  const links = voterTokens.map(({ firstName, token, avatarKey }) => ({
    name: firstName,
    url: buildVoterUrl({ shop, pathPrefix, voterToken: token }),
    kind: "personal",
    avatarKey: avatarKey || "ava",
  }));

  if (groupToken) {
    links.push({
      name: null,
      url: buildGroupUrl({ shop, pathPrefix, shareToken, groupToken }),
      kind: "group",
    });
  }

  // Rule 2: Never send boardId to someone who doesn't already have it.
  // Rule 3: Owner link = handle + ownerToken, group link = handle + groupToken.
  // The shareToken IS the board handle (first voter's token).
  const response = {
    boardRef:   board.boardRef, // Public 16-char identifier for share_channel events
    shareUrl:   buildVoterUrl({ shop, pathPrefix, voterToken: shareToken }), // First voter's link for backward compat
    resultsUrl: buildOwnerResultsUrl({ shop, pathPrefix, shareToken, ownerToken }),
    expiresAt:  board.expiresAt,
    notify:     settings.notificationsEnabled !== false,
    links,
    skipped, // Pieces left out (excluded, sold out, gone); empty when all were shared
  };

  // Include group link when enabled (backward compat)
  if (groupToken) {
    response.groupUrl = buildGroupUrl({ shop, pathPrefix, shareToken, groupToken });
  }

  return json(response, 201);
  }); // withTiming
};
