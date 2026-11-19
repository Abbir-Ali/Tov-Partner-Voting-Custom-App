/**
 * Web Pixel registration service.
 * Creates or updates the PVB Web Pixel for the shop.
 */
import { log } from "../utils/log.server.js";
import { newToken } from "../utils/tokens.server.js";
import { getPixelState, savePixelState } from "../models/settings.server.js";

// Pixel syncs every 7 days
const PIXEL_SYNC_DAYS = 7;

/**
 * Log GraphQL errors (top-level or userErrors).
 * Never logs full response body.
 */
function logGraphQLErrors(shop, operation, json) {
  if (json.errors?.length > 0) {
    const errs = json.errors.map((e) => ({
      code: e.extensions?.code || "GRAPHQL_ERROR",
      message: e.message,
    }));
    log.error("pixel.failed", { shop, operation, errors: errs });
    return errs[0].code;
  }
  return null;
}

/**
 * Log userErrors from a mutation response.
 */
function logUserErrors(shop, operation, userErrors) {
  if (userErrors?.length > 0) {
    const errs = userErrors.map((e) => ({
      code: e.code,
      field: e.field,
      message: e.message,
    }));
    log.error("pixel.failed", { shop, operation, userErrors: errs });
    return userErrors[0].code || "mutation_failed";
  }
  return null;
}

/**
 * Query the existing web pixel for this app.
 * Returns null if no pixel exists.
 */
async function getExistingPixel(admin, shop) {
  try {
    const res = await admin.graphql(`
      query {
        webPixel {
          id
          settings
        }
      }
    `);
    const json = await res.json();

    if (json.errors?.length > 0) {
      const noPixelError = json.errors.some(
        (e) => e.message?.includes("No web pixel was found")
      );
      if (noPixelError) {
        log.info("pixel.lookup", { shop, result: "none_exists" });
        return null;
      }
      logGraphQLErrors(shop, "lookup", json);
      return null;
    }

    return json.data?.webPixel || null;
  } catch (err) {
    log.warn("pixel.lookup_error", { shop, message: err.message });
    return null;
  }
}

/**
 * Get or create pixelKey for shop.
 */
async function ensurePixelKey(shop) {
  const state = await getPixelState(shop);
  if (state.pixelKey) return state.pixelKey;

  // Generate new 32-char key
  const key = newToken();
  await savePixelState(shop, { pixelKey: key });
  return key;
}

/**
 * Get current ingest URL from environment.
 */
function getIngestUrl() {
  const appUrl = process.env.SHOPIFY_APP_URL || "";
  return `${appUrl}/pixel/e`;
}

/**
 * Sync the Web Pixel for a shop: create or update.
 */
export async function syncPixel(admin, shop) {
  const pixelKey = await ensurePixelKey(shop);
  const ingestUrl = getIngestUrl();

  const settings = JSON.stringify({
    accountID: shop,
    ingestUrl,
    key: pixelKey,
  });

  try {
    const storedState = await getPixelState(shop);
    let existing = await getExistingPixel(admin, shop);
    const needsUrlUpdate = storedState.pixelIngestUrl !== ingestUrl;

    if (existing) {
      const updateRes = await admin.graphql(`
        mutation WebPixelUpdate($id: ID!, $settings: JSON!) {
          webPixelUpdate(id: $id, webPixel: { settings: $settings }) {
            webPixel { id }
            userErrors { field message code }
          }
        }
      `, {
        variables: { id: existing.id, settings },
      });

      const updateJson = await updateRes.json();

      const gqlCode = logGraphQLErrors(shop, "update", updateJson);
      if (gqlCode) return { ok: false, code: gqlCode };

      const userErrors = updateJson.data?.webPixelUpdate?.userErrors ?? [];
      const errCode = logUserErrors(shop, "update", userErrors);
      if (errCode) return { ok: false, code: errCode };

      await savePixelState(shop, {
        pixelId: existing.id,
        pixelSyncedAt: new Date(),
        pixelIngestUrl: ingestUrl,
      });

      log.info("pixel.connected", {
        shop,
        action: needsUrlUpdate ? "updated_url" : "updated",
      });
      return { ok: true };
    }

    // Create new pixel
    const createRes = await admin.graphql(`
      mutation WebPixelCreate($settings: JSON!) {
        webPixelCreate(webPixel: { settings: $settings }) {
          webPixel { id }
          userErrors { field message code }
        }
      }
    `, {
      variables: { settings },
    });

    const createJson = await createRes.json();

    const gqlCode = logGraphQLErrors(shop, "create", createJson);
    if (gqlCode) return { ok: false, code: gqlCode };

    const userErrors = createJson.data?.webPixelCreate?.userErrors ?? [];

    // Handle TAKEN: pixel already exists
    if (userErrors.some((e) => e.code === "TAKEN")) {
      log.info("pixel.taken", { shop });
      existing = await getExistingPixel(admin, shop);
      if (existing) {
        const retryRes = await admin.graphql(`
          mutation WebPixelUpdate($id: ID!, $settings: JSON!) {
            webPixelUpdate(id: $id, webPixel: { settings: $settings }) {
              webPixel { id }
              userErrors { field message code }
            }
          }
        `, {
          variables: { id: existing.id, settings },
        });

        const retryJson = await retryRes.json();
        const retryGql = logGraphQLErrors(shop, "retry_update", retryJson);
        if (retryGql) return { ok: false, code: retryGql };

        const retryErrors = retryJson.data?.webPixelUpdate?.userErrors ?? [];
        const retryCode = logUserErrors(shop, "retry_update", retryErrors);
        if (retryCode) return { ok: false, code: retryCode };

        await savePixelState(shop, {
          pixelId: existing.id,
          pixelSyncedAt: new Date(),
          pixelIngestUrl: ingestUrl,
        });

        log.info("pixel.connected", { shop, action: "updated_after_taken" });
        return { ok: true };
      }
    }

    const errCode = logUserErrors(shop, "create", userErrors);
    if (errCode) return { ok: false, code: errCode };

    const newPixelId = createJson.data?.webPixelCreate?.webPixel?.id;
    await savePixelState(shop, {
      pixelId: newPixelId,
      pixelSyncedAt: new Date(),
      pixelIngestUrl: ingestUrl,
    });

    log.info("pixel.connected", { shop, action: "created" });
    return { ok: true };

  } catch (err) {
    const code = err.name || err.code || "network_error";
    log.error("pixel.failed", { shop, code, message: err.message });
    return { ok: false, code };
  }
}

/**
 * Check if pixel needs sync (null, older than 7 days, or ingestUrl changed).
 */
export async function pixelNeedsSync(shop) {
  const state = await getPixelState(shop);
  if (!state.pixelSyncedAt) return true;

  const currentUrl = getIngestUrl();
  if (state.pixelIngestUrl !== currentUrl) return true;

  const syncedAt = state.pixelSyncedAt instanceof Date
    ? state.pixelSyncedAt
    : new Date(state.pixelSyncedAt);
  const ageMs = Date.now() - syncedAt.getTime();
  const ageDays = ageMs / (24 * 60 * 60 * 1000);
  return ageDays >= PIXEL_SYNC_DAYS;
}
