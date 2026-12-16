import { authenticate } from "../shopify.server.js";
import { getAdminClient } from "../services/admin-token.server.js";
import { getSettings } from "../models/settings.server.js";
import { getExcluded } from "../services/excluded.server.js";
import { getWishlist } from "../models/wishlist.server.js";
import { withTiming } from "../lib/timing.server.js";

const NO_STORE = { "Cache-Control": "no-store" };

function json(body, status = 200, extraHeaders = {}) {
  return Response.json(body, {
    status,
    headers: { ...NO_STORE, ...extraHeaders },
  });
}

// GET /apps/board/wishlist (via App Proxy -> /proxy/api/wishlist)
export const loader = async ({ request }) => {
  return withTiming("GET /wishlist", async () => {
    // Authenticate the Shopify-signed proxy request
    await authenticate.public.appProxy(request);

    const url = new URL(request.url);
    const shop = url.searchParams.get("shop") ?? "";
    const customerId = url.searchParams.get("logged_in_customer_id") || null;

    if (!shop) {
      return json({ ok: false, error: "setup", code: "SETUP" }, 503);
    }

    // Guest: cannot read wishlist
    if (!customerId) {
      return json({ ok: false, error: "not_logged_in", code: "AUTH_GUEST" }, 401);
    }

    const customerGid = `gid://shopify/Customer/${customerId}`;

    // Get admin client
    const admin = await getAdminClient(shop);

    // Check feature is enabled
    const settings = await getSettings(shop);
    if (!settings.enabled) {
      return json({ ok: false, error: "disabled", code: "DISABLED" }, 404);
    }

    // Get wishlist
    const wishlist = await getWishlist(admin, customerGid, await getExcluded(admin, shop, settings));

    return json({ ok: true, data: wishlist });
  });
};
