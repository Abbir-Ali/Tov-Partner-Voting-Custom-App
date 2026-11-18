import { authenticate } from "../shopify.server";
import db from "../db.server";
import { log } from "../utils/log.server.js";

export const action = async ({ request }) => {
  const { shop } = await authenticate.webhook(request);

  log.info("webhook.app_uninstalled", { shop });

  // Shopify deletes app metafields on uninstall, so reset sync status.
  // Also clear pixelKey so uninstalled shops can't send events.
  await db.shopSettings.updateMany({
    where: { shop },
    data: { storefrontSyncedVersion: null, pixelKey: null },
  });

  return new Response();
};
