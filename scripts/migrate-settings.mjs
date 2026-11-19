#!/usr/bin/env node
/**
 * H04: Migrate ShopSettings from Postgres to pvb_settings metaobject.
 *
 * Usage:
 *   node scripts/migrate-settings.mjs --dry-run   # Show what would be written
 *   node scripts/migrate-settings.mjs --write     # Actually write to metaobject
 */

import { existsSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

// Load .env
if (existsSync(".env")) {
  process.loadEnvFile(".env");
}

const TEST_SHOP = process.env.TEST_SHOP || "abbir-official-dev-store.myshopify.com";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const write = args.includes("--write");

if (!dryRun && !write) {
  console.log("Usage: node scripts/migrate-settings.mjs --dry-run|--write");
  process.exit(1);
}

const prisma = new PrismaClient();

// Fields to migrate (matching pvb_settings schema)
const FIELDS_TO_MIGRATE = [
  "shop",
  "enabled",
  "boardExpiryDays",
  "maxItemsPerBoard",
  "maxSharesPerDay",
  "notificationsEnabled",
  "askReasons",
  "excludeTag",
  "buyerTag",
  "allowHidePrices",
  "hidePricesDefault",
  "allowGroupLinks",
  "copy",
  "reasonChips",
  "setupGuide",
  "storefrontSyncedVersion",
  "storefrontSyncedAt",
  "klaviyoKeyEncrypted",
  "klaviyoKeyLast4",
  "klaviyoConnectedAt",
  "pixelId",
  "pixelSyncedAt",
  "pixelKey",
  "pixelIngestUrl",
];

// Secret fields to mask in dry-run output
const SECRET_FIELDS = ["klaviyoKeyEncrypted", "pixelKey"];

async function main() {
  console.log(`\nMigrate Settings: ${dryRun ? "DRY RUN" : "WRITE"}`);
  console.log(`Shop: ${TEST_SHOP}\n`);

  // Read from Postgres
  const row = await prisma.shopSettings.findUnique({
    where: { shop: TEST_SHOP },
  });

  if (!row) {
    console.log("No settings row found in Postgres. Nothing to migrate.");
    await prisma.$disconnect();
    return;
  }

  console.log("Found Postgres row. Fields to migrate:");
  console.log("-".repeat(50));

  const toWrite = {};
  for (const field of FIELDS_TO_MIGRATE) {
    const value = row[field];
    if (value !== null && value !== undefined) {
      toWrite[field] = value;

      // Display value (mask secrets)
      let display = value;
      if (SECRET_FIELDS.includes(field)) {
        display = "***";
      } else if (value instanceof Date) {
        display = value.toISOString();
      } else if (typeof value === "object") {
        display = JSON.stringify(value).slice(0, 60) + (JSON.stringify(value).length > 60 ? "..." : "");
      }
      console.log(`  ${field}: ${display}`);
    }
  }

  console.log("-".repeat(50));
  console.log(`Total fields: ${Object.keys(toWrite).length}\n`);

  if (dryRun) {
    console.log("Dry run complete. Use --write to actually migrate.");
    await prisma.$disconnect();
    return;
  }

  // Write to metaobject
  console.log("Writing to pvb_settings metaobject...");

  const { getAdminClient } = await import("../app/services/admin-token.server.js");
  const { getByHandle, upsert } = await import("../app/lib/store.server.js");

  const admin = await getAdminClient(TEST_SHOP);

  // Write
  const result = await upsert(admin, "pvb_settings", "main", toWrite);
  console.log(`Created/updated metaobject: ${result.id}`);

  // Read back and compare
  console.log("\nReading back and comparing...");
  const readBack = await getByHandle(admin, "pvb_settings", "main");

  if (!readBack) {
    console.error("ERROR: Could not read back metaobject!");
    await prisma.$disconnect();
    process.exit(1);
  }

  let mismatches = 0;
  for (const field of FIELDS_TO_MIGRATE) {
    const original = row[field];
    const stored = readBack[field];

    // Skip null/undefined
    if (original === null || original === undefined) continue;

    // Compare (handle dates and objects)
    let match = false;
    if (original instanceof Date && stored instanceof Date) {
      match = original.getTime() === stored.getTime();
    } else if (typeof original === "object" && typeof stored === "object") {
      match = JSON.stringify(original) === JSON.stringify(stored);
    } else {
      match = original === stored;
    }

    if (!match) {
      // Mask secrets in output
      const displayOrig = SECRET_FIELDS.includes(field) ? "***" : JSON.stringify(original);
      const displayStored = SECRET_FIELDS.includes(field) ? "***" : JSON.stringify(stored);
      console.log(`  MISMATCH ${field}: expected ${displayOrig}, got ${displayStored}`);
      mismatches++;
    }
  }

  if (mismatches === 0) {
    console.log("All fields match!");
  } else {
    console.log(`\n${mismatches} field(s) did not match.`);
  }

  await prisma.$disconnect();
  console.log("\nMigration complete.");
}

main().catch((err) => {
  console.error("Fatal:", err.message);
  process.exit(1);
});
