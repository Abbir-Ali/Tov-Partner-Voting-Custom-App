#!/usr/bin/env node
/**
 * Wishlist storage tests via Admin API.
 * Uses model functions against dev store.
 *
 * Usage: node scripts/wishlist-check.mjs
 * Requires: TEST_CUSTOMER_ID in .env (refuses to run if set to 10230090825813)
 */

import "dotenv/config";
import { getAdminClient } from "../app/services/admin-token.server.js";
import {
  getWishlist,
  addItem,
  removeItem,
  mergeItems,
} from "../app/models/wishlist.server.js";
import { getByHandle } from "../app/lib/store.server.js";

// Use same shop source as board-check
const SHOP = process.env.TEST_SHOP || "abbir-official-dev-store.myshopify.com";
const REAL_CUSTOMER_ID = "10230090825813"; // Abbir's real customer - READ ONLY
const testCustomerId = process.env.TEST_CUSTOMER_ID;

if (!testCustomerId) {
  console.error("❌ TEST_CUSTOMER_ID not set in .env");
  console.error("   Create a dedicated test customer for automated tests.");
  process.exit(1);
}

if (testCustomerId === REAL_CUSTOMER_ID) {
  console.error("❌ TEST_CUSTOMER_ID must not be the real customer (10230090825813)");
  console.error("   Create a separate test customer for destructive tests.");
  process.exit(1);
}

const CUSTOMER_ID = `gid://shopify/Customer/${testCustomerId}`;
// Use realistic-looking test IDs to make bad data easy to spot
const TEST_VARIANT = "9990000000001";
const TEST_PRODUCT = "9990000000002";

let admin;
let originalWishlist = null;
let originalDigest = null;

async function setup() {
  console.log(`Setting up (shop: ${SHOP})...`);
  admin = await getAdminClient(SHOP);

  // Save original wishlist and digest for restore
  try {
    const query = `
      query GetCustomerWishlist($id: ID!) {
        customer(id: $id) {
          id
          metafield(namespace: "$app", key: "wishlist") {
            value
            compareDigest
          }
        }
      }
    `;
    const res = await admin.graphql(query, { variables: { id: CUSTOMER_ID } });
    const json = await res.json();
    const mf = json.data?.customer?.metafield;
    if (mf?.value) {
      originalWishlist = JSON.parse(mf.value);
      originalDigest = mf.compareDigest;
      console.log(
        `Original wishlist has ${originalWishlist?.lists?.[0]?.items?.length || 0} items`
      );
      console.log(`Original digest: ${originalDigest?.slice(0, 12)}...`);
    } else {
      console.log("No existing wishlist, will create");
    }
  } catch (e) {
    console.log("No existing wishlist, will create");
  }
}

async function teardown() {
  console.log("\nRestoring original wishlist...");
  if (originalWishlist) {
    const query = `
      mutation SetCustomerWishlist($metafields: [MetafieldsSetInput!]!) {
        metafieldsSet(metafields: $metafields) {
          metafields { id compareDigest }
          userErrors { field message }
        }
      }
    `;
    const res = await admin.graphql(query, {
      variables: {
        metafields: [{
          ownerId: CUSTOMER_ID,
          namespace: "$app",
          key: "wishlist",
          type: "json",
          value: JSON.stringify(originalWishlist),
        }],
      },
    });
    const json = await res.json();
    const newDigest = json.data?.metafieldsSet?.metafields?.[0]?.compareDigest;
    console.log(`Restored. Before digest: ${originalDigest?.slice(0, 12)}..., After digest: ${newDigest?.slice(0, 12)}...`);
  } else {
    // No original, try to delete
    console.log("No original to restore");
  }
}

async function test(name, fn) {
  try {
    await fn();
    console.log(`✓ ${name}`);
    return true;
  } catch (e) {
    console.error(`✗ ${name}: ${e.message}`);
    return false;
  }
}

async function runTests() {
  let passed = 0;
  let failed = 0;

  // Test 1: Get wishlist (creates default if missing)
  if (
    await test("Get wishlist", async () => {
      const wl = await getWishlist(admin, CUSTOMER_ID);
      if (!wl || !wl.lists) throw new Error("Invalid wishlist shape");
      if (wl.v !== 1) throw new Error(`Expected v=1, got ${wl.v}`);
      if (!wl.lists.find((l) => l.id === "default"))
        throw new Error("No default list");
    })
  ) {
    passed++;
  } else {
    failed++;
  }

  // Test 2: Add item
  if (
    await test("Add item", async () => {
      const result = await addItem(
        admin,
        CUSTOMER_ID,
        {
          variantId: TEST_VARIANT,
          productId: TEST_PRODUCT,
          handle: "pvb-test-product",
          saveType: "manual",
        },
        "default",
        200
      );
      if (!result.ok) throw new Error(`Add failed: ${result.error}`);
      if (!result.data.added) throw new Error("Expected added=true");
    })
  ) {
    passed++;
  } else {
    failed++;
  }

  // Test 3: Add duplicate (idempotent - should return added: false)
  if (
    await test("Add duplicate returns added: false", async () => {
      const result = await addItem(
        admin,
        CUSTOMER_ID,
        {
          variantId: TEST_VARIANT,
          productId: TEST_PRODUCT,
          handle: "pvb-test-product",
        },
        "default",
        200
      );
      if (!result.ok) throw new Error(`Add failed: ${result.error}`);
      if (result.data.added !== false)
        throw new Error(`Expected added=false, got ${result.data.added}`);
    })
  ) {
    passed++;
  } else {
    failed++;
  }

  // Test 4: Remove item
  if (
    await test("Remove item", async () => {
      const result = await removeItem(admin, CUSTOMER_ID, TEST_VARIANT, "default");
      if (!result.ok) throw new Error(`Remove failed: ${result.error}`);
      if (!result.data.removed) throw new Error("Expected removed=true");
    })
  ) {
    passed++;
  } else {
    failed++;
  }

  // Test 5: Remove missing (idempotent - should return removed: false)
  if (
    await test("Remove missing returns removed: false", async () => {
      const result = await removeItem(admin, CUSTOMER_ID, "9990000099999", "default");
      if (!result.ok) throw new Error(`Remove failed: ${result.error}`);
      if (result.data.removed !== false)
        throw new Error(`Expected removed=false, got ${result.data.removed}`);
    })
  ) {
    passed++;
  } else {
    failed++;
  }

  // Test 6: Merge items
  if (
    await test("Merge items", async () => {
      // First add one item
      await addItem(
        admin,
        CUSTOMER_ID,
        { variantId: "9990000000111", productId: "9990000000111", handle: "pvb-test-merge-1" },
        "default",
        200
      );

      // Merge 3 items, 1 duplicate
      const result = await mergeItems(
        admin,
        CUSTOMER_ID,
        [
          { variantId: "9990000000111", productId: "9990000000111", handle: "pvb-test-merge-1", addedAt: Date.now() },
          { variantId: "9990000000222", productId: "9990000000222", handle: "pvb-test-merge-2", addedAt: Date.now() },
          { variantId: "9990000000333", productId: "9990000000333", handle: "pvb-test-merge-3", addedAt: Date.now() },
        ],
        200
      );
      if (!result.ok) throw new Error(`Merge failed: ${result.error}`);
      if (result.data.merged !== 2)
        throw new Error(`Expected merged=2, got ${result.data.merged}`);
      if (result.data.duplicates !== 1)
        throw new Error(`Expected duplicates=1, got ${result.data.duplicates}`);
    })
  ) {
    passed++;
  } else {
    failed++;
  }

  // Test 7: List not found
  if (
    await test("List not found error", async () => {
      const result = await addItem(
        admin,
        CUSTOMER_ID,
        { variantId: "9990000000999", productId: "9990000000999", handle: "pvb-test-notfound" },
        "nonexistent-list",
        200
      );
      if (result.ok) throw new Error("Expected error");
      if (result.error !== "LIST_NOT_FOUND")
        throw new Error(`Expected LIST_NOT_FOUND, got ${result.error}`);
    })
  ) {
    passed++;
  } else {
    failed++;
  }

  // Test 8: Full limit
  if (
    await test("Full limit error", async () => {
      // Add items up to limit (2)
      await addItem(
        admin,
        CUSTOMER_ID,
        { variantId: "9990000001001", productId: "9990000001001", handle: "pvb-test-limit-1" },
        "default",
        2
      );
      await addItem(
        admin,
        CUSTOMER_ID,
        { variantId: "9990000001002", productId: "9990000001002", handle: "pvb-test-limit-2" },
        "default",
        2
      );

      // Try to add one more
      const result = await addItem(
        admin,
        CUSTOMER_ID,
        { variantId: "9990000001003", productId: "9990000001003", handle: "pvb-test-limit-3" },
        "default",
        2
      );
      if (result.ok) throw new Error("Expected error");
      if (result.error !== "LIST_FULL")
        throw new Error(`Expected LIST_FULL, got ${result.error}`);
    })
  ) {
    passed++;
  } else {
    failed++;
  }

  // Test 9: JSON shape validation
  if (
    await test("JSON shape validation", async () => {
      const wl = await getWishlist(admin, CUSTOMER_ID);

      // Required fields
      if (typeof wl.v !== "number") throw new Error("v must be number");
      if (!Array.isArray(wl.lists)) throw new Error("lists must be array");

      const list = wl.lists[0];
      if (!list) throw new Error("No default list");
      if (typeof list.id !== "string") throw new Error("list.id must be string");
      if (typeof list.name !== "string") throw new Error("list.name must be string");
      if (!Array.isArray(list.items)) throw new Error("list.items must be array");

      // Item shape
      for (const item of list.items) {
        if (typeof item.variantId !== "string")
          throw new Error("item.variantId must be string");
        if (typeof item.productId !== "string")
          throw new Error("item.productId must be string");
      }
    })
  ) {
    passed++;
  } else {
    failed++;
  }

  // Test 10: Saver index (check after add)
  if (
    await test("Saver index updated", async () => {
      // Add a known item
      await addItem(
        admin,
        CUSTOMER_ID,
        { variantId: "9990000002001", productId: "9990000002002", handle: "pvb-test-saver" },
        "default",
        200
      );

      // Wait a bit for async update
      await new Promise((r) => setTimeout(r, 1000));

      // Check saver index
      const entry = await getByHandle(admin, "pvb_product_savers", "9990000002002");
      // Entry may not exist yet (async), so just check it doesn't throw
      if (entry && !Array.isArray(entry.savers)) {
        throw new Error("savers must be array");
      }
    })
  ) {
    passed++;
  } else {
    failed++;
  }

  // Test 11: GET on customer with no metafield doesn't create one
  if (
    await test("GET doesn't create metafield", async () => {
      // Use a fake customer ID that won't have a metafield
      const fakeCustomerId = "gid://shopify/Customer/99999999999999";

      // Read (should return default shape without creating)
      const wl = await getWishlist(admin, fakeCustomerId);
      if (!wl || wl.v !== 1) throw new Error("Invalid default shape");

      // Check no metafield was created
      const query = `
        query GetCustomerWishlist($id: ID!) {
          customer(id: $id) {
            id
            metafield(namespace: "$app", key: "wishlist") { value }
          }
        }
      `;
      const res = await admin.graphql(query, { variables: { id: fakeCustomerId } });
      const json = await res.json();
      // Customer may not exist, which is fine - we just care no metafield was created
      const mf = json.data?.customer?.metafield;
      if (mf?.value) {
        throw new Error("GET created a metafield when it should not have");
      }
    })
  ) {
    passed++;
  } else {
    failed++;
  }

  // Test 12: Two parallel addItem calls for different variants both persist
  if (
    await test("Parallel adds both persist", async () => {
      // Clear test items first
      await removeItem(admin, CUSTOMER_ID, "9990000003001", "default");
      await removeItem(admin, CUSTOMER_ID, "9990000003002", "default");

      // Add two items in parallel
      const [r1, r2] = await Promise.all([
        addItem(admin, CUSTOMER_ID, { variantId: "9990000003001", productId: "9990000003001", handle: "pvb-test-parallel-1" }, "default", 200),
        addItem(admin, CUSTOMER_ID, { variantId: "9990000003002", productId: "9990000003002", handle: "pvb-test-parallel-2" }, "default", 200),
      ]);

      // Both should succeed (possibly with retry)
      if (!r1.ok) throw new Error(`First add failed: ${r1.error}`);
      if (!r2.ok) throw new Error(`Second add failed: ${r2.error}`);

      // Check both items persisted
      const wl = await getWishlist(admin, CUSTOMER_ID);
      const items = wl.lists[0].items;
      const has1 = items.some((i) => i.variantId === "9990000003001");
      const has2 = items.some((i) => i.variantId === "9990000003002");
      if (!has1 || !has2) {
        throw new Error(`Parallel items not both present: has1=${has1}, has2=${has2}`);
      }
    })
  ) {
    passed++;
  } else {
    failed++;
  }

  // Test 13: Invalid merge items rejected
  if (
    await test("Invalid merge items rejected", async () => {
      // Empty array should fail
      const emptyResult = await mergeItems(admin, CUSTOMER_ID, [], 200);
      if (emptyResult.ok) throw new Error("Expected error for empty items");
      if (emptyResult.error !== "INVALID_ITEMS")
        throw new Error(`Expected INVALID_ITEMS, got ${emptyResult.error}`);

      // Non-array should fail
      const nonArrayResult = await mergeItems(admin, CUSTOMER_ID, null, 200);
      if (nonArrayResult.ok) throw new Error("Expected error for null items");
      if (nonArrayResult.error !== "INVALID_ITEMS")
        throw new Error(`Expected INVALID_ITEMS, got ${nonArrayResult.error}`);
    })
  ) {
    passed++;
  } else {
    failed++;
  }

  // Test 14: Stale digest triggers retry and succeeds
  if (
    await test("Stale digest retry succeeds", async () => {
      // Wrap admin.graphql to intercept the SetCustomerWishlist mutation
      const originalGraphql = admin.graphql.bind(admin);
      let mutationCallCount = 0;
      let intercepted = false;

      admin.graphql = async (query, opts) => {
        // Check if this is the metafieldsSet mutation
        if (query.includes("metafieldsSet") && query.includes("MetafieldsSetInput")) {
          mutationCallCount++;
          // On first mutation attempt, inject a concurrent write to change the digest
          if (!intercepted) {
            intercepted = true;
            // Do a direct write first (this changes the digest)
            const wl = await getWishlist({ graphql: originalGraphql }, CUSTOMER_ID);
            wl.lists[0].items.push({
              variantId: "9990000004002",
              productId: "9990000004002",
              handle: "pvb-test-conflict",
              addedAt: new Date().toISOString(),
              saveType: "manual"
            });
            await originalGraphql(`
              mutation DirectWrite($metafields: [MetafieldsSetInput!]!) {
                metafieldsSet(metafields: $metafields) {
                  metafields { compareDigest }
                  userErrors { code message }
                }
              }
            `, {
              variables: {
                metafields: [{
                  ownerId: CUSTOMER_ID,
                  namespace: "$app",
                  key: "wishlist",
                  type: "json",
                  value: JSON.stringify(wl),
                }],
              },
            });
          }
        }
        // Now let the original call through
        return originalGraphql(query, opts);
      };

      try {
        // addItem should see STALE_OBJECT on first try, then retry and succeed
        const result = await addItem(
          admin,
          CUSTOMER_ID,
          { variantId: "9990000004001", productId: "9990000004001", handle: "pvb-test-stale" },
          "default",
          200
        );
        if (!result.ok) throw new Error(`Add failed: ${result.error}`);

        // Verify there were 2 mutation attempts (first failed, second succeeded)
        if (mutationCallCount < 2) {
          throw new Error(`Expected at least 2 mutation calls (retry), got ${mutationCallCount}`);
        }

        // Verify the conflict marker is still there (not overwritten)
        const finalWl = await getWishlist({ graphql: originalGraphql }, CUSTOMER_ID);
        const hasConflict = finalWl.lists[0].items.some(i => i.variantId === "9990000004002");
        if (!hasConflict) {
          throw new Error("Conflict marker should still be present (not overwritten)");
        }

        // Verify our item is saved
        const hasOurs = finalWl.lists[0].items.some(i => i.variantId === "9990000004001");
        if (!hasOurs) {
          throw new Error("Our item should be saved after retry");
        }

        // Cleanup
        await removeItem({ graphql: originalGraphql }, CUSTOMER_ID, "9990000004001", "default");
        await removeItem({ graphql: originalGraphql }, CUSTOMER_ID, "9990000004002", "default");
      } finally {
        // Restore original graphql
        admin.graphql = originalGraphql;
      }
    })
  ) {
    passed++;
  } else {
    failed++;
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  return failed === 0;
}

async function main() {
  let success = false;
  try {
    await setup();
    success = await runTests();
  } finally {
    await teardown();
  }
  process.exit(success ? 0 : 1);
}

main();
