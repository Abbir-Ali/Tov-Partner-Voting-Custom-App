#!/usr/bin/env node
/**
 * Check web pixel settings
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
    query: `query { webPixel { id settings } }`,
  }),
});

const json = await res.json();
const pixel = json.data?.webPixel;

if (pixel) {
  console.log("Web pixel exists:");
  console.log(`  ID: ${pixel.id}`);
  try {
    const settings = JSON.parse(pixel.settings);
    const url = settings.ingestUrl ? new URL(settings.ingestUrl) : null;
    console.log(`  ingestUrl host: ${url?.hostname || "(not set)"}`);
    console.log(`  key: ${settings.key ? "(set)" : "(not set)"}`);
  } catch {
    console.log(`  settings: (parse error)`);
  }
} else {
  console.log("No web pixel found");
  console.log(JSON.stringify(json, null, 2));
}
