import { authenticate } from "../shopify.server.js";
import { getAdminClient } from "../services/admin-token.server.js";
import { setFlag } from "../models/wishlist.server.js";
import { checkWrite } from "../lib/rate-limit.server.js";
import { log } from "../utils/log.server.js";
import { isPlainObject } from "../lib/validation.shared.js";

const NO_STORE = { "Cache-Control": "no-store" };

function json(body, status = 200) {
  return Response.json(body, { status, headers: NO_STORE });
}

// POST /apps/board/api/wishlist/flag  { flag: "intro" | "seen" }
export const action = async ({ request }) => {
  if (request.method !== "POST") {
    return json({ ok: false, error: "method_not_allowed" }, 405);
  }
  await authenticate.public.appProxy(request);
  const url = new URL(request.url);
  const shop = url.searchParams.get("shop") ?? "";
  const customerId = url.searchParams.get("logged_in_customer_id") || null;
  if (!shop) return json({ ok: false, error: "setup" }, 503);
  if (!customerId) return json({ ok: false, error: "not_logged_in" }, 401);
  if (!checkWrite(customerId)) return json({ ok: false, error: "rate_limited" }, 429);

  let body;
  try {
    body = JSON.parse((await request.text()).slice(0, 512));
  } catch {
    return json({ ok: false, error: "invalid" }, 400);
  }
  if (!isPlainObject(body) || typeof body.flag !== "string") {
    return json({ ok: false, error: "invalid" }, 400);
  }
  try {
    const admin = await getAdminClient(shop);
    const res = await setFlag(admin, `gid://shopify/Customer/${customerId}`, body.flag);
    if (!res || res.ok === false) return json({ ok: false, error: res?.error || "failed" }, 400);
    return json({ ok: true });
  } catch (err) {
    log.error("wishlist.flag_failed", { code: err?.code || "unknown" });
    return json({ ok: false, error: "failed" }, 500);
  }
};

export const loader = () => json({ ok: false, error: "method_not_allowed" }, 405);
