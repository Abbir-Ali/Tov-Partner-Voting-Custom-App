#!/usr/bin/env node
/* eslint-env node */
/**
 * Backfill order attribution for orders with _pvb_board attribute.
 * Safety net for missed webhooks (stale tunnel, downtime).
 *
 * Usage:
 *   npm run orders:backfill             # Last 7 days (default)
 *   npm run orders:backfill -- --days 2 # Last 2 days
 */
import { PrismaClient } from "@prisma/client";

// Refuse to run in production without explicit flag
if (
  process.env.NODE_ENV === "production" &&
  !process.argv.includes("--allow-prod")
) {
  console.error("Error: Use --allow-prod to run in production.");
  process.exit(1);
}

const prisma = new PrismaClient();

/**
 * Parse --days N from args, default 7.
 */
function getDays() {
  const args = process.argv.slice(2);
  const idx = args.indexOf("--days");
  if (idx !== -1 && args[idx + 1]) {
    const n = parseInt(args[idx + 1], 10);
    if (!isNaN(n) && n > 0 && n <= 30) {
      return n;
    }
  }
  return 7;
}

/**
 * Get shop and access token from offline session.
 */
async function getSession() {
  const shop = process.env.SEED_SHOP;
  let session;

  if (shop) {
    session = await prisma.session.findFirst({
      where: { shop, isOnline: false },
      select: { shop: true, accessToken: true },
    });
  } else {
    session = await prisma.session.findFirst({
      where: { isOnline: false },
      orderBy: { id: "desc" },
      select: { shop: true, accessToken: true },
    });
  }

  if (!session?.accessToken) {
    console.error("Error: No offline session with access token found.");
    process.exit(1);
  }

  return session;
}

/**
 * Fetch recent orders from Admin API.
 */
async function fetchOrders(shop, accessToken, days) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const sinceISO = since.toISOString();

  const query = `
    query RecentOrders($query: String!, $cursor: String) {
      orders(first: 50, query: $query, after: $cursor) {
        nodes {
          id
          legacyResourceId
          name
          createdAt
          currentSubtotalPriceSet {
            shopMoney {
              amount
              currencyCode
            }
          }
          customer {
            id
          }
          customAttributes {
            key
            value
          }
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
  `;

  const orders = [];
  let cursor = null;
  let page = 0;

  console.log(`Fetching orders since ${sinceISO}...`);

  do {
    page++;
    const response = await fetch(
      `https://${shop}/admin/api/2026-10/graphql.json`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Shopify-Access-Token": accessToken,
        },
        body: JSON.stringify({
          query,
          variables: {
            query: `created_at:>=${sinceISO}`,
            cursor,
          },
        }),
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

    const data = json.data?.orders;
    if (!data) {
      console.error("Error: No orders data in response");
      process.exit(1);
    }

    orders.push(...data.nodes);
    cursor = data.pageInfo.hasNextPage ? data.pageInfo.endCursor : null;

    if (page > 10) {
      console.log("Warning: Stopped at 500 orders (10 pages).");
      break;
    }
  } while (cursor);

  console.log(`Fetched ${orders.length} orders.`);
  return orders;
}

/**
 * Record order_from_board event (same logic as webhook).
 * Idempotent via unique (shop, orderId) constraint.
 */
async function attributeOrder(shop, order) {
  // Look for _pvb_board in customAttributes (API uses customAttributes)
  const attrs = order.customAttributes || [];
  const pvbAttr = attrs.find((attr) => attr.key === "_pvb_board");

  if (!pvbAttr || !pvbAttr.value) {
    return { skipped: true };
  }

  const boardId = pvbAttr.value;
  const orderId = order.id; // GID format from API
  const customerId = order.customer?.id || null;

  const subtotal = parseFloat(
    order.currentSubtotalPriceSet?.shopMoney?.amount || "0"
  );
  const valueCents = Math.round(subtotal * 100);
  const currencyCode =
    order.currentSubtotalPriceSet?.shopMoney?.currencyCode || "USD";
  const orderName = (order.name || "").slice(0, 20);

  try {
    await prisma.analyticsEvent.create({
      data: {
        shop,
        type: "order_from_board",
        boardId,
        orderId,
        customerId,
        valueCents,
        currencyCode,
        meta: { orderName },
      },
    });
    return { ok: true, boardId, orderName };
  } catch (err) {
    if (err.code === "P2002") {
      // Already recorded (idempotent)
      return { duplicate: true, boardId, orderName };
    }
    return { error: err.message, boardId, orderName };
  }
}

async function main() {
  const days = getDays();
  console.log(`\nBackfilling PVB orders from last ${days} day(s)...\n`);

  const { shop, accessToken } = await getSession();
  console.log(`Shop: ${shop}`);

  const orders = await fetchOrders(shop, accessToken, days);

  let attributed = 0;
  let skipped = 0;
  let duplicates = 0;
  let errors = 0;

  for (const order of orders) {
    const result = await attributeOrder(shop, order);

    if (result.skipped) {
      skipped++;
    } else if (result.ok) {
      attributed++;
      console.log(`  Attributed: ${result.orderName} -> ${result.boardRef}`);
    } else if (result.duplicate) {
      duplicates++;
    } else if (result.error) {
      errors++;
      console.log(`  Error: ${result.orderName} - ${result.error}`);
    }
  }

  console.log("\n" + "─".repeat(40));
  console.log(`Total orders:    ${orders.length}`);
  console.log(`Attributed:      ${attributed}`);
  console.log(`Already done:    ${duplicates}`);
  console.log(`No PVB attr:     ${skipped}`);
  if (errors > 0) {
    console.log(`Errors:          ${errors}`);
  }
  console.log("");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
