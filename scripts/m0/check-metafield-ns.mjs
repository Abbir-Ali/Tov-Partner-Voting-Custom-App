#!/usr/bin/env node
/**
 * Check metafield namespace as returned by API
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

const res = await fetch(`https://${SHOP}.myshopify.com/admin/api/${API_VERSION}/graphql.json`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "X-Shopify-Access-Token": accessToken,
  },
  body: JSON.stringify({
    query: `query {
      customer(id: "gid://shopify/Customer/10230090825813") {
        metafield(namespace: "$app", key: "wishlist") {
          namespace
          key
          type
          value
        }
      }
    }`,
  }),
});

const json = await res.json();
const mf = json.data?.customer?.metafield;

if (mf) {
  console.log("Metafield found:");
  console.log(`  namespace: ${mf.namespace}`);
  console.log(`  key: ${mf.key}`);
  console.log(`  type: ${mf.type}`);
  console.log(`  value exists: ${mf.value ? "yes" : "no"}`);
} else {
  console.log("Metafield not found");
  if (json.errors) console.log("Errors:", json.errors);
}
