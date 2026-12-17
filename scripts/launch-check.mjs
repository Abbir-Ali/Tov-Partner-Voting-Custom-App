#!/usr/bin/env node
/* eslint-env node */
/**
 * Second Opinion launch checks in a real browser (Playwright, page fixture, no store needed):
 * header heart, floating pill fallback, New badge, intro once, How It Works,
 * save prompt once, events once. Screenshots go to .kiro/handoff/screens/t82-*.png.
 *
 * Usage: node scripts/launch-check.mjs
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
function ok(cond, name) {
  if (cond) pass++;
  else { fail++; console.log("FAIL:", name); }
}

function fixture({ mount = true, cfg = {}, floating = "auto", page = false } = {}) {
  const data = { loggedIn: false, maxItems: 200, maxLists: 10, newUntil: "2099-01-01", moment: true, flags: null, ...cfg };
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="https://fx.test/a/pvb-board.css"><style>.header__icon span{display:flex;align-self:stretch;height:100%;flex:1}.cart-count-bubble{position:absolute;top:3px;left:24px;min-width:18px;height:18px;border-radius:9px;background:#fff;color:#000;font-size:11px;font-weight:400;display:flex;align-items:center;justify-content:center}</style></head>
<body style="margin:0;font-family:Montserrat,Arial,sans-serif">
<header style="background:#000;color:#fff;display:flex;justify-content:flex-end;align-items:center;height:64px;padding:0 16px">
  ${mount ? '<div class="pvb-header-heart" data-pvb-header-heart></div>' : ""}
  <a id="cart-icon-bubble" class="header__icon" href="/cart" style="position:relative;color:#fff;display:flex;width:44px;height:44px;align-items:center;justify-content:center"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor"><path d="M3 4h18l-2 12H5z"/></svg><div class="cart-count-bubble"><span>3</span></div></a>
</header>
<main style="padding:24px">
  ${page ? '<div class="pvb-wl"><button data-share="opinion" data-pvb-so>Get a Second Opinion</button> <button data-pvb-how>How It Works</button></div>' : ""}
  <button id="ask" data-pvb-so style="text-decoration:underline">Ask Someone</button>
  <button id="how" data-pvb-how aria-label="How It Works">?</button>
</main>
<div class="pvb-drawer" data-pvb-drawer data-floating="${floating}"><button type="button" class="pvb-pill"><span class="pvb-pill-label">Your Wishlist</span><span class="pvb-pill-badge">0</span></button></div>
<script type="application/json" id="pvb-wishlist-data">${JSON.stringify(data)}</script>
<script type="application/json" id="pvb-wishlist-items">[]</script>
<div id="pvb-assets" hidden data-button="https://fx.test/a/pvb-button.js" data-hearts="https://fx.test/a/pvb-hearts.js" data-launch-ui="https://fx.test/a/pvb-launch-ui.js" data-share="https://fx.test/a/none.js" data-toast="https://fx.test/a/pvb-toast.js"></div>
<script>
  window.__events = []; window.__req = [];
  window.Shopify = { routes: { root: "/" }, analytics: { publish: function (n) { window.__events.push(n); } } };
  window.__pvbShare = true;
  window.addEventListener("pvb:share-request", function (e) { window.__req.push(e.detail || {}); });
  window.addEventListener("pvb:open-drawer", function () { window.__opened = (window.__opened || 0) + 1; });
</script>
<script src="https://fx.test/a/pvb-core.js"></script>
<script src="https://fx.test/a/pvb-launch.js"></script>
</body></html>`;
}

async function open(browser, size, html, ctxOpts = {}) {
  const ctx = await browser.newContext({ viewport: size, ...ctxOpts });
  const page = await ctx.newPage();
  await page.route("https://fx.test/**", (route) => {
    const u = new URL(route.request().url());
    if (u.pathname === "/page") return route.fulfill({ contentType: "text/html", body: html });
    const f = u.pathname.replace("/a/", "");
    try {
      const body = readFileSync(join(assets, f));
      return route.fulfill({ contentType: f.endsWith(".css") ? "text/css" : "application/javascript", body });
    } catch {
      return route.fulfill({ status: 404, body: "" });
    }
  });
  await page.goto("https://fx.test/page");
  await page.evaluate(() => { window.__pvb.loadAsset; });
  await page.waitForFunction(() => window.__pvb);
  return { ctx, page };
}

const save = (page, n) => page.evaluate((n) => { window.__pvb.addItem({ variantId: String(1000 + n), productId: String(n), handle: "p" + n }); }, n);
const evCount = (page, name) => page.evaluate((n) => window.__events.filter((e) => e === "pvb_second_opinion_" + n).length, name);

const browser = await chromium.launch();
const sizes = { d: { width: 1440, height: 900 }, m: { width: 390, height: 844 } };

for (const [k, size] of Object.entries(sizes)) {
  // Header heart
  {
    const { ctx, page } = await open(browser, size, fixture());
    await page.waitForSelector(".pvb-hh");
    const info = await page.evaluate(() => {
      const h = document.querySelector(".pvb-hh svg"), c = document.querySelector("#cart-icon-bubble svg");
      const hb = document.querySelector(".pvb-hh"), cb = document.querySelector("#cart-icon-bubble");
      return { hw: getComputedStyle(h).width, cw: getComputedStyle(c).width, hc: getComputedStyle(hb).color, cc: getComputedStyle(cb).color,
        pill: getComputedStyle(document.querySelector(".pvb-pill")).display, label: hb.getAttribute("aria-label") };
    });
    ok(info.hw === info.cw, k + " heart icon size matches cart icon");
    ok(info.hc === info.cc, k + " heart colour matches cart icon");
    ok(info.pill === "none", k + " floating pill hidden when header heart exists (auto)");
    await save(page, 1); await save(page, 2);
    const geo = await page.evaluate(() => {
      const rel = (e, p) => { const a = e.getBoundingClientRect(), b = p.getBoundingClientRect(); return [a.top - b.top, a.left - b.left, a.width, a.height].map((x) => Math.round(x)); };
      const hn = document.querySelector(".pvb-hh-n");
      return { h: rel(hn, document.querySelector(".pvb-hh")), c: rel(document.querySelector(".cart-count-bubble"), document.querySelector("#cart-icon-bubble")), hf: getComputedStyle(hn).fontSize, cf: getComputedStyle(document.querySelector(".cart-count-bubble")).fontSize, bg: getComputedStyle(hn).backgroundColor };
    });
    ok(JSON.stringify(geo.h) === JSON.stringify(geo.c) && geo.hf === geo.cf, k + " count bubble: same corner, size and font as the cart bubble " + JSON.stringify(geo));
    ok(geo.bg === "rgb(165, 80, 90)", k + " count bubble keeps our colour");
    await page.screenshot({ path: join(SHOTS, "t82e-bubbles-" + k + ".png"), clip: { x: 0, y: 0, width: size.width, height: 70 } });
    ok((await page.evaluate(() => getComputedStyle(document.querySelector(".pvb-hh-n")).fontWeight === getComputedStyle(document.querySelector(".cart-count-bubble")).fontWeight)), k + " count bubble font weight matches the cart bubble");
    for (const label of ["9", "16", "128", "99+"]) {
      await page.evaluate((t) => { document.querySelector(".pvb-hh-n").textContent = t; window.dispatchEvent(new Event("resize")); }, label);
      const g = await page.evaluate(() => { const n = document.querySelector(".pvb-hh-n").getBoundingClientRect(), h = document.querySelector(".pvb-hh").getBoundingClientRect(), c = document.querySelector("#cart-icon-bubble svg").getBoundingClientRect(); return { inside: n.right <= h.right + 0.5 && n.left >= h.left - 0.5, clearOfCart: n.right <= c.left + 0.5, pill: n.width >= n.height - 0.5, clipped: document.querySelector(".pvb-hh-n").scrollWidth > document.querySelector(".pvb-hh-n").clientWidth + 1 }; });
      ok(g.inside && g.clearOfCart && g.pill && !g.clipped, k + " count '" + label + "' fits the heart box, clears the cart icon, no clipping " + JSON.stringify(g));
      await page.screenshot({ path: join(SHOTS, "t83b-bubble-" + label.replace("+", "plus") + "-" + k + ".png"), clip: { x: size.width - 170, y: 0, width: 170, height: 64 } });
    }
    await page.evaluate(() => { document.querySelector(".pvb-hh-n").textContent = "2"; window.dispatchEvent(new Event("resize")); });
    await page.evaluate(() => document.querySelector(".cart-count-bubble").remove());
    await page.evaluate(() => window.dispatchEvent(new Event("resize")));
    const fb = await page.evaluate(() => { const r = document.querySelector(".pvb-hh-n").getBoundingClientRect(), p = document.querySelector(".pvb-hh").getBoundingClientRect(); return { top: Math.round(r.top - p.top), right: Math.round(p.right - r.right) }; });
    ok(fb.top <= 6 && fb.right <= 4, k + " no cart bubble: top-right fallback " + JSON.stringify(fb));
    // Cart bubble appears later (theme re-render): refit without any event of ours
    await page.evaluate(() => { const b = document.createElement("div"); b.className = "cart-count-bubble"; b.innerHTML = "<span>1</span>"; document.querySelector("#cart-icon-bubble").appendChild(b); });
    await page.waitForTimeout(300);
    ok(await page.evaluate(() => document.querySelector(".pvb-hh-n").style.getPropertyValue("left") !== ""), k + " cart bubble added later: heart bubble refits on its own");
    await page.evaluate(() => document.querySelector(".cart-count-bubble").remove());
    await page.waitForTimeout(300);
    ok(await page.evaluate(() => document.querySelector(".pvb-hh-n").style.getPropertyValue("left") === ""), k + " cart bubble removed: inline geometry cleared");
    const n = await page.textContent(".pvb-hh-n");
    ok(n === "2", k + " heart badge shows count");
    ok((await page.getAttribute(".pvb-hh", "aria-label")).includes("2 pieces"), k + " heart aria-label has count");
    await page.click(".pvb-hh");
    ok(await page.evaluate(() => window.__opened === 1), k + " heart click opens drawer");
    const bx = await page.evaluate(() => {
      const n = document.querySelector(".pvb-hh-n").getBoundingClientRect(), h = document.querySelector(".pvb-hh").getBoundingClientRect();
      const sv = document.querySelector(".pvb-hh svg").getBoundingClientRect();
      return { raw: [n.left-h.left, n.top-h.top, sv.left-h.left, sv.top-h.top, sv.width], w: n.width, h: n.height, inside: n.left >= h.left && n.right <= h.right && n.top >= h.top && n.bottom <= h.bottom, clearOfHeart: (Math.max(0, Math.min(n.right, sv.right) - Math.max(n.left, sv.left)) * Math.max(0, Math.min(n.bottom, sv.bottom) - Math.max(n.top, sv.top))) / (sv.width * sv.height) < 0.2 && n.left + n.width / 2 > sv.left + sv.width / 2 && n.top + n.height / 2 < sv.top + sv.height / 2 };
    });
    ok(bx.h <= 18 && bx.w <= 26 && bx.inside, k + " badge is a small bubble inside the icon box (" + bx.w + "x" + bx.h + ")");
    if (!bx.clearOfHeart) console.log(JSON.stringify(bx.raw)); ok(bx.clearOfHeart, k + " badge sits top-right (fallback) and covers under 20% of the heart");
    await page.evaluate(() => { for (let i = 3; i <= 100; i++) window.__pvb.addItem({ variantId: String(1000 + i), productId: String(i), handle: "p" + i }); });
    ok((await page.textContent(".pvb-hh-n")) === "99+", k + " badge caps at 99+");
    await page.locator("header").screenshot({ path: join(SHOTS, `t82b-header-badge-${k === "d" ? 1440 : 390}.png`) });
    await ctx.close();
  }
  // Floating pill fallback and merchant switch
  {
    const a = await open(browser, size, fixture({ mount: false }));
    ok(await a.page.evaluate(() => getComputedStyle(document.querySelector(".pvb-pill")).display !== "none"), k + " pill shows without header mount (auto)");
    await a.ctx.close();
    const b = await open(browser, size, fixture({ mount: true, floating: "on" }));
    ok(await b.page.evaluate(() => getComputedStyle(document.querySelector(".pvb-pill")).display !== "none"), k + " pill shows when set to Always show");
    await b.ctx.close();
    const c = await open(browser, size, fixture({ mount: false, floating: "off" }));
    ok(await c.page.evaluate(() => getComputedStyle(document.querySelector(".pvb-pill")).display === "none"), k + " pill hidden when set to Never show");
    await c.ctx.close();
  }
  // New badge
  {
    const { ctx, page } = await open(browser, size, fixture());
    ok((await page.locator("#ask .pvb-new").count()) === 1, k + " New badge on Second Opinion button");
    await page.evaluate(() => { const b = document.createElement("button"); b.id = "late"; b.setAttribute("data-pvb-so", ""); b.textContent = "Share"; document.body.appendChild(b); });
    await page.waitForSelector("#late .pvb-new");
    await page.click("#ask");
    ok((await evCount(page, "new_badge_click")) === 1, k + " new_badge_click fires once");
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("pvb:share-request", { detail: {} })));
    await page.waitForFunction(() => !document.querySelector(".pvb-new"));
    ok(true, k + " New badge gone after share flow opened");
    await page.reload();
    await page.waitForFunction(() => window.__pvb);
    ok((await page.locator(".pvb-new").count()) === 0, k + " New badge stays gone on this device");
    await ctx.close();
    const old = await open(browser, size, fixture({ cfg: { newUntil: "2020-01-01" } }));
    ok((await old.page.locator(".pvb-new").count()) === 0, k + " New badge hidden after the date");
    await old.ctx.close();
    const empty = await open(browser, size, fixture({ cfg: { newUntil: "" } }));
    ok((await empty.page.locator(".pvb-new").count()) === 0, k + " New badge hidden when date empty");
    await empty.ctx.close();
    const cust = await open(browser, size, fixture({ cfg: { flags: { seen: 1 } } }));
    ok((await cust.page.locator(".pvb-new").count()) === 0, k + " New badge hidden for customer flag seen");
    await cust.ctx.close();
  }
  // Intro: needs 2+ pieces, shows once, Not Now / Try It / Esc
  {
    const { ctx, page } = await open(browser, size, fixture());
    await save(page, 1);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("pvb:drawer-open")));
    await page.waitForTimeout(800);
    ok((await page.locator(".pvb-so-overlay").count()) === 0, k + " no intro with 1 piece");
    await save(page, 2);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("pvb:drawer-open")));
    await page.waitForSelector(".pvb-so-overlay[data-open='true']");
    ok((await page.textContent(".pvb-so-t")).includes("New: Get a Second Opinion"), k + " intro title");
    ok((await page.locator(".pvb-so-step").count()) === 3, k + " intro has 3 steps");
    ok(await page.evaluate(() => document.querySelector(".pvb-so-box").getAttribute("aria-modal") === "true"), k + " intro is a modal dialog");
    await page.screenshot({ path: join(SHOTS, `t82-intro-${k === "d" ? 1440 : 390}.png`) });
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("pvb:drawer-open")));
    await page.waitForTimeout(700);
    ok((await page.locator(".pvb-so-overlay").count()) === 1, k + " intro not stacked");
    await page.click("text=Not Now");
    await page.waitForSelector(".pvb-so-overlay", { state: "detached" });
    ok((await evCount(page, "intro_shown")) === 1 && (await evCount(page, "intro_dismiss")) === 1, k + " intro shown and dismiss events once");
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("pvb:drawer-open")));
    await page.waitForTimeout(800);
    ok((await page.locator(".pvb-so-overlay").count()) === 0, k + " intro never again after Not Now");
    await page.reload();
    await page.waitForFunction(() => window.__pvb);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("pvb:drawer-open")));
    await page.waitForTimeout(800);
    ok((await page.locator(".pvb-so-overlay").count()) === 0, k + " intro never again after reload");
    await ctx.close();
  }
  {
    // Try It starts the share flow; Esc counts as Not Now; customer flag blocks it
    const { ctx, page } = await open(browser, size, fixture({ page: true }));
    await save(page, 1); await save(page, 2);
    await page.waitForSelector(".pvb-so-overlay[data-open='true']", { timeout: 4000 });
    ok(true, k + " intro shows on the wishlist page");
    await page.evaluate(() => { document.querySelector('.pvb-wl [data-share="opinion"]').addEventListener("click", () => { window.__tried = 1; }); });
    await page.click("text=Try It");
    await page.waitForSelector(".pvb-so-overlay", { state: "detached" });
    ok(await page.evaluate(() => window.__tried === 1), k + " Try It opens the share flow");
    ok((await evCount(page, "intro_try")) === 1 && (await evCount(page, "intro_dismiss")) === 0, k + " intro_try fires once");
    await page.reload();
    await page.waitForFunction(() => window.__pvb);
    await page.waitForTimeout(1200);
    ok((await page.locator(".pvb-so-overlay").count()) === 0, k + " intro never again after Try It");
    await ctx.close();
    const e = await open(browser, size, fixture());
    await save(e.page, 1); await save(e.page, 2);
    await e.page.evaluate(() => window.dispatchEvent(new CustomEvent("pvb:drawer-open")));
    await e.page.waitForSelector(".pvb-so-overlay[data-open='true']");
    await e.page.keyboard.press("Escape");
    await e.page.waitForSelector(".pvb-so-overlay", { state: "detached" });
    ok((await evCount(e.page, "intro_dismiss")) === 1, k + " Esc closes intro as Not Now");
    await e.ctx.close();
    const f = await open(browser, size, fixture({ cfg: { flags: { intro: 1 } } }));
    await save(f.page, 1); await save(f.page, 2);
    await f.page.evaluate(() => window.dispatchEvent(new CustomEvent("pvb:drawer-open")));
    await f.page.waitForTimeout(800);
    ok((await f.page.locator(".pvb-so-overlay").count()) === 0, k + " no intro when the customer flag is set");
    await f.ctx.close();
  }
  // How It Works
  {
    const { ctx, page } = await open(browser, size, fixture());
    await page.focus("#how");
    await page.click("#how");
    await page.waitForSelector(".pvb-so-overlay[data-open='true']");
    ok((await page.textContent(".pvb-so-t")) === "How It Works", k + " How It Works title");
    ok((await page.textContent(".pvb-so-ex")).includes("Your partner") && (await page.textContent(".pvb-so-ex")).includes("3 of 5") && (await page.locator(".pvb-so-tl").count()) === 5, k + " How It Works example");
    ok((await evCount(page, "howitworks_open")) === 1, k + " howitworks_open fires once");
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(SHOTS, `t82-how-it-works-${k === "d" ? 1440 : 390}.png`) });
    await page.keyboard.press("Escape");
    await page.waitForSelector(".pvb-so-overlay", { state: "detached" });
    ok(await page.evaluate(() => document.activeElement && document.activeElement.id === "how"), k + " focus returns after close");
    await page.click("#how");
    await page.waitForSelector(".pvb-so-overlay[data-open='true']");
    await page.click("text=Get a Second Opinion");
    await page.waitForSelector(".pvb-so-overlay", { state: "detached" });
    await ctx.close();
  }
  // T87c: one notice at a time, guest copy, auto-dismiss 4 s (6 s with a link)
  if (k === "d") {
    const { ctx, page } = await open(browser, size, fixture());
    await save(page, 1);
    await page.evaluate(() => window.__pvb.toast("Saved to your wishlist", "default", { variant: "view" }));
    await page.waitForSelector(".pvb-ts.is-on");
    const tt = (await page.textContent(".pvb-ts")).replace(/\s+/g, " ");
    ok(/Saved to your wishlist . View/.test(tt) && !/Log In|1 list/.test(tt), k + " guest toast copy: " + tt);
    await save(page, 2);
    await page.waitForTimeout(2200);
    ok((await page.locator(".pvb-ts.is-on").count()) === 1 && (await page.locator(".pvb-so-mo").count()) === 0, k + " prompt waits while the save toast is up");
    await page.waitForFunction(() => !document.querySelector(".pvb-ts.is-on"), null, { timeout: 7000 });
    await page.waitForSelector(".pvb-so-mo.is-on", { timeout: 4000 });
    ok(true, k + " prompt shows after the toast closed");
    await page.evaluate(() => window.__pvb.toast("Plain notice"));
    await page.waitForTimeout(4600);
    ok((await page.locator(".pvb-ts.is-on").count()) === 0, k + " plain toast gone after 4 s");
    await page.evaluate(() => window.__pvb.toast("With link", "default"));
    await page.waitForTimeout(4600);
    ok((await page.locator(".pvb-ts.is-on").count()) === 1, k + " toast with a link still up at 4.6 s");
    await page.waitForTimeout(1800);
    ok((await page.locator(".pvb-ts.is-on").count()) === 0, k + " toast with a link gone after 6 s");
    await ctx.close();
  }
  // Save prompt: 2nd save only, once; off by setting; off after sharing
  {
    const { ctx, page } = await open(browser, size, fixture());
    await save(page, 1);
    await page.waitForTimeout(1900);
    ok((await page.locator(".pvb-so-mo").count()) === 0, k + " no prompt after the 1st save");
    await save(page, 2);
    await page.waitForSelector(".pvb-so-mo.is-on", { timeout: 4000 });
    ok((await page.textContent(".pvb-so-mo")).includes("Deciding with someone?"), k + " prompt text");
    ok((await evCount(page, "moment_prompt_shown")) === 1, k + " moment_prompt_shown once");
    if (k === "m") await page.screenshot({ path: join(SHOTS, "t82-moment-prompt-390.png") });
    await page.click(".pvb-so-mo button:not(.pvb-so-mo-x)");
    ok((await evCount(page, "moment_prompt_click")) === 1, k + " moment_prompt_click once");
    ok(await page.evaluate(() => window.__req.length === 1), k + " prompt button opens the share flow");
    await save(page, 3);
    await page.waitForTimeout(1900);
    ok((await page.locator(".pvb-so-mo").count()) === 0, k + " prompt not repeated on the 3rd save");
    await ctx.close();
    const off = await open(browser, size, fixture({ cfg: { moment: false } }));
    await save(off.page, 1); await save(off.page, 2);
    await off.page.waitForTimeout(1900);
    ok((await off.page.locator(".pvb-so-mo").count()) === 0, k + " prompt off by admin toggle");
    await off.ctx.close();
    const sh = await open(browser, size, fixture());
    await sh.page.evaluate(() => window.dispatchEvent(new CustomEvent("pvb:share-request", { detail: {} })));
    await save(sh.page, 1); await save(sh.page, 2);
    await sh.page.waitForTimeout(1900);
    ok((await sh.page.locator(".pvb-so-mo").count()) === 0, k + " no prompt once the shopper has shared");
    await sh.ctx.close();
  }
}

// TOV header-v2: three headers (main hidden, condensed visible, mobile hidden), one count
{
  const multi = fixture({ mount: false }).replace("<main", `<div id="h2-main" style="display:none"><div class="header-v2__icons"><div data-pvb-header-heart></div><a href="/cart"><svg viewBox="0 0 24 24" width="24" height="24"><path d="M3 4h18"/></svg></a></div></div>
<div class="header-v2-condensed" style="background:#000;color:#fff;display:flex;justify-content:flex-end;padding:8px"><div data-pvb-header-heart></div><a href="/cart" style="color:#fff;display:flex;width:44px;height:44px;align-items:center;justify-content:center"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor"><path d="M3 4h18l-2 12H5z"/></svg></a></div>
<div id="h2-mobile" style="display:none"><div data-pvb-header-heart></div></div><main`);
  const { ctx, page } = await open(browser, sizes.d, multi);
  await save(page, 1); await save(page, 2); await save(page, 3);
  ok((await page.locator(".pvb-hh").count()) === 3, "heart rendered in every header mount");
  ok((await page.locator(".pvb-hh-n").evaluateAll((n) => n.map((x) => x.textContent).join(","))) === "3,3,3", "counts in sync across headers");
  const vis = await page.evaluate(() => { const b = document.querySelector(".header-v2-condensed .pvb-hh"); return { w: getComputedStyle(b.firstChild).width, c: getComputedStyle(b).color }; });
  ok(vis.w === "26px" && vis.c === "rgb(255, 255, 255)", "visible header heart copies its own cart icon (" + vis.w + ")");
  await page.click(".header-v2-condensed .pvb-hh");
  ok(await page.evaluate(() => window.__opened === 1), "condensed header heart opens the drawer");
  await ctx.close();
}

// TOV PDP: no app block, product data from the embed, theme mount beside the buy button
for (const [k, size] of Object.entries(sizes)) {
  const pdp = fixture({ mount: false }).replace("<main", `<main data-pdp`).replace("</main>", `
  <div class="swym-pdp-btn"><product-form class="product-form"><form action="/cart/add"><input type="hidden" name="id" value="777"><button type="submit" name="add" style="height:54px;width:100%;border-radius:40px">Preorder</button></form></product-form>
  <div class="pvb-pdp-heart" data-pvb-heart></div>
  <div class="swym-wishlist-button-bar"><button>old heart</button></div></div>
  <div class="pvb-save-button" data-pvb-save-button data-product-id="55" data-product-handle="sofa" data-product-title="Sofa"></div></main>`)
    .replace("</body>", `<script src="https://fx.test/a/pvb-button.js"></script></body>`);
  const { ctx, page } = await open(browser, size, pdp);
  await page.waitForSelector(".pvb-pdp-btn");
  const r = await page.evaluate(() => {
    const b = document.querySelector(".pvb-pdp-btn").getBoundingClientRect(), a = document.querySelector("button[name=add]").getBoundingClientRect();
    return { hh: b.height, ah: a.height, same: Math.abs(b.top - a.top) < 2, row: document.querySelector(".swym-pdp-btn").classList.contains("pvb-pdp-row"), swym: getComputedStyle(document.querySelector(".swym-wishlist-button-bar")).display, mount: getComputedStyle(document.querySelector("[data-pvb-heart]")).display };
  });
  ok(r.hh === 54 && r.ah === 54, k + " PDP heart is as tall as the buy button");
  ok(r.row && r.same, k + " PDP heart sits beside the buy button");
  ok(r.swym === "none", k + " Swym placeholder hidden when ours mounts");
  ok(r.mount === "flex", k + " mount is visible");
  if (k === "d") await page.screenshot({ path: join(SHOTS, "t82c-pdp-heart-1440.png") });
  await ctx.close();
}

// Quick View on a collection page: the section is injected later, no app block on the page
const MODAL = (vid, pid, handle, title) => `<quick-add-modal id="qv"><div class="qv-body"><h1>${title}</h1><a href="/products/${handle}">details</a>
  <div class="swym-pdp-btn pvb-pdp-row"><product-form><form action="/cart/add"><input type="hidden" name="id" value="${vid}"><input type="hidden" name="product-id" value="${pid}"><button type="submit" name="add" style="height:54px;width:100%;border-radius:40px">Preorder</button></form></product-form>
  <div class="pvb-pdp-heart" data-pvb-heart style="display:none"></div><div class="swym-wishlist-button-bar"><button>old</button></div></div></div></quick-add-modal>`;
for (const [k, size] of Object.entries(sizes)) {
  const { ctx, page } = await open(browser, size, fixture());
  const hearts = () => page.locator("#qv .pvb-pdp-btn").count();
  const pressed = () => page.getAttribute("#qv .pvb-pdp-btn", "aria-pressed");
  const count = () => page.evaluate(() => window.__pvb.getCount());
  const hdr = () => page.textContent(".pvb-hh-n");
  const inject = (vid, pid, h, t) => page.evaluate(([html]) => { document.getElementById("qv")?.remove(); document.body.insertAdjacentHTML("beforeend", html); }, [MODAL(vid, pid, h, t)]);

  await inject("9001", "91", "mags-table", "Mags Table");
  await page.waitForSelector("#qv .pvb-pdp-btn", { timeout: 4000 });
  const r = await page.evaluate(() => { const b = document.querySelector("#qv .pvb-pdp-btn").getBoundingClientRect(), a = document.querySelector("#qv button[name=add]").getBoundingClientRect(); return { h: b.height, ah: a.height, top: Math.abs(b.top - a.top) < 2, swym: getComputedStyle(document.querySelector("#qv .swym-wishlist-button-bar")).display, m: getComputedStyle(document.querySelector("#qv [data-pvb-heart]")).display }; });
  ok(r.h === 54 && r.ah === 54 && r.top, k + " quick view heart beside the button, 54px");
  ok(r.swym === "none" && r.m === "flex", k + " quick view: Swym placeholder hidden, mount visible");
  ok((await pressed()) === "false", k + " quick view heart starts empty");
  await page.click("#qv .pvb-pdp-btn");
  await page.waitForFunction(() => window.__pvb.getCount() === 1);
  ok((await pressed()) === "true" && (await hdr()) === "1", k + " save in quick view: heart filled, header count 1");
  ok(await page.evaluate(() => window.__pvb.getItems()[0].productId === "91" && window.__pvb.getItems()[0].handle === "mags-table"), k + " saved the modal's own product");
  // Close and open again (new nodes): filled, one heart
  await inject("9001", "91", "mags-table", "Mags Table");
  await page.waitForSelector("#qv .pvb-pdp-btn");
  ok((await hearts()) === 1 && (await pressed()) === "true", k + " reopen: one heart, filled");
  // Variant switch inside the modal
  await page.evaluate(() => { const i = document.querySelector("#qv [name=id]"); i.value = "9002"; i.form.dispatchEvent(new Event("change", { bubbles: true })); });
  await page.waitForFunction(() => document.querySelector("#qv .pvb-pdp-btn").getAttribute("aria-pressed") === "false");
  ok(true, k + " other variant shows empty");
  await page.evaluate(() => { const i = document.querySelector("#qv [name=id]"); i.value = "9001"; i.form.dispatchEvent(new Event("change", { bubbles: true })); });
  await page.waitForFunction(() => document.querySelector("#qv .pvb-pdp-btn").getAttribute("aria-pressed") === "true");
  ok(true, k + " back to the saved variant shows filled");
  // Saved elsewhere (card/drawer) updates the open modal
  await page.evaluate(() => window.__pvb.removeItem("9001", "91"));
  await page.waitForFunction(() => document.querySelector("#qv .pvb-pdp-btn").getAttribute("aria-pressed") === "false");
  ok((await count()) === 0 && (await page.locator(".pvb-hh-n").first().isHidden()), k + " removed elsewhere: heart empty, header count gone");
  // A different product in a second modal open
  await inject("9100", "92", "other-sofa", "Other Sofa");
  await page.waitForSelector("#qv .pvb-pdp-btn");
  await page.click("#qv .pvb-pdp-btn");
  await page.waitForFunction(() => window.__pvb.getCount() === 1);
  ok(await page.evaluate(() => window.__pvb.getItems()[0].productId === "92"), k + " modal shows another product: that product is saved");
  await page.click("#qv .pvb-pdp-btn");
  await page.waitForFunction(() => window.__pvb.getCount() === 0);
  ok((await pressed()) === "false", k + " remove in the modal: all back");
  if (k === "d") await page.screenshot({ path: join(SHOTS, "t82d-quick-view-heart-1440.png") });
  await ctx.close();
}

// Sticky Add to Cart bar on a product page: second heart in sync with the main one
{
  const pdp = fixture().replace("<main", `<main data-pdp`).replace("</main>", `
  <div class="swym-pdp-btn"><product-form><form action="/cart/add"><input type="hidden" name="id" value="777"><input type="hidden" name="product-id" value="55"><button type="submit" name="add" style="height:54px;width:100%">Preorder</button></form></product-form>
  <div class="pvb-pdp-heart" data-pvb-heart id="main-h"></div></div>
  <div class="desktop-sticky-atc" style="position:fixed;bottom:0;left:0;right:0;background:#fff;padding:8px;display:flex;gap:8px"><button type="button" name="add" style="height:54px;flex:1">Preorder</button><div class="pvb-pdp-heart" data-pvb-heart id="sticky-h"></div></div>
  <div class="pvb-save-button" data-pvb-save-button data-product-id="55" data-product-handle="sofa" data-product-title="Sofa"></div></main>`)
    .replace("</body>", `<script src="https://fx.test/a/pvb-button.js"></script></body>`);
  const { ctx, page } = await open(browser, sizes.d, pdp);
  await page.waitForSelector("#sticky-h .pvb-pdp-btn");
  ok((await page.locator("#main-h .pvb-pdp-btn").count()) === 1 && (await page.locator("#sticky-h .pvb-pdp-btn").count()) === 1, "one heart in the PDP mount and one in the sticky bar");
  await page.click("#sticky-h .pvb-pdp-btn");
  await page.waitForFunction(() => window.__pvb.getCount() === 1);
  ok((await page.getAttribute("#main-h .pvb-pdp-btn", "aria-pressed")) === "true" && (await page.getAttribute("#sticky-h .pvb-pdp-btn", "aria-pressed")) === "true", "sticky save fills the main heart too");
  ok(await page.evaluate(() => window.__pvb.getItems()[0].productId === "55" && window.__pvb.getItems()[0].variantId === "777"), "sticky heart saves the page product and its variant");
  await page.click("#main-h .pvb-pdp-btn");
  await page.waitForFunction(() => window.__pvb.getCount() === 0);
  ok((await page.getAttribute("#sticky-h .pvb-pdp-btn", "aria-pressed")) === "false" && (await page.locator(".pvb-hh-n").first().isHidden()), "main remove empties the sticky heart and the header count");
  await page.screenshot({ path: join(SHOTS, "t82d-sticky-heart-1440.png") });
  await ctx.close();
}

// Quick View whose section also carries the app block's wrapper: still one heart, no full widget
{
  const { ctx, page } = await open(browser, sizes.d, fixture());
  await page.evaluate(([html]) => document.body.insertAdjacentHTML("beforeend", html), [MODAL("9001", "91", "mags-table", "Mags Table").replace("</div></div></quick-add-modal>", '</div><div class="pvb-save-button" data-pvb-save-button data-product-id="91" data-product-handle="mags-table"><div class="pvb-pdp-heart" data-pvb-heart data-pvb-fallback></div></div></div></quick-add-modal>')]);
  await page.waitForSelector("#qv .pvb-pdp-btn");
  await page.waitForTimeout(400);
  ok((await page.locator("#qv .pvb-pdp-btn").count()) === 1 && (await page.locator("#qv .pvb-pdp-line").count()) === 0, "block wrapper inside a modal: one heart, no saved line");
  await ctx.close();
}

await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
