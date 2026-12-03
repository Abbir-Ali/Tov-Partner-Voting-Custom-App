import { authenticate } from "../shopify.server";
import { redactCustomer, getAdminOrNull } from "../services/gdpr.server.js";
import { log } from "../utils/log.server.js";

// customers/redact: delete the customer's wishlist, mirrors, saver entries and boards.
export const action = async ({ request }) => {
  // A bad signature throws a Response here; let it through
  const { shop, payload } = await authenticate.webhook(request);

  try {
    const admin = await getAdminOrNull(shop);
    if (!admin) {
      log.warn("gdpr.no_admin", { topic: "customers_redact" });
    } else {
      await redactCustomer(admin, shop, payload?.customer?.id);
    }
  } catch (err) {
    log.error("gdpr.failed", { topic: "customers_redact", code: err?.code || "unknown" });
  }

  return new Response(null, { status: 200 });
};
