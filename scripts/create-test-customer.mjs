#!/usr/bin/env node
/**
 * Create a dedicated test customer for my-boards-check.
 * Email: pvb-test+myboards@example.com
 * Tag: pvb-test
 *
 * Usage: node scripts/create-test-customer.mjs
 */

import { config } from "dotenv";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(__dirname, "..", ".env") });

const { getAdminClient } = await import("../app/services/admin-token.server.js");

const shop = process.env.TEST_SHOP || "abbir-official-dev-store.myshopify.com";

async function main() {
  console.log("🧪 Create Test Customer for my-boards-check\n");

  const admin = await getAdminClient(shop);

  // Search for existing test customer by email
  const searchQuery = `
    query {
      customers(first: 1, query: "email:pvb-test+myboards@example.com") {
        nodes {
          id
          email
          tags
        }
      }
    }
  `;

  const searchResult = await admin.graphql(searchQuery);
  const searchData = await searchResult.json();
  const existing = searchData.data?.customers?.nodes?.[0];

  if (existing) {
    console.log("Test customer already exists:");
    console.log("  ID:", existing.id);
    console.log("  Email:", existing.email);
    console.log("  Tags:", existing.tags);
    const numericId = existing.id.split("/").pop();
    console.log("  Numeric ID:", numericId);
    console.log("");
    console.log("Add to .env:");
    console.log(`TEST_CUSTOMER_ID=${numericId}`);
    return;
  }

  console.log("No test customer found. Creating one...\n");

  const createMutation = `
    mutation customerCreate($input: CustomerInput!) {
      customerCreate(input: $input) {
        customer {
          id
          email
          tags
        }
        userErrors {
          field
          message
        }
      }
    }
  `;

  const createResult = await admin.graphql(createMutation, {
    variables: {
      input: {
        email: "pvb-test+myboards@example.com",
        tags: ["pvb-test"],
        firstName: "PVB",
        lastName: "Test",
      },
    },
  });
  const createData = await createResult.json();

  if (createData.data?.customerCreate?.userErrors?.length > 0) {
    console.log("Error:", createData.data.customerCreate.userErrors);
    process.exit(1);
  }

  const customer = createData.data?.customerCreate?.customer;
  console.log("Created test customer:");
  console.log("  ID:", customer.id);
  console.log("  Email:", customer.email);
  const numericId = customer.id.split("/").pop();
  console.log("  Numeric ID:", numericId);
  console.log("");
  console.log("Add to .env:");
  console.log(`TEST_CUSTOMER_ID=${numericId}`);
}

main().catch((e) => {
  console.error("Error:", e);
  process.exit(1);
});
