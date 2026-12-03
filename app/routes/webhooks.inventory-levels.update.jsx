/**
 * Webhook: inventory_levels/update
 * Sends Back In Stock and Low Stock events to shoppers who saved a variant.
 * Always returns 200. Logs codes only.
 */
import { authenticate } from "../shopify.server.js";
import { processInventoryUpdate, adminFor } from "../services/wishlist-alerts.server.js";
import { log } from "../utils/log.server.js";

export const action = async ({ request }) => {
  try {
    const { payload, shop, admin } = await authenticate.webhook(request);
    const client = await adminFor(shop, admin);
    // Not awaited: Shopify wants a fast 200. The service never throws.
    if (client) void processInventoryUpdate(shop, client, payload);
  } catch (err) {
    // authenticate.webhook throws a Response for a bad signature: pass that through
    if (err instanceof Response) return err;
    log.warn("wishlist_alerts.failed", { step: "route", code: err?.code || "error" });
  }
  return new Response(null, { status: 200 });
};
