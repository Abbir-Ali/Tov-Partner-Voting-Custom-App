#!/usr/bin/env node
/**
 * GDPR webhook checks (customer redact, data request, shop redact). Offline:
 * the store, caches and locks are injected fakes, nothing touches the network.
 *
 * Usage: npm run check:gdpr
 */

// No log file writes during the check
process.env.NODE_ENV = "production";

const { redactCustomer, collectCustomerData, redactShop } = await import("../app/services/gdpr.server.js");

const SHOP = "example-dev-store.myshopify.com";
const CUSTOMER = "5550001";
const OTHER = "5550002";
const EMAIL = "someone.private@example.com";
const gid = (n) => `gid://shopify/Customer/${n}`;

let passed = 0;
let failed = 0;
function ok(name, cond) {
  if (cond) { console.info(`ok  ${name}`); passed++; }
  else { console.info(`FAIL ${name}`); failed++; }
}

// Capture log output (the app logger writes to console.log / console.error)
const logged = [];
for (const m of ["log", "error"]) {
  console[m] = (...args) => logged.push(args.join(" "));
}

// ---------------------------------------------------------------------------
// In-memory fakes
// ---------------------------------------------------------------------------

function makeWorld() {
  const rows = { pvb_board: [], pvb_voter: [], pvb_list: [], pvb_product_savers: [], pvb_settings: [] };
  const wishlists = new Map();
  const calls = { cleared: [], invalidated: [], dropped: [], removes: 0 };
  let seq = 0;
  const add = (type, handle, fields) => {
    const row = { id: `gid://shopify/Metaobject/${++seq}`, handle, ...fields };
    rows[type].push(row);
    return row;
  };

  const store = {
    async getByHandle(_a, type, handle) {
      return rows[type].find((r) => r.handle === handle) || null;
    },
    async findMany(_a, type, filter = {}, { first = 20, after = null } = {}) {
      const all = rows[type].filter((r) =>
        Object.entries(filter).every(([k, v]) => String(r[k] ?? "").replace(/^gid:\/\/shopify\/Customer\//, "") === String(v)));
      const start = after ? Number(after) : 0;
      const items = all.slice(start, start + first);
      const end = start + items.length;
      return { items, pageInfo: { hasNextPage: end < all.length, endCursor: String(end) } };
    },
    async update(_a, type, id, data) {
      const row = rows[type].find((r) => r.id === id);
      Object.assign(row, data);
      return row;
    },
    async remove(_a, type, id) {
      const i = rows[type].findIndex((r) => r.id === id);
      if (i < 0) return false;
      rows[type].splice(i, 1);
      calls.removes++;
      return true;
    },
    async getCustomerWishlist(_a, customerGid) {
      return wishlists.get(customerGid) || null;
    },
    async deleteCustomerWishlist(_a, customerGid) {
      return wishlists.delete(customerGid);
    },
  };
  const deps = {
    store,
    lock: async () => () => {},
    caches: {
      invalidateBoard: (shop, handle) => calls.invalidated.push(handle),
      clearSettings: () => calls.cleared.push("settings"),
      clearSnapshot: () => calls.cleared.push("snapshot"),
      dropToken: () => calls.cleared.push("token"),
      dropPublicPages: (handles) => calls.dropped.push(...handles),
    },
  };
  return { rows, wishlists, calls, add, deps };
}

/** Customer with a public list, a saved piece, one board with a personal and a group voter. */
function seedCustomer(w, n, tag) {
  const shareHandle = `share-${tag}`;
  w.wishlists.set(gid(n), {
    v: 1,
    lists: [
      { id: "default", name: "Saved", visibility: "private", items: [{ productId: `10${n}`, variantId: `20${n}`, handle: `sofa-${tag}`, addedAt: "2026-01-01T00:00:00Z" }] },
      { id: "l2", name: "Bedroom", visibility: "public", shareHandle, items: [{ productId: `10${n}`, variantId: `21${n}`, handle: `sofa-${tag}` }] },
    ],
  });
  w.add("pvb_list", shareHandle, { customerId: gid(n), name: "Bedroom" });
  const board = w.add("pvb_board", `board-token-${tag}`, {
    boardRef: `ref-${tag}`, customerId: gid(n), ownerFirstName: `Owner${tag}`, ownerEmail: EMAIL,
    name: `Board ${tag}`, status: "VOTED", voterHandles: [`voter-token-${tag}`],
    ownerToken: `owner-secret-${tag}`, groupToken: `group-secret-${tag}`,
    items: [{ productId: `10${n}`, variantId: `20${n}`, position: 0 }],
  });
  w.add("pvb_voter", `voter-token-${tag}`, { boardHandle: board.handle, firstName: `Partner${tag}`, kind: "PERSONAL" });
  w.add("pvb_voter", `group-voter-token-${tag}`, { boardHandle: board.handle, firstName: `Friend${tag}`, kind: "GROUP" });
  return board;
}

function seedSavers(w, productId, entries) {
  w.add("pvb_product_savers", productId, { productId: `gid://shopify/Product/${productId}`, savers: entries });
}

const names = (w, type) => w.rows[type].map((r) => r.handle);

// ---------------------------------------------------------------------------
// Redact customer
// ---------------------------------------------------------------------------
{
  const w = makeWorld();
  seedCustomer(w, CUSTOMER, "a");
  seedCustomer(w, OTHER, "b");
  seedSavers(w, `10${CUSTOMER}`, [{ customerId: CUSTOMER, variantId: `20${CUSTOMER}` }, { customerId: OTHER, variantId: "999" }]);
  seedSavers(w, `10${OTHER}`, [{ customerId: OTHER, variantId: `20${OTHER}` }]);

  logged.length = 0;
  const r = await redactCustomer({}, SHOP, CUSTOMER, w.deps);

  ok("redact: run is ok", r.ok === true && r.failed === 0);
  ok("redact: metafield deleted", !w.wishlists.has(gid(CUSTOMER)) && r.metafield === true);
  ok("redact: other customer's metafield kept", w.wishlists.has(gid(OTHER)));
  ok("redact: mirror deleted", !names(w, "pvb_list").includes("share-a") && r.mirrors === 1);
  ok("redact: other customer's mirror kept", names(w, "pvb_list").includes("share-b"));
  const savers1 = w.rows.pvb_product_savers.find((s) => s.handle === `10${CUSTOMER}`).savers;
  ok("redact: saver entry removed, other saver kept", savers1.length === 1 && savers1[0].customerId === OTHER);
  const savers2 = w.rows.pvb_product_savers.find((s) => s.handle === `10${OTHER}`).savers;
  ok("redact: untouched index keeps its entries", savers2.length === 1);
  ok("redact: board deleted", !names(w, "pvb_board").includes("board-token-a") && r.boards === 1);
  ok("redact: board voters deleted (personal and group)", names(w, "pvb_voter").every((h) => !h.endsWith("-a")) && r.voters === 2);
  ok("redact: other customer's board and voters kept", names(w, "pvb_board").includes("board-token-b") && names(w, "pvb_voter").length === 2);
  ok("redact: board cache and public page dropped", w.calls.invalidated.includes("board-token-a") && w.calls.dropped.includes("board-token-a") && w.calls.dropped.includes("share-a"));
  ok("redact: snapshot cache cleared", w.calls.cleared.includes("snapshot"));

  const text = logged.join("\n");
  ok("redact: logs hold no customer id or email", !text.includes(CUSTOMER) && !text.includes(EMAIL) && !text.includes(SHOP));
  ok("redact: logs hold no tokens", !/token-a|share-a|secret/.test(text));
  ok("redact: logs say customer_redacted with counts", text.includes("gdpr.customer_redacted") && text.includes('"boards":1'));

  // Second run is a no-op
  const again = await redactCustomer({}, SHOP, CUSTOMER, w.deps);
  ok("redact: repeat run deletes nothing", again.mirrors === 0 && again.savers === 0 && again.boards === 0 && again.voters === 0 && again.ok);
}

// Missing customer and bad id
{
  const w = makeWorld();
  seedCustomer(w, OTHER, "b");
  const before = JSON.stringify(w.rows);
  const r = await redactCustomer({}, SHOP, "7770009", w.deps);
  ok("missing customer: no-op", r.ok && r.boards === 0 && r.mirrors === 0 && !r.metafield && JSON.stringify(w.rows) === before && w.calls.removes === 0);
  const bad = await redactCustomer({}, SHOP, "x OR fields.status:VOTED", w.deps);
  ok("bad id: skipped, nothing deleted", bad.skipped === "bad_id" && w.calls.removes === 0);
  const none = await redactCustomer({}, SHOP, undefined, w.deps);
  ok("no id: skipped", none.skipped === "bad_id");
}

// A failed delete keeps the metafield (so a retry can still find the products)
{
  const w = makeWorld();
  seedCustomer(w, CUSTOMER, "a");
  const realRemove = w.deps.store.remove;
  w.deps.store.remove = async (a, type, id) => {
    if (type === "pvb_board") throw Object.assign(new Error("boom"), { code: "boom_code" });
    return realRemove(a, type, id);
  };
  logged.length = 0;
  const r = await redactCustomer({}, SHOP, CUSTOMER, w.deps);
  ok("failure: reported, metafield kept", r.ok === false && r.failed === 1 && w.wishlists.has(gid(CUSTOMER)));
  ok("failure: log has a code, not the message", logged.join("\n").includes("boom_code") && !logged.join("\n").includes("boom\""));
}

// ---------------------------------------------------------------------------
// Data request
// ---------------------------------------------------------------------------
{
  const w = makeWorld();
  seedCustomer(w, CUSTOMER, "a");
  seedCustomer(w, OTHER, "b");
  const before = JSON.stringify(w.rows) + JSON.stringify([...w.wishlists]);

  logged.length = 0;
  const r = await collectCustomerData({}, SHOP, CUSTOMER, w.deps);
  const json = JSON.stringify(r.data);

  ok("data request: ok with counts", r.ok && r.counts.lists === 2 && r.counts.items === 2 && r.counts.boards === 1);
  ok("data request: lists and items present", r.data.lists.map((l) => l.name).join() === "Saved,Bedroom" && r.data.wishlistItems.length === 2);
  ok("data request: board has voter first names only", r.data.boards[0].voters.map((v) => v.firstName).sort().join() === "Frienda,Partnera" && r.data.boards[0].voters.every((v) => Object.keys(v).join() === "firstName,completedAt"));
  ok("data request: no other customer's data", !/(\bb\b|Ownerb|Partnerb|Friendb|Board b|sofa-b)/.test(json) && !json.includes(OTHER));
  ok("data request: no tokens", !/token|secret|share-/.test(json));
  ok("data request: nothing written", JSON.stringify(w.rows) + JSON.stringify([...w.wishlists]) === before && w.calls.removes === 0);
  const text = logged.join("\n");
  ok("data request: logs hold counts only", text.includes("gdpr.data_collected") && !text.includes(CUSTOMER) && !text.includes(EMAIL) && !text.includes("Partnera"));

  const none = await collectCustomerData({}, SHOP, "7770009", w.deps);
  ok("data request: missing customer returns empty data", none.ok && none.counts.lists === 0 && none.counts.boards === 0);
  const bad = await collectCustomerData({}, SHOP, "abc", w.deps);
  ok("data request: bad id skipped", bad.skipped === "bad_id");
}

// ---------------------------------------------------------------------------
// Redact shop
// ---------------------------------------------------------------------------
{
  const w = makeWorld();
  seedCustomer(w, CUSTOMER, "a");
  seedCustomer(w, OTHER, "b");
  seedSavers(w, `10${CUSTOMER}`, [{ customerId: CUSTOMER }]);
  w.add("pvb_settings", "main", { shop: SHOP });

  logged.length = 0;
  const r = await redactShop({}, SHOP, w.deps);
  const left = Object.values(w.rows).reduce((n, a) => n + a.length, 0);
  ok("shop redact: every entry type removed", left === 0 && r.ok && !r.capped);
  ok("shop redact: counts per type", r.deleted.pvb_board === 2 && r.deleted.pvb_voter === 4 && r.deleted.pvb_list === 2 && r.deleted.pvb_product_savers === 1 && r.deleted.pvb_settings === 1);
  ok("shop redact: in-memory state cleared", ["settings", "snapshot", "token"].every((c) => w.calls.cleared.includes(c)) && w.calls.invalidated.length === 2);
  const text = logged.join("\n");
  ok("shop redact: logs hold counts only", text.includes("gdpr.shop_redacted") && !text.includes(SHOP) && !text.includes(EMAIL) && !/token|secret/.test(text));
  const again = await redactShop({}, SHOP, w.deps);
  ok("shop redact: empty shop is a no-op", again.total === 0 && again.ok);
}

// Cap at 250
{
  const w = makeWorld();
  for (let i = 0; i < 300; i++) w.add("pvb_voter", `v${i}`, { firstName: "A" });
  for (let i = 0; i < 10; i++) w.add("pvb_board", `b${i}`, { customerId: gid(OTHER) });
  w.add("pvb_settings", "main", { shop: SHOP });

  logged.length = 0;
  const r = await redactShop({}, SHOP, w.deps);
  ok("cap: stops at 250 deletes", r.total === 250 && w.rows.pvb_voter.length === 50 && r.capped === true && r.ok === false);
  ok("cap: later types untouched and reported", w.rows.pvb_board.length === 10 && w.rows.pvb_settings.length === 1);
  ok("cap: logged", logged.join("\n").includes("gdpr.shop_redact_capped"));

  // The next delivery finishes the job
  let guard = 0;
  let last = r;
  while (last.capped && guard++ < 5) last = await redactShop({}, SHOP, w.deps);
  ok("cap: repeated runs finish the shop", Object.values(w.rows).every((a) => a.length === 0) && !last.capped);
}

// Exactly 250 entries is not capped
{
  const w = makeWorld();
  for (let i = 0; i < 250; i++) w.add("pvb_voter", `v${i}`, { firstName: "A" });
  const r = await redactShop({}, SHOP, w.deps);
  ok("cap: exactly 250 entries is not capped", r.total === 250 && !r.capped && r.ok);
}

console.info(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
