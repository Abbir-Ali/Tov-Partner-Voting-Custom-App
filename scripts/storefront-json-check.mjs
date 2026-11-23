#!/usr/bin/env node
/**
 * Verifies that storefront JSON script tags parse correctly.
 * Fetches a real PDP from the dev store and validates all pvb-* JSON elements.
 * 
 * This catches issues like Shopify's HTML comments around {% render %}
 * which break JSON parsing.
 * 
 * Usage: node scripts/storefront-json-check.mjs
 * 
 * Requires:
 * - SHOPIFY_APP_URL in .env (for proxy session)
 * - STOREFRONT_PASSWORD in .env (if store has password)
 * - TEST_PDP_HANDLE in .env (product handle to test, default: 'bessie-sofa')
 * 
 * Note: This check requires the user to be logged in on the storefront.
 * Without a session, pvb-* elements won't be present. If elements aren't
 * found, a manual browser test is needed.
 */

import { config } from "dotenv";

config();

const SHOP = process.env.SHOPIFY_SHOP
  ? `${process.env.SHOPIFY_SHOP}.myshopify.com`
  : process.env.SHOPIFY_APP_URL?.replace("https://", "").replace(/\/$/, "");
const STOREFRONT_PASSWORD = process.env.STOREFRONT_PASSWORD || "";
const TEST_PDP_HANDLE = process.env.TEST_PDP_HANDLE || "bessie-sofa";

if (!SHOP) {
  console.error("SHOPIFY_SHOP or SHOPIFY_APP_URL not set in .env");
  process.exit(1);
}

// Extract JSON script tags using regex (no jsdom needed)
function extractJsonScripts(html) {
  const results = [];
  // Match script tags with type="application/json" and id starting with "pvb-"
  const regex = /<script[^>]+type=["']application\/json["'][^>]+id=["'](pvb-[^"']+)["'][^>]*>([\s\S]*?)<\/script>/gi;
  
  let match;
  while ((match = regex.exec(html)) !== null) {
    results.push({ id: match[1], content: match[2].trim() });
  }
  
  // Also try the other order (id before type)
  const regex2 = /<script[^>]+id=["'](pvb-[^"']+)["'][^>]+type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi;
  while ((match = regex2.exec(html)) !== null) {
    // Skip if already found
    if (!results.some(r => r.id === match[1])) {
      results.push({ id: match[1], content: match[2].trim() });
    }
  }
  
  return results;
}

async function fetchPDP(handle) {
  const url = `https://${SHOP}/products/${handle}`;
  const headers = { "User-Agent": "Mozilla/5.0 PVB-Check/1.0" };
  
  // Add password header if store has password protection
  if (STOREFRONT_PASSWORD) {
    const passwordUrl = `https://${SHOP}/password`;
    const passwordRes = await fetch(passwordUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `password=${encodeURIComponent(STOREFRONT_PASSWORD)}`,
      redirect: "manual"
    });
    
    const setCookie = passwordRes.headers.get("set-cookie");
    if (setCookie) {
      headers["Cookie"] = setCookie.split(";")[0];
    }
  }
  
  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: ${res.status} ${res.statusText}`);
  }
  return res.text();
}

function validateJsonScripts(scripts) {
  const results = [];
  
  for (const script of scripts) {
    try {
      const parsed = JSON.parse(script.content);
      const preview = JSON.stringify(parsed).slice(0, 80);
      results.push({ id: script.id, ok: true, preview });
    } catch (e) {
      // Show what broke the parse
      const preview = script.content.slice(0, 150).replace(/\n/g, "\\n");
      results.push({ id: script.id, ok: false, error: e.message, preview });
    }
  }
  
  return results;
}

async function runTests() {
  console.log(`🔍 Storefront JSON Check\n`);
  console.log(`Shop: ${SHOP}`);
  console.log(`Testing PDP: /products/${TEST_PDP_HANDLE}`);
  console.log(`Password protected: ${STOREFRONT_PASSWORD ? "yes" : "no"}\n`);
  
  try {
    console.log("Fetching PDP...");
    const html = await fetchPDP(TEST_PDP_HANDLE);
    
    console.log(`Fetched ${html.length} bytes\n`);
    
    const scripts = extractJsonScripts(html);
    
    if (scripts.length === 0) {
      console.log(`⚠️  No pvb-* JSON script tags found.`);
      console.log("\nThis check requires a logged-in customer session to see wishlist data.");
      console.log("Without login, pvb-wishlist-data elements are not rendered.\n");
      console.log("Manual browser test needed:");
      console.log("1. Log in to the storefront");
      console.log("2. Navigate to a PDP");
      console.log("3. In DevTools, check: document.querySelector('#pvb-wishlist-data')?.textContent");
      console.log("4. Verify JSON.parse() succeeds on each pvb-* element\n");
      console.log("1 skipped (no pvb-* elements found - login required)");
      return true; // Not a failure, just can't test without session
    }
    
    const results = validateJsonScripts(scripts);
    
    let passed = 0;
    let failed = 0;
    
    for (const result of results) {
      if (result.ok) {
        console.log(`✓ #${result.id}: valid JSON`);
        console.log(`  ${result.preview}...`);
        passed++;
      } else {
        console.log(`✗ #${result.id}: ${result.error}`);
        console.log(`  Preview: ${result.preview}`);
        failed++;
      }
    }
    
    console.log(`\n${passed} passed, ${failed} failed`);
    return failed === 0;
    
  } catch (e) {
    console.error(`Error: ${e.message}`);
    console.log("\nManual browser test needed if store requires login.\n");
    console.log("0 passed, 1 failed (fetch error)");
    return false;
  }
}

runTests().then((ok) => process.exit(ok ? 0 : 1));
