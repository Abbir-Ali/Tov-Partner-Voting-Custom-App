// Create one board on TEST_CUSTOMER_ID for the vote layout run.
// Returns the vote URL to the caller in memory. Never prints or writes it.
import "dotenv/config";

const REAL_CUSTOMER_ID = "10230090825813";
const SHOP = process.env.TEST_SHOP || "abbir-official-dev-store.myshopify.com";

export async function makeVoteBoard() {
  if (process.env.NODE_ENV === "production") throw new Error("production");
  const id = String(process.env.TEST_CUSTOMER_ID || "").replace(/\D/g, "");
  if (!id) throw new Error("no_test_customer");
  if (id === REAL_CUSTOMER_ID) throw new Error("real_customer");
  if (!/-dev-store\.myshopify\.com$/.test(SHOP)) throw new Error("not_dev_store");

  const { getAdminClient } = await import("../../app/services/admin-token.server.js");
  const { createBoard } = await import("../../app/models/board.server.js");
  const { getSettings } = await import("../../app/models/settings.server.js");
  const { creatorKey } = await import("../../app/utils/tokens.server.js");

  const admin = await getAdminClient(SHOP);
  const r = await admin.graphql(
    `{ products(first: 6, query: "status:active") { nodes { id variants(first:1){ nodes { id } } } } }`,
  );
  const j = await r.json();
  const items = (j.data?.products?.nodes || [])
    .filter((p) => p.variants.nodes[0])
    .slice(0, 4)
    .map((p, i) => ({
      productId: p.id.split("/").pop(),
      variantId: p.variants.nodes[0].id.split("/").pop(),
      position: i,
    }));
  if (!items.length) throw new Error("no_products");

  const gid = `gid://shopify/Customer/${id}`;
  const settings = await getSettings(SHOP);
  const board = await createBoard({
    shop: SHOP,
    customerId: gid,
    settings,
    data: {
      creatorKey: creatorKey(SHOP, "customer", gid),
      ownerFirstName: "Test",
      ownerEmail: "test@example.com",
      partnerFirstName: "Partner",
      voterNames: ["Partner"],
      name: "H10 Layout Board",
      note: "Regression run",
      items,
      hidePrices: false,
      groupVoting: false,
    },
  });
  return { url: `https://${SHOP}/apps/board/${board.shareToken}`, pieces: items.length };
}
