#!/usr/bin/env node
/**
 * Smart Save (theme-src/smart.js, button.js loader) unit tests.
 * Runs the browser code in Node with fake storage, clock and core.
 *
 * Usage: node scripts/smart-save-check.mjs
 */

import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import vm from "vm";

const __dirname = dirname(fileURLToPath(import.meta.url));
const smartSource = readFileSync(join(__dirname, "..", "theme-src", "smart.js"), "utf8");
const buttonSource = readFileSync(join(__dirname, "..", "theme-src", "button.js"), "utf8");

const MIN = 60 * 1000;

function fakeStorage() {
  const data = {};
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
    removeItem: (k) => { delete data[k]; },
  };
}

// Fake core: records saves, removes and published events
function fakeCore({ saved = [], full = false } = {}) {
  const items = saved.map((pid) => ({ productId: String(pid), variantId: "v" + pid }));
  const calls = { add: [], remove: [], events: [], assets: [] };
  return {
    calls,
    items,
    isExcluded: () => false,
    exReady: Promise.resolve(),
    hasProduct: (pid) => items.some((i) => i.productId === String(pid)),
    addItem: (item) => {
      calls.add.push(item);
      if (full) return { ok: false, reason: "full" };
      items.push(item);
      return { ok: true };
    },
    removeItem: (vid, pid) => {
      calls.remove.push([vid, pid]);
      const i = items.findIndex((x) => x.productId === String(pid));
      if (i >= 0) items.splice(i, 1);
      return { ok: true };
    },
    publishEvent: (type, data) => calls.events.push([type, data]),
    toNumericId: (v) => String(v),
    wishlistUrl: (id) => "/apps/board/wishlist?list=" + id,
    loadAsset: (key) => { calls.assets.push(key); return Promise.resolve(); },
  };
}

function setup(opts = {}) {
  let now = opts.now ?? Date.UTC(2026, 10, 25, 12, 0, 0);
  const localStorage = fakeStorage();
  const toasts = [];
  const pvb = fakeCore(opts);
  const FakeDate = class extends Date {
    static now() { return now; }
  };
  const listeners = {};
  const window = {
    __pvb: pvb,
    __pvbToast: { show: (text, href, action) => toasts.push({ text, href, action }), hide: () => {} },
    addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener: (type, fn) => { listeners[type] = (listeners[type] || []).filter((f) => f !== fn); },
  };
  const fire = (type, detail) => (listeners[type] || []).slice().forEach((fn) => fn({ detail }));
  const ctx = vm.createContext({ window, localStorage, Date: FakeDate, JSON, Object, Array, String, Math });
  vm.runInContext(smartSource, ctx);
  const smart = window.__pvbSmart;
  const visit = (pid = "100", extra = {}) =>
    smart.run({ productId: pid, handle: "h-" + pid, threshold: 3, getVid: () => "v" + pid, ...extra });
  return {
    smart, pvb, toasts, localStorage, visit, fire,
    advance: (ms) => { now += ms; },
    flush: () => new Promise((r) => setTimeout(r, 0)),
  };
}

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`✓ ${name}`);
    passed++;
  } catch (err) {
    console.log(`✗ ${name}: ${err.message}`);
    failed++;
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

await test("3 visits (30 min apart) -> 1 save with saveType smart", async () => {
  const t = setup();
  assert(t.visit() === "counted", "visit 1 should only count");
  t.advance(31 * MIN);
  assert(t.visit() === "counted", "visit 2 should only count");
  t.advance(31 * MIN);
  assert(t.visit() === "saved_now", "visit 3 should save");
  await t.flush();
  assert(t.pvb.calls.add.length === 1, `expected 1 add, got ${t.pvb.calls.add.length}`);
  assert(t.pvb.calls.add[0].saveType === "smart", "saveType must be smart");
  assert(t.toasts.length === 1 && t.toasts[0].text === "Saved for you", "toast missing");
  assert(t.toasts[0].href.endsWith("list=saved-for-you"), "View link must open Saved for You");
  assert(t.toasts[0].action && t.toasts[0].action.label === "Undo", "Undo action missing");
  const ev = t.pvb.calls.events.find((e) => e[0] === "wishlist_add");
  assert(ev && ev[1].source === "smart", "wishlist_add with source smart missing");
  // Visit count restarts after a save; the done mark stops any second save
  for (let i = 0; i < 4; i++) { t.advance(31 * MIN); t.visit(); }
  assert(t.pvb.calls.add.length === 1, "saved twice");
});

await test("server refuses the save -> done mark removed, later try allowed", async () => {
  const t = setup();
  t.visit(); t.advance(31 * MIN); t.visit(); t.advance(31 * MIN);
  assert(t.visit() === "saved_now", "should save");
  t.fire("pvb:error", { action: "add", variantId: "v100" });
  const done = JSON.parse(t.localStorage.getItem("pvb:smart-done:v1"));
  assert(!("100" in done), "done mark must be removed after a refused save");
  t.pvb.items.length = 0; // the save was rolled back
  for (let i = 0; i < 3; i++) { t.advance(31 * MIN); t.visit(); }
  assert(t.pvb.calls.add.length === 2, `expected a second try, got ${t.pvb.calls.add.length} adds`);
});

await test("a revisit within 30 minutes does not count", async () => {
  const t = setup();
  t.visit();
  t.advance(10 * MIN);
  t.visit();
  t.advance(10 * MIN);
  t.visit();
  const counts = JSON.parse(t.localStorage.getItem("pvb:visits:v1"));
  assert(counts["100"][0] === 1, `expected 1 counted visit, got ${counts["100"][0]}`);
  assert(t.pvb.calls.add.length === 0, "must not save");
});

await test("debug flag skips the 30-minute gap", async () => {
  const t = setup();
  t.visit("100", { debug: true });
  t.visit("100", { debug: true });
  assert(t.visit("100", { debug: true }) === "saved_now", "3 debug visits should save");
});

await test("Undo removes the piece and it is never auto-saved again", async () => {
  const t = setup();
  t.visit(); t.advance(31 * MIN); t.visit(); t.advance(31 * MIN); t.visit();
  await t.flush();
  t.toasts[0].action.fn();
  assert(t.pvb.calls.remove.length === 1, "Undo must remove");
  assert(t.pvb.calls.events.some((e) => e[0] === "smart_save_undo" && e[1].productId === "100"), "undo event missing");
  for (let i = 0; i < 5; i++) { t.advance(31 * MIN); t.visit(); }
  assert(t.pvb.calls.add.length === 1, "re-saved after Undo");
});

await test("auto-save fires only wishlist_add (source smart), never button_save", async () => {
  const t = setup();
  t.visit(); t.advance(31 * MIN); t.visit(); t.advance(31 * MIN); t.visit();
  await t.flush();
  const types = t.pvb.calls.events.map((e) => e[0]);
  assert(types.filter((x) => x === "wishlist_add").length === 1, "one wishlist_add per auto-save");
  assert(!types.includes("button_save") && !types.includes("button_unsave"), "no button events from smart.js");
  assert(t.pvb.calls.add[0].saveType === "smart", "smart saveType expected");
});

await test("already saved -> no action", async () => {
  const t = setup({ saved: ["100"] });
  t.visit(); t.advance(31 * MIN); t.visit(); t.advance(31 * MIN);
  assert(t.visit() === "saved", "should report already saved");
  assert(t.pvb.calls.add.length === 0, "must not add");
});

await test("full wishlist -> nothing saved, no toast", async () => {
  const t = setup({ full: true });
  t.visit(); t.advance(31 * MIN); t.visit(); t.advance(31 * MIN);
  assert(t.visit() === "full", "should report full");
  await t.flush();
  assert(t.toasts.length === 0, "no toast when full");
});

await test("prune keeps at most 200 products (oldest dropped) and drops 30-day-old entries", async () => {
  const t = setup();
  const base = Date.UTC(2026, 10, 25, 12, 0, 0);
  const v = {};
  for (let i = 0; i < 205; i++) v["p" + i] = [1, base - (205 - i) * MIN];
  v.old = [2, base - 31 * 24 * 60 * MIN];
  t.localStorage.setItem("pvb:visits:v1", JSON.stringify(v));
  t.visit("new");
  const after = JSON.parse(t.localStorage.getItem("pvb:visits:v1"));
  const keys = Object.keys(after);
  assert(keys.length === 200, `expected 200 entries, got ${keys.length}`);
  assert(!("old" in after), "30-day-old entry must be pruned");
  assert("new" in after && !("p0" in after) && "p204" in after, "oldest must be dropped, newest kept");
});

// button.js: the smart bundle loads only when data-smart is set
function runButton(smartAttr) {
  const loads = [];
  const dataset = { productId: "100", productHandle: "h-100" };
  if (smartAttr) dataset.smart = smartAttr;
  const el = () => {
    const e = {
      setAttribute() {}, removeAttribute() {}, addEventListener() {}, appendChild() {}, remove() {}, insertAdjacentElement() {},
      contains: () => false, closest: () => null, classList: { add() {} }, style: { setProperty() {} }, textContent: "", hidden: false, dataset: {},
    };
    e.parentNode = { insertBefore() {}, contains: () => false, classList: { add() {} } };
    return e;
  };
  const mount = el();
  const wrapper = Object.assign(el(), {
    dataset,
    querySelector: (sel) => (sel === "[data-pvb-fallback]" ? mount : null),
  });
  const pvb = {
    isLoggedIn: () => false, hasItem: () => false, getCount: () => 0, getMaxItems: () => 200, isExcluded: () => false, exReady: Promise.resolve(),
    tapHeart: () => Promise.resolve({ ok: true }), dispatchEvent() {}, publishEvent() {},
    loadAsset: (k) => { loads.push(k); return new Promise(() => {}); },
  };
  const document = {
    readyState: "complete",
    querySelector: (sel) => (sel === "[data-pvb-save-button]" ? wrapper : null),
    querySelectorAll: (sel) => (sel === "[data-pvb-save-button]" ? [wrapper] : [mount]),
    contains: () => true,
    body: {},
    createElement: el,
    addEventListener() {},
  };
  const window = { __pvb: pvb, addEventListener() {}, Shopify: {}, MutationObserver: undefined, requestIdleCallback: (fn) => fn() };
  vm.runInContext(buttonSource, vm.createContext({ window, document, location: { search: "", hostname: "x.myshopify.com" }, parseInt, setTimeout }));
  return loads;
}

await test("disabled -> smart bundle not loaded", async () => {
  const loads = runButton(null);
  assert(!loads.includes("smart"), "smart bundle loaded while off");
});

await test("enabled -> smart bundle loaded after idle", async () => {
  const loads = runButton("3");
  await new Promise((r) => setTimeout(r, 10)); // hearts start after the excluded list resolves
  assert(loads.includes("smart"), "smart bundle not loaded while on");
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
