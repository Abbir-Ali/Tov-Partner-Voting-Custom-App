/**
 * DELETE /apps/board/api/boards/:token/votes/:itemId
 *
 * Undo a single vote. Called by the vote page when the voter taps Undo.
 * Idempotent: returns 200 even if the vote does not exist.
 */

import { authenticate } from "../shopify.server.js";
import { deleteVote, VOTE_ERRORS } from "../models/vote.server.js";
import { log } from "../utils/log.server.js";

const NO_STORE = { "Cache-Control": "no-store" };

function json(body, status = 200) {
  return Response.json(body, { status, headers: NO_STORE });
}

export async function action({ request, params }) {
  if (request.method !== "DELETE") {
    return json({ error: { code: "method_not_allowed" } }, 405);
  }

  // Authenticate via App Proxy (signature check only)
  await authenticate.public.appProxy(request);

  const url = new URL(request.url);
  const shop = url.searchParams.get("shop") || "";

  if (!shop) {
    return json({ error: { code: VOTE_ERRORS.NOT_FOUND } }, 404);
  }

  const { token: voterToken, itemId } = params;
  if (!voterToken || !itemId) {
    return json({ error: { code: VOTE_ERRORS.INVALID } }, 400);
  }

  const result = await deleteVote({ shop, voterToken, itemId });

  if (!result.ok) {
    log.error("vote.undo_rejected", { shop, code: result.error.code });
    return json({ error: { code: result.error.code } }, result.error.status);
  }

  log.info("vote.undone", { shop });
  return json({ ok: true }, 200);
}

export function loader() {
  return json({ error: { code: "method_not_allowed" } }, 405);
}
