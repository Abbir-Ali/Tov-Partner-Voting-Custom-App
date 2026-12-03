// Admin GraphQL (API version July26):
// ProductVariant: id, title, price (Money! scalar), image { url altText },
//   availableForSale, product { id title handle status isGiftCard tags
//   featuredImage { url altText } }
// shop { currencyCode } — shop-level currency code

import { recordCall } from "../lib/timing.server.js";

// Variant cache: 5 min TTL, keyed by variant GID
const variantCache = new Map();
const VARIANT_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

function getCachedVariant(gid) {
  const entry = variantCache.get(gid);
  if (!entry) return null;
  if (Date.now() - entry.ts > VARIANT_CACHE_TTL) {
    variantCache.delete(gid);
    return null;
  }
  return entry.data;
}

function setCachedVariant(gid, data) {
  variantCache.set(gid, { data, ts: Date.now() });
}

const VARIANTS_QUERY = `#graphql
  query FetchVariants($ids: [ID!]!) {
    shop {
      currencyCode
    }
    nodes(ids: $ids) {
      ... on ProductVariant {
        id
        title
        price
        image {
          url
          altText
        }
        availableForSale
        product {
          id
          title
          handle
          status
          isGiftCard
          tags
          featuredImage {
            url
            altText
          }
        }
      }
    }
  }
`;

/**
 * Fetch variant details for the given GIDs in one Admin API call.
 * Uses a 5-minute cache per variant. Only fetches uncached variants.
 * Returns a Map<gid, variantInfo>. Missing or non-variant nodes
 * are absent from the map.
 *
 * @param {object} admin - AdminApiContext from authenticate.public.appProxy
 * @param {string[]} variantGids
 * @returns {Promise<Map<string, object>>}
 */
export async function fetchVariants(admin, variantGids) {
  if (!variantGids.length) return new Map();

  const result = new Map();
  const uncached = [];

  // Check cache first
  for (const gid of variantGids) {
    const cached = getCachedVariant(gid);
    if (cached) {
      result.set(gid, cached);
    } else {
      uncached.push(gid);
    }
  }

  // If all cached, return immediately
  if (uncached.length === 0) {
    recordCall(`fetchVariants:${variantGids.length}:cache_hit`, 0);
    return result;
  }

  const start = performance.now();
  const response = await admin.graphql(VARIANTS_QUERY, {
    variables: { ids: uncached },
  });
  const json = await response.json();

  if (json.errors?.length) {
    // Throw a coded error; sanitize the code to prevent log pollution.
    const raw  = json.errors[0]?.extensions?.code ?? "GRAPHQL_ERROR";
    const code = String(raw).slice(0, 64).replace(/[^A-Z0-9_]/gi, "_");
    const err  = new Error("upstream_graphql_error");
    err.code   = code;
    throw err;
  }

  const currencyCode = json.data?.shop?.currencyCode ?? null;
  const nodes        = json.data?.nodes ?? [];

  for (const node of nodes) {
    // Nodes that don't match the ProductVariant fragment have no `id` field.
    if (!node || !node.id) continue;

    const img = node.image ?? node.product?.featuredImage ?? null;

    const variantData = {
      variantId:     node.id,
      productId:     node.product?.id ?? null,
      productTitle:  node.product?.title ?? null,
      variantTitle:  node.title ?? null,
      handle:        node.product?.handle ?? null,
      price:         node.price ?? null,
      currencyCode,
      imageUrl:      img?.url ?? null,
      imageAlt:      img?.altText ?? null,
      availableForSale: node.availableForSale ?? false,
      productStatus: node.product?.status ?? null,
      isGiftCard:    node.product?.isGiftCard ?? false,
      tags:          node.product?.tags ?? [],
    };

    // Cache and add to result
    setCachedVariant(node.id, variantData);
    result.set(node.id, variantData);
  }

  recordCall(`fetchVariants:${uncached.length}:fetched`, Math.round(performance.now() - start));
  return result;
}



const VARIANT_GID_RE = /^gid:\/\/shopify\/ProductVariant\/\d+$/;

// Turn stored variant ids (GID or numeric) into valid ProductVariant GIDs.
// Anything else (null, empty, other GID types) is dropped so the Admin API
// never sees an invalid variable. Returns a Map keyed by the stored id.
export async function fetchBoardVariants(admin, storedIds) {
  const gidFor = new Map();
  for (const raw of storedIds || []) {
    const s = raw == null ? "" : String(raw).trim();
    if (VARIANT_GID_RE.test(s)) gidFor.set(raw, s);
    else if (/^\d+$/.test(s)) gidFor.set(raw, `gid://shopify/ProductVariant/${s}`);
  }
  const gids = [...new Set(gidFor.values())];
  if (gids.length === 0) return new Map();
  const found = await fetchVariants(admin, gids);
  const out = new Map();
  for (const [raw, gid] of gidFor) {
    const v = found.get(gid);
    if (v) out.set(raw, v);
  }
  return out;
}

/**
 * Returns null if the variant is eligible, or a short reason code if not.
 *
 * @param {object|undefined} variant - entry from fetchVariants map
 * @param {object} settings - ShopSettings row (or defaults)
 * @returns {string|null}
 */
export function checkEligibility(variant, settings) {
  if (!variant)                          return "not_found";
  if (variant.productStatus !== "ACTIVE") return "product_not_active";
  if (variant.isGiftCard)                return "gift_card";
  // Case-insensitive tag match; skip entirely when excludeTag is blank
  const excludeTag = (settings.excludeTag ?? "").toLowerCase();
  if (excludeTag && variant.tags.some((t) => t.toLowerCase() === excludeTag)) {
    return "excluded_tag";
  }
  if (!variant.availableForSale)         return "not_available";
  return null;
}

/**
 * Split board items into shareable ones and skipped ones (with reason).
 * @param {Array<{variantId: string}>} items
 * @param {Map<string, Object>} variants - From fetchVariants
 * @param {Object} settings
 * @returns {{ items: Array<{variantId: string}>, skipped: Array<{variantId: string, reason: string}> }}
 */
export function splitShareable(items, variants, settings) {
  const shareable = [];
  const skipped = [];
  for (const item of items) {
    const reason = checkEligibility(variants.get(item.variantId), settings);
    if (reason) skipped.push({ variantId: item.variantId, reason });
    else shareable.push(item);
  }
  return { items: shareable, skipped };
}
