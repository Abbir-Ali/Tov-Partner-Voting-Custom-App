#!/usr/bin/env node
/* eslint-env node */
/**
 * Drawer in a real browser (Playwright, built bundles, mocked API): header copy, one count,
 * Saved for You badge, My Second Opinions pill, no fade or blink, Second Opinion default pieces.
 * Screenshots: .kiro/handoff/screens/t87-*.png
 *
 * Usage: node scripts/drawer-check.mjs   (run npm run build:theme first)
 */
import { chromium } from "playwright";
import { readFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const assets = join(root, "extensions", "pvb-theme", "assets");
const SHOTS = join(root, ".kiro", "handoff", "screens");
mkdirSync(SHOTS, { recursive: true });
let pass = 0;
let fail = 0;
const ok = (c, n) => { if (c) pass++; else { fail++; console.log("FAIL:", n); } };

const N = 6;
const ITEMS = Array.from({ length: N }, (_, i) => ({ variantId: String(9001 + i), productId: String(8601 + i), handle: "piece-" + (i + 1), ...(i >= 4 ? { saveType: "smart" } : {}) }));
const CARDS = ITEMS.map((it, i) => ({ v: it.variantId, h: it.handle, t: i === 0 ? "Bar & Counter Stool" : "Piece " + (i + 1), vt: "", i: "https://cdn.shopify.com/s/files/1/x/p" + i + ".jpg", p: 10000 + i, c: 0, a: true, n: 1, o: ["Title"], f: it.variantId }));
const SO = [{ vs: [{ n: "Alex", d: 5, l: 24, t: 30, c: "2026-12-01" }] }];

const html = (logged) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="https://fx.test/a/pvb-board.css"></head><body style="margin:0;font-family:Montserrat,Arial,sans-serif">
<div class="pvb-drawer" data-pvb-drawer data-floating="on" data-money-format="\${{amount}}" data-shop-name="TOV" data-logged-in="${logged}" data-customer-first-name="Sam" data-customer-email="sam@example.com" data-max-items="20" data-allow-group-links="true" data-allow-hide-prices="true" data-panel-asset-url="https://fx.test/a/pvb-panel.js" data-share-asset-url="https://fx.test/a/pvb-share.js">
<button type="button" class="pvb-pill" hidden><span class="pvb-pill-label">Your Wishlist</span><span class="pvb-pill-badge">0</span></button>
<div class="pvb-drawer-overlay" data-open="false"><aside id="pvb-drawer-panel" class="pvb-drawer-panel" role="dialog" aria-modal="true">
<div class="pvb-drawer-handle"></div>
<header class="pvb-drawer-header"><p class="pvb-drawer-eyebrow pvb-eyebrow">Saved pieces</p><h2 class="pvb-drawer-title">Your Wishlist</h2>
<div class="pvb-drawer-meta"><p class="pvb-drawer-subline"><span class="pvb-subline-count">0 pieces</span> · <span class="pvb-subline-total">$0.00</span></p><a class="pvb-link pvb-drawer-wl" href="/apps/board/wishlist">View Wishlist</a></div>
${logged ? '<div class="pvb-drawer-sop" hidden data-mine="/apps/board/my-boards"></div>' : ""}
<button type="button" class="pvb-drawer-close" aria-label="Close"><svg viewBox="0 0 20 20"><path fill="currentColor" d="M4 4l12 12"/></svg></button></header>
<div class="pvb-drawer-body"><div class="pvb-drawer-empty" data-visible="false"></div><ul class="pvb-drawer-items" role="list"></ul></div>
<footer class="pvb-drawer-footer"><button type="button" class="pvb-btn pvb-btn--rose pvb-share-btn" data-pvb-so disabled><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.6 13.5l6.8 4"/></svg>Get a Second Opinion</button><button type="button" class="pvb-btn pvb-btn--outline pvb-cart-btn" hidden>Add All to Cart</button><p class="pvb-cart-error" data-visible="false"></p></footer>
</aside></div></div>
<script type="application/json" id="pvb-wishlist-data">{"loggedIn":false,"maxItems":200,"maxLists":10}</script>
<script type="application/json" id="pvb-wishlist-items">[]</script>
<script>window.Shopify={routes:{root:"/"},analytics:{publish:function(){}},country:"US"};try{localStorage.setItem("pvb:board:v1",JSON.stringify({items:${JSON.stringify(ITEMS)}}))}catch(e){}</script>
<script src="https://fx.test/a/pvb-core.js"></script><script src="https://fx.test/a/pvb-drawer.js"></script>
</body></html>`;

async function open(browser, { viewport = { width: 1440, height: 900 }, logged = false, delay = 0 } = {}) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  const rec = { cards: 0 };
  page.on("pageerror", (e) => ok(false, "page error: " + e.message));
  await page.route("https://**/*", async (route) => {
    const u = new URL(route.request().url());
    const json = (b) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(b) });
    if (u.hostname === "cdn.shopify.com") return route.fulfill({ contentType: "image/svg+xml", body: `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#d8c9b8"/></svg>` });
    if (u.hostname !== "fx.test") return route.fulfill({ status: 404, body: "" });
    if (u.pathname === "/") return route.fulfill({ contentType: "text/html", body: html(logged) });
    if (u.pathname === "/apps/board/api/wishlist/cards") { rec.cards++; if (delay) await new Promise((r) => setTimeout(r, delay)); return json({ ok: true, cards: CARDS }); }
    if (u.pathname === "/apps/board/api/my-boards") return json({ ok: true, data: { boards: SO } });
    if (u.pathname.startsWith("/a/")) {
      try { return route.fulfill({ contentType: u.pathname.endsWith(".css") ? "text/css" : "application/javascript", body: readFileSync(join(assets, u.pathname.slice(3))) }); } catch { return route.fulfill({ status: 404, body: "" }); }
    }
    return route.fulfill({ status: 404, body: "" });
  });
  await page.goto("https://fx.test/");
  await page.waitForSelector(".pvb-pill:not([hidden])");
  return { ctx, page, rec };
}
const text = (page, s) => page.locator(s).first().textContent().then((t) => t.trim());

const browser = await chromium.launch();

for (const [tag, viewport] of [["d", { width: 1440, height: 900 }], ["m", { width: 390, height: 844 }]]) {
  const { ctx, page } = await open(browser, { viewport, logged: true });
  try {
    ok((await text(page, ".pvb-pill-badge")) === "4", tag + " header badge counts 4 (Saved for You not counted)");
    await page.click(".pvb-pill");
    await page.waitForSelector(".pvb-drawer-items .pvb-item");
    await page.waitForTimeout(500);
    ok((await text(page, ".pvb-drawer-eyebrow")) === "Saved pieces", tag + " eyebrow");
    ok((await text(page, ".pvb-drawer-title")) === "Your Wishlist", tag + " title");
    ok(!(await page.locator("body").textContent()).includes("TOV Wishlist"), tag + " no TOV Wishlist text");
    ok((await text(page, ".pvb-subline-count")) === "4 pieces", tag + " drawer count 4: " + (await text(page, ".pvb-subline-count")));
    ok((await text(page, ".pvb-drawer-wl")) === "View Wishlist", tag + " View Wishlist link");
    ok((await page.locator(".pvb-drawer-items .pvb-item").count()) === 6, tag + " six rows incl. Saved for You");
    ok((await page.locator(".pvb-sv").count()) === 2, tag + " two sparkle badges");
    const bx = await page.locator(".pvb-sv").first().boundingBox();
    const ib = await page.locator(".pvb-sv").first().locator("xpath=..").boundingBox();
    ok(bx.x - ib.x <= 10 && bx.y - ib.y <= 10, tag + " sparkle at the top-left");
    await page.locator(".pvb-sv").first().hover();
    await page.waitForTimeout(100);
    ok((await page.locator(".pvb-sv-tip").first().evaluate((e) => getComputedStyle(e).opacity)) === "1" && (await text(page, ".pvb-sv-tip")) === "Saved for you", tag + " tooltip Saved for you");
    ok((await page.locator("body").textContent()).includes("Saved for You (") === false, tag + " no Saved for You bar");
    const sop = page.locator(".pvb-sop");
    ok(await sop.isVisible() && (await sop.textContent()).includes("Alex voted 24 of 30") && (await sop.getAttribute("href")) === "/apps/board/my-boards" && (await sop.locator("svg").count()) === 1, tag + " My Second Opinions pill: " + (await sop.textContent()));
    ok((await page.locator(".pvb-share-btn svg").count()) === 1, tag + " share icon on the button");
    ok((await page.locator(".pvb-share-btn").evaluate((e) => getComputedStyle(e).color)) === "rgb(255, 255, 255)", tag + " share button white text on rose");
    ok((await page.locator(".pvb-cart-btn").isVisible()) && (await page.locator(".pvb-cart-btn").evaluate((e) => getComputedStyle(e).backgroundColor)) === "rgba(0, 0, 0, 0)", tag + " Add All to Cart is an outline pill");
    ok(!/opacity/.test(await page.locator(".pvb-item-image").first().evaluate((e) => getComputedStyle(e).transitionProperty)), tag + " no image fade");
    await page.screenshot({ path: join(SHOTS, `t87-${tag}-drawer.png`) });
    // reopen: same rows, no redraw
    await page.locator(".pvb-drawer-items .pvb-item").first().evaluate((e) => { e.dataset.mark = "1"; });
    await page.click(".pvb-drawer-close");
    await page.waitForTimeout(400);
    await page.click(".pvb-pill");
    await page.waitForTimeout(300);
    ok((await page.locator('.pvb-drawer-items .pvb-item[data-mark="1"]').count()) === 1 && (await page.locator(".pvb-sk").count()) === 0, tag + " reopen keeps the rows, no skeleton");
    // share default = drawer count
    await page.click(".pvb-share-btn");
    await page.waitForSelector('.pvb-share-overlay[data-open="true"]');
    await page.waitForTimeout(400);
    ok((await text(page, "#pvb-pcs-n")) === "4 of 4", tag + " share default 4 of 4 = badge = drawer: " + (await text(page, "#pvb-pcs-n")));
    ok((await text(page, ".pvb-sh-eyebrow")) === "Step 1 of 3", tag + " flow opens at step 1");
  } catch (e) { ok(false, tag + " drawer flow threw: " + e.message.split("\n").slice(0, 3).join(" | ")); }
  await ctx.close();
}

// slow card data: nothing for the first 300 ms, then a skeleton, swapped without a fade
{
  const { ctx, page } = await open(browser, { delay: 900 });
  try {
    await page.click(".pvb-pill");
    await page.waitForTimeout(150);
    ok((await page.locator(".pvb-sk").count()) === 0, "no skeleton in the first 300 ms");
    await page.waitForTimeout(400);
    ok((await page.locator(".pvb-sk").count()) > 0, "skeleton after 300 ms");
    await page.waitForSelector(".pvb-drawer-items .pvb-item:not(.pvb-sk)", { timeout: 4000 });
    ok((await page.locator(".pvb-sk").count()) === 0, "skeleton swapped for the rows");
  } catch (e) { ok(false, "slow flow threw: " + e.message.split("\n").slice(0, 3).join(" | ")); }
  await ctx.close();
}

// T87c: drawer opens opaque from frame 1 and paints from the session cache at once
for (const [tag, seed] of [["cache", true], ["busy", false]]) {
  const { ctx, page } = await open(browser, { delay: 3000 });
  try {
    if (seed) await page.evaluate((c) => sessionStorage.setItem("pvb:cards:v1", JSON.stringify({ ts: Date.now() - 3600000, cards: Object.fromEntries(c.map((x) => [x.v, x])) })), CARDS);
    if (seed) { await page.reload(); await page.waitForSelector(".pvb-pill:not([hidden])"); }
    await page.evaluate(() => { window.__f = []; const p = document.querySelector(".pvb-drawer-panel"); const t0 = performance.now(); (function tick() { window.__f.push({ t: Math.round(performance.now() - t0), o: getComputedStyle(p).opacity, a: p.getAnimations().filter((x) => x.animationName && x.animationName !== "").length }); if (performance.now() - t0 < 600) requestAnimationFrame(tick); })(); });
    await page.click(".pvb-pill");
    await page.waitForTimeout(700);
    const f = await page.evaluate(() => window.__f);
    ok(f.length > 5 && f.every((x) => x.o === "1" && x.a === 0), "drawer panel opaque with no animation in all " + f.length + " frames (" + tag + ")");
    if (seed) ok((await page.locator(".pvb-drawer-items .pvb-item:not(.pvb-sk)").count()) >= 4 && (await page.locator(".pvb-sk").count()) === 0, "rows from cache with no skeleton (" + tag + ")");
    ok(!(await page.locator(".pvb-share-btn").first().isDisabled()), "footer share button not disabled (" + tag + ")");
  } catch (e) { ok(false, "open frames " + tag + ": " + e.message.split("\n")[0]); }
  await ctx.close();
}

// T87c: a title with "&" is escaped once (no literal &amp; in labels)
{
  const { ctx, page } = await open(browser);
  try {
    await page.click(".pvb-pill");
    await page.waitForSelector(".pvb-item-heart");
    const l = await page.locator(".pvb-item-heart[data-title=\"Bar & Counter Stool\"]").getAttribute("aria-label");
    ok(l === "Remove Bar & Counter Stool", "drawer remove label escaped once: " + l);
  } catch (e) { ok(false, "ampersand label: " + e.message.split("\n")[0]); }
  await ctx.close();
}

// T87c: footer button has the share icon; the New marker sits above its corner inside the drawer
for (const [tag, viewport] of [["d", { width: 1440, height: 900 }], ["m", { width: 390, height: 844 }]]) {
  const { ctx, page } = await open(browser, { viewport });
  try {
    await page.click(".pvb-pill");
    await page.waitForSelector(".pvb-share-btn:not([hidden])");
    await page.evaluate(() => { const b = document.createElement("span"); b.className = "pvb-new"; b.textContent = "New"; document.querySelector(".pvb-share-btn").appendChild(b); });
    await page.waitForTimeout(400);
    const ic = await page.locator(".pvb-share-btn > svg").boundingBox();
    ok(ic && ic.width >= 16, tag + " footer button shows the share icon");
    const nb = await page.locator(".pvb-share-btn > .pvb-new").boundingBox();
    const bb = await page.locator(".pvb-share-btn").boundingBox();
    const pb = await page.locator(".pvb-drawer-panel").boundingBox();
    ok(nb.y < bb.y + 2 && nb.y + nb.height > bb.y - 2, tag + " New chip straddles the button top edge");
    ok(nb.x + nb.width <= bb.x + bb.width - 8 && nb.x + nb.width <= pb.x + pb.width - 8 && nb.y >= pb.y, tag + " New chip fully inside the drawer padding");
    await page.screenshot({ path: join(SHOTS, `t87c-drawer-footer-${tag}.png`) });
  } catch (e) { ok(false, tag + " footer: " + e.message.split("\n")[0]); }
  await ctx.close();
}

// T87d: Saved for You apart, badge, partial cache keeps drawn cards
{
  const { ctx, page } = await open(browser, { delay: 2500 });
  try {
    await page.evaluate((c) => sessionStorage.setItem("pvb:cards:v1", JSON.stringify({ ts: Date.now(), cards: Object.fromEntries(c.slice(0, 4).map((x) => [x.v, x])) })), CARDS);
    await page.reload();
    await page.waitForSelector(".pvb-pill:not([hidden])");
    await page.click(".pvb-pill");
    await page.waitForTimeout(150);
    ok((await page.locator(".pvb-item:not(.pvb-sk):not(.pvb-item-gone)").count()) === 4 && (await page.locator(".pvb-sk").count()) === 2, "partial cache: 4 cached cards drawn at once, skeleton only for the 2 new pieces");
    await page.waitForFunction(() => !document.querySelector(".pvb-sk"), null, { timeout: 6000 });
    ok((await page.locator(".pvb-sk").count()) === 0, "skeletons gone once the new cards arrive");
    ok((await page.locator(".pvb-sec h3").textContent()) === "Saved for you \u00B7 2" && /Not counted/.test(await page.locator(".pvb-sec p").textContent()), "Saved for you section heading and helper");
    const order = await page.locator(".pvb-drawer-items > li").evaluateAll((n) => n.map((x) => x.classList.contains("pvb-sec") ? "S" : x.querySelector(".pvb-sv") ? "v" : "o").join(""));
    ok(order === "ooooSvv", "own pieces first, then the section, then Saved for You: " + order);
    const sv = await page.locator(".pvb-sv").first().evaluate((e) => { const c = getComputedStyle(e); const s = e.querySelector("svg").getBoundingClientRect(); return [c.width, c.height, c.borderTopWidth, c.borderTopColor, Math.round(s.width), c.backgroundColor].join("|"); });
    ok(sv === "26px|26px|1px|rgb(242, 196, 198)|15|rgb(255, 255, 255)", "sparkle badge 26px, blush border, 15px icon: " + sv);
    const off = await page.evaluate(() => { const i = document.querySelector(".pvb-sv").closest(".pvb-item-image-wrap").getBoundingClientRect(), b = document.querySelector(".pvb-sv").getBoundingClientRect(); return [Math.round(b.left - i.left), Math.round(b.top - i.top)].join(); });
    ok(off === "8,8", "badge 8px from the image corner: " + off);
    ok((await page.locator(".pvb-sv").first().evaluate((e) => !!e.closest(".pvb-item").querySelector(".pvb-item-heart svg"))), "Saved for You card keeps the usual heart");
    await page.screenshot({ path: join(SHOTS, "t87d-drawer-d.png") });
  } catch (e) { ok(false, "saved for you drawer: " + e.message.split("\n")[0]); }
  await ctx.close();
}

await browser.close();
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
