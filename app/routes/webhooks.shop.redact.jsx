import { authenticate } from "../shopify.server";
import { redactShop, getAdminOrNull } from "../services/gdpr.server.js";
import { log } from "../utils/log.server.js";

// shop/redact: delete every app metaobject for the shop (at most 250 per delivery).
export const action = async ({ request }) => {
  // A bad signature throws a Response here; let it through
  const { shop } = await authenticate.webhook(request);

  try {
    const admin = await getAdminOrNull(shop);
    if (!admin) {
      log.warn("gdpr.no_admin", { topic: "shop_redact" });
    } else {
      await redactShop(admin, shop);
    }
  } catch (err) {
    log.error("gdpr.failed", { topic: "shop_redact", code: err?.code || "unknown" });
  }

  return new Response(null, { status: 200 });
};
