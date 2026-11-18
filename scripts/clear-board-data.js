#!/usr/bin/env node
/* eslint-env node */
/**
 * Clear all board data for demo prep.
 * Keeps: Session rows, ShopSettings, migrations.
 * Deletes: votes, voters, board_items, boards, analytics_events.
 *
 * Usage:
 *   npm run data:clear-boards -- --yes
 */
import { PrismaClient } from "@prisma/client";

// Refuse to run in production
if (process.env.NODE_ENV === "production") {
  console.error("Error: clear-board-data.js cannot run in production.");
  process.exit(1);
}

const prisma = new PrismaClient();

/**
 * Get shop from env or most recent offline session.
 */
async function getShop() {
  if (process.env.SEED_SHOP) {
    return process.env.SEED_SHOP;
  }
  const session = await prisma.session.findFirst({
    where: { isOnline: false },
    orderBy: { id: "desc" },
    select: { shop: true },
  });
  if (!session) {
    console.error("Error: No offline session found. Set SEED_SHOP env var.");
    process.exit(1);
  }
  return session.shop;
}

/**
 * Get counts for all board-related tables.
 */
async function getCounts(shop) {
  const [boards, boardItems, voters, votes, events] = await Promise.all([
    prisma.board.count({ where: { shop } }),
    prisma.boardItem.count({ where: { board: { shop } } }),
    prisma.voter.count({ where: { board: { shop } } }),
    prisma.vote.count({ where: { boardItem: { board: { shop } } } }),
    prisma.analyticsEvent.count({ where: { shop } }),
  ]);
  return { boards, boardItems, voters, votes, events };
}

/**
 * Delete all board data in a transaction.
 */
async function clearBoardData(shop) {
  // Delete in dependency order within a transaction
  // Votes -> Voters -> BoardItems -> Boards -> AnalyticsEvents
  await prisma.$transaction(async (tx) => {
    // Votes (depend on BoardItem and Voter)
    await tx.vote.deleteMany({
      where: { boardItem: { board: { shop } } },
    });

    // Voters (depend on Board)
    await tx.voter.deleteMany({
      where: { board: { shop } },
    });

    // BoardItems (depend on Board)
    await tx.boardItem.deleteMany({
      where: { board: { shop } },
    });

    // Boards
    await tx.board.deleteMany({
      where: { shop },
    });

    // Analytics events
    await tx.analyticsEvent.deleteMany({
      where: { shop },
    });
  });
}

async function main() {
  const args = process.argv.slice(2);
  const hasYes = args.includes("--yes");

  if (!hasYes) {
    console.error("Error: This script requires --yes to run.");
    console.error("Usage: npm run data:clear-boards -- --yes");
    process.exit(1);
  }

  try {
    const shop = await getShop();
    console.log(`Shop: ${shop}`);

    // Get counts before
    const before = await getCounts(shop);
    console.log("\nBefore:");
    console.log(`  Boards:      ${before.boards}`);
    console.log(`  BoardItems:  ${before.boardItems}`);
    console.log(`  Voters:      ${before.voters}`);
    console.log(`  Votes:       ${before.votes}`);
    console.log(`  Events:      ${before.events}`);

    // Clear data
    console.log("\nDeleting...");
    await clearBoardData(shop);

    // Get counts after
    const after = await getCounts(shop);
    console.log("\nAfter:");
    console.log(`  Boards:      ${after.boards}`);
    console.log(`  BoardItems:  ${after.boardItems}`);
    console.log(`  Voters:      ${after.voters}`);
    console.log(`  Votes:       ${after.votes}`);
    console.log(`  Events:      ${after.events}`);

    console.log("\nDone. Shop settings and sessions preserved.");
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
