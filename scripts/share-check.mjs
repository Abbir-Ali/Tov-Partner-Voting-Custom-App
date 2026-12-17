#!/usr/bin/env node
/* eslint-env node */
/**
 * Second Opinion flow (3 steps) in a real browser (Playwright, built bundles, mocked API).
 * Screenshots: .kiro/handoff/screens/t87-*.png
 *
 * Usage: node scripts/share-check.mjs   (run npm run build:theme and npm run build:vote first)
 */
import { chromium } from "playwright";
import { readFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { WISHLIST_JS, WISHLIST_CSS } from "../app/wishlist-page/dist/wishlist-assets.server.js";
import { WISHLIST_EXTRA_JS } from "../app/wishlist-page/dist/wishlist-extra-assets.server.js";
import { WISHLIST_SHARE_JS } from "../app/wishlist-page/dist/wishlist-share-assets.server.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const assets = join(root, "extensions", "pvb-theme", "assets");
const SHOTS = join(root, ".kiro", "handoff", "screens");
mkdirSync(SHOTS, { recursive: true });
let pass = 0;
let fail = 0;
const ok = (c, n) => { if (c) pass++; else { fail++; console.log("FAIL:", n); } };

const N = 15;
const IMG = (n) => `https://cdn.shopify.com/s/files/1/x/${n}.jpg`;
const P = (n) => ({ id: 8600000000 + n, handle: "piece-" + n, title: "Piece " + n, featured_image: IMG("p" + n), price: 10000 + n, compare_at_price: 0, options: ["Title"], images: [IMG("p" + n)], media: [], variants: [{ id: 9000 + n, title: "Default Title", options: ["Default Title"], price: 10000 + n, compare_at_price: 0, available: true, sku: "S" + n, featured_image: null }] });
const PIECES = Array.from({ length: N }, (_, i) => P(i + 1));
const CARDS = PIECES.map((p) => ({ v: String(p.variants[0].id), h: p.handle, t: p.title, vt: "", i: p.featured_image, p: p.price, c: 0, a: true, n: 1, o: ["Title"], f: String(p.variants[0].id) }));
const ITEM = (p) => ({ variantId: String(p.variants[0].id), productId: String(p.id), handle: p.handle });
let TWO = false;
const LISTS = () => (TWO
  ? [{ id: "default", name: "My Wishlist", ref: "r1", items: PIECES.slice(0, 8).map(ITEM) }, { id: "bed", name: "Bedroom", ref: "r2", items: PIECES.slice(8).map(ITEM) }]
  : [{ id: "default", name: "My Wishlist", ref: "r1", items: PIECES.map(ITEM) }]);
const b64 = (o) => Buffer.from(JSON.stringify(o), "utf8").toString("base64");

const page$ = (drawer, loggedIn) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="https://fx.test/a/pvb-board.css"><style>${WISHLIST_CSS}</style></head><body style="margin:0">
<div class="pvb-wl" data-first-name="Sam" data-shop="TOV" data-country="US" data-multi=""></div>
<script type="application/json" id="pvb-wl-data" data-encoding="base64">${b64({ loggedIn, shopName: "TOV", lists: LISTS(), cards: CARDS, img: {}, so: [], maxLists: 10, extraV: "1", shareV: "1" })}</script>
<div class="pvb-drawer" data-pvb-drawer ${drawer}></div><div id="pvb-assets" hidden data-share="https://fx.test/a/pvb-share.js" data-picker="https://fx.test/a/pvb-list-picker.js" data-toast="https://fx.test/a/pvb-toast.js" data-lazy="https://fx.test/a/pvb-server-lazy.js"></div>
<script type="application/json" id="pvb-wishlist-data">{"loggedIn":${loggedIn},"maxItems":200,"maxLists":10}</script>
<script type="application/json" id="pvb-wishlist-items">[]</script>
<script>window.Shopify={routes:{root:"/"},analytics:{publish:function(){}},currency:{active:"USD"}};</script>
<script src="https://fx.test/a/pvb-core.js"></script><script src="https://fx.test/a/pvb-server.js"></script>
<script>${WISHLIST_JS}</script></body></html>`;

const MEMBER = 'data-shop-name="TOV" data-logged-in="true" data-customer-first-name="Sam" data-customer-email="sam@example.com" data-max-items="20"';
const GUEST = 'data-shop-name="TOV" data-logged-in="false" data-max-items="20"';

async function open(browser, { member = true, viewport = { width: 1440, height: 900 } } = {}) {
  const ctx = await browser.newContext({ viewport, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  if (!member) await ctx.addInitScript((items) => { try { localStorage.setItem("pvb:board:v1", JSON.stringify({ items })); } catch { /* storage off */ } }, LISTS()[0].items);
  const rec = { posts: [], events: [], writes: [], expires: [] };
  page.on("pageerror", (e) => ok(false, "page error: " + e.message));
  await page.route("https://**/*", async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const json = (b, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(b) });
    if (u.hostname === "cdn.shopify.com") return route.fulfill({ contentType: "image/svg+xml", body: `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#d8c9b8"/></svg>` });
    if (u.hostname !== "fx.test") return route.fulfill({ status: 404, body: "" });
    if (u.pathname === "/apps/board/wishlist") return route.fulfill({ contentType: "text/html", body: page$(member ? MEMBER : GUEST, member) });
    if (u.pathname === "/apps/board/wishlist/extra.js") return route.fulfill({ contentType: "application/javascript", body: WISHLIST_EXTRA_JS });
    if (u.pathname === "/apps/board/wishlist/share.js") return route.fulfill({ contentType: "application/javascript", body: WISHLIST_SHARE_JS });
    if (u.pathname === "/apps/board/api/excluded") return json({ ok: true, h: [] });
    if (u.pathname === "/apps/board/api/e") { rec.events.push(JSON.parse(req.postData() || "{}")); return json({ ok: true }); }
    if (u.pathname === "/apps/board/api/boards/expire") { rec.expires.push(JSON.parse(req.postData() || "{}")); return json({ ok: true }); }
    if (u.pathname === "/apps/board/api/boards") {
      const b = JSON.parse(req.postData() || "{}");
      rec.posts.push(b);
      const links = b.voterNames.map((n, i) => ({ kind: "personal", name: n, avatarKey: "ava", url: `https://fx.test/apps/board/v/tok${i}abcdefghijklmnopqrstuvwxyz0123456789` }));
      if (b.groupVoting) links.push({ kind: "group", url: "https://fx.test/apps/board/g/groupabcdefghijklmnopqrstuvwxyz" });
      return json({ boardRef: "ref123", shareUrl: links[0].url, resultsUrl: "https://fx.test/apps/board/results/h" + rec.posts.length + "/own" + rec.posts.length, expiresAt: new Date(Date.now() + 30 * 864e5).toISOString(), notify: true, links, skipped: [] }, 201);
    }
    if (u.pathname === "/apps/board/api/wishlist/cards") return json({ ok: true, cards: CARDS });
    if (u.pathname === "/apps/board/api/wishlist") return json({ ok: true, data: { lists: LISTS() } });
    if (u.pathname.startsWith("/apps/board/api/wishlist/")) { rec.writes.push(req.method() + " " + u.pathname); return json({ ok: true, data: {} }); }
    if (u.pathname.startsWith("/products/")) { const p = PIECES.find((x) => x.handle === u.pathname.split("/").pop().replace(".js", "")); return p ? json(p) : route.fulfill({ status: 404, body: "" }); }
    if (u.pathname.startsWith("/a/")) {
      try { return route.fulfill({ contentType: u.pathname.endsWith(".css") ? "text/css" : "application/javascript", body: readFileSync(join(assets, u.pathname.slice(3))) }); } catch { return route.fulfill({ status: 404, body: "" }); }
    }
    return route.fulfill({ status: 404, body: "" });
  });
  await page.goto("https://fx.test/apps/board/wishlist?list=default");
  await page.waitForSelector(".wl-add", { timeout: 8000 });
  return { ctx, page, rec };
}

const sheetOpen = async (page) => { await page.waitForSelector('.pvb-share-overlay[data-open="true"]', { timeout: 6000 }); await page.waitForTimeout(450); };
const openShare = async (page) => { await page.locator('[data-share="opinion"]:visible').first().click(); await sheetOpen(page); };
const addNames = async (page, names) => {
  for (const n of names) { await page.fill("#pvb-name-input", n); await page.keyboard.press("Enter"); }
};
const chips = (page) => page.locator(".pvb-chip").allTextContents().then((a) => a.map((s) => s.trim()));
const next = (page) => page.click("#pvb-next");
const submit = (page) => page.click("#pvb-submit");
const done = (page) => page.click("#pvb-channels .pvb-btn--outline");
const style = (page, sel, prop) => page.locator(sel).first().evaluate((e, p) => getComputedStyle(e)[p], prop);

const browser = await chromium.launch();

// ---- 1: logged in, the three steps (desktop and mobile) ----
for (const [tag, viewport] of [["d", { width: 1440, height: 900 }], ["m", { width: 390, height: 844 }]]) {
  const { ctx, page, rec } = await open(browser, { viewport });
  try {
    ok((await page.locator("[data-pickmode]").count()) === 0, tag + " no Select mode button");
    ok((await page.locator(".wl-pb, .wl-pk").count()) === 0, tag + " no select bar or card checkboxes");
    ok((await page.locator('[data-share="opinion"]:visible').first().locator("svg").count()) === 1, tag + " share icon on the button");
    await openShare(page);
    ok((await page.locator(".pvb-sh-eyebrow").textContent()) === "Step 1 of 3", tag + " eyebrow step 1");
    ok((await page.locator(".pvb-share-title").textContent()) === "Pick the pieces", tag + " step 1 title");
    ok((await page.locator(".pvb-sh-prog i").count()) === 3 && (await page.locator('.pvb-sh-prog i[data-on="true"]').count()) === 1, tag + " progress bar 1 of 3");
    ok(await page.locator(".pvb-share-how").isVisible() && (await page.locator(".pvb-share-how").getAttribute("aria-label")) === "How It Works", tag + " (?) How It Works button");
    ok((await page.locator(".pvb-share-panel").evaluate((e) => /blur/.test(getComputedStyle(e).backdropFilter))) && (await page.locator(".pvb-share-overlay").evaluate((e) => /blur\(8px\)/.test(getComputedStyle(e).backdropFilter))), tag + " glass overlay and panel");
    ok((await page.locator("#pvb-pcs-n").textContent()) === "15 of 15", tag + " all pieces ticked, counter");
    ok((await page.locator(".pvb-pc").count()) === 15, tag + " 15 thumbnails");
    ok((await style(page, ".pvb-pcs-grid", "gridTemplateColumns")).split(" ").length === 3, tag + " 3 columns");
    ok((await page.locator("#pvb-src").textContent()).trim() === "My Wishlist", tag + " source label");
    ok((await page.locator("#pvb-s1").textContent()).includes("Picked pieces show first. Your wishlist stays the same."), tag + " helper line");
    const tb = await page.locator(".pvb-pc").first().boundingBox();
    const cb = await page.locator(".pvb-pc-ck").first().boundingBox();
    ok(cb.x + cb.width <= tb.x + tb.width && cb.x > tb.x + tb.width / 2 && cb.y >= tb.y && cb.y < tb.y + tb.height / 2, tag + " check circle at top-right, inside the tile");
    await page.mouse.move(0, 0);
    await page.waitForTimeout(250);
    ok((await style(page, "#pvb-next", "color")) === "rgb(255, 255, 255)" && (await style(page, "#pvb-next", "backgroundColor")) === "rgb(165, 80, 90)", tag + " NEXT is a rose pill with white text " + (await style(page, "#pvb-next", "backgroundColor")));
    await page.screenshot({ path: join(SHOTS, `t87-${tag}-step1.png`) });
    // Next with nothing ticked: inline error
    await page.click("#pvb-pcs-none");
    ok((await page.locator("#pvb-pcs-n").textContent()) === "0 of 15", tag + " Clear");
    await next(page);
    ok((await page.locator("#pvb-pieces-error").textContent()) === "Pick at least 1 piece" && (await page.locator("#pvb-s1").isVisible()), tag + " Pick at least 1 piece");
    await page.click("#pvb-pcs-all");
    await next(page);
    ok((await page.locator(".pvb-sh-eyebrow").textContent()) === "Step 2 of 3", tag + " eyebrow step 2");
    ok((await page.locator(".pvb-share-title").textContent()) === "Who's helping you decide?", tag + " step 2 title");
    ok(await page.locator(".pvb-sh-back").isVisible(), tag + " back chevron on step 2");
    ok((await page.locator("#pvb-sum").textContent()).includes("15 pieces") && (await page.locator("#pvb-sum .pvb-sum-i img").count()) === 4, tag + " summary: 4 thumbs and 15 pieces");
    const tbx = await page.locator("#pvb-sum .pvb-sum-i").evaluateAll((n) => n.map((x) => { const r = x.getBoundingClientRect(); const c = getComputedStyle(x); return { x: r.x, y: r.y, w: r.width, h: r.height, rad: c.borderTopLeftRadius, bd: c.borderTopWidth, ml: c.marginLeft }; }));
    ok(tbx.length === 5 && tbx.every((t) => t.w === 40 && t.h === 40 && t.rad === "8px" && t.ml === "0px"), tag + " summary tiles 40x40, 8px radius, no negative margins");
    ok(tbx.slice(1).every((t, i) => Math.abs(t.x - (tbx[i].x + tbx[i].w) - 6) <= 0.5 && t.y === tbx[0].y), tag + " summary tiles 6px apart on one row");
    ok((await page.locator("#pvb-sum .pvb-sum-more").textContent()) === "+11", tag + " +N tile");
    ok((await page.locator("#pvb-note").getAttribute("placeholder")) === "Which one works for the living room?", tag + " note placeholder");
    ok((await page.locator("#pvb-board-name").getAttribute("placeholder")) === "My Wishlist", tag + " title placeholder is the list name");
    ok((await page.locator("label[for=pvb-board-name]").textContent()) === "Title they'll see", tag + " title label");
    ok(await page.locator(".pvb-sh-as").isVisible() && (await page.locator(".pvb-sh-as").textContent()).includes("Sending as Sam"), tag + " Sending as Sam");
    ok(!(await page.locator("#pvb-owner-edit").isVisible()), tag + " owner fields hidden for a known member");
    ok(!(await page.locator("#pvb-board-name").isVisible()) === false, tag + " title field visible");
    ok(!(await page.locator("#pvb-group-voting").isVisible()) && !(await page.locator("#pvb-mo-b").isVisible()), tag + " More options collapsed");
    ok((await page.locator("#pvb-submit").textContent()) === "Create Link", tag + " button text");
    await page.mouse.move(0, 0);
    await page.waitForTimeout(250);
    ok((await style(page, "#pvb-submit", "color")) === "rgb(255, 255, 255)" && (await style(page, "#pvb-submit", "backgroundColor")) === "rgb(165, 80, 90)", tag + " CREATE LINK is a rose pill with white text");
    await page.focus("#pvb-note");
    const fo = await page.locator("#pvb-note").evaluate((e) => { const c = getComputedStyle(e); return [c.borderTopColor, c.borderTopWidth, c.boxShadow]; });
    ok(fo[0] === "rgb(130, 115, 108)" && fo[1] === "1px" && /rgb\(249, 210, 210\) 0px 0px 0px 3px/.test(fo[2]), tag + " input focus: 1px truffle border, 3px blush ring: " + fo.join(" / "));
    await submit(page);
    ok(await page.locator("#pvb-voter-names-error").isVisible(), tag + " name required");
    ok(rec.posts.length === 0, tag + " nothing sent without a name");
    await page.fill("#pvb-note", "Which one?");
    await addNames(page, ["Nora"]);
    ok((await chips(page)).join() === "Nora", tag + " one chip");
    await page.click("#pvb-mo-h");
    ok(await page.locator("#pvb-group-voting").count() === 1 && (await page.locator("#pvb-mo-b").isVisible()) && (await page.locator("#pvb-mo-b").textContent()).includes("One link for everyone") && (await page.locator("#pvb-mo-b").textContent()).includes("Hide prices from voters"), tag + " More options: One link for everyone, Hide prices");
    await page.screenshot({ path: join(SHOTS, `t87-${tag}-step2.png`) });
    await submit(page);
    await page.waitForSelector("#pvb-channels", { state: "visible" });
    ok((await page.locator(".pvb-sh-eyebrow").textContent()) === "Step 3 of 3", tag + " eyebrow step 3");
    ok((await page.locator(".pvb-share-title").textContent()) === "Send it to Nora", tag + " step 3 title");
    ok((await page.locator(".pvb-sh-tile").count()) === 4, tag + " four tiles");
    const ics = await page.locator(".pvb-sh-ic").evaluateAll((n) => n.map((x) => { const c = getComputedStyle(x), r = x.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height), c.backgroundColor, c.color].join("|"); }));
    ok(ics.length === 4 && new Set(ics).size === 1 && ics[0].startsWith("40|40|rgb(241, 236, 229)|"), tag + " four uniform 40px neutral tiles: " + ics[0]);
    const labels = (await page.locator(".pvb-sh-tilelbl").allTextContents()).join();
    ok(labels === "WhatsApp,Messages,Email,Copy Link", tag + " tile labels " + labels);
    ok((await page.locator(".pvb-sw").count()) === 0, tag + " no switcher for one person");
    ok((await page.locator(".pvb-sh-lock").textContent()) === "Private link. It expires in 30 days.", tag + " lock line");
    const info = (await page.locator(".pvb-sh-info").textContent());
    ok(info.includes("My Second Opinions") && info.includes("Nora") && info.includes("email you"), tag + " info card: " + info);
    ok((await page.locator(".pvb-sh-linkurl").textContent()).includes("fx.test/apps/board/v/"), tag + " link box shows the url");
    ok((await style(page, "#pvb-channels .pvb-btn--outline", "backgroundColor")) === "rgba(0, 0, 0, 0)" && (await page.locator("#pvb-channels .pvb-btn--outline").textContent()) === "Done", tag + " DONE is an outline pill");
    await page.screenshot({ path: join(SHOTS, `t87-${tag}-step3.png`) });
    await page.click(".pvb-sh-copybtn");
    await page.waitForSelector('.pvb-sh-toast[data-on="true"]', { timeout: 2000 });
    ok((await page.locator(".pvb-sh-toast").textContent()) === "Link copied", tag + " toast Link copied");
    await page.click(".pvb-sh-tile >> text=Email");
    ok(await page.locator(".pvb-sh-emails").isVisible() && (await page.locator(".pvb-sh-row").count()) === 4, tag + " email options");
    await page.click(".pvb-sh-row >> text=Copy message");
    ok((await page.evaluate(() => navigator.clipboard.readText())).includes("Sam wants your take on 15 pieces from TOV, Nora."), tag + " message copied");
    const popup = page.waitForEvent("popup", { timeout: 3000 }).catch(() => null);
    await page.click(".pvb-sh-tile >> text=WhatsApp");
    const pp = await popup;
    if (pp) await pp.waitForURL(/wa\.me/, { timeout: 3000 }).catch(() => {});
    ok(!!pp && /wa\.me|whatsapp\.com/.test(pp.url()), tag + " WhatsApp opens wa.me");
    await page.waitForTimeout(300);
    const chans = rec.events.filter((e) => e.type === "share_channel").map((e) => e.meta.channel);
    ok(["copy", "whatsapp"].every((c) => chans.includes(c)), tag + " channel events " + chans.join());
    // Back, then CREATE LINK with nothing changed: the same board, no new post
    await page.click(".pvb-sh-back");
    ok((await chips(page)).join() === "Nora" && (await page.inputValue("#pvb-note")) === "Which one?", tag + " back keeps names and note");
    await submit(page);
    await page.waitForSelector("#pvb-channels", { state: "visible" });
    ok(rec.posts.length === 1, tag + " CREATE LINK again with nothing changed: no duplicate board (" + rec.posts.length + ")");
    ok(rec.expires.length === 0, tag + " nothing expired");
    ok(rec.writes.length === 0, tag + " no wishlist writes: " + rec.writes.join());
    ok(rec.posts[0].items.length === 15 && rec.posts[0].voterNames.join() === "Nora" && rec.posts[0].note === "Which one?" && rec.posts[0].source === "list", tag + " payload");
  } catch (e) { ok(false, tag + " flow threw: " + e.message.split("\n").slice(0, 3).join(" | ")); }
  await ctx.close();
}

// ---- 2: names, chips, group, piece toggle, hide prices, Change, board reuse ----
{
  const { ctx, page, rec } = await open(browser);
  try {
    await openShare(page);
    await next(page);
    await page.fill("#pvb-name-input", "Nora, Sam");
    ok((await chips(page)).join() === "Nora", "comma makes a chip");
    await page.keyboard.press("Enter");
    ok((await chips(page)).join() === "Nora,Sam", "second chip");
    await page.fill("#pvb-name-input", "nora");
    await page.keyboard.press("Enter");
    ok(await page.locator("#pvb-voter-names-error").isVisible(), "duplicate name is refused");
    await page.fill("#pvb-name-input", "");
    await page.locator(".pvb-chip button").first().click();
    ok((await chips(page)).join() === "Sam", "x removes a chip");
    await addNames(page, ["Lee", "Ana", "Bo", "Cy"]);
    ok((await chips(page)).length === 5, "five chips");
    ok(!(await page.locator("#pvb-name-input").isVisible()) && (await page.locator("#pvb-add-name").isDisabled()), "no sixth name");
    ok((await page.locator("#pvb-submit").textContent()) === "Create 5 Links", "button: 5 links");
    await page.click("#pvb-mo-h");
    ok((await page.locator("#pvb-group-voting").isDisabled()) && (await page.locator("#pvb-group-hint").textContent()) === "Uses one of the 5 spots.", "one link for everyone off at five names");
    await page.locator(".pvb-chip button").last().click();
    ok(!(await page.locator("#pvb-group-voting").isDisabled()), "back at four names");
    await page.locator("label.pvb-toggle-row", { hasText: "One link for everyone" }).click();
    ok((await page.locator("#pvb-submit").textContent()) === "Create 5 Links", "button counts the group link");
    await page.locator("label.pvb-toggle-row", { hasText: "Hide prices" }).click();
    await page.click("#pvb-owner-change");
    ok(await page.locator("#pvb-owner-edit").isVisible() && (await page.inputValue("#pvb-owner-name")) === "Sam" && (await page.inputValue("#pvb-owner-email")) === "sam@example.com", "Change shows prefilled fields");
    await page.fill("#pvb-owner-name", "Samira");
    // Edit goes back to step 1: untick two pieces
    await page.click("#pvb-sum .pvb-link");
    ok((await page.locator(".pvb-sh-eyebrow").textContent()) === "Step 1 of 3", "Edit goes back to step 1");
    await page.locator(".pvb-pc").nth(0).click();
    await page.locator(".pvb-pc").nth(1).click();
    ok((await page.locator("#pvb-pcs-n").textContent()) === "13 of 15", "two pieces unticked");
    ok((await page.locator(".pvb-pc").first().getAttribute("aria-pressed")) === "false", "unticked thumb is not pressed");
    await next(page);
    ok((await chips(page)).join() === "Sam,Lee,Ana,Bo", "step 2 keeps the names");
    await submit(page);
    await page.waitForSelector("#pvb-channels", { state: "visible" });
    const b = rec.posts[0];
    const left = PIECES.slice(0, 15).map((p) => String(p.variants[0].id)).filter((id) => !b.items.some((i) => i.variantId === id));
    ok(b.items.length === 13 && left.length === 2, "payload leaves the 2 unticked pieces out");
    ok(b.hidePrices === true && b.groupVoting === true && b.ownerFirstName === "Samira", "payload hide prices, group, owner");
    ok(b.voterNames.join() === "Sam,Lee,Ana,Bo", "payload names " + b.voterNames.join());
    ok((await page.locator(".pvb-sw-b").count()) === 5, "switcher: four people and the group link");
    ok((await page.locator(".pvb-share-title").textContent()) === "Send it to 4 people", "title for four people");
    await page.locator(".pvb-sw-b", { hasText: "Group Link" }).click();
    ok((await page.locator(".pvb-sh-info").textContent()).includes("their votes"), "group link text");
    await page.locator(".pvb-sw-b", { hasText: "Lee" }).click();
    ok((await page.locator(".pvb-sh-linkurl").textContent()).includes("tok1"), "switcher swaps the link");
    // Back, change the note, CREATE LINK: a new board, the earlier unshared one is expired
    await page.click(".pvb-sh-back");
    await page.fill("#pvb-note", "changed");
    await submit(page);
    await page.waitForSelector("#pvb-channels", { state: "visible" });
    await page.waitForTimeout(200);
    ok(rec.posts.length === 2, "a changed board makes one new board");
    ok(rec.expires.length === 1 && rec.expires[0].resultsUrl.endsWith("/h1/own1"), "the earlier unshared board is expired: " + JSON.stringify(rec.expires));
    ok(rec.writes.length === 0, "unticking sent no wishlist write");
    await done(page);
    ok(!(await page.locator('.pvb-share-overlay[data-open="true"]').count()), "Done closes");
    ok((await page.locator(".pvb-wl-item").count()) === 15, "wishlist still shows 15 pieces");
    await openShare(page);
    ok((await page.locator("#pvb-pcs-n").textContent()) === "15 of 15" && (await page.locator(".pvb-sh-eyebrow").textContent()) === "Step 1 of 3", "reopening starts fresh at step 1 with all ticked");
  } catch (e) { ok(false, "names flow threw: " + e.message.split("\n").slice(0, 3).join(" | ")); }
  await ctx.close();
}

// ---- 3: one piece, ticked pieces first, "Leave Out" ----
{
  const { ctx, page, rec } = await open(browser);
  try {
    await openShare(page);
    await page.click("#pvb-pcs-none");
    await page.locator(".pvb-pc").nth(9).click();
    ok((await page.locator("#pvb-pcs-n").textContent()) === "1 of 15", "counter with one piece");
    await next(page);
    ok((await page.locator("#pvb-sum").textContent()).includes("1 piece"), "step 2 says 1 piece");
    await page.click("#pvb-sum .pvb-link");
    ok((await page.locator(".pvb-pc").first().getAttribute("aria-pressed")) === "true" && (await page.locator('.pvb-pc[aria-pressed="true"]').count()) === 1, "ticked piece shows first");
    ok((await page.locator("#pvb-pcs-n").textContent()) === "1 of 15", "still one of 15");
    await page.click("#pvb-pcs-all");
    await next(page);
    await addNames(page, ["Nora", "Sam"]);
    await submit(page);
    await page.waitForSelector("#pvb-channels", { state: "visible" });
    ok((await page.locator(".pvb-share-title").textContent()) === "Send it to Nora and Sam", "title for two people");
    ok(rec.posts.length === 1, "one board");
  } catch (e) { ok(false, "one piece flow threw: " + e.message.split("\n").slice(0, 3).join(" | ")); }
  await ctx.close();
}

// ---- 4: several lists, product page ----
{
  TWO = true;
  const { ctx, page, rec } = await open(browser);
  try {
    await openShare(page);
    const opts = await page.locator("#pvb-src option").allTextContents();
    ok(opts.join() === "All Pieces,My Wishlist,Bedroom", "source switcher lists: " + opts.join());
    ok((await page.locator("#pvb-src select").inputValue()) === "default" && (await page.locator("#pvb-pcs-n").textContent()) === "8 of 8", "starts on the current list, all ticked");
    await page.selectOption("#pvb-src select", "bed");
    ok((await page.locator("#pvb-pcs-n").textContent()) === "7 of 7", "switching list changes the pieces");
    await next(page);
    await addNames(page, ["Nora"]);
    await submit(page);
    await page.waitForSelector("#pvb-channels", { state: "visible" });
    ok(rec.posts[0].items.length === 7 && rec.posts[0].listRef === "r2" && rec.posts[0].source === "list", "payload uses the chosen list");
    await done(page);
    // product page: only that piece, the list that holds it
    await page.evaluate(() => window.__pvb.dispatchEvent("pvb:share-request", { pdp: true, items: [{ variantId: "9003", handle: "piece-3" }] }));
    await sheetOpen(page);
    await page.waitForTimeout(300);
    ok((await page.locator("#pvb-pcs-n").textContent()) === "1 of 8" && (await page.locator('.pvb-pc[aria-pressed="true"]').getAttribute("data-vid")) === "9003", "product page: only its piece is ticked: " + (await page.locator("#pvb-pcs-n").textContent()));
    ok((await page.locator("#pvb-src select").inputValue()) === "default", "product page: its list is chosen");
    await page.screenshot({ path: join(SHOTS, "t87-d-step1-lists.png") });
  } catch (e) { ok(false, "lists flow threw: " + e.message.split("\n").slice(0, 3).join(" | ")); }
  TWO = false;
  await ctx.close();
}

// ---- 5: guest ----
{
  const { ctx, page, rec } = await open(browser, { member: false });
  try {
    await openShare(page);
    await next(page);
    ok(!(await page.locator(".pvb-sh-as").isVisible()) && (await page.locator("#pvb-owner-edit").isVisible()), "guest sees name and email fields");
    await addNames(page, ["Nora"]);
    await submit(page);
    ok(await page.locator("#pvb-owner-first-name-error").isVisible() && await page.locator("#pvb-owner-email-error").isVisible(), "guest name and email required");
    ok(rec.posts.length === 0, "guest: nothing sent");
    await page.fill("#pvb-owner-name", "Kim");
    await page.fill("#pvb-owner-email", "kim@example.com");
    await submit(page);
    await page.waitForSelector("#pvb-channels", { state: "visible" });
    ok(rec.posts[0].ownerEmail === "kim@example.com", "guest payload email");
  } catch (e) { ok(false, "guest flow threw: " + e.message.split("\n").slice(0, 3).join(" | ")); }
  await ctx.close();
}

// ---- 5b: Saved for You pieces are shared like any other ----
{
  const { ctx, page } = await open(browser, { member: false });
  try {
    await page.goto("https://fx.test/apps/board/wishlist");
    await page.evaluate(() => { const b = JSON.parse(localStorage.getItem("pvb:board:v1")); b.items[0].saveType = "smart"; localStorage.setItem("pvb:board:v1", JSON.stringify(b)); });
    await page.reload();
    await openShare(page);
    const n = await page.evaluate(() => JSON.parse(localStorage.getItem("pvb:board:v1")).items.length);
    ok((await page.locator("#pvb-pcs-n").textContent()) === n + " of " + n, "Saved for You piece is in the grid and ticked by default");
  } catch (e) { ok(false, "saved for you share threw: " + e.message.split("\n")[0]); }
  await ctx.close();
}

// ---- 6: screenshots of the list page and home ----
for (const [tag, viewport] of [["d", { width: 1440, height: 900 }], ["m", { width: 390, height: 844 }]]) {
  TWO = true;
  const { ctx, page } = await open(browser, { viewport });
  try {
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(SHOTS, `t87-spacing-${tag}-list.png`), fullPage: true });
    await page.goto("https://fx.test/apps/board/wishlist");
    await page.waitForSelector(".wl-lc", { timeout: 6000 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(SHOTS, `t87-spacing-${tag}-home.png`), fullPage: true });
    ok(true, tag + " list page and home screenshots");
  } catch (e) { ok(false, tag + " screenshots threw: " + e.message.split("\n")[0]); }
  TWO = false;
  await ctx.close();
}

await browser.close();
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
