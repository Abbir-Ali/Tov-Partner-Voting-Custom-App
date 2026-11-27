import { authenticate } from "../shopify.server";
import { clearSettingsCache } from "../models/settings.server.js";
import { clearBoardSnapshot } from "../services/board-snapshot.server.js";
import { dropToken } from "../services/admin-token.server.js";
import { log } from "../utils/log.server.js";

export const action = async ({ request }) => {
  const { shop } = await authenticate.webhook(request);

  // After uninstall the app has no API access to the store, so it can't delete data.
  // Shopify deletes the app-owned definitions and cleans up the app's metaobjects and
  // $app metafields later (asynchronously); a reinstall before that reattaches them.
  // We only drop in-memory state for the shop.
  clearSettingsCache(shop);
  clearBoardSnapshot(shop);
  dropToken(shop);

  log.info("webhook.app_uninstalled", { shop, cachesCleared: ["settings", "boards", "token"] });

  return new Response();
};
