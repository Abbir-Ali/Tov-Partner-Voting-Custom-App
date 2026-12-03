// Offline check for the vote page variants query (H24).
// A fake admin rejects bad variables the way Shopify does.
import assert from "node:assert/strict";
import { fetchVariants, fetchBoardVariants } from "../app/services/products.server.js";

const GID_RE = /^gid:\/\/shopify\/ProductVariant\/\d+$/;
let calls = 0;

const fakeAdmin = {
  async graphql(_query, { variables }) {
    calls++;
    const ids = variables?.ids;
    const bad = !Array.isArray(ids) || ids.some((id) => typeof id !== "string" || !GID_RE.test(id));
    const body = bad
      ? { errors: [{ message: "Variable $ids of type [ID!]! was provided invalid value", extensions: { code: "INVALID_VARIABLE" } }] }
      : {
          data: {
            shop: { currencyCode: "USD" },
            nodes: ids.map((id) => ({
              id,
              title: "Walnut",
              price: "100.00",
              image: null,
              availableForSale: true,
              product: { id: "gid://shopify/Product/1", title: "Chair", handle: "chair", status: "ACTIVE", isGiftCard: false, tags: [], featuredImage: null },
            })),
          },
        };
    return { json: async () => body };
  },
};

let failed = 0;
async function test(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}: ${e.message}`); }
}

await test("fake admin rejects a numeric id (guards the check itself)", async () => {
  await assert.rejects(fetchVariants(fakeAdmin, ["7001"]), (e) => e.code === "INVALID_VARIABLE");
});

await test("GID ids return their variants", async () => {
  const items = [{ variantId: "gid://shopify/ProductVariant/7101" }, { variantId: "gid://shopify/ProductVariant/7102" }];
  const m = await fetchBoardVariants(fakeAdmin, items.map((i) => i.variantId));
  assert.equal(m.size, 2);
  assert.equal(m.get("gid://shopify/ProductVariant/7101").variantId, "gid://shopify/ProductVariant/7101");
});

await test("numeric ids are converted and keyed by the stored id", async () => {
  const m = await fetchBoardVariants(fakeAdmin, ["7201", 7202]);
  assert.equal(m.size, 2);
  assert.equal(m.get("7201").variantId, "gid://shopify/ProductVariant/7201");
  assert.equal(m.get(7202).variantId, "gid://shopify/ProductVariant/7202");
});

await test("missing, empty and foreign ids are dropped, valid ones kept", async () => {
  const m = await fetchBoardVariants(fakeAdmin, [undefined, null, "", "  ", "abc", "gid://shopify/Product/9", "gid://shopify/ProductVariant/7301"]);
  assert.equal(m.size, 1);
  assert.ok(m.has("gid://shopify/ProductVariant/7301"));
});

await test("empty list and all-invalid list make no API call", async () => {
  const before = calls;
  assert.equal((await fetchBoardVariants(fakeAdmin, [])).size, 0);
  assert.equal((await fetchBoardVariants(fakeAdmin, undefined)).size, 0);
  assert.equal((await fetchBoardVariants(fakeAdmin, [null, "x"])).size, 0);
  assert.equal(calls, before);
});

await test("duplicate ids are sent once", async () => {
  const before = calls;
  const m = await fetchBoardVariants(fakeAdmin, ["7401", "gid://shopify/ProductVariant/7401"]);
  assert.equal(calls - before, 1);
  assert.equal(m.size, 2);
});

console.log(failed ? `\n${failed} failed` : "\nAll variants checks passed");
process.exit(failed ? 1 : 0);
