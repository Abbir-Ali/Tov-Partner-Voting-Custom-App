import { authenticate } from "../shopify.server";
import { clearSettingsCache } from "../models/settings.server.js";
import { log } from "../utils/log.server.js";

export const action = async ({ request }) => {
  const { shop } = await authenticate.webhook(request);

  log.info("webhook.app_uninstalled", { shop });

  // After uninstall the app has no API access to the store.
  // Shopify does NOT delete app-owned metaobjects on uninstall (they remain orphaned).
  // See: https://community.shopify.com/t/delete-metaobject-on-app-uninstall/300257
  //
  // Clear the in-memory cache so stale settings don't affect reinstalls.
  // The metaobject entry is left on the store; if the app is reinstalled,
  // the existing settings will be found and used.
  clearSettingsCache(shop);

  return new Response();
};
