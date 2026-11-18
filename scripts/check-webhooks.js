#!/usr/bin/env node
/* eslint-env node */
/**
 * Check webhook subscriptions for this app.
 * Usage: node scripts/check-webhooks.js
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const session = await prisma.session.findFirst({
    where: { isOnline: false },
    orderBy: { id: "desc" },
    select: { shop: true, accessToken: true },
  });

  if (!session?.accessToken) {
    console.error("Error: No offline session with access token found.");
    process.exit(1);
  }

  const { shop, accessToken } = session;
  console.log(`Shop: ${shop}\n`);

  const query = `{
    webhookSubscriptions(first: 20) {
      nodes {
        id
        topic
        endpoint {
          ... on WebhookHttpEndpoint {
            callbackUrl
          }
        }
        createdAt
        updatedAt
      }
    }
  }`;

  const response = await fetch(
    `https://${shop}/admin/api/2026-10/graphql.json`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Access-Token": accessToken,
      },
      body: JSON.stringify({ query }),
    }
  );

  if (!response.ok) {
    console.error(
      "Error: Admin API request failed:",
      response.status,
      response.statusText
    );
    process.exit(1);
  }

  const json = await response.json();

  if (json.errors) {
    console.error(
      "Error: GraphQL errors:",
      JSON.stringify(json.errors, null, 2)
    );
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
    const url = wh.endpoint?.callbackUrl || "(no URL)";
    console.log(`  ${wh.topic}`);
    console.log(`    URL: ${url}`);
    console.log(`    Updated: ${wh.updatedAt}`);
    console.log("");
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
