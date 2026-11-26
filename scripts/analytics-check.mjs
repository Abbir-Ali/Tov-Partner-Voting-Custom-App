#!/usr/bin/env node
/**
 * Analytics layer checks (app/lib/analytics.server.js), no network.
 * Writes into a temp folder, never logs/events.log.
 *
 * Usage: node scripts/analytics-check.mjs
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const { track, trackMany, flushAnalytics, __test } = await import("../app/lib/analytics.server.js");

const SHOP = "abbir-official-dev-store.myshopify.com";
const TOKEN = "a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6"; // 32 chars, like a share token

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

// Fresh temp folder + captured stdout per test
function setup(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pvb-analytics-"));
  const out = [];
  __test.setOptions({ dir, stdout: (s) => out.push(s), rotateBytes: 10 * 1024 * 1024, ...extra });
  const read = () => {
    const f = path.join(dir, "events.log");
    return fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  };
  return { dir, out, read };
}

await test("track() writes one valid JSON line", async () => {
  const t = setup();
  const ok = track(SHOP, { type: "board_shared", boardRef: "rYy3kvgEsYfJWRFb" });
  await flushAnalytics();
  const lines = t.read();
  assert(ok === true, "track should accept the event");
  assert(lines.length === 1, `expected 1 line, got ${lines.length}`);
  const l = lines[0];
  assert(l.type === "board_shared" && l.shop === SHOP && l.source === "server" && l.boardRef === "rYy3kvgEsYfJWRFb", "fields wrong");
  assert(!Number.isNaN(Date.parse(l.ts)), "ts must be an ISO date");
});

await test("stdout gets the same line", async () => {
  const t = setup();
  track(SHOP, { type: "notify_sent", boardRef: "abcDEF123456" });
  await flushAnalytics();
  assert(t.out.length === 1, "no stdout output");
  const l = JSON.parse(t.out[0]);
  assert(l.type === "notify_sent" && l.boardRef === "abcDEF123456", "stdout line differs");
});

await test("token-like values and emails are stripped", async () => {
  const t = setup();
  track(SHOP, {
    type: "order_from_board",
    boardRef: TOKEN,
    listRef: "someone@example.com",
    meta: { orderName: "#1001", currencyCode: "a@b.co", valueCents: 1200, customerId: "gid://shopify/Customer/1" },
  });
  await flushAnalytics();
  const json = JSON.stringify(t.read());
  assert(!json.includes(TOKEN), "32-char token leaked");
  assert(!json.includes("@"), "email leaked");
  assert(!json.includes("Customer"), "customer id leaked (not an allowed meta key)");
  assert(json.includes("#1001") && json.includes("1200"), "allowed meta missing");
});

await test("unknown types are dropped", async () => {
  const t = setup();
  const ok = track(SHOP, { type: "made_up_event", boardRef: "abcDEF123456" });
  await flushAnalytics();
  assert(ok === false && t.read().length === 0, "unknown type was written");
});

await test("client ingest can't send server-only types", async () => {
  const t = setup();
  const n = trackMany(SHOP, [{ type: "board_shared" }, { type: "button_save", productId: "gid://shopify/Product/42" }], { client: true });
  await flushAnalytics();
  const lines = t.read();
  assert(n === 1 && lines.length === 1 && lines[0].type === "button_save", `expected only button_save, got ${n}`);
  assert(lines[0].productId === "42" && lines[0].source === "client", "productId should be numeric, source client");
});

await test("bad shop domain is dropped", async () => {
  const t = setup();
  track("evil.example.com", { type: "board_shared" });
  await flushAnalytics();
  assert(t.read().length === 0, "event for a non-Shopify domain was written");
});

await test("pipeline without config falls back to log (warns once)", async () => {
  const t = setup();
  const prev = { d: process.env.ANALYTICS_DRIVER, u: process.env.ANALYTICS_PIPELINE_URL, s: process.env.ANALYTICS_PIPELINE_SECRET };
  process.env.ANALYTICS_DRIVER = "pipeline";
  delete process.env.ANALYTICS_PIPELINE_URL;
  delete process.env.ANALYTICS_PIPELINE_SECRET;
  __test.resetPipelineWarning();
  try {
    track(SHOP, { type: "board_shared", boardRef: "abcDEF123456" });
    track(SHOP, { type: "partner_opened", boardRef: "abcDEF123456" });
    await flushAnalytics();
    assert(t.read().length === 2, "events not written by the log fallback");
  } finally {
    if (prev.d === undefined) delete process.env.ANALYTICS_DRIVER; else process.env.ANALYTICS_DRIVER = prev.d;
    if (prev.u !== undefined) process.env.ANALYTICS_PIPELINE_URL = prev.u;
    if (prev.s !== undefined) process.env.ANALYTICS_PIPELINE_SECRET = prev.s;
  }
});

await test("rotation keeps at most 3 files", async () => {
  const t = setup({ rotateBytes: 400 });
  for (let i = 0; i < 40; i++) track(SHOP, { type: "board_shared", boardRef: `ref${String(i).padStart(6, "0")}` });
  await flushAnalytics();
  const files = fs.readdirSync(t.dir).filter((f) => f.startsWith("events.log")).sort();
  assert(files.includes("events.log.1"), "no rotation happened");
  assert(files.length <= 3 && !files.includes("events.log.3"), `too many files: ${files.join(", ")}`);
  for (const f of files) {
    assert(fs.statSync(path.join(t.dir, f)).size <= 400, `${f} is over the rotate size`);
  }
});

await test("track never throws on bad input", async () => {
  setup();
  for (const bad of [null, undefined, 42, "x", { type: null }, { type: "board_shared", meta: "not-an-object" }]) {
    track(SHOP, bad);
  }
  trackMany(SHOP, "not-an-array");
  await flushAnalytics();
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
