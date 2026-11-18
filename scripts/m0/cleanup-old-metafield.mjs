#!/usr/bin/env node
/**
 * Delete orphan $app:pvb.wishlist metafields
 */

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const SHOP = process.env.SHOPIFY_SHOP;
const API_VERSION = "2026-10";

let accessToken;
try {
  const tokenData = JSON.parse(await readFile("scripts/m0/.token", "utf8"));
  accessToken = tokenData.access_token;
} catch {
  console.error("Run token.mjs first");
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
  return res.json();
}

// Customer IDs to clean
const customers = [
  "10230090825813", // Abbir
  "10267732508757", // M0 Test
];

for (const customerId of customers) {
  console.log(`Checking customer ${customerId}...`);
  
  // Find the old metafield
  const findRes = await graphql(`
    query {
      customer(id: "gid://shopify/Customer/${customerId}") {
        metafield(namespace: "$app:pvb", key: "wishlist") {
          id
        }
      }
    }
  `);
  
  const metafieldId = findRes.data?.customer?.metafield?.id;
  
  if (metafieldId) {
    console.log(`  Found old metafield: ${metafieldId}`);
    const delRes = await graphql(`
      mutation($metafields: [MetafieldIdentifierInput!]!) {
        metafieldsDelete(metafields: $metafields) {
          deletedMetafields { key namespace ownerId }
          userErrors { field message }
        }
      }
    `, { metafields: [{ ownerId: `gid://shopify/Customer/${customerId}`, namespace: "$app:pvb", key: "wishlist" }] });
    
    if (delRes.data?.metafieldsDelete?.deletedMetafields?.length) {
      console.log(`  Deleted: ${delRes.data.metafieldsDelete.deletedMetafields[0].key}`);
    } else {
      console.log(`  Error:`, delRes.data?.metafieldsDelete?.userErrors || delRes.errors);
    }
  } else {
    console.log(`  No old $app:pvb.wishlist found`);
  }
}

console.log("\n✅ Cleanup complete");
