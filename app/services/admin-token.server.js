/**
 * Admin token service: client-credentials grant with caching.
 * Provides getAdminToken(shop) and getAdminClient(shop) for auth-free Admin API access.
 */
import { log } from "../utils/log.server.js";

const API_VERSION = "2026-10";
const REFRESH_BUFFER_MS = 5 * 60 * 1000; // Refresh 5 minutes before expiry

// Cache: shop -> { token, expiresAt, promise }
const tokenCache = new Map();

/**
 * Validate shop domain format.
 * @param {string} shop
 * @returns {boolean}
 */
function isValidShop(shop) {
  if (!shop || typeof shop !== "string") return false;
  if (shop.includes("/")) return false;
  return shop.endsWith(".myshopify.com");
}

/**
 * Fetch a new client credentials token from Shopify.
 * @param {string} shop - Full myshopify.com domain
 * @returns {Promise<{token: string, expiresAt: number}>}
 */
async function fetchToken(shop) {
  const clientId = process.env.SHOPIFY_API_KEY;
  const clientSecret = process.env.SHOPIFY_API_SECRET;

  if (!clientId || !clientSecret) {
    throw new Error("SHOPIFY_API_KEY and SHOPIFY_API_SECRET must be set");
  }

  const url = `https://${shop}/admin/oauth/access_token`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: clientSecret,
    }),
  });

  if (!res.ok) {
    log.error("admin_token.fetch_failed", { shop, status: res.status });
    throw new Error(`Token fetch failed: ${res.status}`);
  }

  const body = await res.json();
  const expiresAt = Date.now() + body.expires_in * 1000;

  return { token: body.access_token, expiresAt };
}

/**
 * Get a valid admin token for the shop, with caching and deduplication.
 * @param {string} shop - Full myshopify.com domain
 * @returns {Promise<string>}
 */
export async function getAdminToken(shop) {
  if (!isValidShop(shop)) {
    throw new Error(`Invalid shop domain: ${shop}`);
  }

  const cached = tokenCache.get(shop);
  const now = Date.now();

  // Return cached token if still valid (with buffer)
  if (cached?.token && cached.expiresAt > now + REFRESH_BUFFER_MS) {
    return cached.token;
  }

  // If a fetch is already in flight, wait for it
  if (cached?.promise) {
    const result = await cached.promise;
    return result.token;
  }

  // Start a new fetch and cache the promise to deduplicate concurrent requests
  const promise = fetchToken(shop);
  tokenCache.set(shop, { ...cached, promise });

  try {
    const result = await promise;
    tokenCache.set(shop, { token: result.token, expiresAt: result.expiresAt, promise: null });
    return result.token;
  } catch (err) {
    // Clear the failed promise so next request retries
    tokenCache.delete(shop);
    throw err;
  }
}

/**
 * Drop the cached token for a shop (used on 401 retry).
 * @param {string} shop
 */
export function dropToken(shop) {
  tokenCache.delete(shop);
}

/**
 * Get an admin client for the shop.
 * Returns an object with graphql(query, { variables }) that behaves like admin.graphql.
 * @param {string} shop - Full myshopify.com domain
 * @returns {Promise<{graphql: Function}>}
 */
export async function getAdminClient(shop) {
  if (!isValidShop(shop)) {
    throw new Error(`Invalid shop domain: ${shop}`);
  }

  const graphqlUrl = `https://${shop}/admin/api/${API_VERSION}/graphql.json`;

  /**
   * Execute a GraphQL query.
   * @param {string} query
   * @param {{ variables?: object }} options
   * @returns {Promise<Response>} - fetch Response; call .json() to get { data, errors }
   */
  async function graphql(query, options = {}) {
    let token = await getAdminToken(shop);

    const doRequest = async (accessToken) => {
      return fetch(graphqlUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Shopify-Access-Token": accessToken,
        },
        body: JSON.stringify({
          query,
          variables: options.variables || {},
        }),
      });
    };

    let res = await doRequest(token);

    // On 401, drop token, fetch new one, retry once
    if (res.status === 401) {
      log.warn("admin_token.retry_on_401", { shop });
      dropToken(shop);
      token = await getAdminToken(shop);
      res = await doRequest(token);
    }

    return res;
  }

  return { graphql };
}
