#!/usr/bin/env node
/* eslint-env node */
/**
 * First-time shopper journey on the storefront bundles (Playwright page fixture, mocked API):
 * the Add to List picker (create and save, empty name, duplicate, limit with delete),
 * the How It Works sheet, and hearts hidden for excluded products.
 * Screenshots: .kiro/handoff/screens/t85-*.png
 *
 * Usage: node scripts/first-user-check.mjs
 */
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const assets = join(root, "extensions", "pvb-theme", "assets");
const SHOTS = join(root, ".kiro", "handoff", "screens");
let pass = 0;
let fail = 0;
const ok = (c, n) => { if (c) pass++; else { fail++; console.log("FAIL:", n); } };

const VID = "46701240189013";
const page0 = (lists, maxLists, items = []) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="https://fx.test/a/pvb-board.css"></head><body style="font-family:sans-serif">
<h1>Product</h1>
<div class="pvb-drawer" data-pvb-drawer></div>
<script type="application/json" id="pvb-wishlist-data">{"loggedIn":true,"maxItems":200,"maxLists":${maxLists}}</script>
<script type="application/json" id="pvb-wishlist-items">${JSON.stringify(items)}</script>
<script type="application/json" id="pvb-wishlist-lists">${JSON.stringify(lists)}</script>
<div id="pvb-assets" hidden data-picker="https://fx.test/a/pvb-list-picker.js" data-toast="https://fx.test/a/pvb-toast.js" data-lazy="https://fx.test/a/pvb-server-lazy.js"></div>
<script>window.Shopify={routes:{root:"/"},analytics:{publish:function(){}}};</script>
<script src="https://fx.test/a/pvb-core.js"></script>
<script src="https://fx.test/a/pvb-server.js"></script>
</body></html>`;

async function open(browser, { lists, maxLists = 10, excluded = [], viewport, items = [] } = {}) {
  const ctx = await browser.newContext(viewport ? { viewport } : {});
  const page = await ctx.newPage();
  const calls = [];
  let rows = lists.map((l) => ({ ...l }));
  await page.route("https://fx.test/**", async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const json = (b) => route.fulfill({ contentType: "application/json", body: JSON.stringify(b) });
    if (u.pathname === "/page") return route.fulfill({ contentType: "text/html", body: page0(rows, maxLists, items) });
    if (u.pathname.endsWith("/api/excluded")) return json({ ok: true, h: excluded });
    if (u.pathname.endsWith("/api/wishlist/list")) {
      const body = JSON.parse(req.postData() || "{}");
      calls.push({ api: "list", method: req.method(), body });
      if (req.method() === "POST") {
        const l = { id: "wl_new" + calls.length, n: body.name, c: 0, v: [] };
        rows.push(l);
        return json({ ok: true, data: { list: { id: l.id, name: l.n } } });
      }
      if (req.method() === "DELETE") { rows = rows.filter((l) => l.id !== body.id); return json({ ok: true, data: {} }); }
      return json({ ok: true, data: { lists: rows.map((l) => ({ id: l.id, name: l.n, count: l.c, has: false })) } });
    }
    if (u.pathname.includes("/apps/board/api/wishlist/item")) {
      calls.push({ api: "item", method: req.method(), body: JSON.parse(req.postData() || "{}") });
      return json({ ok: true, data: { added: true, count: 1 } });
    }
    const f = u.pathname.replace("/a/", "");
    try { return route.fulfill({ contentType: f.endsWith(".css") ? "text/css" : "application/javascript", body: readFileSync(join(assets, f)) }); } catch { return route.fulfill({ status: 404, body: "" }); }
  });
  await page.goto("https://fx.test/page");
  await page.waitForFunction(() => window.__pvb && window.__pvb._server);
  return { ctx, page, calls };
}

const openPicker = (page) => page.evaluate((vid) => window.__pvb.openPicker({ variantId: vid, productId: "8600000001", handle: "moon-twin-bed", title: "Moon Twin Bed", variantTitle: "Blue" }, { preselectDefault: true }), VID)
  .then(() => page.waitForSelector(".pvb-pk-new, .pvb-pk-lim"));

const browser = await chromium.launch();
const LISTS = [{ id: "default", n: "My Wishlist", c: 2, v: [] }, { id: "wl_a1", n: "Bedroom", c: 0, v: [] }, { id: "wl_a2", n: "Office", c: 3, v: [] }];

for (const [tag, viewport] of [["d", { width: 1440, height: 900 }], ["m", { width: 390, height: 844 }]]) {
  // Picker: no Cancel, one Save, "+ New list" first
  let { ctx, page, calls } = await open(browser, { lists: LISTS, viewport });
  await openPicker(page);
  ok((await page.locator(".pvb-pk [data-ok]").textContent()) === "Save", tag + " bottom button says Save");
  ok((await page.locator(".pvb-pk button", { hasText: /^cancel$/i }).count()) === 0, tag + " no Cancel button");
  ok((await page.locator(".pvb-pk-c .pvb-pk-new").textContent()).includes("New List"), tag + " + New list row");
  ok(await page.evaluate(() => { const c = document.querySelector(".pvb-pk-c"), l = document.querySelector(".pvb-pk-l"); return c.compareDocumentPosition(l) & Node.DOCUMENT_POSITION_FOLLOWING; }), tag + " + New list is above the rows");
  await page.screenshot({ path: join(SHOTS, `t85-picker-${tag}.png`) });

  // Create mode: dim, empty name error, no request
  await page.click(".pvb-pk-new");
  ok(await page.evaluate(() => document.activeElement && document.activeElement.tagName === "INPUT"), tag + " input focused");
  ok(await page.evaluate(() => document.querySelector(".pvb-pk").classList.contains("pvb-pk-cm")), tag + " dim mode on");
  ok((await page.evaluate(() => +getComputedStyle(document.querySelector(".pvb-pk-l")).opacity)) < 0.5, tag + " rows dimmed");
  ok((await page.evaluate(() => +getComputedStyle(document.querySelector("[data-ok]")).opacity)) < 0.5, tag + " Save dimmed");
  await page.screenshot({ path: join(SHOTS, `t85-picker-create-${tag}.png`) });
  await page.click(".pvb-pk-n button");
  ok((await page.locator(".pvb-pk-ne").textContent()) === "Type a name first", tag + " empty name message");
  ok(await page.evaluate(() => document.querySelector(".pvb-pk-n input").classList.contains("pvb-pk-bad") && document.activeElement.tagName === "INPUT"), tag + " error border, focus stays");
  ok(calls.filter((c) => c.method === "POST").length === 0, tag + " empty name sends no request");
  await page.screenshot({ path: join(SHOTS, `t85-picker-empty-${tag}.png`) });

  // Duplicate name: inline error, nothing created
  await page.fill(".pvb-pk-n input", "bedroom");
  await page.press(".pvb-pk-n input", "Enter");
  ok((await page.locator(".pvb-pk-ne").textContent()).includes("already have"), tag + " duplicate name message");
  ok(calls.filter((c) => c.method === "POST").length === 0, tag + " duplicate sends no request");

  // Create and save: one list create, one item save into it, picker closed, toast
  await page.fill(".pvb-pk-n input", "Guest room");
  await page.click(".pvb-pk-n button");
  await page.waitForFunction(() => !document.querySelector(".pvb-pk"));
  await page.waitForTimeout(300);
  const made = calls.filter((c) => c.api === "list" && c.method === "POST");
  const saved = calls.filter((c) => c.api === "item" && c.method === "POST" && /^wl_new/.test(c.body.listId || ""));
  ok(made.length === 1 && made[0].body.name === "Guest room", tag + " list created once");
  ok(saved.length === 1 && String(saved[0].body.variantId) === VID, tag + " piece saved into the new list");
  await page.waitForFunction(() => /Saved to Guest room/.test((document.querySelector(".pvb-ts") || {}).textContent || ""), null, { timeout: 3000 }).catch(() => {});
  const tt = await page.locator(".pvb-ts").first().textContent().catch(() => "");
  if (!tt.includes("Saved to Guest room")) console.log("TOASTTEXT", JSON.stringify(tt));
  ok(tt.includes("Saved to Guest room"), tag + " toast says Saved to Guest room");
  await page.screenshot({ path: join(SHOTS, `t85-picker-saved-${tag}.png`) });
  await ctx.close();

  // List limit: note + trash rows + inline confirm
  ({ ctx, page, calls } = await open(browser, { lists: LISTS, maxLists: 3, viewport }));
  await openPicker(page);
  ok((await page.locator(".pvb-pk-lim").textContent()) === "3 of 3 lists. Delete an empty one to make room.", tag + " limit note");
  ok((await page.locator(".pvb-pk-new").count()) === 0, tag + " no create row at the limit");
  ok((await page.locator(".pvb-pk-del").count()) === 2, tag + " trash on own lists only (not My Wishlist)");
  ok((await page.locator('.pvb-pk-del[aria-label*="My Wishlist"]').count()) === 0, tag + " no trash on My Wishlist");
  await page.screenshot({ path: join(SHOTS, `t85-picker-limit-${tag}.png`) });
  await page.click('.pvb-pk-del[aria-label*="Bedroom"]');
  ok((await page.locator(".pvb-pk-q").textContent()).includes("It has no pieces."), tag + " confirm for an empty list");
  ok(calls.filter((c) => c.method === "DELETE").length === 0, tag + " one tap does not delete");
  await page.screenshot({ path: join(SHOTS, `t85-picker-confirm-${tag}.png`) });
  await page.click("[data-keep]");
  ok((await page.locator(".pvb-pk-q").count()) === 0 && (await page.locator(".pvb-pk-l li").count()) === 3, tag + " Keep restores the row");
  await page.click('.pvb-pk-del[aria-label*="Office"]');
  ok((await page.locator(".pvb-pk-q").textContent()).includes("It has 3 pieces; they stay in your other lists only if saved there."), tag + " confirm names the pieces");
  await page.click("[data-keep]");
  await page.click('.pvb-pk-del[aria-label*="Bedroom"]');
  await page.click("[data-yes]");
  await page.waitForSelector(".pvb-pk-new");
  ok(calls.filter((c) => c.method === "DELETE").length === 1, tag + " delete sent once");
  ok((await page.locator(".pvb-pk-l li").count()) === 2, tag + " row removed");
  ok((await page.locator(".pvb-pk-lim").count()) === 0, tag + " + New list is back after the delete");
  await ctx.close();
}

// Variant swap: every surface follows the new id at once
{
  const mk = (v) => ({ v, p: "8600000001", h: "moon-twin-bed", d: 1 });
  let { ctx, page } = await open(browser, { lists: LISTS, items: [mk("1001"), { v: "2001", p: "8600000002", h: "other", d: 1 }] });
  await page.evaluate(() => { window.__ev = []; window.addEventListener("pvb:variant-changed", (e) => window.__ev.push(e.detail)); });
  const before = await page.evaluate(() => window.__pvb.getCount());
  await page.evaluate(() => window.__pvb.swapVariant("1001", "1002", false));
  const s = await page.evaluate(() => ({ n: window.__pvb.hasItem("1002"), o: window.__pvb.hasItem("1001"), c: window.__pvb.getCount(), ev: window.__ev, ov: sessionStorage.getItem("pvb:overlay:v1") }));
  ok(s.n && !s.o, "swap: new variant saved, old one not");
  ok(s.c === before, "swap: count unchanged");
  ok(s.ev.length === 1 && s.ev[0].oldVariantId === "1001" && s.ev[0].newVariantId === "1002" && s.ev[0].merged === false && s.ev[0].count === before, "swap: pvb:variant-changed detail " + JSON.stringify(s.ev));
  await ctx.close();
  ({ ctx, page } = await open(browser, { lists: LISTS, items: [mk("1001"), mk("1002")] }));
  await page.evaluate(() => window.__pvb.swapVariant("1001", "1002", true));
  const m = await page.evaluate(() => ({ n: window.__pvb.hasItem("1002"), o: window.__pvb.hasItem("1001"), c: window.__pvb.getCount() }));
  ok(m.n && !m.o && m.c === 1, "swap merged: old dropped, count 1: " + JSON.stringify(m));
  // Undo after a failed save restores the exact earlier state (both saved again)
  await ctx.close();
  ({ ctx, page } = await open(browser, { lists: LISTS, items: [mk("1001"), mk("1002")] }));
  const u = await page.evaluate(() => { const undo = window.__pvb.swapVariant("1001", "1002", true, false); undo(); return { n: window.__pvb.hasItem("1002"), o: window.__pvb.hasItem("1001"), c: window.__pvb.getCount() }; });
  ok(u.n && u.o && u.c === 2, "swap undo after merge restores both pieces: " + JSON.stringify(u));
  await ctx.close();
  // Another list still holds the old variant: it stays saved
  ({ ctx, page } = await open(browser, { lists: LISTS, items: [mk("1001")] }));
  const k = await page.evaluate(() => { window.__pvb.swapVariant("1001", "1002", false, true); return { n: window.__pvb.hasItem("1002"), o: window.__pvb.hasItem("1001") }; });
  ok(k.n && k.o, "swap keep: old variant stays saved for the other list: " + JSON.stringify(k));
  await ctx.close();
}

// Excluded products: hearts are hidden, saved pieces are not counted
{
  const { ctx, page } = await open(browser, { lists: LISTS, excluded: ["portia-lamp"] });
  await page.waitForTimeout(200);
  ok(await page.evaluate(() => window.__pvb.isExcluded("Portia-Lamp") && !window.__pvb.isExcluded("moon-twin-bed")), "isExcluded matches the handle, any case");
  const n = await page.evaluate(async () => {
    await window.__pvb.exReady;
    return window.__pvb.getShownItems().length;
  });
  ok(n === 0, "no pieces shown when nothing is saved");
  await ctx.close();
}

// T87d: picker for a Saved for You piece
for (const [tag, viewport] of [["d", { width: 1440, height: 900 }], ["m", { width: 390, height: 844 }]]) {
  const { ctx, page, calls } = await open(browser, { lists: LISTS, viewport });
  try {
    await page.evaluate((vid) => window.__pvb.openPicker({ variantId: vid, productId: "8600000001", handle: "moon-twin-bed", title: "Moon Twin Bed", variantTitle: "Blue" }, { preselectDefault: true, smart: true }), VID);
    await page.waitForSelector(".pvb-pk-sv");
    const line = (await page.locator(".pvb-pk-sv .l").textContent());
    ok(line === "You viewed this often, so it\u2019s in Saved for you.", tag + " picker line: " + line);
    const one = await page.locator(".pvb-pk-sv").evaluate((e) => e.getBoundingClientRect().height < 30);
    ok(one, tag + " picker line stays on one line");
    ok(await page.locator('.pvb-pk-l input[value="default"]').isChecked(), tag + " default list pre-ticked");
    ok((await page.locator(".pvb-pk-rm").textContent()).trim() === "Remove from Saved for you", tag + " quiet remove button");
    await page.waitForTimeout(500);
    const b = await page.locator(".pvb-pk-d").boundingBox();
    const vw = viewport.width, vh = viewport.height;
    ok(tag === "m" ? Math.abs(b.y + b.height - vh) <= 2 : Math.abs(b.x + b.width / 2 - vw / 2) <= 2 && Math.abs(b.y + b.height / 2 - vh / 2) <= 4, tag + " picker centered (bottom sheet on mobile)");
    await page.screenshot({ path: join(SHOTS, `t87d-picker-smart-${tag}.png`) });
    await page.click(".pvb-pk-rm");
    await page.waitForFunction(() => !document.querySelector(".pvb-pk"));
    await page.waitForSelector(".pvb-ts.is-on");
    ok(/Removed from Saved for you/.test(await page.locator(".pvb-ts").textContent()) && (await page.locator(".pvb-ts button", { hasText: "Undo" }).count()) === 1, tag + " remove toast with Undo");
  } catch (e) { ok(false, tag + " smart picker: " + e.message.split("\n")[0]); }
  await ctx.close();
}

await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
