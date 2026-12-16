#!/usr/bin/env node
/* eslint-env node */
/**
 * Wishlist page UI in a real browser (Playwright, built page bundle, mocked API):
 * piece card (title, sold-out line, change label, price style, qty, Added reset, variant redraw),
 * the Saved in chip + Move to menu, and home list icons.
 * Screenshots: .kiro/handoff/screens/t85-wl-*.png
 *
 * Usage: node scripts/wishlist-ui-check.mjs   (run npm run build:vote first)
 */
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { WISHLIST_JS, WISHLIST_CSS } from "../app/wishlist-page/dist/wishlist-assets.server.js";
import { WISHLIST_EXTRA_JS } from "../app/wishlist-page/dist/wishlist-extra-assets.server.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const assets = join(root, "extensions", "pvb-theme", "assets");
const SHOTS = join(root, ".kiro", "handoff", "screens");
let pass = 0;
let fail = 0;
const ok = (c, n) => { if (c) pass++; else { fail++; console.log("FAIL:", n); } };

const IMG = (n) => `https://cdn.shopify.com/s/files/1/x/${n}.jpg`;
const V = (id, title, options, price, cmp, available, img) => ({ id, title, options, price, compare_at_price: cmp, available, sku: "S" + id, featured_image: img ? { src: IMG(img) } : null });
const MOON = { id: 1, handle: "moon-twin-bed", title: "Moon Twin Bed", featured_image: IMG("cream"), price: 62910, compare_at_price: 0, options: ["Color"], images: [IMG("cream"), IMG("rose"), IMG("blue")], media: [], variants: [V(1001, "Rose", ["Rose"], 62910, 0, false, "rose"), V(1002, "Blue", ["Blue"], 62910, 0, true, "blue")] };
const PERO = { id: 2, handle: "pero-table", title: "Pero Dark Oak Side Table", featured_image: IMG("pero"), price: 25900, compare_at_price: 32000, options: ["Title"], images: [IMG("pero")], media: [], variants: [V(2001, "Default Title", ["Default Title"], 25900, 32000, true, null)] };
const SOFA = { id: 3, handle: "tristine-sofa", title: "Tristine Sofa", featured_image: IMG("sofa"), price: 189900, compare_at_price: 0, options: ["Color", "Size"], images: [IMG("sofa")], media: [], variants: [V(3001, "Cream / 96", ["Cream", "96"], 189900, 0, true, null), V(3002, "Grey / 96", ["Grey", "96"], 189900, 0, true, null)] };
const PRODUCTS = { "moon-twin-bed": MOON, "pero-table": PERO, "tristine-sofa": SOFA };
const card = (p, v, n, o) => ({ v: String(v.id), h: p.handle, t: p.title, vt: v.title === "Default Title" ? "" : v.title, i: (v.featured_image && v.featured_image.src) || p.featured_image, p: v.price, c: v.compare_at_price, a: v.available, n, o, f: String(p.variants[0].id) });
const CARDS = [card(MOON, MOON.variants[0], 2, ["Color"]), card(PERO, PERO.variants[0], 1, ["Title"]), card(SOFA, SOFA.variants[0], 2, ["Color", "Size"])];
const it = (v, p) => ({ variantId: String(v.id), productId: String(8600000000 + p.id), handle: p.handle });
const LISTS = () => [
  { id: "default", name: "My Wishlist", items: [it(MOON.variants[0], MOON), it(PERO.variants[0], PERO), it(SOFA.variants[0], SOFA)] },
  { id: "wl_bed", name: "Bedroom with a very long list name here", items: [] },
];

const b64 = (o) => Buffer.from(JSON.stringify(o), "utf8").toString("base64");
const pageHtml = () => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="https://fx.test/a/pvb-board.css"><style>${WISHLIST_CSS}</style></head><body style="margin:0">
<div class="pvb-wl" data-first-name="Sam" data-shop="TOV" data-country="US" data-multi=""></div>
<script type="application/json" id="pvb-wl-data" data-encoding="base64">${b64({ loggedIn: true, shopName: "TOV", lists: LISTS(), cards: CARDS, img: {}, so: [], maxLists: 10, extraV: "1", shareV: "1" })}</script>
<div class="pvb-drawer" data-pvb-drawer></div><div id="pvb-assets" hidden data-picker="https://fx.test/a/pvb-list-picker.js" data-toast="https://fx.test/a/pvb-toast.js" data-lazy="https://fx.test/a/pvb-server-lazy.js"></div>
<script type="application/json" id="pvb-wishlist-data">{"loggedIn":true,"maxItems":200,"maxLists":10}</script>
<script type="application/json" id="pvb-wishlist-items">[]</script>
<script>window.Shopify={routes:{root:"/"},analytics:{publish:function(){}},currency:{active:"USD"}};</script>
<script src="https://fx.test/a/pvb-core.js"></script><script src="https://fx.test/a/pvb-server.js"></script>
<script>${WISHLIST_JS}</script></body></html>`;

async function open(browser, { url = "/apps/board/wishlist?list=default", viewport = { width: 1440, height: 900 } } = {}) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  const calls = [];
  page.on("pageerror", (e) => ok(false, "page error: " + e.message));
  await page.route("https://**/*", async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const json = (b) => route.fulfill({ contentType: "application/json", body: JSON.stringify(b) });
    if (u.hostname === "cdn.shopify.com") return route.fulfill({ contentType: "image/svg+xml", body: `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#d8c9b8"/></svg>` });
    if (u.hostname !== "fx.test") return route.fulfill({ status: 404, body: "" });
    if (u.pathname === "/apps/board/wishlist") return route.fulfill({ contentType: "text/html", body: pageHtml() });
    if (u.pathname === "/apps/board/wishlist/extra.js") return route.fulfill({ contentType: "application/javascript", body: WISHLIST_EXTRA_JS });
    if (u.pathname === "/apps/board/api/excluded") return json({ ok: true, h: [] });
    if (u.pathname === "/apps/board/api/wishlist/cards") return json({ ok: true, cards: CARDS });
    if (u.pathname === "/apps/board/api/wishlist") return json({ ok: true, data: { lists: LISTS() } });
    if (u.pathname.startsWith("/apps/board/api/wishlist/")) {
      calls.push({ path: u.pathname.split("/").pop(), method: req.method(), body: JSON.parse(req.postData() || "{}") });
      return json({ ok: true, data: { changed: true, added: true, removed: true, count: 1 } });
    }
    if (u.pathname.startsWith("/products/")) { const p = PRODUCTS[u.pathname.split("/").pop().replace(".js", "")]; return p ? json(p) : route.fulfill({ status: 404, body: "" }); }
    if (u.pathname === "/cart/add.js") return json({ ok: true });
    if (u.pathname.startsWith("/a/")) {
      try { return route.fulfill({ contentType: u.pathname.endsWith(".css") ? "text/css" : "application/javascript", body: readFileSync(join(assets, u.pathname.slice(3))) }); } catch { return route.fulfill({ status: 404, body: "" }); }
    }
    return route.fulfill({ status: 404, body: "" });
  });
  await page.goto("https://fx.test" + url);
  return { ctx, page, calls };
}

const browser = await chromium.launch();
const cardOf = (page, h) => page.locator(`[data-handle="${h}"]`).first();

for (const [tag, viewport] of [["d", { width: 1440, height: 900 }], ["m", { width: 390, height: 844 }]]) {
  const { ctx, page, calls } = await open(browser, { viewport });
  try {
    await page.waitForSelector(".wl-add", { timeout: 8000 });
    const moon = cardOf(page, "moon-twin-bed");
    const txt = (await moon.innerText()).replace(/\s+/g, " ");
    ok(/Moon Twin Bed/i.test(txt), tag + " card keeps its title: " + txt);
    ok(txt.includes("Rose is sold out. Choose another color."), tag + " sold-out line names the color");
    ok((await moon.locator(".wl-change").textContent()).trim() === "Change color", tag + " Change color");
    ok((await cardOf(page, "tristine-sofa").locator(".wl-change").textContent()).trim() === "Change options", tag + " Change options");
    ok((await cardOf(page, "pero-table").locator(".wl-change").count()) === 0, tag + " no Change on one variant");
    const pero = cardOf(page, "pero-table");
    const sale = await pero.locator(".pvb-wl-price, .wl-price").first().evaluate((e) => { const s = getComputedStyle(e); const c = e.querySelector("s, del"); return { w: s.fontWeight, col: s.color, cd: c ? getComputedStyle(c).textDecorationLine : "" }; });
    ok(sale.w === "600" && sale.cd === "line-through", tag + " sale price weight and strike " + JSON.stringify(sale));
    const chip = pero.locator(".wl-lchip");
    ok((await pero.locator(".wl-sv").textContent()) === "Saved in" && (await chip.textContent()).trim() === "My Wishlist", tag + " Saved in chip");
    ok((await chip.getAttribute("aria-label")) === "Move to another list, now in My Wishlist", tag + " chip aria-label");
    await page.screenshot({ path: join(SHOTS, `t85-wl-list-${tag}.png`), fullPage: true });

    const sofa = cardOf(page, "tristine-sofa");
    await sofa.locator(".wl-add").click();
    await page.waitForFunction(() => /Added/.test(document.querySelector('[data-handle="tristine-sofa"] .wl-add').textContent), null, { timeout: 4000 });
    await sofa.locator('[data-q="1"]').click();
    ok((await sofa.locator(".wl-add").textContent()).trim() === "Add to Cart", tag + " qty change resets Added");
    ok((await sofa.locator(".wl-qty").evaluate((e) => getComputedStyle(e).overflow)) === "hidden", tag + " qty pill clips hover");
    await sofa.locator('[data-q="1"]').hover();
    await page.screenshot({ path: join(SHOTS, `t85-wl-qty-hover-${tag}.png`), clip: await sofa.boundingBox() });

    await pero.locator(".wl-lchip").click();
    const menu = pero.locator(".wl-mm");
    ok((await menu.locator('[aria-current="true"]').textContent()).includes("My Wishlist"), tag + " menu marks the current list");
    ok((await menu.textContent()).includes("+ New List"), tag + " + New list in the menu");
    await page.screenshot({ path: join(SHOTS, `t85-wl-move-menu-${tag}.png`), fullPage: true });
    await menu.locator("[data-to=\"wl_bed\"]").click();
    await page.waitForTimeout(400);
    ok(calls.some((c) => c.path === "item" && c.method === "POST" && c.body.listId === "wl_bed"), tag + " move adds to the target list");

    await moon.locator(".wl-change").click();
    await page.waitForSelector(".pvb-wx", { timeout: 4000 });
    await page.locator(".pvb-wx button, .pvb-wx label", { hasText: /^Blue$/ }).first().click();
    await page.locator(".pvb-wx button", { hasText: /save|done|update/i }).last().click();
    await page.waitForTimeout(500);
    const after = (await cardOf(page, "moon-twin-bed").innerText()).replace(/\s+/g, " ");
    ok(/Moon Twin Bed/i.test(after) && /Blue/.test(after) && /629\.10/.test(after) && !/sold out|no longer available/i.test(after), tag + " card shows Blue after Save: " + after);
    ok((await cardOf(page, "moon-twin-bed").locator(".wl-add").textContent()).trim() === "Add to Cart", tag + " Add to Cart ready");
    await page.screenshot({ path: join(SHOTS, `t85-wl-changed-${tag}.png`), fullPage: true });
  } catch (e) {
    ok(false, tag + " card flow: " + String(e.message).split("\n")[0]);
    await page.screenshot({ path: join(SHOTS, `t85-wl-error-${tag}.png`), fullPage: true }).catch(() => {});
  }
  await ctx.close();
}

for (const [tag, viewport, icons] of [["d", { width: 1440, height: 900 }, true], ["m", { width: 390, height: 844 }, false]]) {
  const { ctx, page } = await open(browser, { url: "/apps/board/wishlist", viewport });
  try {
    await page.waitForSelector(".wl-ia", { state: "attached", timeout: 8000 });
    const first = page.locator(".wl-ia").first();
    ok((await first.isVisible()) === icons, tag + " icon row " + (icons ? "visible" : "hidden"));
    if (icons) {
      const t = await page.locator(".wl-ia").nth(1).locator(".wl-ib").evaluateAll((bs) => bs.map((b) => b.title));
      ok(t.join() === "Rename,Share,Make Public,Delete", tag + " tooltips: " + t.join());
      const bb = await first.locator(".wl-ib").first().boundingBox();
      ok(bb.width >= 40 && bb.height >= 40, tag + " icon buttons at least 40px");
    }
    await page.screenshot({ path: join(SHOTS, `t85-wl-home-${tag}.png`) });
  } catch (e) {
    ok(false, tag + " home: " + String(e.message).split("\n")[0]);
    await page.screenshot({ path: join(SHOTS, `t85-wl-home-error-${tag}.png`) }).catch(() => {});
  }
  await ctx.close();
}

// Chip click, caret, piece view
{
  const { ctx, page } = await open(browser);
  try {
    await page.waitForSelector(".wl-add", { timeout: 8000 });
    ok((await page.locator(".wl-smart").count()) === 0, "no Saved for you line under titles");
    const chip = cardOf(page, "pero-table").locator(".wl-lchip");
    ok((await chip.locator("svg path").getAttribute("d")).startsWith("M3 4.5"), "chip uses the down caret");
    await chip.scrollIntoViewIfNeeded();
    const bb = await chip.boundingBox();
    await page.mouse.click(bb.x + 4, bb.y + bb.height / 2);
    await page.waitForSelector(".wl-mm", { timeout: 3000 });
    ok(!/item=/.test(page.url()), "chip edge click opens the menu, not the piece view");
    await page.keyboard.press("Escape");
    const tb = await cardOf(page, "pero-table").locator(".wl-rm").boundingBox();
    await page.mouse.click(tb.x + 2, tb.y + tb.height / 2);
    ok(!/item=/.test(page.url()), "trash edge click does not open the piece view");
  } catch (e) { await page.screenshot({ path: join(SHOTS, "t85b-chip-error.png") }).catch(() => {}); ok(false, "chip click: " + String(e.message).split("\n")[0]); }
  await ctx.close();
  const v = await open(browser);
  try {
    const pg = v.page;
    await pg.waitForSelector(".wl-add", { timeout: 8000 });
    await cardOf(pg, "moon-twin-bed").locator(".pvb-wl-ptitle a").click();
    await pg.waitForSelector(".pvb-wc [data-cart]", { timeout: 8000 });
    await pg.waitForTimeout(600);
    await pg.click('[data-img="0"]');
    await pg.waitForTimeout(500);
    ok(!(await pg.locator('[data-d="-1"]').isVisible()) && (await pg.locator('[data-d="1"]').isVisible()), "prev arrow hidden on the first image, next still shown");
    const q = await pg.locator(".pvb-wc-q .wl-qty").boundingBox();
    const c = await pg.locator("[data-cart]").boundingBox();
    ok(q && c && q.x + q.width <= c.x + 1, "quantity stepper sits left of Add to Cart");
    ok((await pg.locator(".pvb-wc-l .wl-sv").textContent()) === "Saved in" && (await pg.locator("[data-lists-c]").textContent()).trim() === "My Wishlist", "piece view chip: Saved in + list name");
    const inRail = await pg.evaluate(() => { const t = document.querySelector(".pvb-wc-th"), b = t && t.querySelector('[aria-current="true"]'); if (!b) return null; const r = b.getBoundingClientRect(), tr = t.getBoundingClientRect(); return r.top >= tr.top - 0.5 && r.bottom <= tr.bottom + 0.5 && r.left >= tr.left - 0.5 && r.right <= tr.right + 0.5; });
    ok(inRail !== false, "selected thumbnail is whole inside the rail");
    await pg.locator('.pvb-wx-p, [data-pills] button', { hasText: /^Blue$/ }).first().click();
    await pg.waitForTimeout(400);
    ok(v.calls.some((x) => x.path === "item" && x.method === "PATCH" && String(x.body.newVariantId) === "1002"), "piece view color saves like Change color");
    ok(/Color updated/.test(await pg.evaluate(() => (document.querySelector(".pvb-ts") || {}).textContent || "")), "toast says Color updated");
    await pg.screenshot({ path: join(SHOTS, "t85b-piece-view.png"), fullPage: true });
    await pg.click("[data-back-c]");
    await pg.waitForSelector(".wl-add");
    ok(/Blue/.test((await cardOf(pg, "moon-twin-bed").innerText())), "card agrees after going back");
  } catch (e) { ok(false, "piece view: " + String(e.message).split("\n")[0]); await v.page.screenshot({ path: join(SHOTS, "t85b-piece-error.png"), fullPage: true }).catch(() => {}); }
  await v.ctx.close();
}

await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
