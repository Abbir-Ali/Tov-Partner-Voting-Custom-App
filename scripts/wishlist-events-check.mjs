#!/usr/bin/env node
/**
 * Wishlist Klaviyo event checks (sendWishlistEvent), no network.
 * fetch is stubbed; settings and decrypt are injected.
 *
 * Usage: npm run check:wishlist-events
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const { sendWishlistEvent } = await import("../app/services/notify.server.js");
const { flushAnalytics, __test } = await import("../app/lib/analytics.server.js");

// Analytics lines go to a temp folder and memory, never logs/events.log
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pvb-wl-events-"));
const analyticsOut = [];
__test.setOptions({ dir: tmpDir, stdout: (s) => analyticsOut.push(s) });

const SHOP = "example-dev-store.myshopify.com";
const EMAIL = "someone.private@example.com";
const KEY = "pk_fake_stub_key_000";

let passed = 0;
let failed = 0;
function ok(name, cond) {
  if (cond) { console.log(`ok  ${name}`); passed++; }
  else { console.log(`FAIL ${name}`); failed++; }
}

const realFetch = globalThis.fetch;
const realLog = { log: console.log, warn: console.warn, error: console.error, info: console.info };
let calls = [];
let fetchMode = "ok";
globalThis.fetch = async (url, opts) => {
  calls.push({ url, opts });
  if (fetchMode === "throw") throw Object.assign(new Error("boom"), { code: "ECONNRESET" });
  return { status: fetchMode === "429" ? 429 : 202 };
};

// Capture everything printed while the sender runs
const captured = [];
function capture() {
  for (const k of Object.keys(realLog)) console[k] = (...a) => captured.push(a.map(String).join(" "));
}
function release() {
  for (const [k, fn] of Object.entries(realLog)) console[k] = fn;
}

const on = { notificationsEnabled: true, klaviyoKeyEncrypted: "enc" };
const deps = (settings) => ({ getSettings: async () => settings, decrypt: () => KEY });
const props = { product_title: "Oak Chair", variant_id: "123", save_type: "manual" };

capture();
fetchMode = "ok"; calls = [];
const sent = await sendWishlistEvent(SHOP, { metric: "Added to Wishlist", email: EMAIL, properties: props }, deps(on));
const body = calls[0] ? JSON.parse(calls[0].opts.body) : null;
const attrs = body?.data?.attributes;
const firstUrl = calls[0]?.url;
const firstAuth = calls[0]?.opts?.headers?.Authorization;

calls = [];
const off = await sendWishlistEvent(SHOP, { metric: "Added to Wishlist", email: EMAIL, properties: props }, deps({ ...on, notificationsEnabled: false }));
const offCalls = calls.length;

calls = [];
const noKey = await sendWishlistEvent(SHOP, { metric: "Added to Wishlist", email: EMAIL, properties: props }, deps({ notificationsEnabled: true }));
const noKeyCalls = calls.length;

calls = [];
const noEmail = await sendWishlistEvent(SHOP, { metric: "Wishlist Shared", email: "", properties: props }, deps(on));
const noEmailCalls = calls.length;

calls = []; fetchMode = "throw";
let threw = false;
let failedRes;
try {
  failedRes = await sendWishlistEvent(SHOP, { metric: "Added to Wishlist", email: EMAIL, properties: props }, deps(on));
} catch { threw = true; }

fetchMode = "429";
const status429 = await sendWishlistEvent(SHOP, { metric: "Wishlist Shared", email: EMAIL, properties: props }, deps(on));

fetchMode = "ok"; calls = [];
const badMetric = await sendWishlistEvent(SHOP, { metric: "Other", email: EMAIL, properties: props }, deps(on));
const badMetricCalls = calls.length;

calls = [];
const a = await sendWishlistEvent(SHOP, { metric: "Wishlist Shared", email: EMAIL, properties: props }, deps(on));
const b = await sendWishlistEvent(SHOP, { metric: "Wishlist Shared", email: EMAIL, properties: props }, deps(on));
const ids = calls.map((c) => JSON.parse(c.opts.body).data.attributes.unique_id);
release();
await flushAnalytics();
const analyticsText = analyticsOut.join("");
ok("analytics wishlist_event_sent tracked with metric", analyticsText.includes("wishlist_event_sent") && analyticsText.includes("Added to Wishlist"));
fs.rmSync(tmpDir, { recursive: true, force: true });

ok("sends with status ok", sent.ok === true);
ok("metric name is Added to Wishlist", attrs?.metric?.data?.attributes?.name === "Added to Wishlist");
ok("properties carried and source is pvb", attrs?.properties?.product_title === "Oak Chair" && attrs?.properties?.source === "pvb");
ok("posts to the Klaviyo events endpoint", firstUrl === "https://a.klaviyo.com/api/events" && firstAuth === `Klaviyo-API-Key ${KEY}`);
ok("notifications off is skipped, no fetch", off.ok === false && off.reason === "disabled" && offCalls === 0);
ok("no key is skipped, no fetch", noKey.ok === false && noKey.reason === "no_key" && noKeyCalls === 0);
ok("no email is skipped, no fetch", noEmail.ok === false && noEmail.reason === "no_email" && noEmailCalls === 0);
ok("fetch failure returns ok false, no throw", !threw && failedRes?.ok === false);
ok("HTTP 429 returns ok false with code", status429.ok === false && status429.reason === "429");
ok("unknown metric is refused", badMetric.ok === false && badMetricCalls === 0);
ok("each event has its own unique_id", a.ok && b.ok && ids.length === 2 && ids[0] && ids[0] !== ids[1]);
const out = captured.join("\n");
ok("logged output has no email or key", !out.includes(EMAIL) && !out.includes(KEY) && !out.includes("someone.private") && !analyticsText.includes("someone.private"));

// safeReason, step logging and partial failures
const { safeReason, fireWishlistAdded, fireWishlistShared } = await import("../app/services/notify.server.js");
const longMsg = `Access denied for ${EMAIL} with pk_AbCdEf123456 and ${"x".repeat(300)}`;
const reason = safeReason(new Error(longMsg));
ok("safeReason strips email and pk key, truncates", !reason.includes("someone.private") && !reason.includes("pk_AbCdEf") && reason.includes("[email]") && reason.length <= 175);
ok("safeReason uses err.code when present", safeReason(Object.assign(new Error("m"), { code: "E1" })).startsWith("E1"));

const fireDeps = (extra) => ({
  getSettings: async () => on,
  decrypt: () => KEY,
  getWishlist: async () => ({ lists: [{ id: "l1", name: "Living Room", visibility: "public", shareHandle: "abc", items: [1] }] }),
  ...extra,
});
const denied = async () => { throw new Error("Access denied for email field"); };
const args = { variantId: "123", listId: "l1", saveType: "manual" };

captured.length = 0; capture(); calls = []; fetchMode = "ok";
let fireThrew = false;
try {
  await fireWishlistAdded(SHOP, {}, "gid://shopify/Customer/1", args, fireDeps({ lookupEmail: denied }));
  await fireWishlistShared(SHOP, {}, "gid://shopify/Customer/1", { listId: "l1" }, fireDeps({ lookupEmail: denied }));
} catch { fireThrew = true; }
release();
const deniedLog = captured.join("\n");
ok("email lookup failure logs step email_lookup, never throws, sends nothing", !fireThrew && (deniedLog.match(/"step":"email_lookup"/g) || []).length === 2 && deniedLog.includes("Access denied") && calls.length === 0);

captured.length = 0; capture(); calls = [];
await fireWishlistAdded(SHOP, {}, "gid://shopify/Customer/1", args, fireDeps({ lookupEmail: async () => "" }));
release();
ok("empty email logs skipped no_email", captured.join("\n").includes("no_email") && calls.length === 0);

captured.length = 0; capture(); calls = [];
await fireWishlistAdded(SHOP, {}, "gid://shopify/Customer/1", args, fireDeps({
  lookupEmail: async () => EMAIL,
  fetchVariants: async () => { throw new Error("variants down"); },
}));
release();
const partialProps = calls[0] ? JSON.parse(calls[0].opts.body).data.attributes.properties : null;
ok("variants failure still sends with empty product fields", partialProps?.product_title === "" && partialProps?.price === "" && partialProps?.variant_id === "123" && partialProps?.list_name === "Living Room");
ok("variants failure logs partial", captured.join("\n").includes("wishlist_event.partial"));
ok("fire logs have no email or key", !captured.join("\n").includes("someone.private") && !deniedLog.includes("someone.private") && !deniedLog.includes(KEY));

globalThis.fetch = realFetch;
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
