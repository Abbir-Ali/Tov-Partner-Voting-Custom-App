#!/usr/bin/env node
/* eslint-env node */
/**
 * Logged-in overlay checks in a real browser (Playwright page fixture, mocked API):
 * stale confirmed entries are dropped once the page's server read disagrees,
 * fresh ones are kept, and Smart Save Undo reaches Saved for You even when it
 * lands while the add is still in flight.
 *
 * Usage: node scripts/overlay-check.mjs
 */
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const assets = join(dirname(fileURLToPath(import.meta.url)), "..", "extensions", "pvb-theme", "assets");
let pass = 0;
let fail = 0;
const ok = (c, n) => { if (c) pass++; else { fail++; console.log("FAIL:", n); } };

const html = (items, readTs) => `<!doctype html><html><head><meta charset="utf-8"></head><body>
<div class="pvb-drawer" data-pvb-drawer></div>
<script type="application/json" id="pvb-wishlist-data">{"loggedIn":true,"maxItems":200,"maxLists":10${readTs ? `,"readTs":${readTs}` : ""}}</script>
<script type="application/json" id="pvb-wishlist-items">${JSON.stringify(items)}</script>
<div id="pvb-assets" hidden></div>
<script>window.Shopify={routes:{root:"/"},analytics:{publish:function(){}}};</script>
<script src="https://fx.test/a/pvb-core.js"></script>
<script src="https://fx.test/a/pvb-server.js"></script>
</body></html>`;

async function open(browser, { items = [], overlay = null, delay = 0, readTs = 0 } = {}) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const calls = [];
  if (overlay) await page.addInitScript((o) => { if (!sessionStorage.getItem("pvb:overlay:v1")) sessionStorage.setItem("pvb:overlay:v1", JSON.stringify(o)); }, overlay);
  await page.route("https://fx.test/**", async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    if (u.pathname === "/page") return route.fulfill({ contentType: "text/html", body: html(items, readTs) });
    if (u.pathname.includes("/apps/board/api/wishlist/item")) {
      calls.push({ method: req.method(), body: JSON.parse(req.postData() || "{}") });
      if (delay) await new Promise((r) => setTimeout(r, delay));
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, data: { removed: req.method() === "DELETE", count: 0 } }) });
    }
    const f = u.pathname.replace("/a/", "");
    try {
      return route.fulfill({ contentType: "application/javascript", body: readFileSync(join(assets, f)) });
    } catch { return route.fulfill({ status: 404, body: "" }); }
  });
  await page.goto("https://fx.test/page");
  await page.waitForFunction(() => window.__pvb && window.__pvb._server);
  await page.waitForTimeout(200);
  return { ctx, page, calls };
}

const browser = await chromium.launch();
const VID = "46701240189013";
const entry = (ageMs, extra = {}) => ({ adds: [{ v: VID, p: "1", h: "mags", ts: Date.now() - ageMs, c: true, s: 1, ...extra }], removes: [] });

{
  // Server says the piece is gone (removed elsewhere); entry is older than this page read
  const { ctx, page } = await open(browser, { overlay: entry(60000) });
  const r = await page.evaluate(() => ({ shown: window.__pvb.getShownItems().length, count: window.__pvb.getCount(), ov: JSON.parse(sessionStorage.getItem("pvb:overlay:v1")).adds.length }));
  ok(r.count === 0 && r.shown === 0 && r.ov === 0, "stale confirmed add dropped after reload (server read does not contain it)");
  await ctx.close();
}
{
  // Cached page: the server render is older than the add, so the add must stay
  const { ctx, page } = await open(browser, { overlay: entry(60000), readTs: Math.floor((Date.now() - 600000) / 1000) });
  ok((await page.evaluate(() => window.__pvb.getCount())) === 1, "add newer than the page's server render is kept (cached page)");
  await ctx.close();
}
{
  // Entry made a moment ago: the read may lag, keep it
  const { ctx, page } = await open(browser, { overlay: entry(1000) });
  ok((await page.evaluate(() => window.__pvb.getCount())) === 1, "fresh confirmed add kept");
  await ctx.close();
}
{
  // Server still has it: kept as a server item, entry pruned
  const { ctx, page } = await open(browser, { items: [{ v: VID, p: "1", h: "mags", d: 0, s: 1 }], overlay: entry(60000) });
  ok((await page.evaluate(() => window.__pvb.getCount())) === 1, "piece the server still has stays");
  await ctx.close();
}
{
  // Confirmed remove older than the read, server still has the piece: drop the remove
  const ov = { adds: [], removes: [{ v: VID, ts: Date.now() - 60000, c: true }] };
  const { ctx, page } = await open(browser, { items: [{ v: VID, p: "1", h: "mags", d: 1 }], overlay: ov });
  ok((await page.evaluate(() => window.__pvb.getCount())) === 1, "stale confirmed remove dropped when server has the piece");
  await ctx.close();
}
{
  // Undo after the save is confirmed
  const { ctx, page, calls } = await open(browser);
  await page.evaluate(() => window.__pvb.addItem({ variantId: "111", productId: "1", handle: "a", saveType: "smart" }));
  await page.waitForTimeout(300);
  await page.evaluate(() => window.__pvb.removeItem("111", "1"));
  await page.waitForTimeout(300);
  const del = calls.filter((c) => c.method === "DELETE");
  ok(del.length === 1 && del[0].body.listId === "saved-for-you", "Undo after confirm deletes from Saved for You");
  ok((await page.evaluate(() => window.__pvb.getCount())) === 0, "count 0 after Undo");
  ok((await page.evaluate(() => JSON.parse(sessionStorage.getItem("pvb:overlay:v1") || '{"adds":[]}').adds.length)) === 0, "overlay empty after Undo");
  await ctx.close();
}
{
  // Undo while the add is still in flight
  const { ctx, page, calls } = await open(browser, { delay: 400 });
  await page.evaluate(() => {
    window.__pvb.addItem({ variantId: "222", productId: "2", handle: "b", saveType: "smart" });
    window.__pvb.removeItem("222", "2");
  });
  await page.waitForTimeout(1500);
  const del = calls.filter((c) => c.method === "DELETE");
  ok(calls[0] && calls[0].method === "POST" && del.length === 1 && del[0].body.listId === "saved-for-you", "Undo during the add still deletes from Saved for You");
  ok((await page.evaluate(() => window.__pvb.getCount())) === 0, "count 0 after fast Undo");
  await ctx.close();
}
{
  // A hand save and remove after an Undo must hit the default list
  const { ctx, page, calls } = await open(browser);
  await page.evaluate(() => { window.__pvb.addItem({ variantId: "333", productId: "3", handle: "c", saveType: "smart" }); });
  await page.waitForTimeout(300);
  await page.evaluate(() => window.__pvb.removeItem("333", "3"));
  await page.waitForTimeout(300);
  await page.evaluate(() => window.__pvb.addItem({ variantId: "333", productId: "3", handle: "c" }));
  await page.waitForTimeout(300);
  await page.evaluate(() => window.__pvb.removeItem("333", "3"));
  await page.waitForTimeout(300);
  const del = calls.filter((c) => c.method === "DELETE");
  ok(del.length === 2 && del[1].body.listId === undefined, "hand remove after an Undo uses the default list");
  await ctx.close();
}

await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
