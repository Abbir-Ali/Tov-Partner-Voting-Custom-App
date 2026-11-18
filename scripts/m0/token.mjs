#!/usr/bin/env node
/**
 * M0 Spike: Test client credentials token grant.
 * https://shopify.dev/docs/apps/build/authentication-authorization/client-credentials-grant
 *
 * Usage: node scripts/m0/token.mjs
 * Requires: SHOPIFY_SHOP, SHOPIFY_API_KEY, SHOPIFY_API_SECRET in .env
 */

import { existsSync } from "node:fs";

// Load .env if present (Node 20.12+)
if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const SHOP = process.env.SHOPIFY_SHOP;
const CLIENT_ID = process.env.SHOPIFY_API_KEY;
const CLIENT_SECRET = process.env.SHOPIFY_API_SECRET;

if (!SHOP || !CLIENT_ID || !CLIENT_SECRET) {
  console.error(
    "Error: Set SHOPIFY_SHOP, SHOPIFY_API_KEY, and SHOPIFY_API_SECRET in .env"
  );
  console.error("SHOPIFY_SHOP should be the myshopify.com subdomain (without .myshopify.com)");
  process.exit(1);
}

const TOKEN_URL = `https://${SHOP}.myshopify.com/admin/oauth/access_token`;

console.log(`Requesting client credentials token from ${TOKEN_URL}...\n`);

try {
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
    }),
  });

  const body = await response.json();

  if (!response.ok) {
    console.error("❌ FAIL: Token request failed");
    console.error(`Status: ${response.status}`);
    console.error(`Error: ${JSON.stringify(body, null, 2)}`);
    process.exit(1);
  }

  console.log("✅ SUCCESS: Token received");
  console.log(`expires_in: ${body.expires_in} seconds (${Math.round(body.expires_in / 3600)} hours)`);
  console.log(`scope: ${body.scope}`);
  console.log(`token preview: ${body.access_token?.slice(0, 6)}...`);

  // Write token to temp file for other scripts
  const fs = await import("node:fs/promises");
  await fs.writeFile(
    "scripts/m0/.token",
    JSON.stringify({ access_token: body.access_token, expires_at: Date.now() + body.expires_in * 1000 }),
    "utf8"
  );
  console.log("\nToken saved to scripts/m0/.token for other M0 scripts.");
} catch (err) {
  console.error("❌ FAIL: Network or parse error");
  console.error(err.message);
  process.exit(1);
}
