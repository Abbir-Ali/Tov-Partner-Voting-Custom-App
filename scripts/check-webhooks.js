#!/usr/bin/env node
/* eslint-env node */
/**
 * Check webhook subscriptions for this app on the test shop.
 * Usage: node scripts/check-webhooks.js
 */
import "dotenv/config";
import process from "node:process";

const SHOP = process.env.TEST_SHOP || "abbir-official-dev-store.myshopify.com";
const { getAdminClient } = await import("../app/services/admin-token.server.js");

const QUERY = `{
  webhookSubscriptions(first: 20) {
    nodes {
      topic
      endpoint { ... on WebhookHttpEndpoint { callbackUrl } }
      updatedAt
    }
  }
}`;

async function main() {
  console.log(`Shop: ${SHOP}\n`);
  const admin = await getAdminClient(SHOP);
  const res = await admin.graphql(QUERY);
  const json = await res.json();
  if (json.errors) {
    console.error("Error: GraphQL errors:", JSON.stringify(json.errors, null, 2));
    process.exit(1);
  }

  const webhooks = json.data?.webhookSubscriptions?.nodes || [];
  if (webhooks.length === 0) {
    console.log("No webhook subscriptions found.");
    return;
  }
  console.log("Webhook Subscriptions:");
  console.log("─".repeat(70));
  for (const wh of webhooks) {
    console.log(`  ${wh.topic}`);
    console.log(`    URL: ${wh.endpoint?.callbackUrl || "(no URL)"}`);
    console.log(`    Updated: ${wh.updatedAt}\n`);
  }
}

main().catch((err) => {
  console.error("Script error:", err.code || err.message);
  process.exit(1);
});
