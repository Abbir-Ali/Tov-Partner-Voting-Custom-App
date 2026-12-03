import { authenticate } from "../shopify.server";
import { collectCustomerData, getAdminOrNull } from "../services/gdpr.server.js";
import { log } from "../utils/log.server.js";

// customers/data_request: collect what the app holds for the customer.
// The data is not stored or sent anywhere; only the counts are logged, so the
// merchant can export it on request (see docs/TESTING.md).
export const action = async ({ request }) => {
  // A bad signature throws a Response here; let it through
  const { shop, payload } = await authenticate.webhook(request);

  try {
    const admin = await getAdminOrNull(shop);
    if (!admin) {
      log.warn("gdpr.no_admin", { topic: "customers_data_request" });
    } else {
      await collectCustomerData(admin, shop, payload?.customer?.id);
    }
  } catch (err) {
    log.error("gdpr.failed", { topic: "customers_data_request", code: err?.code || "unknown" });
  }

  return new Response(null, { status: 200 });
};
