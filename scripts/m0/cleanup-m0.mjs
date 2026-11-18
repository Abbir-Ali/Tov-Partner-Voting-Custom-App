#!/usr/bin/env node
/**
 * Clean up M0 test data: delete wishlist metafields and M0 Test customer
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

// Delete wishlist metafields
const customers = [
  { id: "10230090825813", name: "Abbir" },
  { id: "10267732508757", name: "M0 Test" },
];

console.log("Deleting wishlist metafields...");
for (const c of customers) {
  const res = await graphql(`
    mutation($metafields: [MetafieldIdentifierInput!]!) {
      metafieldsDelete(metafields: $metafields) {
        deletedMetafields { key }
        userErrors { field message }
      }
    }
  `, { 
    metafields: [{ 
      ownerId: `gid://shopify/Customer/${c.id}`, 
      namespace: "$app", 
      key: "wishlist" 
    }] 
  });
  
  if (res.data?.metafieldsDelete?.deletedMetafields?.length) {
    console.log(`  ${c.name}: deleted wishlist`);
  } else if (res.data?.metafieldsDelete?.userErrors?.length) {
    console.log(`  ${c.name}: ${res.data.metafieldsDelete.userErrors[0].message}`);
  } else {
    console.log(`  ${c.name}: no wishlist found or already deleted`);
  }
}

// Try to delete M0 Test customer
console.log("\nDeleting M0 Test customer...");
const delRes = await graphql(`
  mutation($input: CustomerDeleteInput!) {
    customerDelete(input: $input) {
      deletedCustomerId
      userErrors { field message }
    }
  }
`, { input: { id: "gid://shopify/Customer/10267732508757" } });

if (delRes.data?.customerDelete?.deletedCustomerId) {
  console.log("  Deleted M0 Test customer");
} else if (delRes.data?.customerDelete?.userErrors?.length) {
  console.log(`  Cannot delete: ${delRes.data.customerDelete.userErrors[0].message}`);
} else if (delRes.errors) {
  console.log(`  API error: ${delRes.errors[0]?.message || "unknown"}`);
}

console.log("\n✅ Cleanup complete");
