// Products that can never be in a wishlist: the exclude tag (Settings) and gift cards.
// One Admin read per shop every few minutes (cached), so no request pays an API call.
// Ids and handles of up to 250 products per rule; a longer list is logged and cut.

import { log } from "../utils/log.server.js";

const TTL = 5 * 60 * 1000;
const cache = new Map(); // shop -> { ts, set, busy }

const QUERY = `#graphql
  query Excluded($q: String!) {
    products(first: 250, query: $q) { nodes { id handle } pageInfo { hasNextPage } }
  }`;

const numeric = (id) => String(id ?? "").match(/(\d+)$/)?.[1] || "";

function build(ids, handles) {
  return {
    ids,
    handles,
    has: (productId) => ids.has(numeric(productId)),
    hasHandle: (h) => handles.has(String(h || "").toLowerCase()),
  };
}

const EMPTY = build(new Set(), new Set());

async function load(admin, tag) {
  const ids = new Set();
  const handles = new Set();
  const rules = ["gift_card:true"];
  // The tag is trimmed and stripped of quotes before it goes into the search string
  const clean = String(tag || "").trim().replace(/['"\\]/g, "");
  if (clean) rules.push(`tag:'${clean}'`);
  for (const q of rules) {
    const res = await admin.graphql(QUERY, { variables: { q } });
    const body = await res.json();
    if (body.errors?.length) throw new Error("graphql");
    const page = body.data?.products;
    if (page?.pageInfo?.hasNextPage) log.warn("excluded.truncated", { rule: q.split(":")[0] });
    for (const n of page?.nodes || []) {
      ids.add(numeric(n.id));
      handles.add(String(n.handle).toLowerCase());
    }
  }
  return build(ids, handles);
}

/**
 * @param {object} admin Admin client
 * @param {string} shop
 * @param {{ excludeTag?: string }} settings
 * @returns {Promise<{ ids: Set<string>, handles: Set<string>, has: (productId: string) => boolean, hasHandle: (h: string) => boolean }>}
 */
export async function getExcluded(admin, shop, settings) {
  const tag = settings?.excludeTag || "";
  const hit = cache.get(shop);
  if (hit && hit.tag === tag && Date.now() - hit.ts < TTL) return hit.set;
  if (hit?.busy && hit.tag === tag) return hit.busy;
  const busy = load(admin, tag)
    .then((set) => { cache.set(shop, { ts: Date.now(), set, tag }); return set; })
    .catch((err) => {
      log.error("excluded.load_failed", { code: err.code || "unknown" });
      // Keep the last good answer; with none, nothing is excluded until the next try
      const set = hit?.set || EMPTY;
      cache.set(shop, { ts: Date.now() - TTL + 30 * 1000, set, tag });
      return set;
    });
  cache.set(shop, { ...(hit || { ts: 0, set: EMPTY }), tag, busy });
  return busy;
}

// Tests: drop the cache
export function resetExcludedCache() { cache.clear(); }
