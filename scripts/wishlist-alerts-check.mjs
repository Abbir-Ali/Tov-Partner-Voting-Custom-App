#!/usr/bin/env node
/**
 * Wishlist alerts checks (price drop, back in stock, low stock). Offline:
 * all collaborators are injected, nothing touches the network or a store.
 *
 * Usage: npm run check:alerts
 */

const {
  evaluatePriceChange,
  evaluateInventoryChange,
  processProductUpdate,
  processInventoryUpdate,
  MAX_SENDS_PER_WEBHOOK,
} = await import("../app/services/wishlist-alerts.server.js");

const SHOP = "example-dev-store.myshopify.com";
const EMAIL = "someone.private@example.com";
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-01-15T12:00:00Z");
const settings = { priceDropMinPercent: 10, lowStockThreshold: 5, alertCooldownDays: 7 };

let passed = 0;
let failed = 0;
function ok(name, cond) {
  if (cond) { console.log(`ok  ${name}`); passed++; }
  else { console.log(`FAIL ${name}`); failed++; }
}

const saver = (extra = {}) => ({ customerId: "1001", variantId: "11", savedAt: "2026-01-01T00:00:00Z", ...extra });
const price = (p, entry, opts) => evaluatePriceChange({ variantId: "11", price: p }, entry, settings, { now: NOW, ...opts });
const stock = (q, entry, opts) => evaluateInventoryChange({ variantId: "11", quantity: q }, entry, settings, { now: NOW, ...opts });

// Price drop: threshold edges
{
  const entry = { savers: [saver({ lastPrice: 100 })] };
  ok("price: exactly 10% drop alerts", price("90.00", entry).alerts.length === 1);
  ok("price: 9.99% drop does not alert", price("90.01", entry).alerts.length === 0);
  ok("price: 9.99% drop keeps the baseline", price("90.01", entry).savers[0].lastPrice === 100);
  const a = price("80.00", entry);
  ok("price: alert carries old and new price", a.alerts[0].oldPrice === 100 && a.alerts[0].newPrice === 80 && a.alerts[0].metric === "Price Drop");
  ok("price: baseline and alert time updated", a.savers[0].lastPrice === 80 && a.savers[0].lastAlertAt === new Date(NOW).toISOString());
  ok("price: input entry not mutated", entry.savers[0].lastPrice === 100 && !entry.savers[0].lastAlertAt);
  const up = price("120.00", entry);
  ok("price: rise sends nothing, raises baseline", up.alerts.length === 0 && up.savers[0].lastPrice === 120);
  ok("price: other variant ignored", evaluatePriceChange({ variantId: "99", price: "1" }, entry, settings, { now: NOW }).alerts.length === 0);
}

// Baseline only on the first call
{
  const entry = { savers: [saver()] };
  const r = price("50.00", entry);
  ok("baseline: first price call sends nothing", r.alerts.length === 0);
  ok("baseline: first price call records lastPrice", r.savers[0].lastPrice === 50 && r.changed);
  const q = stock(0, entry);
  ok("baseline: first stock call sends nothing", q.alerts.length === 0 && q.savers[0].lastQty === 0);
}

// Cooldown
{
  const recent = new Date(NOW - 2 * DAY).toISOString();
  const old = new Date(NOW - 8 * DAY).toISOString();
  const inCool = price("50.00", { savers: [saver({ lastPrice: 100, lastAlertAt: recent })] });
  ok("cooldown: saver inside cooldown gets nothing", inCool.alerts.length === 0);
  ok("cooldown: baseline still moves (no later double send)", inCool.savers[0].lastPrice === 50);
  const afterCool = price("50.00", { savers: [saver({ lastPrice: 100, lastAlertAt: old })] });
  ok("cooldown: saver after cooldown gets the alert", afterCool.alerts.length === 1);
  const stockCool = stock(3, { savers: [saver({ lastQty: 10, lastAlertAt: recent })] });
  ok("cooldown: applies to stock alerts too", stockCool.alerts.length === 0 && stockCool.savers[0].lastQty === 3);
}

// Back in stock and low stock
{
  const back = stock(4, { savers: [saver({ lastQty: 0 })] });
  ok("stock: 0 to above 0 is Back In Stock", back.alerts.length === 1 && back.alerts[0].metric === "Back In Stock");
  ok("stock: back in stock carries old and new quantity", back.alerts[0].oldQty === 0 && back.alerts[0].newQty === 4);
  ok("stock: 0 to 0 sends nothing", stock(0, { savers: [saver({ lastQty: 0 })] }).alerts.length === 0);

  const low = stock(5, { savers: [saver({ lastQty: 6 })] });
  ok("stock: 6 to 5 is Low Stock", low.alerts.length === 1 && low.alerts[0].metric === "Low Stock");
  ok("stock: 7 to 6 sends nothing", stock(6, { savers: [saver({ lastQty: 7 })] }).alerts.length === 0);
  ok("stock: 5 to 3 sends nothing (already low)", stock(3, { savers: [saver({ lastQty: 5 })] }).alerts.length === 0);
  ok("stock: 3 to 0 sends nothing (sold out is not low)", stock(0, { savers: [saver({ lastQty: 3 })] }).alerts.length === 0);
  ok("stock: 0 to 3 is Back In Stock, not Low Stock", stock(3, { savers: [saver({ lastQty: 0 })] }).alerts[0].metric === "Back In Stock");
}

// No double send: apply result, run same change again
{
  const first = price("50.00", { savers: [saver({ lastPrice: 100 })] });
  const again = price("50.00", { savers: first.savers });
  ok("double send: same price twice alerts once", first.alerts.length === 1 && again.alerts.length === 0);
  const s1 = stock(4, { savers: [saver({ lastQty: 0 })] });
  const s2 = stock(4, { savers: s1.savers });
  ok("double send: same stock twice alerts once", s1.alerts.length === 1 && s2.alerts.length === 0);
}

// Cap in the pure function
{
  const savers = Array.from({ length: 60 }, (_, i) => saver({ customerId: String(2000 + i), lastPrice: 100 }));
  const r = price("50.00", { savers });
  ok("cap: default cap is 50 alerts", MAX_SENDS_PER_WEBHOOK === 50 && r.alerts.length === 50 && r.capped === 10);
  ok("cap: capped savers keep their baseline", r.savers.slice(50).every((s) => s.lastPrice === 100 && !s.lastAlertAt));
  const retry = price("50.00", { savers: r.savers });
  ok("cap: the next change picks up the capped savers", retry.alerts.length === 10);
}

// Orchestration with injected deps
function makeDeps(entry, over = {}) {
  const calls = { upserts: [], sends: [], lookups: [] };
  const logs = [];
  const deps = {
    now: NOW,
    getSettings: async () => ({ ...settings, wishlistAlertsEnabled: true, notificationsEnabled: true, klaviyoKeyEncrypted: "enc" }),
    acquireLock: async () => () => {},
    getByHandle: async () => entry,
    upsert: async (_a, _t, handle, data) => { calls.upserts.push({ handle, data }); },
    lookupEmail: async (_a, gid) => { calls.lookups.push(gid); return EMAIL; },
    sendEvent: async (_shop, evt) => { calls.sends.push(evt); return { ok: true }; },
    ...over,
  };
  return { deps, calls, logs };
}

const realLog = { log: console.log, warn: console.warn, error: console.error, info: console.info };
const captured = [];
function capture() { for (const k of Object.keys(realLog)) console[k] = (...a) => captured.push(a.map(String).join(" ")); }
function release() { for (const [k, fn] of Object.entries(realLog)) console[k] = fn; }

const productPayload = {
  id: 555,
  title: "Oak Chair",
  handle: "oak-chair",
  image: { src: "https://cdn.example.com/chair.jpg" },
  variants: [{ id: 11, title: "Natural", price: "70.00" }],
};

capture();
let r1, r2, r3, r4, r5, ctx1, ctx3, ctx5;
{
  ctx1 = makeDeps({ savers: [saver({ lastPrice: 100 }), saver({ customerId: "1002", lastPrice: 100 })] });
  r1 = await processProductUpdate(SHOP, {}, productPayload, ctx1.deps);

  const off = makeDeps({ savers: [saver({ lastPrice: 100 })] }, {
    getSettings: async () => ({ ...settings, wishlistAlertsEnabled: false, notificationsEnabled: true, klaviyoKeyEncrypted: "enc" }),
  });
  r2 = await processProductUpdate(SHOP, {}, productPayload, off.deps);
  r2.calls = off.calls;

  ctx3 = makeDeps({ savers: [saver({ lastQty: 0 })] }, {
    gql: async () => ({
      inventoryItem: { variant: { id: "gid://shopify/ProductVariant/11", title: "Natural", inventoryQuantity: 3, image: null, product: { id: "gid://shopify/Product/555", title: "Oak Chair", handle: "oak-chair", featuredImage: { url: "https://cdn.example.com/chair.jpg" } } } },
    }),
  });
  r3 = await processInventoryUpdate(SHOP, {}, { inventory_item_id: 777 }, ctx3.deps);

  const noEntry = makeDeps(null);
  r4 = await processProductUpdate(SHOP, {}, productPayload, noEntry.deps);
  r4.calls = noEntry.calls;

  const many = Array.from({ length: 70 }, (_, i) => saver({ customerId: String(3000 + i), lastPrice: 100 }));
  ctx5 = makeDeps({ savers: many });
  r5 = await processProductUpdate(SHOP, {}, productPayload, ctx5.deps);
}
const boom = makeDeps({ savers: [saver({ lastPrice: 100 })] }, { getByHandle: async () => { throw Object.assign(new Error(`failed for ${EMAIL}`), { code: "X" }); } });
const r6 = await processProductUpdate(SHOP, {}, productPayload, boom.deps);
const r7 = await processProductUpdate(SHOP, {}, { id: "abc" }, ctx1.deps);
release();

ok("flow: price drop sends one event per saver", r1.sent === 2 && ctx1.calls.sends.length === 2 && ctx1.calls.sends.every((s) => s.metric === "Price Drop"));
ok("flow: event properties hold title, variant, url, image, prices",
  (() => { const p = ctx1.calls.sends[0].properties; return p.product_title === "Oak Chair" && p.variant_title === "Natural" && p.product_url === `https://${SHOP}/products/oak-chair` && p.image_url.endsWith("chair.jpg") && p.old_price === "100.00" && p.new_price === "70.00"; })());
ok("flow: baseline written once with only the savers field", ctx1.calls.upserts.length === 1 && Object.keys(ctx1.calls.upserts[0].data).join() === "savers" && ctx1.calls.upserts[0].handle === "555");
ok("flow: switch off does nothing", r2.skipped === "off" && r2.calls.upserts.length === 0 && r2.calls.sends.length === 0);
ok("flow: back in stock via inventory webhook", r3.sent === 1 && ctx3.calls.sends[0].metric === "Back In Stock" && ctx3.calls.sends[0].properties.new_quantity === 3 && ctx3.calls.sends[0].properties.old_quantity === 0);
ok("flow: no saver index entry does nothing", r4.skipped === "no_savers" && r4.calls.upserts.length === 0);
ok("flow: cap of 50 sends per webhook", ctx5.calls.sends.length === 50 && r5.capped === 20);
ok("flow: capped savers are not written as alerted", ctx5.calls.upserts[0].data.savers.slice(50).every((s) => !s.lastAlertAt));
ok("flow: capped event is logged", captured.some((l) => l.includes("wishlist_alerts.capped")));
ok("flow: a failing store read does not throw", r6.skipped === "error");
ok("flow: bad payload is skipped", r7.skipped === "bad_payload");
ok("flow: email looked up once per customer", ctx1.calls.lookups.length === 2);

const logText = captured.join("\n");
ok("logs: no email address", !logText.includes(EMAIL) && !/@/.test(logText));
ok("logs: no customer id", !/gid:\/\/shopify\/Customer/.test(logText) && !/\b(1001|1002|3000)\b/.test(logText));
ok("logs: codes and counts are present", logText.includes("wishlist_alerts.done") && logText.includes("wishlist_alerts.failed"));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
