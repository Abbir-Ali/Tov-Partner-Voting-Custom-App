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
import { WISHLIST_SHARE_JS } from "../app/wishlist-page/dist/wishlist-share-assets.server.js";
import { WISHLIST_EXTRA_JS } from "../app/wishlist-page/dist/wishlist-extra-assets.server.js";
import { WISHLIST_RECS_JS } from "../app/wishlist-page/dist/wishlist-recs-assets.server.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const assets = join(root, "extensions", "pvb-theme", "assets");
const SHOTS = join(root, ".kiro", "handoff", "screens");
let pass = 0;
let fail = 0;
const ok = (c, n) => { if (c) pass++; else { fail++; console.log("FAIL:", n); } };

const IMG = (n) => `https://cdn.shopify.com/s/files/1/x/${n}.jpg`;
const V = (id, title, options, price, cmp, available, img) => ({ id, title, options, price, compare_at_price: cmp, available, sku: "S" + id, featured_image: img ? { src: IMG(img) } : null });
const MOON = { id: 8600000001, handle: "moon-twin-bed", title: "Moon Twin Bed", featured_image: IMG("cream"), price: 62910, compare_at_price: 0, options: ["Color"], images: [IMG("cream"), IMG("rose"), IMG("blue"), IMG("m4"), IMG("m5"), IMG("m6"), IMG("m7"), IMG("m8")], media: [], variants: [V(1001, "Rose", ["Rose"], 62910, 0, false, "rose"), V(1002, "Blue", ["Blue"], 62910, 0, true, "blue")] };
const PERO = { id: 8600000002, handle: "pero-table", title: "Pero Dark Oak Side Table", featured_image: IMG("pero"), price: 25900, compare_at_price: 32000, options: ["Title"], images: [IMG("pero")], media: [], variants: [V(2001, "Default Title", ["Default Title"], 25900, 32000, true, null)] };
const SOFA = { id: 8600000003, handle: "tristine-sofa", title: "Tristine Sofa", featured_image: IMG("sofa"), price: 189900, compare_at_price: 0, options: ["Color", "Size"], images: [IMG("sofa")], media: [], variants: [V(3001, "Cream / 96", ["Cream", "96"], 189900, 0, true, null), V(3002, "Grey / 96", ["Grey", "96"], 189900, 0, true, null)] };
const PRODUCTS = { "moon-twin-bed": MOON, "pero-table": PERO, "tristine-sofa": SOFA };
const card = (p, v, n, o) => ({ v: String(v.id), h: p.handle, t: p.title, vt: v.title === "Default Title" ? "" : v.title, i: (v.featured_image && v.featured_image.src) || p.featured_image, p: v.price, c: v.compare_at_price, a: v.available, n, o, f: String(p.variants[0].id) });
const CARDS = [card(MOON, MOON.variants[0], 2, ["Color"]), card(PERO, PERO.variants[0], 1, ["Title"]), card(SOFA, SOFA.variants[0], 2, ["Color", "Size"])];
const it = (v, p) => ({ variantId: String(v.id), productId: String(p.id), handle: p.handle });
let SFY = false;
let GUEST = false;
const LISTS = () => [
  ...(SFY ? [{ id: "saved-for-you", name: "Saved for You", sys: true, items: [{ ...it(PERO.variants[0], PERO), saveType: "smart" }] }] : []),
  { id: "default", name: "My Wishlist", items: [it(MOON.variants[0], MOON), it(PERO.variants[0], PERO), it(SOFA.variants[0], SOFA)] },
  { id: "wl_bed", name: "Bedroom with a very long list name here", items: [] },
];

const b64 = (o) => Buffer.from(JSON.stringify(o), "utf8").toString("base64");
const pageHtml = (drawerAttrs = "") => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="https://fx.test/a/pvb-board.css"><style>${WISHLIST_CSS}</style></head><body style="margin:0">
<div class="pvb-wl" data-first-name="Sam" data-shop="TOV" data-country="US" data-multi=""></div>
<script type="application/json" id="pvb-wl-data" data-encoding="base64">${b64({ loggedIn: !GUEST, shopName: "TOV", lists: LISTS(), cards: CARDS, img: {}, so: [], maxLists: 10, extraV: "1", shareV: "1" })}</script>
<div class="pvb-drawer" data-pvb-drawer${drawerAttrs}></div><div id="pvb-assets" hidden data-picker="https://fx.test/a/pvb-list-picker.js" data-toast="https://fx.test/a/pvb-toast.js" data-lazy="https://fx.test/a/pvb-server-lazy.js"></div>
<script type="application/json" id="pvb-wishlist-data">{"loggedIn":${!GUEST},"maxItems":200,"maxLists":10}</script>
<script type="application/json" id="pvb-wishlist-items">[]</script>
<script>window.Shopify={routes:{root:"/"},analytics:{publish:function(){}},currency:{active:"USD"}};</script>
<script src="https://fx.test/a/pvb-core.js"></script><script src="https://fx.test/a/pvb-server.js"></script>
<script>${WISHLIST_JS}</script></body></html>`;

async function open(browser, { url = "/apps/board/wishlist?list=default", viewport = { width: 1440, height: 900 }, drawerAttrs = "", recs = RECS, init = null } = {}) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  if (init) await page.addInitScript(init);
  const calls = [];
  const state = LISTS();
  page.on("pageerror", (e) => ok(false, "page error: " + e.message));
  await page.route("https://**/*", async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const json = (b) => route.fulfill({ contentType: "application/json", body: JSON.stringify(b) });
    if (u.hostname === "cdn.shopify.com") return route.fulfill({ contentType: "image/svg+xml", body: `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#d8c9b8"/></svg>` });
    if (u.hostname !== "fx.test") return route.fulfill({ status: 404, body: "" });
    if (u.pathname === "/apps/board/wishlist") return route.fulfill({ contentType: "text/html", body: pageHtml(drawerAttrs) });
    if (u.pathname === "/apps/board/wishlist/recs.js") return route.fulfill({ contentType: "application/javascript", body: WISHLIST_RECS_JS });
    if (u.pathname === "/apps/board/wishlist/share.js") return route.fulfill({ contentType: "application/javascript", body: WISHLIST_SHARE_JS });
    if (u.pathname === "/apps/board/wishlist/extra.js") return route.fulfill({ contentType: "application/javascript", body: WISHLIST_EXTRA_JS });
    if (u.pathname === "/apps/board/api/excluded") return json({ ok: true, h: ["rec-7"] });
    if (u.pathname === "/recommendations/products.json") { calls.push({ path: "recs-json", intent: u.searchParams.get("intent") }); return json({ products: u.searchParams.get("intent") === "complementary" ? recs.slice(0, 0) : recs }); }
    if (u.pathname === "/recommendations/products") { calls.push({ path: "recs-section", section: u.searchParams.get("section_id") }); return route.fulfill({ contentType: "text/html", body: themeHtml(recs.filter((x) => x.available)) }); }
    if (u.pathname === "/apps/board/api/wishlist/cards") return json({ ok: true, cards: CARDS });
    if (u.pathname === "/apps/board/api/wishlist") return json({ ok: true, data: { lists: state } });
    if (u.pathname.startsWith("/apps/board/api/wishlist/")) {
      const b = JSON.parse(req.postData() || "{}");
      calls.push({ path: u.pathname.split("/").pop(), method: req.method(), body: b });
      if (req.method() === "PATCH" && b.newVariantId) state.forEach((l) => l.items.forEach((x) => { if (String(x.variantId) === String(b.variantId)) x.variantId = String(b.newVariantId); }));
      if (u.pathname.endsWith("/list") && req.method() === "PATCH") {
        const l = state.find((x) => x.id === b.id);
        if (b.visibility === "public") l.shareHandle = "tok1";
        if (b.visibility === "private") l.shareHandle = null;
        if (b.rotate) l.shareHandle = "tok" + (calls.length + 1);
        return json({ ok: true, data: { list: { id: l.id, shareHandle: l.shareHandle || null } } });
      }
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

const RP = (n, extra = {}) => ({ id: 8700000000 + n, handle: "rec-" + n, title: "Rec " + n, url: "/products/rec-" + n, available: true, price: 10000 + n, compare_at_price: 0, featured_image: IMG("rec" + n), variants: [{ id: 8800000000 + n, available: true }], ...extra });
const RECS = [RP(1), RP(2), RP(3, { available: false }), RP(4), RP(5), { ...RP(6), id: PERO.id, handle: "pero-table" }, RP(7), RP(8), RP(9), RP(10), RP(11)];
const themeHtml = (list) => `<div class="pvb-recs" data-pvb-recs data-performed>` + list.map((p) => `<div class="pvb-recs__item" data-product-id="${p.id}" data-handle="${p.handle}"><product-card class="tov-card"><a href="${p.url}">${p.title}</a></product-card></div>`).join("") + "</div>";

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
    ok((await pero.locator(".wl-sv").count()) === 0 && (await chip.textContent()).trim() === "My Wishlist" && (await chip.getAttribute("title")) === "My Wishlist", tag + " list pill, no Saved in text");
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
      ok(t.join() === "Rename,Share list · view only,Private, tap to make public,Delete", tag + " tooltips: " + t.join());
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
    ok((await chip.locator(".wl-sc path").getAttribute("d")).startsWith("M3 4.5"), "chip uses the down caret");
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
    for (const k of ["7", "4", "0"]) {
      await pg.click(`[data-img="${k}"]`);
      await pg.waitForTimeout(700);
      const cut = await pg.evaluate(() => { const t = document.querySelector(".pvb-wc-th"), tr = t.getBoundingClientRect(); return [...t.querySelectorAll("button")].filter((b) => { const r = b.getBoundingClientRect(); const inside = r.top >= tr.top - 1 && r.bottom <= tr.bottom + 1; const outside = r.bottom <= tr.top + 1 || r.top >= tr.bottom - 1; return !inside && !outside; }).length; });
      ok(cut === 0, "rail shows whole thumbnails only (image " + k + ", half thumbnails: " + cut + ")");
    }
    await pg.click('[data-img="0"]');
    await pg.waitForTimeout(500);
    ok(!(await pg.locator('[data-d="-1"]').isVisible()) && (await pg.locator('[data-d="1"]').isVisible()), "prev arrow hidden on the first image, next still shown");
    const q = await pg.locator(".pvb-wc-q .wl-qty").boundingBox();
    const c = await pg.locator("[data-cart]").boundingBox();
    ok(q && c && q.x + q.width <= c.x + 1, "quantity stepper sits left of Add to Cart");
    ok((await pg.locator(".pvb-wc-l .wl-sv").count()) === 0 && (await pg.locator("[data-lists-c]").textContent()).trim() === "My Wishlist", "piece view pill: list name, no Saved in");
    const inRail = await pg.evaluate(() => { const t = document.querySelector(".pvb-wc-th"), b = t && t.querySelector('[aria-current="true"]'); if (!b) return null; const r = b.getBoundingClientRect(), tr = t.getBoundingClientRect(); return r.top >= tr.top - 0.5 && r.bottom <= tr.bottom + 0.5 && r.left >= tr.left - 0.5 && r.right <= tr.right + 0.5; });
    ok(inRail !== false, "selected thumbnail is whole inside the rail");
    await pg.locator('.pvb-wx-p, [data-pills] button', { hasText: /^Blue$/ }).first().click();
    await pg.waitForTimeout(400);
    ok(v.calls.some((x) => x.path === "item" && x.method === "PATCH" && String(x.body.newVariantId) === "1002"), "piece view color saves like Change color");
    ok(/Color updated/.test(await pg.evaluate(() => (document.querySelector(".pvb-ts") || {}).textContent || "")), "toast says Color updated");
    await pg.screenshot({ path: join(SHOTS, "t85b-piece-view.png"), fullPage: true });
    await pg.click("[data-back-c]");
    await pg.waitForSelector(".wl-add");
    const ct = await cardOf(pg, "moon-twin-bed").innerText();
    ok(/Blue/.test(ct), "card agrees after going back: " + ct.replace(/\s+/g, " "));
  } catch (e) { ok(false, "piece view: " + String(e.message).split("\n")[0]); await v.page.screenshot({ path: join(SHOTS, "t85b-piece-error.png"), fullPage: true }).catch(() => {}); }
  await v.ctx.close();
}

// Recommendations row: theme cards, own cards, hidden when fewer than two
async function recsRow(attrs, recs) {
  const o = await open(browser, { drawerAttrs: attrs, recs });
  await o.page.waitForSelector(".wl-add", { timeout: 8000 });
  await cardOf(o.page, "moon-twin-bed").locator(".pvb-wl-ptitle a").click();
  await o.page.waitForTimeout(900);
  return o;
}
{
  const t = await recsRow("", RECS);
  try {
    ok((await t.page.locator(".wl-rc-hd h2").textContent()) === "You might also like", "recs: title");
    const items = await t.page.locator(".wl-rc-i").count();
    ok(items === 8, "recs: theme cards, capped at 8, saved/sold out/excluded/current left out: " + items);
    const ids = await t.page.locator(".wl-rc-i").evaluateAll((n) => n.map((x) => x.getAttribute("data-pid")));
    ok(!ids.includes("8600000002") && !ids.includes("8700000003") && !ids.includes("8700000007"), "recs: filtered ids");
    ok(t.calls.some((c) => c.path === "recs-section" && c.section === "tov-wishlist-recommended-items"), "recs: default theme section requested");
    await t.page.screenshot({ path: join(SHOTS, "t86-recs-theme-d.png"), fullPage: true });
    await t.page.evaluate(() => window.dispatchEvent(new CustomEvent("pvb:saved", { detail: { variantId: "8800000001", count: 4 } })));
    await t.page.waitForTimeout(500);
    ok((await t.page.locator(".wl-rc-i").count()) === 7, "recs: a saved piece leaves the row");
  } catch (e) { ok(false, "recs theme: " + String(e.message).split("\n")[0]); }
  await t.ctx.close();
  const own = await recsRow(' data-recs-section="" data-recs-title="More To Love" data-recs-max="4"', RECS);
  try {
    ok((await own.page.locator(".wl-rc-hd h2").textContent()) === "More To Love", "recs own: title from the embed");
    ok((await own.page.locator(".wl-rc-c:not(.wl-rc-sk)").count()) === 4, "recs own: max pieces setting");
    ok(!own.calls.some((c) => c.path === "recs-section"), "recs own: no section request when blank");
    ok((await own.page.locator(".wl-rc.no-qv").count()) === 1, "recs: Quick View is always off in the row");
    ok((await own.page.locator(".wl-rc-h").first().getAttribute("aria-label")).startsWith("Save "), "recs own: heart labelled");
    await own.page.screenshot({ path: join(SHOTS, "t86-recs-own-d.png"), fullPage: true });
  } catch (e) { ok(false, "recs own: " + String(e.message).split("\n")[0]); }
  await own.ctx.close();
  const off = await recsRow(' data-recs-on="0"', RECS);
  ok((await off.page.locator(".wl-rc").count()) === 0 && !off.calls.some((c) => c.path === "recs-json"), "recs off: nothing fetched or shown");
  await off.ctx.close();
  const few = await recsRow("", [RP(1), RP(3, { available: false })]);
  ok((await few.page.locator(".wl-rc").count()) === 0, "recs: row hidden when fewer than 2 remain");
  await few.ctx.close();
  const m = await open(browser, { viewport: { width: 390, height: 844 }, drawerAttrs: ' data-recs-section=""' });
  await m.page.waitForSelector(".wl-add");
  await cardOf(m.page, "moon-twin-bed").locator(".pvb-wl-ptitle a").click();
  await m.page.waitForTimeout(900);
  ok(!(await m.page.locator(".wl-rc-ar").isVisible()), "recs mobile: no arrows, swipe");
  await m.page.locator(".wl-rc").scrollIntoViewIfNeeded();
  await m.page.screenshot({ path: join(SHOTS, "t86-recs-own-m.png") });
  await m.ctx.close();
}

// T87: Saved for You badge, My Second Opinions pill without a dropdown, no Select mode
{
  SFY = true;
  const { ctx, page } = await open(browser, { url: "/apps/board/wishlist?list=saved-for-you" });
  try {
    await page.waitForSelector(".wl-add", { timeout: 8000 });
    ok((await page.locator(".wl-sfy").count()) === 1, "Saved for You piece carries the sparkle badge");
    await page.locator(".wl-sfy").hover();
    await page.waitForTimeout(100);
    ok((await page.locator(".wl-svt").evaluate((e) => getComputedStyle(e).opacity)) === "1" && (await page.locator(".wl-svt").textContent()) === "Saved for you", "badge tooltip says Saved for you");
    const b = await page.locator(".wl-sfy").boundingBox();
    const i = await page.locator(".pvb-wl-img").first().boundingBox();
    ok(b.x - i.x <= 10 && b.y - i.y <= 10, "badge at the top-left of the image");
    ok((await page.locator("[data-pickmode]").count()) === 0, "no Select button on a list page");
  } catch (e) { ok(false, "saved for you badge: " + String(e.message).split("\n")[0]); }
  await ctx.close();
  SFY = false;
  const d = await open(browser);
  try {
    await d.page.waitForSelector(".wl-add", { timeout: 8000 });
    const sop = d.page.locator(".wl-sop").first();
    ok((await sop.locator("svg path").getAttribute("d")).startsWith("M9 6"), "My Second Opinions pill has a right chevron");
    ok((await d.page.locator(".wl-sop ~ ul, .wl-sop + .wl-mm").count()) === 0, "pill has no dropdown");
  } catch (e) { ok(false, "pill: " + String(e.message).split("\n")[0]); }
  await d.ctx.close();
}

// T87c: recs backfill and excluded pieces, guest cards
{
  const own = ' data-recs-section="" data-recs-max="4"';
  const saveRec = (page, n) => page.evaluate((v) => window.dispatchEvent(new CustomEvent("pvb:saved", { detail: { variantId: String(v), count: 4 } })), 8800000000 + n);
  const a = await recsRow(own, [RP(1), RP(2), RP(4), RP(5), RP(8), RP(9), RP(10)]);
  try {
    ok((await a.page.locator(".wl-rc-i").count()) === 4, "recs backfill: starts with 4");
    await saveRec(a.page, 1);
    await a.page.waitForTimeout(700);
    ok((await a.page.locator(".wl-rc-i").count()) === 4, "recs backfill: a save is filled from the remaining pieces");
    const ids = await a.page.locator(".wl-rc-i").evaluateAll((n) => n.map((x) => x.getAttribute("data-pid")));
    ok(!ids.includes("8700000001") && ids.includes("8700000008"), "recs backfill: the new card is the next candidate: " + ids.join());
  } catch (e) { ok(false, "recs backfill: " + String(e.message).split("\n")[0]); }
  await a.ctx.close();
  const b = await recsRow(own, [RP(1), RP(2), RP(4)]);
  try {
    await saveRec(b.page, 1);
    await b.page.waitForTimeout(700);
    ok((await b.page.locator(".wl-rc").count()) === 1 && (await b.page.locator(".wl-rc-i").count()) === 2, "recs: row stays after a save with 2 left");
    await saveRec(b.page, 2);
    await saveRec(b.page, 4);
    await b.page.waitForTimeout(900);
    ok((await b.page.locator(".wl-rc").count()) === 0, "recs: row hides only when none are left");
    ok((await b.page.locator(".wl-rc-ar").count()) === 0, "recs: no arrows once gone");
  } catch (e) { ok(false, "recs after save: " + String(e.message).split("\n")[0]); }
  await b.ctx.close();
  const c = await recsRow(own, [RP(1), RP(2)]);
  ok(!(await c.page.locator(".wl-rc-ar").isVisible()), "recs: arrows hidden when nothing scrolls");
  await c.ctx.close();
  // Excluded handles never show, even before the excluded list is cached
  const g = await recsRow(own, [RP(1), RP(2), RP(7), RP(4)]);
  const gids = await g.page.locator(".wl-rc-i").evaluateAll((n) => n.map((x) => x.getAttribute("data-pid")));
  ok(!gids.includes("8700000007") && gids.length === 3, "recs: excluded piece never shown: " + gids.join());
  await g.ctx.close();
  GUEST = true;
  for (const [tag, viewport] of [["d", { width: 1440, height: 900 }], ["m", { width: 390, height: 844 }]]) {
    const guestItems = LISTS()[0].items.map((x) => ({ variantId: x.variantId, productId: x.productId, handle: x.handle }));
    const { ctx, page } = await open(browser, { viewport, url: "/apps/board/wishlist", init: `localStorage.setItem("pvb:board:v1", ${JSON.stringify(JSON.stringify({ items: guestItems }))})` });
    try {
      await page.waitForSelector(".wl-add", { timeout: 8000 });
      ok((await page.locator(".wl-foot").count()) === 0, tag + " guest card: no footer row");
      const rm = page.locator(".pvb-wl-img .wl-rmi").first();
      const ib = await page.locator(".pvb-wl-img").first().boundingBox();
      const bb = await rm.boundingBox();
      ok(bb.width === 36 && bb.height === 36 && ib.x + ib.width - (bb.x + bb.width) <= 10 && bb.y - ib.y <= 10, tag + " guest card: round trash at the image top-right");
      const hs = await page.locator(".pvb-wl-item").evaluateAll((n) => n.map((x) => Math.round(x.getBoundingClientRect().height)));
      ok(hs.every((h) => Math.abs(h - hs[0]) <= 2), tag + " guest cards keep one height: " + hs.join());
      await rm.hover();
      await page.waitForTimeout(250);
      const tip = await rm.evaluate((e) => { const c = getComputedStyle(e, "::after"); return [c.opacity, c.backgroundColor, c.borderTopLeftRadius, c.lineHeight, c.fontSize].join("|"); });
      const ref = await page.evaluate(() => { const d = document.createElement("span"); d.className = "wl-svt"; document.querySelector(".pvb-wl").appendChild(d); const c = getComputedStyle(d); const r = [c.backgroundColor, c.borderTopLeftRadius, c.lineHeight, c.fontSize].join("|"); d.remove(); return r; });
      ok(tip.startsWith("1|") && tip.slice(2) === ref, tag + " trash tooltip matches the app pill: " + tip + " vs " + ref);
      await page.screenshot({ path: join(SHOTS, `t87c-guest-cards-${tag}.png`) });
    } catch (e) { ok(false, tag + " guest cards: " + String(e.message).split("\n")[0]); }
    await ctx.close();
  }
  GUEST = false;
  for (const [tag, viewport] of [["d", { width: 1440, height: 900 }], ["m", { width: 390, height: 844 }]]) {
    const { ctx, page } = await open(browser, { viewport });
    await page.waitForSelector(".wl-add", { timeout: 8000 });
    await page.screenshot({ path: join(SHOTS, `t87c-member-list-${tag}.png`), fullPage: true });
    await ctx.close();
  }
}

// T87d: list pill, Public / Private switch
for (const [tag, viewport] of [["d", { width: 1440, height: 900 }], ["m", { width: 390, height: 844 }]]) {
  const { ctx, page, calls } = await open(browser, { viewport });
  try {
    await page.waitForSelector(".wl-add", { timeout: 8000 });
    const chip = page.locator(".wl-lchip").first();
    const cs = await chip.evaluate((e) => { const c = getComputedStyle(e); return [c.height, c.borderTopWidth, c.borderTopColor, c.backgroundColor, c.textTransform].join("|"); });
    ok(cs === "32px|1px|rgb(217, 207, 196)|rgb(255, 255, 255)|uppercase", tag + " list pill: 32px outline, white, uppercase: " + cs);
    const rm = await page.locator(".wl-foot .wl-rm").first().boundingBox();
    const cb = await chip.boundingBox();
    ok(rm.width === 32 && rm.height === 32 && Math.abs(rm.y + 16 - (cb.y + 16)) <= 1, tag + " trash 32px round, centered on the pill row");
    const sw = page.locator(".wl-vis");
    ok((await sw.getAttribute("aria-checked")) === "false" && /private/i.test(await sw.innerText()), tag + " private list shows the Private switch");
    ok((await page.locator(".wl-chip, [data-priv]").count()) === 0, tag + " no grey Public chip or Make private button");
    await sw.click();
    await page.waitForFunction(() => document.querySelector(".wl-vis").getAttribute("aria-checked") === "true");
    ok(calls.some((c) => c.body && c.body.visibility === "public"), tag + " tapping the switch sends visibility public");
    ok(/public/i.test(await page.locator(".wl-vis").innerText()) && (await page.locator(".wl-vis").evaluate((e) => getComputedStyle(e).color)) === "rgb(72, 91, 89)", tag + " Public switch in Forest");
    await page.waitForSelector(".pvb-ts.is-on, .wl-note", { timeout: 3000 }).catch(() => {});
    await page.screenshot({ path: join(SHOTS, `t87d-vis-${tag}.png`) });
    await page.locator(".wl-vis").click();
    await page.waitForFunction(() => document.querySelector(".wl-vis").getAttribute("aria-checked") === "false");
    ok(calls.some((c) => c.body && c.body.visibility === "private"), tag + " second tap sends visibility private");
  } catch (e) { ok(false, tag + " visibility switch: " + String(e.message).split("\n")[0]); await page.screenshot({ path: join(SHOTS, `t87d-error-${tag}.png`) }).catch(() => {}); }
  await ctx.close();
}

// Share List (view-only link) modal: link icon, one modal, copy on open, inline reset
for (const [tag, viewport] of [["d", { width: 1440, height: 900 }], ["m", { width: 390, height: 844 }]]) {
  const { ctx, page, calls } = await open(browser, { viewport });
  try {
    await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: "https://fx.test" });
    await page.waitForSelector(".wl-add", { timeout: 8000 });
    const btn = page.locator('[data-share="list"]').first();
    ok((await btn.locator("svg path").getAttribute("d")).startsWith("M10 14a4 4"), tag + " header Share List uses the link icon");
    ok((await page.locator("body").innerText()).indexOf("NEW LINK") < 0 && (await page.locator('[data-share="rotate"]').count()) === 0, tag + " no NEW LINK pill");
    await btn.click();
    await page.waitForSelector(".pvb-sl", { timeout: 4000 });
    const txt = await page.locator("body").innerText();
    ok(!/Making this list public/.test(txt), tag + " no 'Making this list public' text");
    ok((await page.locator(".pvb-share-overlay").count()) === 1 && /Share this list/.test(txt) && /View-only link/i.test(txt), tag + " one Share List modal");
    ok((await page.locator(".pvb-share-panel .pvb-sh-tile").count()) >= 3, tag + " tiles in the modal");
    await page.waitForSelector(".pvb-ts.is-on", { timeout: 3000 }).catch(() => {});
    ok(/Link copied to your clipboard/.test(await page.locator(".pvb-ts").innerText().catch(() => "")), tag + " toast after copy on open");
    ok((await page.evaluate(() => navigator.clipboard.readText())).includes("/apps/board/list/tok1"), tag + " link copied on open");
    ok((await page.locator(".pvb-chip-pub, [data-priv]").count()) === 0 && (await page.locator(".pvb-sl-foot [data-reset]").count()) === 1, tag + " modal: no Public chip or Make private, Reset link in the footer");
    await page.screenshot({ path: join(SHOTS, `t87b-modal-${tag}.png`) });
    await page.locator("[data-reset]").click();
    ok(await page.locator("[data-ask]").isVisible() && /Reset the link\? The old one stops working/.test(await page.locator("[data-ask]").innerText()), tag + " Reset link asks inline");
    await page.screenshot({ path: join(SHOTS, `t87b-reset-${tag}.png`) });
    await page.locator("[data-sl-go]").click();
    await page.waitForFunction(() => /tok\d/.test(document.querySelector("[data-url]").textContent) && !/tok1$/.test(document.querySelector("[data-url]").textContent), null, { timeout: 4000 });
    ok(calls.some((c) => c.body && c.body.rotate === true), tag + " reset sends rotate");
    await page.locator('.pvb-share-footer [data-x]').click();
    await page.waitForTimeout(400);
    ok((await page.locator(".pvb-share-overlay").count()) === 0, tag + " Done closes the modal");
    await page.screenshot({ path: join(SHOTS, `t87b-header-${tag}.png`) });
  } catch (e) {
    ok(false, tag + " share list: " + String(e.message).split("\n")[0]);
    await page.screenshot({ path: join(SHOTS, `t87b-error-${tag}.png`) }).catch(() => {});
  }
  await ctx.close();
}

await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
