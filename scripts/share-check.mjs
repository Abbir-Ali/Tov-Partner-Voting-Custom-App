#!/usr/bin/env node
/* eslint-env node */
/**
 * Share sheet (2 steps) and Select mode in a real browser (Playwright, built bundles, mocked API).
 * Screenshots: .kiro/handoff/screens/t84-*.png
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
const LISTS = () => [{ id: "default", name: "My Wishlist", items: PIECES.map((p) => ({ variantId: String(p.variants[0].id), productId: String(p.id), handle: p.handle })) }];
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
  const rec = { posts: [], events: [], writes: [] };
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
    if (u.pathname === "/apps/board/api/boards") {
      const b = JSON.parse(req.postData() || "{}");
      rec.posts.push(b);
      const links = b.voterNames.map((n, i) => ({ kind: "personal", name: n, avatarKey: "ava", url: `https://fx.test/apps/board/v/tok${i}abcdefghijklmnopqrstuvwxyz0123456789` }));
      if (b.groupVoting) links.push({ kind: "group", url: "https://fx.test/apps/board/g/groupabcdefghijklmnopqrstuvwxyz" });
      return json({ boardRef: "ref123", shareUrl: links[0].url, resultsUrl: "https://fx.test/r", expiresAt: new Date(Date.now() + 30 * 864e5).toISOString(), notify: true, links, skipped: [] }, 201);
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
const submit = (page) => page.click("#pvb-submit");

const browser = await chromium.launch();

// ---- 1: logged in, one name, step 1 and step 2 (desktop and mobile) ----
for (const [tag, viewport] of [["d", { width: 1440, height: 900 }], ["m", { width: 390, height: 844 }]]) {
  const { ctx, page, rec } = await open(browser, { viewport });
  try {
    await openShare(page);
    const eb = await page.locator(".pvb-sh-eyebrow").textContent();
    ok(eb === "Step 1 of 2", tag + " eyebrow step 1: " + eb);
    ok((await page.locator(".pvb-share-title").textContent()) === "Who's helping you decide?", tag + " step 1 title");
    ok(await page.locator(".pvb-share-how").isVisible(), tag + " How It Works link on step 1");
    ok((await page.locator("#pvb-pcs-n").textContent()) === "15 of 15", tag + " all pieces ticked");
    ok((await page.locator(".pvb-pc").count()) === 15, tag + " 15 thumbnails");
    ok((await page.locator("#pvb-note").getAttribute("placeholder")) === "Which one works for the living room?", tag + " note placeholder");
    ok(await page.locator(".pvb-sh-as").isVisible() && (await page.locator(".pvb-sh-as").textContent()).includes("Sending as Sam"), tag + " Sending as Sam");
    ok(!(await page.locator("#pvb-owner-edit").isVisible()), tag + " owner fields hidden for a known member");
    ok(!(await page.locator("#pvb-board-name").isVisible()), tag + " More options collapsed");
    ok((await page.locator("#pvb-mo-h").textContent()).includes("Hide prices, group link, name"), tag + " More options summary");
    ok((await page.locator(".pvb-share-submit").textContent()) === "Create Link", tag + " button text");
    // no names: error
    await submit(page);
    ok(await page.locator("#pvb-voter-names-error").isVisible(), tag + " name required");
    ok(rec.posts.length === 0, tag + " nothing sent without a name");
    await page.fill("#pvb-note", "Which one?");
    await page.screenshot({ path: join(SHOTS, `t84-${tag}-step1-empty.png`) });
    await addNames(page, ["Nora"]);
    ok((await chips(page)).join() === "Nora", tag + " one chip: " + (await chips(page)).join());
    await page.click("#pvb-mo-h");
    ok(await page.locator("#pvb-board-name").isVisible(), tag + " More options opens");
    await page.screenshot({ path: join(SHOTS, `t84-${tag}-step1-filled.png`) });
    await submit(page);
    await page.waitForSelector("#pvb-channels", { state: "visible" });
    ok((await page.locator(".pvb-sh-eyebrow").textContent()) === "Step 2 of 2", tag + " eyebrow step 2");
    ok((await page.locator(".pvb-share-title").textContent()) === "Send it to Nora", tag + " step 2 title");
    ok(!(await page.locator(".pvb-share-how").isVisible()), tag + " no How It Works on step 2");
    ok((await page.locator(".pvb-sh-tile").count()) === 4, tag + " four tiles");
    const labels = (await page.locator(".pvb-sh-tilelbl").allTextContents()).join();
    ok(labels === "WhatsApp,Messages,Email,Copy Link", tag + " tile labels " + labels);
    ok((await page.locator(".pvb-sw").count()) === 0, tag + " no switcher for one person");
    ok((await page.locator(".pvb-sh-lock").textContent()) === "Private link. It expires in 30 days.", tag + " lock line: " + (await page.locator(".pvb-sh-lock").textContent()));
    const info = (await page.locator(".pvb-sh-info").textContent());
    ok(info.includes("My Second Opinions") && info.includes("Nora") && info.includes("email you"), tag + " info card: " + info);
    ok((await page.locator(".pvb-sh-info a").getAttribute("href")).endsWith("apps/board/my-boards"), tag + " info link");
    ok((await page.locator(".pvb-sh-linkurl").textContent()).includes("fx.test/apps/board/v/"), tag + " link box shows the url");
    await page.screenshot({ path: join(SHOTS, `t84-${tag}-step2.png`) });
    // copy
    await page.click(".pvb-sh-copybtn");
    await page.waitForSelector('.pvb-sh-toast[data-on="true"]', { timeout: 2000 });
    ok((await page.locator(".pvb-sh-toast").textContent()) === "Link copied", tag + " toast Link copied");
    // tiles
    await page.click(".pvb-sh-tile >> text=Copy Link");
    await page.click(".pvb-sh-tile >> text=Email");
    ok(await page.locator(".pvb-sh-emails").isVisible() && (await page.locator(".pvb-sh-row").count()) === 4, tag + " email options");
    await page.click(".pvb-sh-row >> text=Copy message");
    ok((await page.evaluate(() => navigator.clipboard.readText())).includes("Sam wants your take on 15 pieces from TOV, Nora."), tag + " message copied");
    const popup = page.waitForEvent("popup", { timeout: 3000 }).catch(() => null);
    await page.click(".pvb-sh-tile >> text=WhatsApp");
    const pp = await popup;
    if (pp) await pp.waitForURL(/wa\.me/, { timeout: 3000 }).catch(() => {});
    ok(!!pp && /wa\.me|whatsapp\.com/.test(pp.url()), tag + " WhatsApp opens wa.me: " + (pp && pp.url()));
    await page.waitForTimeout(150);
    await page.click(".pvb-sh-tile >> text=Messages").catch(() => {});
    await page.waitForTimeout(300);
    const chans = rec.events.filter((e) => e.type === "share_channel").map((e) => e.meta.channel);
    ok(["copy", "whatsapp", "sms"].every((c) => chans.includes(c)), tag + " channel events " + chans.join());
    // back keeps values
    await page.waitForSelector("#pvb-channels", { state: "visible" });
    await page.click(".pvb-sh-back");
    ok((await chips(page)).join() === "Nora" && (await page.inputValue("#pvb-note")) === "Which one?", tag + " back keeps names and note");
    ok(rec.writes.length === 0, tag + " no wishlist writes: " + rec.writes.join());
    ok(rec.posts.length === 1 && rec.posts[0].items.length === 15 && rec.posts[0].voterNames.join() === "Nora" && rec.posts[0].note === "Which one?", tag + " payload");
  } catch (e) { ok(false, tag + " flow threw: " + e.message.split("\n").slice(0, 3).join(" | ")); }
  await ctx.close();
}

// ---- 2: names, chips, group, piece toggle, hide prices, Change ----
{
  const { ctx, page, rec } = await open(browser);
  try {
    await openShare(page);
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
    ok((await page.locator(".pvb-share-submit").textContent()) === "Create 5 Links", "button: 5 links");
    await page.click("#pvb-mo-h");
    ok(await page.locator("#pvb-group-voting").isDisabled(), "group link off at five names");
    await page.locator(".pvb-chip button").last().click();
    ok(!(await page.locator("#pvb-group-voting").isDisabled()), "group link back at four names");
    await page.locator("label.pvb-toggle-row", { hasText: "group link" }).click();
    ok((await page.locator(".pvb-share-submit").textContent()) === "Create 5 Links", "button counts the group link");
    await page.locator("label.pvb-toggle-row", { hasText: "Hide prices" }).click();
    // piece toggle
    await page.locator(".pvb-pc").nth(0).click();
    await page.locator(".pvb-pc").nth(1).click();
    ok((await page.locator("#pvb-pcs-n").textContent()) === "13 of 15", "two pieces unticked");
    ok((await page.locator(".pvb-pc").first().getAttribute("aria-pressed")) === "false", "unticked thumb is not pressed");
    ok((await page.locator(".pvb-pc").first().evaluate((e) => getComputedStyle(e).opacity)) < 1, "unticked thumb is faded");
    ok((await page.locator(".pvb-pcs-row").locator("svg use[href='#pvb-i-x']").count()) === 0, "no x icon on thumbs");
    ok((await page.locator("#pvb-pcs").textContent()).includes("Only the pieces you pick are sent. Your wishlist stays the same."), "helper line");
    await page.click("#pvb-owner-change", { trial: false }).catch(() => {});
    ok(await page.locator("#pvb-owner-edit").isVisible() && (await page.inputValue("#pvb-owner-name")) === "Sam" && (await page.inputValue("#pvb-owner-email")) === "sam@example.com", "Change shows prefilled fields");
    await page.fill("#pvb-owner-name", "Samira");
    await submit(page);
    await page.waitForSelector("#pvb-channels", { state: "visible" });
    const b = rec.posts[0];
    ok(b.items.length === 13 && !b.items.some((i) => i.variantId === "9001" || i.variantId === "9002"), "payload leaves the unticked pieces out");
    ok(b.hidePrices === true && b.groupVoting === true && b.ownerFirstName === "Samira", "payload hide prices, group, owner");
    ok(b.voterNames.join() === "Sam,Lee,Ana,Bo", "payload names " + b.voterNames.join());
    ok((await page.locator(".pvb-sw-b").count()) === 5, "switcher: four people and the group link");
    ok((await page.locator(".pvb-share-title").textContent()) === "Send it to 4 people", "title for four people");
    await page.locator(".pvb-sw-b", { hasText: "Group Link" }).click();
    ok((await page.locator(".pvb-sh-info").textContent()).includes("their votes"), "group link text");
    await page.locator(".pvb-sw-b", { hasText: "Lee" }).click();
    ok((await page.locator(".pvb-sh-linkurl").textContent()).includes("tok1"), "switcher swaps the link");
    ok(rec.writes.length === 0, "unticking sent no wishlist write");
    await page.click(".pvb-sh-donefill");
    ok(!(await page.locator('.pvb-share-overlay[data-open="true"]').count()), "Done closes");
    ok((await page.locator(".pvb-wl-item").count()) === 15, "wishlist still shows 15 pieces");
  } catch (e) { ok(false, "names flow threw: " + e.message.split("\n").slice(0, 3).join(" | ")); }
  await ctx.close();
}

// ---- 3: two names title, last piece cannot be unticked ----
{
  const { ctx, page } = await open(browser);
  try {
    await openShare(page);
    await addNames(page, ["Nora", "Sam"]);
    for (let i = 0; i < 15; i++) await page.locator(".pvb-pc").nth(i).click();
    ok((await page.locator("#pvb-pcs-n").textContent()) === "1 of 15", "last piece stays ticked");
    await submit(page);
    await page.waitForSelector("#pvb-channels", { state: "visible" });
    ok((await page.locator(".pvb-share-title").textContent()) === "Send it to Nora and Sam", "title for two people");
  } catch (e) { ok(false, "two names flow threw: " + e.message.split("\n").slice(0, 3).join(" | ")); }
  await ctx.close();
}

// ---- 4: guest ----
{
  const { ctx, page, rec } = await open(browser, { member: false });
  try {
    await openShare(page);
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

// ---- 5: Select mode ----
for (const [tag, viewport] of [["d", { width: 1440, height: 900 }], ["m", { width: 390, height: 844 }]]) {
  const { ctx, page, rec } = await open(browser, { viewport });
  try {
    await page.click("[data-pickmode]");
    await page.waitForSelector(".wl-pb");
    ok((await page.locator(".wl-pk").count()) === 15, tag + " a checkbox on every card");
    ok((await page.locator("[data-pgo]").isDisabled()), tag + " button off with nothing selected");
    for (const n of [2, 5, 9]) await page.locator(`[data-handle="piece-${n}"]`).first().click();
    ok((await page.locator("[data-pn]").textContent()) === "3 selected", tag + " 3 selected");
    ok(page.url().includes("list=default"), tag + " card click did not navigate");
    await page.screenshot({ path: join(SHOTS, `t84-${tag}-select.png`) });
    await page.click("[data-pgo]");
    await sheetOpen(page);
    ok((await page.locator("#pvb-pcs-n").textContent()) === "3 of 15", tag + " sheet has 3 of 15 ticked");
    const on = await page.locator('.pvb-pc[aria-pressed="true"]').evaluateAll((els) => els.map((e) => e.dataset.vid));
    ok(on.join() === "9002,9005,9009", tag + " the right pieces: " + on.join());
    await addNames(page, ["Nora"]);
    await submit(page);
    await page.waitForSelector("#pvb-channels", { state: "visible" });
    ok(rec.posts[0].items.map((i) => i.variantId).join() === "9002,9005,9009", tag + " payload has exactly the 3");
    ok(rec.writes.length === 0, tag + " select + share wrote nothing to the wishlist");
    await page.click(".pvb-sh-donefill");
    ok((await page.locator(".pvb-wl-item").count()) === 15, tag + " list still has 15");
    await page.click("[data-pcancel]");
    ok((await page.locator(".wl-pb").count()) === 0 && (await page.locator(".wl-pk").count()) === 0, tag + " Cancel leaves select mode");
  } catch (e) { ok(false, tag + " select flow threw: " + e.message.split("\n").slice(0, 3).join(" | ")); }
  await ctx.close();
}

await browser.close();
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
