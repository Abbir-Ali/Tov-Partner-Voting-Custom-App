#!/usr/bin/env node
/**
 * Excluded products (exclude tag, gift cards): no store access, in-memory metafield.
 * Checks the cached lookup, the count rule, hiding without deleting, and the merge count.
 *
 * Usage: node scripts/excluded-check.mjs
 */
import { getWishlist, addItem, mergeItems } from "../app/models/wishlist.server.js";
import { getExcluded, resetExcludedCache } from "../app/services/excluded.server.js";

const CID = "gid://shopify/Customer/1";

function fakeAdmin() {
  let value = null;
  let digest = 1;
  const reply = (data) => ({ json: async () => ({ data }) });
  return {
    peek: () => (value ? JSON.parse(value) : null),
    graphql: async (query, opts) => {
      if (query.includes("GetCustomerWishlist")) {
        return reply({ customer: { id: CID, metafield: value ? { value, compareDigest: String(digest) } : null } });
      }
      const input = opts.variables.metafields[0];
      value = input.value;
      digest++;
      return reply({ metafieldsSet: { metafields: [{ id: "m", value, compareDigest: String(digest) }], userErrors: [] } });
    },
  };
}

// Product search stub: counts calls, answers the two rules
function shopAdmin({ tagged = ["8600000900"], gift = ["8600000901"], fail = false } = {}) {
  const a = { calls: 0 };
  a.graphql = async (_q, { variables }) => {
    a.calls++;
    if (fail) return { json: async () => ({ errors: [{ message: "x" }] }) };
    const ids = variables.q.startsWith("gift_card") ? gift : tagged;
    return { json: async () => ({ data: { products: { nodes: ids.map((i) => ({ id: `gid://shopify/Product/${i}`, handle: "p-" + i })), pageInfo: { hasNextPage: false } } } }) };
  };
  return a;
}

const it = (n) => ({ variantId: String(46800000000 + n), productId: String(8600000000 + n), handle: "p-" + n });
let pass = 0, fail = 0;
const assert = (c, m) => { if (!c) throw new Error(m); };
async function test(name, fn) {
  try { await fn(); pass++; console.log("✓ " + name); } catch (e) { fail++; console.log("✗ " + name + ": " + e.message); }
}

await test("tag and gift card products are excluded, others are not", async () => {
  resetExcludedCache();
  const ex = await getExcluded(shopAdmin(), "s1", { excludeTag: "pvb-exclude" });
  assert(ex.has("8600000900") && ex.has("gid://shopify/Product/8600000901") && !ex.has("8600000005"), "has");
  assert(ex.hasHandle("P-8600000900"), "handle, any case");
});

await test("one Admin read per rule, then cached (no call per request)", async () => {
  resetExcludedCache();
  const a = shopAdmin();
  await Promise.all([1, 2, 3, 4].map(() => getExcluded(a, "s2", { excludeTag: "pvb-exclude" })));
  await getExcluded(a, "s2", { excludeTag: "pvb-exclude" });
  assert(a.calls === 2, "2 reads (gift cards + tag), got " + a.calls);
});

await test("blank tag still excludes gift cards", async () => {
  resetExcludedCache();
  const a = shopAdmin();
  const ex = await getExcluded(a, "s3", { excludeTag: "" });
  assert(a.calls === 1 && ex.has("8600000901") && !ex.has("8600000900"), "gift only");
});

await test("changing the tag reloads; a failed read keeps the last answer", async () => {
  resetExcludedCache();
  await getExcluded(shopAdmin(), "s4", { excludeTag: "a" });
  const ex2 = await getExcluded(shopAdmin({ tagged: ["8600000777"] }), "s4", { excludeTag: "b" });
  assert(ex2.has("8600000777") && !ex2.has("8600000900"), "new tag read");
  resetExcludedCache();
  const bad = await getExcluded(shopAdmin({ fail: true }), "s5", { excludeTag: "a" });
  assert(!bad.has("8600000900"), "failed read excludes nothing");
});

await test("hidden pieces are not counted and not deleted; removing the tag brings them back", async () => {
  resetExcludedCache();
  const admin = fakeAdmin();
  for (const n of [1, 2, 900, 901]) assert((await addItem(admin, CID, it(n))).ok, "seed " + n);
  const ex = await getExcluded(shopAdmin(), "s6", { excludeTag: "pvb-exclude" });
  const shown = await getWishlist(admin, CID, ex);
  assert(shown.lists[0].items.length === 2, "2 shown");
  assert(admin.peek().lists[0].items.length === 4, "4 stored");
  const none = await getExcluded(shopAdmin({ tagged: [], gift: [] }), "s7", { excludeTag: "pvb-exclude" });
  assert((await getWishlist(admin, CID, none)).lists[0].items.length === 4, "tag removed: all 4 back");
});

await test("excluded pieces do not count toward the limit", async () => {
  resetExcludedCache();
  const admin = fakeAdmin();
  for (const n of [900, 901, 1, 2]) await addItem(admin, CID, it(n));
  const ex = await getExcluded(shopAdmin(), "s8", { excludeTag: "pvb-exclude" });
  assert((await addItem(admin, CID, it(3), "default", 3, ex)).ok, "third visible piece fits (2 visible + 2 hidden, limit 3)");
  const full = await addItem(admin, CID, it(4), "default", 3, ex);
  assert(!full.ok && full.error === "LIST_FULL", "fourth visible piece is refused");
});

await test("merge counts only visible pieces", async () => {
  resetExcludedCache();
  const admin = fakeAdmin();
  for (const n of [900, 901, 1]) await addItem(admin, CID, it(n));
  const ex = await getExcluded(shopAdmin(), "s9", { excludeTag: "pvb-exclude" });
  const r = await mergeItems(admin, CID, [it(2), it(3)], 2, ex);
  assert(r.ok, "merge ok");
  const stored = admin.peek().lists[0].items.map((i) => i.productId);
  assert(stored.includes("8600000002") && !stored.includes("8600000003"), "one fits, one over the limit: " + stored.join(","));
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
