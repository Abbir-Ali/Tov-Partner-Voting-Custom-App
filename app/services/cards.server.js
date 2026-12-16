// Card data for the drawer and the wishlist page: one Admin GraphQL round trip
// for many variants. Prices are the shopper's market prices (contextualPricing
// for the shopper's country); without Markets they equal the base price.
// Image rule: variant image, else product media whose alt contains the SKU, else product image.

import { log } from "../utils/log.server.js";

const CACHE_TTL = 60 * 1000;
const cache = new Map(); // "country:variantId" -> { ts, card }

const FIELDS = `
  id title sku availableForSale
  image { url }
  product { id handle title status featuredImage { url } variantsCount { count } options { name } variants(first: 1) { nodes { id } } }
`;

const Q_PRICED = `#graphql
  query Cards($ids: [ID!]!, $country: CountryCode!) {
    nodes(ids: $ids) { ... on ProductVariant { ${FIELDS}
      contextualPricing(context: { country: $country }) { price { amount } compareAtPrice { amount } } } }
  }`;

const Q_BASE = `#graphql
  query CardsBase($ids: [ID!]!) {
    nodes(ids: $ids) { ... on ProductVariant { ${FIELDS} price compareAtPrice } }
  }`;

const Q_MEDIA = `#graphql
  query CardMedia($ids: [ID!]!) {
    nodes(ids: $ids) { ... on Product { id media(first: 30) { nodes { ... on MediaImage { alt image { url } } } } } }
  }`;

const cents = (v) => Math.round(parseFloat(v) * 100) || 0;
const num = (gid) => String(gid || "").match(/(\d+)$/)?.[1] || "";

async function run(admin, query, variables) {
  const res = await admin.graphql(query, { variables });
  const body = await res.json();
  if (body.errors?.length) throw new Error("graphql");
  return body.data?.nodes || [];
}

function toCard(n, price, compare) {
  const p = n.product;
  return {
    v: num(n.id),
    h: p.handle,
    t: p.title,
    vt: n.title === "Default Title" ? "" : n.title,
    i: n.image?.url || p.featuredImage?.url || "",
    p: cents(price),
    c: cents(compare),
    a: !!n.availableForSale,
    n: p.variantsCount?.count || 1,
    o: (p.options || []).map((x) => x.name),
    f: num(p.variants?.nodes?.[0]?.id),
    sku: n.sku || "",
    pid: n.product?.id,
  };
}

// Variants without their own image: look in product media for the SKU in the alt text
async function skuImages(admin, cards) {
  const need = cards.filter((c) => c && !c.vi && c.sku);
  const gids = [...new Set(need.map((c) => c.pid))];
  if (!gids.length) return;
  const nodes = await run(admin, Q_MEDIA, { ids: gids });
  const media = new Map(nodes.filter((n) => n?.id).map((n) => [n.id, n.media?.nodes || []]));
  for (const c of need) {
    const hit = (media.get(c.pid) || []).find((m) => m.alt && m.alt.includes(c.sku) && m.image?.url);
    if (hit) c.i = hit.image.url;
  }
}

/**
 * @param {object} admin
 * @param {string[]} variantIds numeric ids
 * @param {string} country ISO code or ""
 * @returns {Promise<Array<object>>} one entry per id: card, or { v, gone: 1 }
 */
export async function fetchCards(admin, variantIds, country) {
  const now = Date.now();
  const out = new Map();
  const todo = [];
  for (const id of variantIds) {
    const hit = cache.get(`${country}:${id}`);
    if (hit && now - hit.ts < CACHE_TTL) out.set(id, hit.card);
    else todo.push(id);
  }
  if (todo.length) {
    const ids = todo.map((id) => `gid://shopify/ProductVariant/${id}`);
    let nodes;
    let priced = false;
    if (country) {
      try { nodes = await run(admin, Q_PRICED, { ids, country }); priced = true; } catch { log.warn("cards.priced_failed", { code: "FALLBACK" }); }
    }
    if (!nodes) nodes = await run(admin, Q_BASE, { ids });
    const cards = [];
    for (const n of nodes) {
      if (!n?.id) continue;
      const live = n.product && n.product.status === "ACTIVE";
      const card = live
        ? toCard(n, priced ? n.contextualPricing?.price?.amount : n.price, priced ? n.contextualPricing?.compareAtPrice?.amount : n.compareAtPrice)
        : { v: num(n.id), gone: 1 };
      if (live) card.vi = !!n.image?.url;
      cards.push(card);
    }
    try { await skuImages(admin, cards.filter((c) => !c.gone)); } catch { /* keep product image */ }
    for (const c of cards) {
      delete c.sku; delete c.pid; delete c.vi;
      if (priced || !country) cache.set(`${country}:${c.v}`, { ts: now, card: c });
      out.set(c.v, c);
    }
    if (cache.size > 2000) cache.clear();
  }
  // Ids that did not resolve (deleted variants) come back as gone
  return variantIds.map((id) => out.get(id) || { v: id, gone: 1 });
}
