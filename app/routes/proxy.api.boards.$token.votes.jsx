/**
 * POST /apps/board/api/boards/:token/votes
 *
 * Vote API endpoint served via App Proxy.
 * :token is now the VOTER token (not board shareToken).
 * Body: { itemId: string, verdict: "LOVE"|"MAYBE"|"PASS" }
 * Max body size: 1 KB
 */

import { authenticate } from "../shopify.server.js";
import { getSettings } from "../models/settings.server.js";
import { submitVote, postProcessVote, VOTE_ERRORS } from "../models/vote.server.js";
import { log } from "../utils/log.server.js";
import { withTiming } from "../lib/timing.server.js";

const MAX_BODY_SIZE = 1024; // 1 KB
const NO_STORE = { "Cache-Control": "no-store" };

function json(body, status = 200) {
  return Response.json(body, { status, headers: NO_STORE });
}

export async function action({ request, params }) {
  return withTiming("POST /votes", async () => {
  // Only POST allowed
  if (request.method !== "POST") {
    return json({ error: { code: "method_not_allowed" } }, 405);
  }

  // Authenticate via App Proxy (signature check only)
  await authenticate.public.appProxy(request);

  const url = new URL(request.url);
  const shop = url.searchParams.get("shop") || "";

  if (!shop) {
    return json({ error: { code: VOTE_ERRORS.NOT_FOUND } }, 404);
  }

  // Check content length
  const contentLength = parseInt(request.headers.get("content-length") || "0", 10);
  if (contentLength > MAX_BODY_SIZE) {
    return json({ error: { code: VOTE_ERRORS.INVALID } }, 400);
  }

  // Parse body
  let body;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_SIZE) {
      return json({ error: { code: VOTE_ERRORS.INVALID } }, 400);
    }
    body = JSON.parse(text);
  } catch {
    return json({ error: { code: VOTE_ERRORS.INVALID } }, 400);
  }

  // Validate required fields
  const { itemId, verdict } = body || {};
  if (typeof itemId !== "string" || !itemId.trim()) {
    return json({ error: { code: VOTE_ERRORS.INVALID } }, 400);
  }

  if (typeof verdict !== "string") {
    return json({ error: { code: VOTE_ERRORS.INVALID } }, 400);
  }

  // Validate reason if provided (pass undefined when absent to preserve existing)
  const reason = body.reason;
  if (reason !== undefined && reason !== null && typeof reason !== "string") {
    return json({ error: { code: VOTE_ERRORS.INVALID } }, 400);
  }

  // Validate reasonText if provided (max 120 chars enforced server-side)
  const reasonText = body.reasonText;
  if (reasonText !== undefined && reasonText !== null && typeof reasonText !== "string") {
    return json({ error: { code: VOTE_ERRORS.INVALID } }, 400);
  }

  // Token is now the voter token
  const voterToken = params.token;
  if (!voterToken) {
    return json({ error: { code: VOTE_ERRORS.NOT_FOUND } }, 404);
  }

  // Get settings
  const settings = await getSettings(shop);

  // Submit vote: voterToken identifies the voter, not the board
  const result = await submitVote({
    shop,
    voterToken,
    itemId: itemId.trim(),
    verdict: verdict.toUpperCase(),
    reason,
    reasonText,
    settings,
  });

  if (!result.ok) {
    log.error("vote.rejected", { shop, code: result.error.code });
    return json({ error: { code: result.error.code } }, result.error.status);
  }

  log.info("vote.saved", {
    shop,
    verdict: verdict.toUpperCase(),
    voted: result.data.voted,
    total: result.data.total,
  });

  // Post-process completion (notification, events, group summary) outside the lock
  let groupSummary = null;
  if (result._postProcess) {
    groupSummary = await postProcessVote(shop, result.data);
    log.info("vote.completed", { shop, total: result.data.total });
  }

  // Build response
  const response = {
    voted: result.data.voted,
    total: result.data.total,
    complete: result.data.voterCompleted,
    counts: result.data.counts,
    groupSummary,
  };

  return json(response, 200);
  }); // withTiming
}

// No loader - POST only
export function loader() {
  return json({ error: { code: "method_not_allowed" } }, 405);
}
