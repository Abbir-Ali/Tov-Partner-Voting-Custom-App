#!/usr/bin/env node
/**
 * Create web pixel with current ngrok tunnel URL
 */

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const SHOP = process.env.SHOPIFY_SHOP;
const API_VERSION = "2026-10";
const APP_URL = process.env.SHOPIFY_APP_URL || "https://squirt-gumming-scribe.ngrok-free.dev";

if (!APP_URL || APP_URL === "https://squirt-gumming-scribe.ngrok-free.dev") {
  // Use default ngrok URL from handoff
}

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

// Generate a random key for the pixel
const key = Array.from({ length: 32 }, () => Math.random().toString(36)[2]).join("");
const ingestUrl = `${APP_URL}/pixel/e`;

const settings = JSON.stringify({
  accountID: `${SHOP}.myshopify.com`,
  ingestUrl,
  key,
});

console.log("Creating web pixel...");
console.log(`  ingestUrl: ${ingestUrl}`);
console.log(`  key: (generated)`);

const res = await graphql(`
  mutation WebPixelCreate($settings: JSON!) {
    webPixelCreate(webPixel: { settings: $settings }) {
      webPixel { id }
      userErrors { field message code }
    }
  }
`, { settings });

if (res.errors?.length) {
  console.error("GraphQL errors:", res.errors);
  process.exit(1);
}

const userErrors = res.data?.webPixelCreate?.userErrors || [];
if (userErrors.length) {
  console.error("User errors:", userErrors);
  process.exit(1);
}

const pixelId = res.data?.webPixelCreate?.webPixel?.id;
console.log(`\n✅ Web pixel created: ${pixelId}`);
