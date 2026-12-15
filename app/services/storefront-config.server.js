import {
  getSettings,
  getStorefrontSyncState,
  saveStorefrontSyncState,
} from "../models/settings.server.js";
import { log } from "../utils/log.server.js";

// Bump this when the storefront config shape changes.
export const CONFIG_VERSION = 7;

/**
 * Syncs storefront config to the app metafield (theme extensions read this).
 */
export async function syncStorefrontConfig(admin, shop) {
  try {
    const settings = await getSettings(shop);

    // Get current app installation ID
    const appIdRes = await admin.graphql(`
      query { currentAppInstallation { id } }
    `);
    const appIdJson = await appIdRes.json();
    const appInstallationId = appIdJson.data?.currentAppInstallation?.id;

    if (!appInstallationId) {
      log.error("storefront_sync.failed", { shop, code: "no_app_installation" });
      await markSyncFailed(shop);
      return { ok: false, code: "no_app_installation" };
    }

    // Build config object
    const configValue = JSON.stringify({
      configVersion: CONFIG_VERSION,
      enabled: settings.enabled,
      maxItemsPerBoard: settings.maxItemsPerBoard,
      wishlistMaxItems: settings.wishlistMaxItems,
      wishlistMaxLists: settings.wishlistMaxLists,
      browseLink: settings.browseLink || "/collections/all",
      excludeTag: settings.excludeTag,
      allowHidePrices: settings.allowHidePrices,
      hidePricesDefault: settings.hidePricesDefault,
      allowGroupLinks: settings.allowGroupLinks,
      smartSaveEnabled: settings.smartSaveEnabled === true,
      smartSaveThreshold: settings.smartSaveThreshold,
      newBadgeUntil: settings.newBadgeUntil || "",
      momentPromptEnabled: settings.momentPromptEnabled !== false,
    });

    // Write to app metafield
    const syncRes = await admin.graphql(`
      mutation SyncConfigMetafield($metafields: [MetafieldsSetInput!]!) {
        metafieldsSet(metafields: $metafields) {
          metafields { id }
          userErrors { field message code }
        }
      }
    `, {
      variables: {
        metafields: [{
          ownerId: appInstallationId,
          namespace: "pvb",
          key: "config",
          type: "json",
          value: configValue,
        }],
      },
    });

    const syncJson = await syncRes.json();
    const userErrors = syncJson.data?.metafieldsSet?.userErrors ?? [];

    if (userErrors.length > 0) {
      const code = userErrors[0].code ?? "metafield_error";
      log.error("storefront_sync.failed", { shop, code });
      await markSyncFailed(shop);
      return { ok: false, code };
    }

    log.info("storefront_sync.ok", { shop });
    await markSyncSuccess(shop);
    return { ok: true };

  } catch (err) {
    const code = err.code ?? "unknown";
    log.error("storefront_sync.failed", { shop, code });
    await markSyncFailed(shop);
    return { ok: false, code };
  }
}

/**
 * Check if storefront config needs sync.
 */
export async function needsSync(shop) {
  const state = await getStorefrontSyncState(shop);
  return state.storefrontSyncedVersion !== CONFIG_VERSION;
}

async function markSyncSuccess(shop) {
  await saveStorefrontSyncState(shop, {
    storefrontSyncedVersion: CONFIG_VERSION,
    storefrontSyncedAt: new Date(),
  });
}

async function markSyncFailed(shop) {
  await saveStorefrontSyncState(shop, {
    storefrontSyncedVersion: null,
  });
}
