#!/usr/bin/env node
/**
 * M0 Spike: Test metaobject CRUD and timing.
 * Tests read by handle, read by filterable field, update, and delete+recreate.
 * https://shopify.dev/docs/apps/build/custom-data
 *
 * Usage: node scripts/m0/metaobject.mjs
 * Requires: Run token.mjs first, or have a valid .token file
 */

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";

// Load .env if present
if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const SHOP = process.env.SHOPIFY_SHOP;
const API_VERSION = "2026-10";
const RUNS = 20;

if (!SHOP) {
  console.error("Error: Set SHOPIFY_SHOP in .env");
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

// Generate random 32-char handle
const handle = randomBytes(16).toString("hex");
const ownerToken = randomBytes(16).toString("hex");

console.log(`Testing metaobject type: $app:pvb_m0_test`);
console.log(`  (expanded: app--445357916161--pvb_m0_test)`);
console.log(`Handle: ${handle}`);
console.log(`Owner token (filterable): ${ownerToken}`);
console.log(`Runs per operation: ${RUNS}\n`);

// CREATE
console.log("Creating test entry...");
const createMutation = `
  mutation Create($handle: MetaobjectHandleInput!, $fields: [MetaobjectFieldInput!]!) {
    metaobjectUpsert(handle: $handle, metaobject: { fields: $fields }) {
      metaobject { id handle }
      userErrors { field message }
    }
  }
`;
const createResult = await graphql(createMutation, {
  handle: { type: "$app:pvb_m0_test", handle },
  fields: [
    { key: "owner_token", value: ownerToken },
    { key: "payload", value: JSON.stringify({ test: true, created: new Date().toISOString() }) },
  ],
});

if (createResult.data.metaobjectUpsert.userErrors.length) {
  console.error("Create failed:", createResult.data.metaobjectUpsert.userErrors);
  process.exit(1);
}

const metaobjectId = createResult.data.metaobjectUpsert.metaobject.id;
console.log(`Created: ${metaobjectId}\n`);

// Timing helpers
function stats(times) {
  const sorted = [...times].sort((a, b) => a - b);
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  const p95 = sorted[Math.floor(times.length * 0.95)];
  return { avg: Math.round(avg), p95: Math.round(p95) };
}

const results = {};

// READ BY HANDLE
console.log("Testing read by handle...");
const readByHandleQuery = `
  query ReadByHandle($handle: MetaobjectHandleInput!) {
    metaobjectByHandle(handle: $handle) {
      id handle
      field(key: "owner_token") { value }
    }
  }
`;
const handleTimes = [];
let handleCost = null;
for (let i = 0; i < RUNS; i++) {
  const start = performance.now();
  const res = await graphql(readByHandleQuery, {
    handle: { type: "$app:pvb_m0_test", handle },
  });
  handleTimes.push(performance.now() - start);
  if (!handleCost && res.extensions?.cost) {
    handleCost = res.extensions.cost;
  }
}
results.readByHandle = { ...stats(handleTimes), cost: handleCost };
console.log(`  avg: ${results.readByHandle.avg}ms, p95: ${results.readByHandle.p95}ms`);
if (handleCost) console.log(`  cost: requested=${handleCost.requestedQueryCost}, actual=${handleCost.actualQueryCost}`);

// READ BY FILTER (filterable field)
console.log("\nTesting read by filter (owner_token)...");
const readByFilterQuery = `
  query ReadByFilter($query: String!) {
    metaobjects(type: "$app:pvb_m0_test", first: 1, query: $query) {
      nodes { id handle }
    }
  }
`;
const filterTimes = [];
let filterCost = null;
for (let i = 0; i < RUNS; i++) {
  const start = performance.now();
  const res = await graphql(readByFilterQuery, {
    query: `fields.owner_token:${ownerToken}`,
  });
  filterTimes.push(performance.now() - start);
  if (!filterCost && res.extensions?.cost) {
    filterCost = res.extensions.cost;
  }
}
results.readByFilter = { ...stats(filterTimes), cost: filterCost };
console.log(`  avg: ${results.readByFilter.avg}ms, p95: ${results.readByFilter.p95}ms`);
if (filterCost) console.log(`  cost: requested=${filterCost.requestedQueryCost}, actual=${filterCost.actualQueryCost}`);

// UPDATE PAYLOAD
console.log("\nTesting update payload...");
const updateMutation = `
  mutation Update($id: ID!, $fields: [MetaobjectFieldInput!]!) {
    metaobjectUpdate(id: $id, metaobject: { fields: $fields }) {
      metaobject { id }
      userErrors { field message }
    }
  }
`;
const updateTimes = [];
let updateCost = null;
for (let i = 0; i < RUNS; i++) {
  const start = performance.now();
  const res = await graphql(updateMutation, {
    id: metaobjectId,
    fields: [{ key: "payload", value: JSON.stringify({ test: true, run: i, updated: new Date().toISOString() }) }],
  });
  updateTimes.push(performance.now() - start);
  if (!updateCost && res.extensions?.cost) {
    updateCost = res.extensions.cost;
  }
}
results.update = { ...stats(updateTimes), cost: updateCost };
console.log(`  avg: ${results.update.avg}ms, p95: ${results.update.p95}ms`);
if (updateCost) console.log(`  cost: requested=${updateCost.requestedQueryCost}, actual=${updateCost.actualQueryCost}`);

// DELETE + RECREATE
console.log("\nTesting delete + recreate...");
const deleteMutation = `
  mutation Delete($id: ID!) {
    metaobjectDelete(id: $id) {
      deletedId
      userErrors { field message }
    }
  }
`;
const deleteRecreateTimes = [];
let deleteCost = null;
for (let i = 0; i < RUNS; i++) {
  const newHandle = randomBytes(16).toString("hex");
  // First create a new entry
  await graphql(createMutation, {
    handle: { type: "$app:pvb_m0_test", handle: newHandle },
    fields: [
      { key: "owner_token", value: `temp-${i}` },
      { key: "payload", value: JSON.stringify({ temp: true }) },
    ],
  });
  // Get its ID
  const readRes = await graphql(readByHandleQuery, {
    handle: { type: "$app:pvb_m0_test", handle: newHandle },
  });
  const tempId = readRes.data.metaobjectByHandle.id;
  // Time the delete + recreate
  const start = performance.now();
  await graphql(deleteMutation, { id: tempId });
  const recreateRes = await graphql(createMutation, {
    handle: { type: "$app:pvb_m0_test", handle: newHandle },
    fields: [
      { key: "owner_token", value: `recreated-${i}` },
      { key: "payload", value: JSON.stringify({ recreated: true }) },
    ],
  });
  deleteRecreateTimes.push(performance.now() - start);
  if (!deleteCost && recreateRes.extensions?.cost) {
    deleteCost = recreateRes.extensions.cost;
  }
  // Clean up
  const recreatedId = recreateRes.data.metaobjectUpsert.metaobject.id;
  await graphql(deleteMutation, { id: recreatedId });
}
results.deleteRecreate = { ...stats(deleteRecreateTimes), cost: deleteCost };
console.log(`  avg: ${results.deleteRecreate.avg}ms, p95: ${results.deleteRecreate.p95}ms`);
if (deleteCost) console.log(`  cost: requested=${deleteCost.requestedQueryCost}, actual=${deleteCost.actualQueryCost}`);

// Clean up original test entry
console.log("\nCleaning up...");
await graphql(deleteMutation, { id: metaobjectId });

// Summary
console.log("\n=== SUMMARY ===");
console.log("Operation         | Avg (ms) | P95 (ms) | Requested Cost | Actual Cost");
console.log("------------------|----------|----------|----------------|------------");
for (const [op, data] of Object.entries(results)) {
  const costReq = data.cost?.requestedQueryCost ?? "N/A";
  const costAct = data.cost?.actualQueryCost ?? "N/A";
  console.log(
    `${op.padEnd(17)} | ${String(data.avg).padStart(8)} | ${String(data.p95).padStart(8)} | ${String(costReq).padStart(14)} | ${String(costAct).padStart(10)}`
  );
}

console.log("\n✅ Metaobject test complete");
