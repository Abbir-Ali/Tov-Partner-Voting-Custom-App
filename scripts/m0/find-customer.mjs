#!/usr/bin/env node
/**
 * Find customer by email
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

const email = process.argv[2] || "abbirali113@gmail.com";

const res = await fetch(`https://${SHOP}.myshopify.com/admin/api/${API_VERSION}/graphql.json`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "X-Shopify-Access-Token": accessToken,
  },
  body: JSON.stringify({
    query: `query { customers(first: 1, query: "email:${email}") { nodes { id firstName lastName email } } }`,
  }),
});

const json = await res.json();
const customer = json.data?.customers?.nodes?.[0];

if (customer) {
  const numericId = customer.id.split("/").pop();
  console.log(`Found: ${customer.firstName} ${customer.lastName} <${customer.email}>`);
  console.log(`GID: ${customer.id}`);
  console.log(`Numeric ID: ${numericId}`);
} else {
  console.log("Customer not found");
  console.log(JSON.stringify(json, null, 2));
}
