import { authenticate } from "../shopify.server.js";
import { expireBoardByOwner } from "../models/board.server.js";
import { log } from "../utils/log.server.js";

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_BODY = 2048;
// Owner results link: .../results/<handle>/<ownerToken>
const RESULTS_RE = /\/results\/([A-Za-z0-9_-]{8,128})\/([A-Za-z0-9_-]{8,128})\/?$/;

function json(body, status = 200) {
  return Response.json(body, { status, headers: NO_STORE });
}

// POST /apps/board/api/boards/expire { resultsUrl }
// Closes the board the shopper replaced while still in the share flow.
export const action = async ({ request }) => {
  if (request.method !== "POST") return json({ ok: false, error: { code: "method" } }, 405);
  await authenticate.public.appProxy(request);

  const shop = new URL(request.url).searchParams.get("shop") ?? "";
  if (!shop) return json({ ok: false, error: { code: "setup" } }, 503);

  let body;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY) return json({ ok: false, error: { code: "invalid" } }, 400);
    body = JSON.parse(text);
  } catch {
    return json({ ok: false, error: { code: "invalid" } }, 400);
  }

  let path = "";
  try {
    path = new URL(String(body && body.resultsUrl), "https://x.invalid").pathname;
  } catch {
    return json({ ok: false, error: { code: "invalid" } }, 400);
  }
  const m = RESULTS_RE.exec(path);
  if (!m) return json({ ok: false, error: { code: "invalid" } }, 400);

  try {
    const done = await expireBoardByOwner(shop, m[1], m[2]);
    return done ? json({ ok: true }) : json({ ok: false, error: { code: "not_found" } }, 404);
  } catch {
    log.error("boards.expire_failed", { shop });
    return json({ ok: false, error: { code: "server" } }, 500);
  }
};
