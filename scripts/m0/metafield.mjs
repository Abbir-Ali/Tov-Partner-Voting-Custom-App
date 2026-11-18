#!/usr/bin/env node
/**
 * M0 Spike: Test customer metafield size and write timing.
 * Writes a wishlist JSON with 200 items and 10 lists.
 * https://shopify.dev/docs/apps/build/metafields/metafield-limits
 *
 * Usage: node scripts/m0/metafield.mjs <customer_id>
 * Example: node scripts/m0/metafield.mjs 7654321098765
 * Requires: Run token.mjs first, or have a valid .token file
 */

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

// Load .env if present
if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const SHOP = process.env.SHOPIFY_SHOP;
const API_VERSION = "2026-10";
const RUNS = 20;

// JSON metafield size limit (from docs)
const JSON_SIZE_LIMIT_KB = 128;
const JSON_SIZE_LIMIT_BYTES = JSON_SIZE_LIMIT_KB * 1024;

if (!SHOP) {
  console.error("Error: Set SHOPIFY_SHOP in .env");
  process.exit(1);
}

const customerId = process.argv[2];
if (!customerId) {
  console.error("Usage: node scripts/m0/metafield.mjs <customer_id>");
  console.error("Get a customer ID from the Shopify admin or use the API.");
  process.exit(1);
}

// Load token from .token file
let accessToken;
try {
  const tokenData = JSON.parse(await readFile("scripts/m0/.token", "utf8"));
  if (Date.now() > tokenData.expires_at) {
    console.error("Error: Token expired. Run token.mjs first.");
    process.exit(1);
  }
  accessToken = tokenData.access_token;
} catch {
  console.error("Error: No token found. Run token.mjs first.");
  process.exit(1);
}

const GRAPHQL_URL = `https://${SHOP}.myshopify.com/admin/api/${API_VERSION}/graphql.json`;

async function graphql(query, variables = {}) {
  const res = await fetch(GRAPHQL_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Shopify-Access-Token": accessToken,
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  if (json.errors?.length) {
    throw new Error(`GraphQL: ${JSON.stringify(json.errors)}`);
  }
  return json;
}

// Build wishlist JSON: 200 items, 10 lists
// Shape: { lists: [{id, name, visibility}], items: [{v, p, l, at, s}] }
function buildWishlist() {
  const lists = [];
  for (let i = 0; i < 10; i++) {
    lists.push({
      id: `list-${i}`,
      name: i === 0 ? "My Wishlist" : `List ${i}`,
      visibility: i === 0 ? "private" : i % 3 === 0 ? "public" : "private",
    });
  }

  const items = [];
  const baseTime = Date.now();
  for (let i = 0; i < 200; i++) {
    items.push({
      v: 40000000000000 + i, // variant ID (realistic GID number)
      p: 8000000000000 + Math.floor(i / 3), // product ID
      l: `list-${i % 10}`, // list ID
      at: baseTime - i * 86400000, // saved at (spread over days)
      s: i % 5 === 0 ? "smart" : "manual", // save type
    });
  }

  return { lists, items };
}

const wishlist = buildWishlist();
const wishlistJson = JSON.stringify(wishlist);
const wishlistBytes = Buffer.byteLength(wishlistJson, "utf8");

console.log(`Testing customer metafield $app:wishlist`);
console.log(`Customer: gid://shopify/Customer/${customerId}`);
console.log(`Wishlist: ${wishlist.lists.length} lists, ${wishlist.items.length} items`);
console.log(`JSON size: ${wishlistBytes.toLocaleString()} bytes (${(wishlistBytes / 1024).toFixed(1)} KB)`);
console.log(`Limit: ${JSON_SIZE_LIMIT_BYTES.toLocaleString()} bytes (${JSON_SIZE_LIMIT_KB} KB)`);
console.log(`Usage: ${((wishlistBytes / JSON_SIZE_LIMIT_BYTES) * 100).toFixed(1)}% of limit`);
console.log(`Runs: ${RUNS}\n`);

if (wishlistBytes > JSON_SIZE_LIMIT_BYTES) {
  console.error("❌ FAIL: Wishlist exceeds JSON metafield size limit");
  process.exit(1);
}

// Write metafield
const writeMutation = `
  mutation Write($metafields: [MetafieldsSetInput!]!) {
    metafieldsSet(metafields: $metafields) {
      metafields { id key }
      userErrors { field message }
    }
  }
`;

const writeTimes = [];
let writeCost = null;

console.log("Writing metafield...");
for (let i = 0; i < RUNS; i++) {
  // Slightly modify payload each run to avoid caching
  const modifiedWishlist = { ...wishlist, _run: i };
  const start = performance.now();
  const res = await graphql(writeMutation, {
    metafields: [
      {
        ownerId: `gid://shopify/Customer/${customerId}`,
        namespace: "$app",
        key: "wishlist",
        type: "json",
        value: JSON.stringify(modifiedWishlist),
      },
    ],
  });
  writeTimes.push(performance.now() - start);

  if (res.data.metafieldsSet.userErrors.length) {
    console.error("Write failed:", res.data.metafieldsSet.userErrors);
    process.exit(1);
  }

  if (!writeCost && res.extensions?.cost) {
    writeCost = res.extensions.cost;
  }

  if (i === 0) {
    console.log(`  First write: ${Math.round(writeTimes[0])}ms`);
  }
}

// Stats
const sorted = [...writeTimes].sort((a, b) => a - b);
const avg = writeTimes.reduce((a, b) => a + b, 0) / writeTimes.length;
const p95 = sorted[Math.floor(writeTimes.length * 0.95)];

console.log(`\n=== SUMMARY ===`);
console.log(`JSON size: ${wishlistBytes.toLocaleString()} bytes (${(wishlistBytes / 1024).toFixed(1)} KB)`);
console.log(`Documented limit: ${JSON_SIZE_LIMIT_KB} KB`);
console.log(`Write avg: ${Math.round(avg)}ms`);
console.log(`Write p95: ${Math.round(p95)}ms`);
if (writeCost) {
  console.log(`Cost: requested=${writeCost.requestedQueryCost}, actual=${writeCost.actualQueryCost}`);
}

// Verify read
console.log("\nVerifying read...");
const readQuery = `
  query Read($id: ID!) {
    customer(id: $id) {
      wishlist: metafield(namespace: "$app", key: "wishlist") {
        value
        sizeInBytes
      }
    }
  }
`;
const readRes = await graphql(readQuery, {
  id: `gid://shopify/Customer/${customerId}`,
});

const stored = readRes.data.customer?.wishlist;
if (stored) {
  console.log(`Stored size (sizeInBytes): ${stored.sizeInBytes} bytes`);
  const parsed = JSON.parse(stored.value);
  console.log(`Parsed: ${parsed.lists?.length} lists, ${parsed.items?.length} items`);
} else {
  console.log("Warning: Could not read back metafield");
}

console.log("\n✅ Customer metafield test complete");
