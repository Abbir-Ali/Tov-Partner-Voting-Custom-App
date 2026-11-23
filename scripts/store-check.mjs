#!/usr/bin/env node
/**
 * H03 Check Script: Test metaobject CRUD and customer wishlist operations.
 *
 * For each of the 5 metaobject types:
 *   1. Create a test entry
 *   2. Read it by handle
 *   3. Find it by a filterable field (where available)
 *   4. Update it
 *   5. Delete it
 *
 * Also tests customer wishlist read/write on the test customer.
 *
 * Usage: node scripts/store-check.mjs
 * Requires: SHOPIFY_API_KEY, SHOPIFY_API_SECRET, TEST_SHOP, TEST_CUSTOMER_ID env vars
 */

import { randomBytes } from "crypto";
import { config } from "dotenv";

// Load environment variables from .env
config();

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const TEST_SHOP =
  process.env.TEST_SHOP || "abbir-official-dev-store.myshopify.com";
const REAL_CUSTOMER_ID = "10230090825813";
const testCustomerNumericId = process.env.TEST_CUSTOMER_ID;

// Wishlist tests write, so never run them on the real customer
if (!testCustomerNumericId || testCustomerNumericId === REAL_CUSTOMER_ID) {
  console.error("❌ Set TEST_CUSTOMER_ID in .env to the test customer (not 10230090825813).");
  console.error("   See docs/TESTING.md for setup instructions.");
  process.exit(1);
}

const TEST_CUSTOMER_ID = `gid://shopify/Customer/${testCustomerNumericId}`;

// Dynamically import the store helper (ESM)
const { getAdminClient } = await import("../app/services/admin-token.server.js");
const {
  getSettings,
  saveSettings,
  clearSettingsCache,
} = await import("../app/models/settings.server.js");
const {
  gql,
  getByHandle,
  findOne,
  findMany,
  create,
  update,
  upsert,
  remove,
  getCustomerWishlist,
  setCustomerWishlist,
} = await import("../app/lib/store.server.js");

// ---------------------------------------------------------------------------
// Test definitions
// ---------------------------------------------------------------------------

/**
 * Test configuration for each metaobject type.
 * @typedef {Object} TypeTest
 * @property {string} type - Short type name
 * @property {Function} createData - Returns test data for create
 * @property {Function} updateData - Returns test data for update
 * @property {string|null} filterField - Filterable field for findOne test (camelCase)
 */

/** @type {TypeTest[]} */
const TYPE_TESTS = [
  {
    type: "pvb_settings",
    createData: () => ({
      shop: TEST_SHOP,
      enabled: true,
      boardExpiryDays: 30,
      maxItemsPerBoard: 12,
      maxSharesPerDay: 10,
      notificationsEnabled: true,
      askReasons: true,
      excludeTag: "pvb-exclude",
      buyerTag: "pvb-buyer",
      allowHidePrices: true,
      hidePricesDefault: false,
      allowGroupLinks: true,
      copy: { heading: "Test heading" },
      reasonChips: ["Too big", "Too small", "Not my style"],
    }),
    updateData: () => ({
      boardExpiryDays: 45,
      maxItemsPerBoard: 20,
    }),
    filterField: null, // No filterable fields on settings
  },
  {
    type: "pvb_board",
    createData: () => ({
      shop: TEST_SHOP,
      ownerToken: randomBytes(16).toString("hex"),
      creatorKey: randomBytes(16).toString("hex"),
      customerId: TEST_CUSTOMER_ID,
      ownerFirstName: "Test",
      ownerEmail: "test@example.com",
      partnerFirstName: "Partner",
      name: "Test Board",
      note: "This is a test board",
      status: "DRAFT",
      hidePrices: false,
      maxVoters: 5,
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      createdAt: new Date(),
      items: [
        { productId: "gid://shopify/Product/1", variantId: "gid://shopify/ProductVariant/1", position: 0 },
        { productId: "gid://shopify/Product/2", variantId: "gid://shopify/ProductVariant/2", position: 1 },
      ],
    }),
    updateData: () => ({
      status: "SHARED",
      sharedAt: new Date(),
      partnerFirstName: "Updated Partner",
    }),
    filterField: "status", // status is filterable
  },
  {
    type: "pvb_voter",
    createData: () => ({
      boardHandle: `test-board-${Date.now()}`,
      firstName: "Test Voter",
      kind: "PERSONAL",
      avatarKey: "avatar1",
      votes: {
        "gid://shopify/ProductVariant/1": {
          verdict: "LOVE",
          reason: "perfect_size",
          note: "I love it!",
          updatedAt: new Date().toISOString(),
        },
      },
    }),
    updateData: () => ({
      openedAt: new Date(),
      votes: {
        "gid://shopify/ProductVariant/1": {
          verdict: "LOVE",
          reason: "perfect_size",
          note: "Updated note",
          updatedAt: new Date().toISOString(),
        },
        "gid://shopify/ProductVariant/2": {
          verdict: "MAYBE",
          reason: "not_sure",
          updatedAt: new Date().toISOString(),
        },
      },
    }),
    filterField: "boardHandle", // board_handle is filterable
  },
  {
    type: "pvb_list",
    createData: () => ({
      customerId: TEST_CUSTOMER_ID,
      name: "Test Wishlist",
      visibility: "private",
      items: [
        { productId: "gid://shopify/Product/1", variantId: "gid://shopify/ProductVariant/1", addedAt: new Date().toISOString() },
      ],
      createdAt: new Date(),
      updatedAt: new Date(),
    }),
    updateData: () => ({
      name: "Updated Wishlist",
      visibility: "public",
      updatedAt: new Date(),
    }),
    filterField: "customerId", // customer_id is filterable
  },
  {
    type: "pvb_product_savers",
    createData: () => ({
      productId: "gid://shopify/Product/12345",
      savers: [
        { customerId: TEST_CUSTOMER_ID, variantId: "gid://shopify/ProductVariant/1", savedAt: new Date().toISOString() },
      ],
      lastPrice: { "gid://shopify/ProductVariant/1": "99.99" },
      lastStock: { "gid://shopify/ProductVariant/1": 10 },
      updatedAt: new Date(),
    }),
    updateData: () => ({
      savers: [
        { customerId: TEST_CUSTOMER_ID, variantId: "gid://shopify/ProductVariant/1", savedAt: new Date().toISOString() },
        { customerId: "gid://shopify/Customer/2", variantId: "gid://shopify/ProductVariant/1", savedAt: new Date().toISOString() },
      ],
      updatedAt: new Date(),
    }),
    filterField: null, // No filterable fields on product_savers
  },
];

// ---------------------------------------------------------------------------
// Test runner
// ---------------------------------------------------------------------------

const results = [];
let admin;

async function runTest(name, fn) {
  const start = performance.now();
  try {
    await fn();
    const elapsed = Math.round(performance.now() - start);
    results.push({ name, status: "PASS", elapsed });
    console.log(`  ✅ ${name} (${elapsed}ms)`);
  } catch (err) {
    const elapsed = Math.round(performance.now() - start);
    results.push({ name, status: "FAIL", elapsed, error: err.message });
    console.log(`  ❌ ${name} (${elapsed}ms): ${err.message}`);
  }
}

async function testType(typeTest) {
  const { type, createData, updateData, filterField } = typeTest;
  const handle = `test-${Date.now()}-${randomBytes(4).toString("hex")}`;

  console.log(`\n📦 Testing ${type}...`);

  let created;
  let id;

  // 1. Create
  await runTest(`${type}: create`, async () => {
    created = await create(admin, type, handle, createData());
    if (!created?.id) throw new Error("No ID returned");
    id = created.id;
  });

  // 2. Read by handle
  await runTest(`${type}: getByHandle`, async () => {
    const read = await getByHandle(admin, type, handle);
    if (!read) throw new Error("Not found");
    if (read.id !== id) throw new Error("ID mismatch");
  });

  // 3. Find by filterable field (if available)
  // Filter lag ~3s after create, measured in filter-probe.mjs (19 Nov)
  if (filterField) {
    await runTest(`${type}: findOne(${filterField})`, async () => {
      // Wait for filter index to catch up (~3-5s lag, raised from 3.5s to reduce flakiness)
      await new Promise((r) => setTimeout(r, 5000));
      let filterValue = created[filterField];
      if (!filterValue) throw new Error(`No value for ${filterField}`);
      // For customerId fields, filter by numeric ID (what's stored)
      if (filterField === "customerId" && filterValue.startsWith("gid://")) {
        filterValue = filterValue.replace(/^gid:\/\/shopify\/Customer\//, "");
      }
      const found = await findOne(admin, type, { [filterField]: filterValue });
      if (!found) throw new Error("Not found by filter");
      if (found.id !== id) throw new Error("ID mismatch");
    });
  }

  // 4. Update
  await runTest(`${type}: update`, async () => {
    const updated = await update(admin, type, id, updateData());
    if (!updated?.id) throw new Error("No ID returned");
  });

  // 5. Delete
  await runTest(`${type}: remove`, async () => {
    const deleted = await remove(admin, type, id);
    if (!deleted) throw new Error("Delete failed");

    // Verify deletion
    const afterDelete = await getByHandle(admin, type, handle);
    if (afterDelete) throw new Error("Entry still exists after delete");
  });
}

async function testCustomerWishlist() {
  console.log("\n📦 Testing customer wishlist...");

  let originalWishlist;

  // 1. Read existing wishlist (save for restoration)
  await runTest("wishlist: read existing", async () => {
    originalWishlist = await getCustomerWishlist(admin, TEST_CUSTOMER_ID);
    // May be null if no wishlist exists
    console.log(`    Original wishlist: ${originalWishlist ? "exists" : "empty"}`);
  });

  // 2. Write test wishlist
  const testWishlist = {
    lists: [
      {
        id: "test-list-1",
        name: "Test List",
        items: [
          { productId: "gid://shopify/Product/1", variantId: "gid://shopify/ProductVariant/1" },
        ],
      },
    ],
    version: 1,
  };

  await runTest("wishlist: write test", async () => {
    await setCustomerWishlist(admin, TEST_CUSTOMER_ID, testWishlist);
  });

  // 3. Read back and verify
  await runTest("wishlist: read back", async () => {
    const readBack = await getCustomerWishlist(admin, TEST_CUSTOMER_ID);
    if (!readBack) throw new Error("Wishlist not found after write");
    if (readBack.version !== 1) throw new Error("Version mismatch");
    if (!readBack.lists?.length) throw new Error("Lists missing");
  });

  // 4. Restore original wishlist
  await runTest("wishlist: restore original", async () => {
    if (originalWishlist) {
      await setCustomerWishlist(admin, TEST_CUSTOMER_ID, originalWishlist);
    } else {
      // Write empty wishlist (can't delete metafields easily, so write empty)
      await setCustomerWishlist(admin, TEST_CUSTOMER_ID, { lists: [], version: 0 });
    }
  });
}

// ---------------------------------------------------------------------------
// Filter safety and GID conversion tests
// ---------------------------------------------------------------------------

async function testFilterSafety() {
  console.log("\n📦 Testing filter safety...");

  // Test that injection-shaped filter values are rejected
  await runTest("filter: reject injection", async () => {
    try {
      await findOne(admin, "pvb_board", { status: "DRAFT OR fields.owner_token:hack" });
      throw new Error("Should have rejected injection filter");
    } catch (err) {
      if (!err.message.includes("only letters, digits, _ and - allowed")) {
        throw new Error(`Wrong error: ${err.message}`);
      }
      // Expected: filter rejected
    }
  });

  // Test spaces are rejected
  await runTest("filter: reject spaces", async () => {
    try {
      await findOne(admin, "pvb_board", { status: "DRAFT SHARED" });
      throw new Error("Should have rejected filter with space");
    } catch (err) {
      if (!err.message.includes("only letters, digits, _ and - allowed")) {
        throw new Error(`Wrong error: ${err.message}`);
      }
    }
  });

  // Test colons are rejected (search syntax)
  await runTest("filter: reject colons", async () => {
    try {
      await findOne(admin, "pvb_list", { customerId: "gid://shopify/Customer/123" });
      throw new Error("Should have rejected gid filter");
    } catch (err) {
      if (!err.message.includes("only letters, digits, _ and - allowed")) {
        throw new Error(`Wrong error: ${err.message}`);
      }
    }
  });
}

async function testGidRoundTrip() {
  console.log("\n📦 Testing GID round-trip...");

  const handle = `gid-test-${Date.now()}`;
  let created;
  let id;

  // Create pvb_list with gid-format customerId
  await runTest("gid: create with gid customerId", async () => {
    created = await create(admin, "pvb_list", handle, {
      customerId: TEST_CUSTOMER_ID, // gid format
      name: "GID Test List",
      visibility: "private",
      items: [],
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    if (!created?.id) throw new Error("No ID returned");
    id = created.id;
  });

  // Read back and verify customerId is returned as gid
  await runTest("gid: read returns gid customerId", async () => {
    const read = await getByHandle(admin, "pvb_list", handle);
    if (!read) throw new Error("Not found");
    if (read.customerId !== TEST_CUSTOMER_ID) {
      throw new Error(`Expected ${TEST_CUSTOMER_ID}, got ${read.customerId}`);
    }
  });

  // Find by numeric customerId (what's actually stored)
  await runTest("gid: findOne by numeric customerId", async () => {
    // Wait for filter index (~3-5s lag, raised from 3.5s to reduce flakiness)
    await new Promise((r) => setTimeout(r, 5000));
    // Extract numeric ID from gid for filter
    const numericId = TEST_CUSTOMER_ID.replace(/^gid:\/\/shopify\/Customer\//, "");
    const found = await findOne(admin, "pvb_list", { customerId: numericId });
    if (!found) throw new Error("Not found by numeric filter");
    // Verify returned customerId is gid format
    if (found.customerId !== TEST_CUSTOMER_ID) {
      throw new Error(`Expected gid ${TEST_CUSTOMER_ID}, got ${found.customerId}`);
    }
  });

  // Clean up
  await runTest("gid: cleanup", async () => {
    await remove(admin, "pvb_list", id);
  });
}

// ---------------------------------------------------------------------------
// Test: Settings Model Round-Trip
// ---------------------------------------------------------------------------

async function testSettingsRoundTrip() {
  console.log("\n📦 Testing settings model round-trip...");

  // Read current value
  let original;
  await runTest("settings: read original", async () => {
    original = await getSettings(TEST_SHOP);
    if (!original) throw new Error("No settings found");
  });

  // Save a changed value
  const testValue = original.maxSharesPerDay === 99 ? 20 : 99;
  await runTest("settings: save changed value", async () => {
    await saveSettings(TEST_SHOP, { maxSharesPerDay: testValue });
  });

  // Clear cache to force re-read from Shopify
  await runTest("settings: clear cache", async () => {
    clearSettingsCache(TEST_SHOP);
  });

  // Read back and verify
  await runTest("settings: verify round-trip", async () => {
    const readBack = await getSettings(TEST_SHOP);
    if (readBack.maxSharesPerDay !== testValue) {
      throw new Error(`Expected ${testValue}, got ${readBack.maxSharesPerDay}`);
    }
  });

  // Restore original value
  await runTest("settings: restore original", async () => {
    await saveSettings(TEST_SHOP, { maxSharesPerDay: original.maxSharesPerDay });
    clearSettingsCache(TEST_SHOP);
  });
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  console.log("🚀 H03 Store Check Script");
  console.log(`   Shop: ${TEST_SHOP}`);
  console.log(`   Customer: ${TEST_CUSTOMER_ID}`);

  // Get admin client
  console.log("\n🔑 Getting admin client...");
  admin = await getAdminClient(TEST_SHOP);

  // Test each metaobject type
  for (const typeTest of TYPE_TESTS) {
    await testType(typeTest);
  }

  // Test customer wishlist
  await testCustomerWishlist();

  // Test filter safety (injection rejection)
  await testFilterSafety();

  // Test GID round-trip
  await testGidRoundTrip();

  // Test settings model round-trip (cache clear + re-read)
  await testSettingsRoundTrip();

  // Summary
  console.log("\n" + "=".repeat(60));
  console.log("SUMMARY");
  console.log("=".repeat(60));

  const passed = results.filter((r) => r.status === "PASS").length;
  const failed = results.filter((r) => r.status === "FAIL").length;
  const totalTime = results.reduce((sum, r) => sum + r.elapsed, 0);

  console.log(`\nPassed: ${passed}/${results.length}`);
  console.log(`Failed: ${failed}/${results.length}`);
  console.log(`Total time: ${totalTime}ms`);

  console.log("\nPer-type results:");
  const typeGroups = {};
  for (const r of results) {
    const type = r.name.split(":")[0];
    if (!typeGroups[type]) typeGroups[type] = { passed: 0, failed: 0, time: 0 };
    typeGroups[type][r.status === "PASS" ? "passed" : "failed"]++;
    typeGroups[type].time += r.elapsed;
  }

  for (const [type, stats] of Object.entries(typeGroups)) {
    const status = stats.failed === 0 ? "PASS" : "FAIL";
    console.log(`  ${type}: ${status} (${stats.passed}/${stats.passed + stats.failed}, ${stats.time}ms)`);
  }

  // Exit with error if any failures
  if (failed > 0) {
    console.log("\n❌ Some tests failed. See details above.");
    process.exit(1);
  }

  console.log("\n✅ All tests passed!");
}

main().catch((err) => {
  console.error("\n❌ Fatal error:", err.message);
  process.exit(1);
});
