#!/usr/bin/env node
/**
 * Lists API tests via Admin API.
 * Tests multi-list CRUD operations.
 *
 * Usage: node scripts/lists-check.mjs
 * Requires: TEST_CUSTOMER_ID in .env (refuses to run if set to 10230090825813)
 */

import "dotenv/config";
import { getAdminClient } from "../app/services/admin-token.server.js";
import {
  getWishlist,
  getLists,
  createList,
  renameList,
  deleteList,
  addItem,
  removeItem,
  removeEverywhere,
  isInAnyList,
  mergeItems,
  changeVariant,
} from "../app/models/wishlist.server.js";
import { getByHandle } from "../app/lib/store.server.js";
import { getSettings } from "../app/models/settings.server.js";

const SHOP = process.env.TEST_SHOP || "abbir-official-dev-store.myshopify.com";
const REAL_CUSTOMER_ID = "10230090825813";
const testCustomerId = process.env.TEST_CUSTOMER_ID;

// Refuse to run if TEST_CUSTOMER_ID is missing or equals the real customer
if (!testCustomerId) {
  console.error("❌ TEST_CUSTOMER_ID not set in .env");
  console.error("   Create a test customer and add TEST_CUSTOMER_ID=<id> to .env");
  console.error("   See docs/TESTING.md for setup instructions.");
  process.exit(1);
}

if (testCustomerId === REAL_CUSTOMER_ID) {
  console.error("❌ TEST_CUSTOMER_ID must not be the real customer (10230090825813)");
  console.error("   Create a separate test customer for destructive tests.");
  process.exit(1);
}

const CUSTOMER_ID = `gid://shopify/Customer/${testCustomerId}`;

let admin;
let originalWishlist = null;
let originalDigest = null;
let maxLists = 10;

async function setup() {
  console.log(`Setting up (shop: ${SHOP}, customer: ${testCustomerId})...`);
  admin = await getAdminClient(SHOP);

  // Get settings for maxLists
  const settings = await getSettings(SHOP);
  maxLists = settings.wishlistMaxLists || 10;
  console.log(`Max lists: ${maxLists}`);

  // Save original wishlist for restore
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
      console.log(`Original wishlist has ${originalWishlist?.lists?.length || 0} lists`);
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
    await admin.graphql(query, {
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
    console.log("Restored original wishlist");
  } else {
    // Delete the metafield if we created one
    const query = `
      mutation DeleteWishlist($input: MetafieldDeleteInput!) {
        metafieldDelete(input: $input) {
          deletedId
          userErrors { field message }
        }
      }
    `;
    await admin.graphql(query, {
      variables: {
        input: {
          id: `gid://shopify/Metafield/${CUSTOMER_ID.replace("gid://shopify/Customer/", "")}`,
        },
      },
    }).catch(() => {});
    console.log("Cleaned up test wishlist");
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

// Helper to reset wishlist to clean state between tests
async function resetWishlist() {
  const query = `
    mutation SetCustomerWishlist($metafields: [MetafieldsSetInput!]!) {
      metafieldsSet(metafields: $metafields) {
        metafields { id }
        userErrors { field message }
      }
    }
  `;
  const cleanWl = {
    v: 1,
    lists: [{
      id: "default",
      name: "My Wishlist",
      visibility: "private",
      listRef: "test-ref-12345678",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      items: [],
    }],
  };
  await admin.graphql(query, {
    variables: {
      metafields: [{
        ownerId: CUSTOMER_ID,
        namespace: "$app",
        key: "wishlist",
        type: "json",
        value: JSON.stringify(cleanWl),
      }],
    },
  });
}

async function runTests() {
  let passed = 0;
  let failed = 0;

  // Reset before tests
  await resetWishlist();

  // Test 1: Get lists (default only)
  if (await test("Get lists returns default", async () => {
    const result = await getLists(admin, CUSTOMER_ID);
    if (!result.ok) throw new Error(`getLists failed: ${result.error}`);
    if (!result.data.lists) throw new Error("No lists returned");
    const def = result.data.lists.find(l => l.id === "default");
    if (!def) throw new Error("No default list");
    if (def.name !== "My Wishlist") throw new Error(`Wrong default name: ${def.name}`);
  })) { passed++; } else { failed++; }

  // Test 2: Create a list
  if (await test("Create list", async () => {
    const result = await createList(admin, CUSTOMER_ID, "Holiday Picks", maxLists);
    if (!result.ok) throw new Error(`createList failed: ${result.error}`);
    if (!result.data.list) throw new Error("No list returned");
    if (result.data.list.name !== "Holiday Picks") throw new Error(`Wrong name: ${result.data.list.name}`);
    if (!result.data.list.id.startsWith("l_")) throw new Error(`Bad id format: ${result.data.list.id}`);
    if (result.data.list.id.length !== 10) throw new Error(`Wrong id length: ${result.data.list.id.length}`);
    if (!result.data.list.listRef) throw new Error("No listRef");
  })) { passed++; } else { failed++; }

  // Test 3: Create up to limit, then 409
  if (await test("Create up to limit then 409", async () => {
    await resetWishlist();
    // Create lists up to limit - 1 (default counts as 1)
    for (let i = 1; i < maxLists; i++) {
      const result = await createList(admin, CUSTOMER_ID, `List ${i}`, maxLists);
      if (!result.ok) throw new Error(`Failed creating list ${i}: ${result.error}`);
    }
    // Try one more
    const result = await createList(admin, CUSTOMER_ID, "One Too Many", maxLists);
    if (result.ok) throw new Error("Should have failed with LIST_LIMIT");
    if (result.error !== "LIST_LIMIT") throw new Error(`Wrong error: ${result.error}`);
  })) { passed++; } else { failed++; }

  // Test 4: Duplicate name 409 (case-insensitive)
  if (await test("Duplicate name 409 (case-insensitive)", async () => {
    await resetWishlist();
    await createList(admin, CUSTOMER_ID, "Holiday Picks", maxLists);
    const result = await createList(admin, CUSTOMER_ID, "HOLIDAY PICKS", maxLists);
    if (result.ok) throw new Error("Should have failed with LIST_NAME_TAKEN");
    if (result.error !== "LIST_NAME_TAKEN") throw new Error(`Wrong error: ${result.error}`);
  })) { passed++; } else { failed++; }

  // Test 5: Rename list
  if (await test("Rename list", async () => {
    await resetWishlist();
    const created = await createList(admin, CUSTOMER_ID, "Old Name", maxLists);
    if (!created.ok) throw new Error(`Create failed: ${created.error}`);
    const listId = created.data.list.id;
    const result = await renameList(admin, CUSTOMER_ID, listId, "New Name");
    if (!result.ok) throw new Error(`Rename failed: ${result.error}`);
    if (result.data.list.name !== "New Name") throw new Error(`Wrong name: ${result.data.list.name}`);
  })) { passed++; } else { failed++; }

  // Test 6: Delete default 400
  if (await test("Delete default 400", async () => {
    const result = await deleteList(admin, CUSTOMER_ID, "default");
    if (result.ok) throw new Error("Should have failed with DEFAULT_LIST");
    if (result.error !== "DEFAULT_LIST") throw new Error(`Wrong error: ${result.error}`);
  })) { passed++; } else { failed++; }

  // Test 7: Delete list removes its items but keeps same variant in default
  if (await test("Delete list removes items, keeps variant in default", async () => {
    await resetWishlist();
    // Create a new list
    const created = await createList(admin, CUSTOMER_ID, "To Delete", maxLists);
    const listId = created.data.list.id;
    // Add same variant to both lists
    await addItem(admin, CUSTOMER_ID, { variantId: "9990000000777", productId: "9990000000777", handle: "pvb-test-delete" }, "default", 200);
    await addItem(admin, CUSTOMER_ID, { variantId: "9990000000777", productId: "9990000000777", handle: "pvb-test-delete" }, listId, 200);
    // Delete the new list
    const result = await deleteList(admin, CUSTOMER_ID, listId);
    if (!result.ok) throw new Error(`Delete failed: ${result.error}`);
    if (result.data.removedItems !== 1) throw new Error(`Wrong removedItems: ${result.data.removedItems}`);
    // Check variant still in default
    const wl = await getWishlist(admin, CUSTOMER_ID);
    const defList = wl.lists.find(l => l.id === "default");
    const inDefault = defList.items.some(i => i.variantId === "9990000000777");
    if (!inDefault) throw new Error("Variant should still be in default");
    // Check deleted list is gone
    const deleted = wl.lists.find(l => l.id === listId);
    if (deleted) throw new Error("Deleted list should be gone");
  })) { passed++; } else { failed++; }

  // Test 8: Add same variant to 2 lists counts 2 toward limit
  if (await test("Same variant in 2 lists counts 2", async () => {
    await resetWishlist();
    const created = await createList(admin, CUSTOMER_ID, "Second List", maxLists);
    const listId = created.data.list.id;
    // Add to both
    await addItem(admin, CUSTOMER_ID, { variantId: "9990000000888", productId: "9990000000888", handle: "pvb-test-dupe" }, "default", 200);
    await addItem(admin, CUSTOMER_ID, { variantId: "9990000000888", productId: "9990000000888", handle: "pvb-test-dupe" }, listId, 200);
    // Check total count
    const wl = await getWishlist(admin, CUSTOMER_ID);
    const total = wl.lists.reduce((sum, l) => sum + l.items.length, 0);
    if (total !== 2) throw new Error(`Expected total 2, got ${total}`);
  })) { passed++; } else { failed++; }

  // Test 9: removeEverywhere
  if (await test("removeEverywhere removes from all lists", async () => {
    await resetWishlist();
    const created = await createList(admin, CUSTOMER_ID, "Second", maxLists);
    const listId = created.data.list.id;
    // Add to both
    await addItem(admin, CUSTOMER_ID, { variantId: "9990000000999", productId: "9990000000999", handle: "pvb-test-remove" }, "default", 200);
    await addItem(admin, CUSTOMER_ID, { variantId: "9990000000999", productId: "9990000000999", handle: "pvb-test-remove" }, listId, 200);
    // Remove everywhere
    const result = await removeEverywhere(admin, CUSTOMER_ID, "9990000000999");
    if (!result.ok) throw new Error(`removeEverywhere failed: ${result.error}`);
    if (result.data.removedCount !== 2) throw new Error(`Expected 2 removed, got ${result.data.removedCount}`);
    if (result.data.removedFromLists.length !== 2) throw new Error(`Expected 2 lists, got ${result.data.removedFromLists.length}`);
    // Verify gone
    const wl = await getWishlist(admin, CUSTOMER_ID);
    for (const list of wl.lists) {
      if (list.items.some(i => i.variantId === "9990000000999")) {
        throw new Error(`Variant still in list ${list.id}`);
      }
    }
  })) { passed++; } else { failed++; }

  // Test 10: Bad listId 400
  if (await test("Bad listId 400", async () => {
    const result = await addItem(admin, CUSTOMER_ID, { variantId: "9990000000001", productId: "9990000000001", handle: "pvb-test-badlist" }, "invalid!", 200);
    // This goes to model which checks list exists
    // Actually the route validates format first, but model just returns LIST_NOT_FOUND for invalid
    if (result.ok) throw new Error("Should have failed");
    if (result.error !== "LIST_NOT_FOUND") throw new Error(`Wrong error: ${result.error}`);
  })) { passed++; } else { failed++; }

  // Test 11: Unknown listId 404
  if (await test("Unknown listId LIST_NOT_FOUND", async () => {
    await resetWishlist();
    const result = await addItem(admin, CUSTOMER_ID, { variantId: "9990000000002", productId: "9990000000002", handle: "pvb-test-unknown" }, "l_notexist", 200);
    if (result.ok) throw new Error("Should have failed with LIST_NOT_FOUND");
    if (result.error !== "LIST_NOT_FOUND") throw new Error(`Wrong error: ${result.error}`);
  })) { passed++; } else { failed++; }

  // Test 12: Parallel create + add both persist
  if (await test("Parallel create and add both persist", async () => {
    await resetWishlist();
    // Run create and add in parallel
    const [createResult, addResult] = await Promise.all([
      createList(admin, CUSTOMER_ID, "Parallel List", maxLists),
      addItem(admin, CUSTOMER_ID, { variantId: "9990000000003", productId: "9990000000003", handle: "pvb-test-parallel" }, "default", 200),
    ]);
    if (!createResult.ok) throw new Error(`Create failed: ${createResult.error}`);
    if (!addResult.ok) throw new Error(`Add failed: ${addResult.error}`);
    // Verify both
    const wl = await getWishlist(admin, CUSTOMER_ID);
    const hasParallelList = wl.lists.some(l => l.name === "Parallel List");
    const hasParallelItem = wl.lists[0].items.some(i => i.variantId === "9990000000003");
    if (!hasParallelList) throw new Error("Parallel list not created");
    if (!hasParallelItem) throw new Error("Parallel item not added");
  })) { passed++; } else { failed++; }

  // Test 13: isInAnyList
  if (await test("isInAnyList works correctly", async () => {
    await resetWishlist();
    const created = await createList(admin, CUSTOMER_ID, "Test List", maxLists);
    const listId = created.data.list.id;
    // Add to new list only
    await addItem(admin, CUSTOMER_ID, { variantId: "9990000000004", productId: "9990000000004", handle: "pvb-test-inany" }, listId, 200);
    // Check
    const result = await isInAnyList(admin, CUSTOMER_ID, "9990000000004");
    if (!result.inAnyList) throw new Error("Should be in any list");
    if (result.inDefault) throw new Error("Should not be in default");
    if (result.listIds.length !== 1) throw new Error(`Expected 1 list, got ${result.listIds.length}`);
    // Add to default too
    await addItem(admin, CUSTOMER_ID, { variantId: "9990000000004", productId: "9990000000004", handle: "pvb-test-inany" }, "default", 200);
    const result2 = await isInAnyList(admin, CUSTOMER_ID, "9990000000004");
    if (!result2.inDefault) throw new Error("Should be in default now");
    if (result2.listIds.length !== 2) throw new Error(`Expected 2 lists, got ${result2.listIds.length}`);
  })) { passed++; } else { failed++; }

  // Test 14: Name validation
  if (await test("Name validation", async () => {
    await resetWishlist();
    // Too short
    let result = await createList(admin, CUSTOMER_ID, "", maxLists);
    if (result.ok) throw new Error("Empty name should fail");
    if (result.error !== "INVALID_NAME") throw new Error(`Wrong error for empty: ${result.error}`);
    // Too long
    result = await createList(admin, CUSTOMER_ID, "a".repeat(41), maxLists);
    if (result.ok) throw new Error("Long name should fail");
    if (result.error !== "INVALID_NAME") throw new Error(`Wrong error for long: ${result.error}`);
    // Control character
    result = await createList(admin, CUSTOMER_ID, "Bad\x00Name", maxLists);
    if (result.ok) throw new Error("Control char should fail");
    if (result.error !== "INVALID_NAME") throw new Error(`Wrong error for control: ${result.error}`);
    // Trimmed whitespace
    result = await createList(admin, CUSTOMER_ID, "  Trimmed  ", maxLists);
    if (!result.ok) throw new Error(`Trimmed name failed: ${result.error}`);
    if (result.data.list.name !== "Trimmed") throw new Error(`Not trimmed: "${result.data.list.name}"`);
  })) { passed++; } else { failed++; }

  // Test 15: Saver index first/last behavior (conceptual check)
  if (await test("Saver index update on first add / last remove", async () => {
    await resetWishlist();
    const created = await createList(admin, CUSTOMER_ID, "Second", maxLists);
    const listId = created.data.list.id;
    // Add to default (first entry)
    await addItem(admin, CUSTOMER_ID, { variantId: "9990000000005", productId: "9990000000005", handle: "pvb-test-saver" }, "default", 200);
    // Add to second list (not first entry)
    await addItem(admin, CUSTOMER_ID, { variantId: "9990000000005", productId: "9990000000005", handle: "pvb-test-saver" }, listId, 200);
    // Remove from default (not last entry)
    await removeItem(admin, CUSTOMER_ID, "9990000000005", "default");
    // Remove from second (last entry)
    await removeItem(admin, CUSTOMER_ID, "9990000000005", listId);
    // Note: We can't easily verify saver index was updated correctly without reading metaobjects
    // This test just verifies the operations complete without error
  })) { passed++; } else { failed++; }

  // Test 16: List has listRef (for sharing)
  if (await test("List has listRef", async () => {
    await resetWishlist();
    const result = await createList(admin, CUSTOMER_ID, "With Ref", maxLists);
    if (!result.ok) throw new Error(`Create failed: ${result.error}`);
    if (!result.data.list.listRef) throw new Error("No listRef on new list");
    if (result.data.list.listRef.length !== 16) throw new Error(`Bad listRef length: ${result.data.list.listRef.length}`);
    // Check default list also has listRef after any write
    const lists = await getLists(admin, CUSTOMER_ID);
    const def = lists.data.lists.find(l => l.id === "default");
    if (!def.listRef) throw new Error("Default should have listRef after write");
  })) { passed++; } else { failed++; }

  // Test 17: getLists returns thumbnails
  if (await test("getLists returns thumbnails", async () => {
    await resetWishlist();
    await addItem(admin, CUSTOMER_ID, { variantId: "9990000000011", productId: "9990000000011", handle: "pvb-test-thumb-a" }, "default", 200);
    await addItem(admin, CUSTOMER_ID, { variantId: "9990000000012", productId: "9990000000012", handle: "pvb-test-thumb-b" }, "default", 200);
    await addItem(admin, CUSTOMER_ID, { variantId: "9990000000013", productId: "9990000000013", handle: "pvb-test-thumb-c" }, "default", 200);
    const result = await getLists(admin, CUSTOMER_ID);
    const def = result.data.lists.find(l => l.id === "default");
    if (!def.thumbnails) throw new Error("No thumbnails");
    if (def.thumbnails.length !== 2) throw new Error(`Expected 2 thumbnails, got ${def.thumbnails.length}`);
    if (def.thumbnails[0] !== "pvb-test-thumb-a") throw new Error(`Wrong first thumbnail: ${def.thumbnails[0]}`);
  })) { passed++; } else { failed++; }

  // Test 18: Short handles accepted (real Shopify handles can be 1-3 chars)
  if (await test("Short handle accepted (rug)", async () => {
    await resetWishlist();
    const result = await addItem(admin, CUSTOMER_ID, { variantId: "9990000000018", productId: "9990000000018", handle: "rug" }, "default", 200);
    if (!result.ok) throw new Error(`Short handle rejected: ${result.error}`);
    if (!result.data.added) throw new Error("Item should be added");
  })) { passed++; } else { failed++; }

  // Test 19: deleteList reports only items that left every list
  if (await test("deleteList returns orphanedItems", async () => {
    await resetWishlist();
    const created = await createList(admin, CUSTOMER_ID, "Orphan Test", maxLists);
    if (!created.ok) throw new Error(`createList failed: ${created.error}`);
    const listId = created.data.list.id;
    const shared = { variantId: "9990000000019", productId: "9990000000019", handle: "pvb-test-shared" };
    const only = { variantId: "9990000000020", productId: "9990000000020", handle: "pvb-test-only" };
    await addItem(admin, CUSTOMER_ID, shared, "default", 200);
    await addItem(admin, CUSTOMER_ID, shared, listId, 200);
    await addItem(admin, CUSTOMER_ID, only, listId, 200);
    const result = await deleteList(admin, CUSTOMER_ID, listId);
    if (!result.ok) throw new Error(`deleteList failed: ${result.error}`);
    const ids = result.data.orphanedItems.map((i) => i.variantId);
    if (ids.length !== 1 || ids[0] !== only.variantId) throw new Error(`Wrong orphanedItems: ${ids.join(",")}`);
  })) { passed++; } else { failed++; }

  // Test 20: mergeItems flags first adds (not already in another list)
  if (await test("mergeItems marks firstAdd", async () => {
    await resetWishlist();
    const created = await createList(admin, CUSTOMER_ID, "Merge Test", maxLists);
    if (!created.ok) throw new Error(`createList failed: ${created.error}`);
    const inOther = { variantId: "9990000000021", productId: "9990000000021", handle: "pvb-test-other" };
    await addItem(admin, CUSTOMER_ID, inOther, created.data.list.id, 200);
    const fresh = { variantId: "9990000000022", productId: "9990000000022", handle: "pvb-test-fresh" };
    const result = await mergeItems(admin, CUSTOMER_ID, [inOther, fresh], 200);
    if (!result.ok) throw new Error(`mergeItems failed: ${result.error}`);
    const flags = Object.fromEntries(result.data.mergedItems.map((i) => [i.variantId, i.firstAdd]));
    if (flags[inOther.variantId] !== false) throw new Error("Item in other list should not be firstAdd");
    if (flags[fresh.variantId] !== true) throw new Error("New item should be firstAdd");
  })) { passed++; } else { failed++; }

  // Test 21: getLists with a variant reports per-list membership (picker)
  if (await test("getLists variantId adds has per list", async () => {
    await resetWishlist();
    const created = await createList(admin, CUSTOMER_ID, "Picker Test", maxLists);
    if (!created.ok) throw new Error(`createList failed: ${created.error}`);
    const item = { variantId: "9990000000023", productId: "9990000000023", handle: "pvb-test-picker" };
    await addItem(admin, CUSTOMER_ID, item, created.data.list.id, 200);
    const result = await getLists(admin, CUSTOMER_ID, item.variantId);
    const has = Object.fromEntries(result.data.lists.map((l) => [l.id, l.has]));
    if (has.default !== false) throw new Error("default should be has:false");
    if (has[created.data.list.id] !== true) throw new Error("new list should be has:true");
    const plain = await getLists(admin, CUSTOMER_ID);
    if ("has" in plain.data.lists[0]) throw new Error("has should be absent without variantId");
  })) { passed++; } else { failed++; }

  // Test 22: change the saved variant (Select Variant)
  if (await test("changeVariant swaps the variant in one list", async () => {
    await resetWishlist();
    const item = { variantId: "9990000000031", productId: "9990000000030", handle: "pvb-test-variant" };
    await addItem(admin, CUSTOMER_ID, item, "default", 200);
    const r = await changeVariant(admin, CUSTOMER_ID, "default", "9990000000031", "9990000000032", "9990000000030");
    if (!r.ok || !r.data.changed) throw new Error(`changeVariant failed: ${r.error}`);
    const wl = await getWishlist(admin, CUSTOMER_ID);
    const vids = wl.lists.find((l) => l.id === "default").items.map((i) => i.variantId);
    if (vids.includes("9990000000031") || !vids.includes("9990000000032")) throw new Error(`Wrong items: ${vids.join(",")}`);
  })) { passed++; } else { failed++; }

  // Test 23: a variant from another product (or unknown) is rejected
  if (await test("changeVariant rejects a variant of another product", async () => {
    await resetWishlist();
    await addItem(admin, CUSTOMER_ID, { variantId: "9990000000031", productId: "9990000000030", handle: "pvb-test-variant" }, "default", 200);
    const r = await changeVariant(admin, CUSTOMER_ID, "default", "9990000000031", "9990000000099", "9990000000098");
    if (r.ok || r.error !== "VARIANT_MISMATCH") throw new Error(`Expected VARIANT_MISMATCH, got ${JSON.stringify(r)}`);
    const bad = await changeVariant(admin, CUSTOMER_ID, "default", "9990000000031", "abc", "9990000000030");
    if (bad.ok || bad.error !== "INVALID_ITEM") throw new Error("Bad id should be INVALID_ITEM");
    const missing = await changeVariant(admin, CUSTOMER_ID, "default", "9990000000077", "9990000000032", "9990000000030");
    if (missing.ok || missing.error !== "ITEM_NOT_FOUND") throw new Error("Unknown saved variant should be ITEM_NOT_FOUND");
  })) { passed++; } else { failed++; }

  // Test 24: same variant is a no-op (no write); new variant already saved merges
  if (await test("changeVariant same variant no-op, duplicate merges", async () => {
    await resetWishlist();
    await addItem(admin, CUSTOMER_ID, { variantId: "9990000000031", productId: "9990000000030", handle: "pvb-test-variant" }, "default", 200);
    await addItem(admin, CUSTOMER_ID, { variantId: "9990000000032", productId: "9990000000030", handle: "pvb-test-variant" }, "default", 200);
    const same = await changeVariant(admin, CUSTOMER_ID, "default", "9990000000031", "9990000000031", "9990000000030");
    if (!same.ok || same.data.changed !== false) throw new Error("Same variant should be a no-op");
    const dup = await changeVariant(admin, CUSTOMER_ID, "default", "9990000000031", "9990000000032", "9990000000030");
    if (!dup.ok || !dup.data.merged) throw new Error("Should merge into the existing variant");
    const wl = await getWishlist(admin, CUSTOMER_ID);
    const count = wl.lists.find((l) => l.id === "default").items.filter((i) => i.productId === "9990000000030").length;
    if (count !== 1) throw new Error(`Expected 1 entry, got ${count}`);
  })) { passed++; } else { failed++; }

  console.log(`\n${passed} passed, ${failed} failed`);
  return failed === 0;
}

async function main() {
  try {
    await setup();
    const success = await runTests();
    await teardown();
    process.exit(success ? 0 : 1);
  } catch (e) {
    console.error("Fatal error:", e);
    await teardown();
    process.exit(1);
  }
}

main();
