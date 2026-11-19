#!/usr/bin/env node
/**
 * H03c: Probe filter query syntax for metaobjects.
 * Tests quoted vs unquoted filter values at 0s, 3s, 10s after creation.
 */

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

// Load .env
if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const SHOP = process.env.SHOPIFY_SHOP;
const API_VERSION = "2026-10";

if (!SHOP) {
  console.error("Error: Set SHOPIFY_SHOP in .env");
  process.exit(1);
}

// Load token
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

// Create a pvb_board entry
const createBoardMutation = `
  mutation CreateBoard($handle: String!, $fields: [MetaobjectFieldInput!]!) {
    metaobjectCreate(metaobject: {
      type: "$app:pvb_board"
      handle: $handle
      fields: $fields
    }) {
      metaobject { id handle }
      userErrors { field message }
    }
  }
`;

// Create a pvb_voter entry
const createVoterMutation = `
  mutation CreateVoter($handle: String!, $fields: [MetaobjectFieldInput!]!) {
    metaobjectCreate(metaobject: {
      type: "$app:pvb_voter"
      handle: $handle
      fields: $fields
    }) {
      metaobject { id handle }
      userErrors { field message }
    }
  }
`;

// Query by filter
const queryByFilter = `
  query FindByFilter($type: String!, $query: String!) {
    metaobjects(type: $type, first: 5, query: $query) {
      nodes { id handle }
    }
  }
`;

// Delete metaobject
const deleteMutation = `
  mutation Delete($id: ID!) {
    metaobjectDelete(id: $id) {
      deletedId
      userErrors { field message }
    }
  }
`;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function countByFilter(type, filterStr) {
  try {
    const res = await graphql(queryByFilter, { type, query: filterStr });
    return res.data.metaobjects.nodes.length;
  } catch (e) {
    return `ERR: ${e.message.slice(0, 40)}`;
  }
}

async function main() {
  const timestamp = Date.now();
  const boardHandle = `probe-board-${timestamp}`;
  const voterHandle = `probe-voter-${timestamp}`;

  console.log("Creating test entries...\n");

  // Create board
  const boardRes = await graphql(createBoardMutation, {
    handle: boardHandle,
    fields: [
      { key: "shop", value: `${SHOP}.myshopify.com` },
      { key: "owner_token", value: "probe-owner-1" },
      { key: "status", value: "DRAFT" },
      { key: "customer_id", value: "10230090825813" },
      { key: "creator_key", value: "probeKey1" },
      { key: "owner_first_name", value: "Probe" },
      { key: "partner_first_name", value: "Test" },
      { key: "owner_email", value: "probe@test.local" },
      { key: "items", value: "[]" },
    ],
  });

  if (boardRes.data.metaobjectCreate.userErrors?.length) {
    console.error("Board create error:", boardRes.data.metaobjectCreate.userErrors);
    process.exit(1);
  }

  const boardId = boardRes.data.metaobjectCreate.metaobject.id;
  console.log(`Board created: ${boardHandle}`);

  // Create voter
  const voterRes = await graphql(createVoterMutation, {
    handle: voterHandle,
    fields: [
      { key: "board_handle", value: boardHandle },
      { key: "first_name", value: "Voter" },
    ],
  });

  if (voterRes.data.metaobjectCreate.userErrors?.length) {
    console.error("Voter create error:", voterRes.data.metaobjectCreate.userErrors);
    // Clean up board
    await graphql(deleteMutation, { id: boardId });
    process.exit(1);
  }

  const voterId = voterRes.data.metaobjectCreate.metaobject.id;
  console.log(`Voter created: ${voterHandle}\n`);

  // Define test queries
  const tests = [
    // owner_token tests
    { type: "$app:pvb_board", label: "owner_token (no quotes)", query: "fields.owner_token:probe-owner-1" },
    { type: "$app:pvb_board", label: 'owner_token (quotes)', query: 'fields.owner_token:"probe-owner-1"' },
    // status tests
    { type: "$app:pvb_board", label: "status (no quotes)", query: "fields.status:DRAFT" },
    { type: "$app:pvb_board", label: 'status (quotes)', query: 'fields.status:"DRAFT"' },
    // customer_id tests - numeric
    { type: "$app:pvb_board", label: "customer_id numeric (no quotes)", query: "fields.customer_id:10230090825813" },
    { type: "$app:pvb_board", label: 'customer_id numeric (quotes)', query: 'fields.customer_id:"10230090825813"' },
    // board_handle tests
    { type: "$app:pvb_voter", label: "board_handle (no quotes)", query: `fields.board_handle:${boardHandle}` },
    { type: "$app:pvb_voter", label: 'board_handle (quotes)', query: `fields.board_handle:"${boardHandle}"` },
  ];

  const delays = [0, 3000, 10000];
  const results = {};

  for (const test of tests) {
    results[test.label] = {};
  }

  console.log("Running filter queries at 0s, 3s, 10s...\n");

  for (const delay of delays) {
    if (delay > 0) {
      console.log(`Waiting ${delay / 1000}s...`);
      await sleep(delay);
    }

    const delayLabel = `${delay / 1000}s`;
    console.log(`Testing at ${delayLabel}...`);

    for (const test of tests) {
      const count = await countByFilter(test.type, test.query);
      results[test.label][delayLabel] = count;
    }
  }

  // Print results table
  console.log("\n=== RESULTS ===\n");
  console.log("| Query | 0s | 3s | 10s |");
  console.log("|-------|----|----|-----|");
  for (const test of tests) {
    const r = results[test.label];
    console.log(`| ${test.label} | ${r["0s"]} | ${r["3s"]} | ${r["10s"]} |`);
  }

  // Clean up
  console.log("\nCleaning up...");
  await graphql(deleteMutation, { id: voterId });
  await graphql(deleteMutation, { id: boardId });
  console.log("Done.");
}

main().catch((e) => {
  console.error("Fatal:", e.message);
  process.exit(1);
});
