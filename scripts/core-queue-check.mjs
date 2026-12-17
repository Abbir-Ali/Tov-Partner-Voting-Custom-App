#!/usr/bin/env node
/**
 * Browser-level tests for core.js queue logic.
 * Runs in Node with a minimal DOM stub.
 *
 * Tests:
 * 1. First add sends 1 POST
 * 2. Add→remove→add fast ends with server state "saved" and at most 3 requests
 * 3. Failed POST rolls the overlay back
 * 4. Reload with unconfirmed entry sends it
 *
 * Usage: node scripts/core-queue-check.mjs
 */

import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import vm from "vm";

const __dirname = dirname(fileURLToPath(import.meta.url));
const coreSource = readFileSync(join(__dirname, "..", "theme-src", "core.js"), "utf8");
const serverSource = readFileSync(join(__dirname, "..", "theme-src", "server.js"), "utf8");
const lazySource = readFileSync(join(__dirname, "..", "theme-src", "server-lazy.js"), "utf8");

// Minimal DOM stub
function createDOMStub(config = {}) {
  const events = {};
  const sessionData = {};
  const localData = {};

  const window = {
    __pvb: undefined,
    PVBBoard: undefined,
    Shopify: { routes: { root: "/" }, analytics: { publish: () => {} } },
    scrollY: 0,
    scrollTo: () => {},
    dispatchEvent: (e) => {
      const handlers = events[e.type] || [];
      handlers.forEach((h) => h(e));
    },
    addEventListener: (type, handler, opts) => {
      events[type] = events[type] || [];
      events[type].push(handler);
    },
    removeEventListener: (type, handler) => {
      events[type] = (events[type] || []).filter((h) => h !== handler);
    },
    CustomEvent: class CustomEvent {
      constructor(type, opts) {
        this.type = type;
        this.detail = opts?.detail;
      }
    },
    location: { origin: "https://test.myshopify.com", host: "test.myshopify.com" },
    URL: URL,
  };

  const document = {
    getElementById: (id) => {
      if (id === "pvb-wishlist-data" || id === "pvb-wishlist-data-fallback") {
        if (!config.loggedIn) return null;
        // Config only (no items) - items come from pvb-wishlist-items
        return {
          textContent: JSON.stringify({
            loggedIn: true,
            maxItems: 200,
          }),
        };
      }
      if (id === "pvb-wishlist-lists") {
        if (!config.loggedIn || !config.lists) return null;
        return { textContent: JSON.stringify(config.lists) };
      }
      if (id === "pvb-assets") {
        if (!config.assets) return null;
        return { getAttribute: (name) => config.assets[name.replace("data-", "")] || null };
      }
      if (id === "pvb-wishlist-items") {
        if (!config.loggedIn) return null;
        // Map items to include d flag if present
        const items = (config.serverItems || []).map(item => ({
          v: item.v,
          p: item.p,
          h: item.h,
          ...(item.d !== undefined ? { d: item.d } : {}),
          ...(item.o !== undefined ? { o: item.o } : {})
        }));
        return {
          textContent: JSON.stringify(items),
        };
      }
      return null;
    },
    body: { style: {} },
    // Scripts injected by core.loadAsset are captured here for tests
    scripts: [],
    head: { appendChild: (el) => { document.scripts.push(el); } },
    createElement: () => ({}),
    readyState: "complete",
    addEventListener: () => {},
  };

  const sessionStorage = {
    getItem: (k) => sessionData[k] || null,
    setItem: (k, v) => { sessionData[k] = v; },
    removeItem: (k) => { delete sessionData[k]; },
  };

  const localStorage = {
    getItem: (k) => localData[k] || null,
    setItem: (k, v) => { localData[k] = v; },
    removeItem: (k) => { delete localData[k]; },
  };

  return { window, document, sessionStorage, localStorage, events, sessionData };
}

// Mock fetch
function createFetchMock(responses = []) {
  let callCount = 0;
  const calls = [];

  const fetch = (url, opts) => {
    // The excluded-handles list is a separate startup read, not part of the save queue
    if (/api\/excluded/.test(String(url))) return Promise.resolve({ json: () => Promise.resolve({ ok: true, h: [] }) });
    calls.push({ url, opts });
    const idx = callCount++;
    const resp = responses[idx] || { ok: true };
    return Promise.resolve({
      json: () => Promise.resolve(resp),
    });
  };

  return { fetch, calls, getCallCount: () => callCount };
}

function loadCore(stub, fetchMock, loadServer = true, preloadLazy = true) {
  // Make CustomEvent available globally in the context
  class CustomEvent {
    constructor(type, opts) {
      this.type = type;
      this.detail = opts?.detail;
    }
  }

  const context = vm.createContext({
    window: stub.window,
    document: stub.document,
    sessionStorage: stub.sessionStorage,
    localStorage: stub.localStorage,
    fetch: fetchMock.fetch,
    console,
    Date,
    URL,
    TextEncoder,
    Promise,
    Map,
    CustomEvent,
    performance: { now: () => Date.now() },
    setTimeout,
  });

  vm.runInContext(coreSource, context);
  // Lazy server chunk is preloaded in tests (in the browser it loads on first use)
  if (preloadLazy) vm.runInContext(lazySource, context);

  // Load server module for logged-in tests (simulates defer script loading)
  if (loadServer && stub.window.__pvb?._serverConfig) {
    vm.runInContext(serverSource, context);
  }

  return stub.window.__pvb;
}

async function test(name, fn) {
  try {
    await fn();
    console.log(`✓ ${name}`);
    return true;
  } catch (e) {
    console.error(`✗ ${name}: ${e.message}`);
    return false;
  }
}

async function runTests() {
  let passed = 0;
  let failed = 0;

  // Test 1: First add sends 1 POST
  if (await test("First add sends 1 POST", async () => {
    const stub = createDOMStub({ loggedIn: true, serverItems: [] });
    const fetchMock = createFetchMock([{ ok: true, data: { count: 1, added: true } }]);
    const pvb = loadCore(stub, fetchMock);

    pvb.addItem({ variantId: "123", productId: "456", handle: "test" });

    // Wait for fetch
    await new Promise((r) => setTimeout(r, 50));

    if (fetchMock.calls.length !== 1) {
      throw new Error(`Expected 1 POST, got ${fetchMock.calls.length}`);
    }
    if (fetchMock.calls[0].opts.method !== "POST") {
      throw new Error(`Expected POST, got ${fetchMock.calls[0].opts.method}`);
    }
  })) { passed++; } else { failed++; }

  // Test 2: Add→remove→add fast ends with at most 3 requests
  if (await test("Add→remove→add ends correctly", async () => {
    const stub = createDOMStub({ loggedIn: true, serverItems: [] });
    const responses = [
      { ok: true, data: { count: 1, added: true } },
      { ok: true, data: { count: 0, removed: true } },
      { ok: true, data: { count: 1, added: true } },
    ];
    const fetchMock = createFetchMock(responses);
    const pvb = loadCore(stub, fetchMock);

    pvb.addItem({ variantId: "123", productId: "456", handle: "test" });
    pvb.removeItem("123");
    pvb.addItem({ variantId: "123", productId: "456", handle: "test" });

    // Wait for all fetches
    await new Promise((r) => setTimeout(r, 200));

    if (fetchMock.calls.length > 3) {
      throw new Error(`Expected at most 3 requests, got ${fetchMock.calls.length}`);
    }

    // Final state should be saved
    if (!pvb.hasItem("123")) {
      throw new Error("Item should be saved at end");
    }
  })) { passed++; } else { failed++; }

  // Test 3: Failed POST rolls the overlay back
  if (await test("Failed POST rolls back overlay", async () => {
    const stub = createDOMStub({ loggedIn: true, serverItems: [] });
    const fetchMock = createFetchMock([{ ok: false, error: "TEST_ERROR", code: "TEST_ERROR" }]);
    const pvb = loadCore(stub, fetchMock);

    let errorEvent = null;
    stub.window.addEventListener("pvb:error", (e) => { errorEvent = e; });

    pvb.addItem({ variantId: "123", productId: "456", handle: "test" });

    // Initially shows saved (optimistic)
    if (!pvb.hasItem("123")) {
      throw new Error("Item should show saved optimistically");
    }

    // Wait for fetch to fail
    await new Promise((r) => setTimeout(r, 50));

    // After failure, should be rolled back
    if (pvb.hasItem("123")) {
      throw new Error("Item should be rolled back after failure");
    }

    if (!errorEvent) {
      throw new Error("Error event should have been dispatched");
    }
  })) { passed++; } else { failed++; }

  // Test 4: Reload with unconfirmed entry sends it
  if (await test("Reload with unconfirmed entry sends it", async () => {
    // First session: add item but don't wait for response
    const stub1 = createDOMStub({ loggedIn: true, serverItems: [] });
    // This fetch will "never complete" (simulating navigation away)
    const fetchMock1 = createFetchMock([]);
    fetchMock1.fetch = () => new Promise(() => {}); // Never resolves

    const pvb1 = loadCore(stub1, fetchMock1);
    pvb1.addItem({ variantId: "789", productId: "999", handle: "test" });

    // Grab the overlay state
    const overlayJson = stub1.sessionData["pvb:overlay:v1"];
    if (!overlayJson) {
      throw new Error("Overlay should be saved to sessionStorage");
    }

    const overlay = JSON.parse(overlayJson);
    if (!overlay.adds || overlay.adds.length === 0) {
      throw new Error("Overlay should have an unconfirmed add");
    }
    if (overlay.adds[0].c === true) {
      throw new Error("Add should be unconfirmed (c !== true)");
    }

    // Second session: reload with same sessionStorage
    const stub2 = createDOMStub({ loggedIn: true, serverItems: [] });
    stub2.sessionData["pvb:overlay:v1"] = overlayJson;

    const fetchMock2 = createFetchMock([{ ok: true, data: { count: 1, added: true } }]);
    loadCore(stub2, fetchMock2);

    // Wait for retry
    await new Promise((r) => setTimeout(r, 50));

    if (fetchMock2.calls.length !== 1) {
      throw new Error(`Expected 1 retry POST, got ${fetchMock2.calls.length}`);
    }
  })) { passed++; } else { failed++; }

  // Test 5: Add→remove (fast) ends with server "removed"
  if (await test("Add→remove fast ends removed", async () => {
    const stub = createDOMStub({ loggedIn: true, serverItems: [] });
    const responses = [
      { ok: true, data: { count: 1, added: true } },
      { ok: true, data: { count: 0, removed: true } },
    ];
    const fetchMock = createFetchMock(responses);
    const pvb = loadCore(stub, fetchMock);

    pvb.addItem({ variantId: "555", productId: "666", handle: "test" });
    pvb.removeItem("555");

    // Wait for all fetches
    await new Promise((r) => setTimeout(r, 200));

    if (fetchMock.calls.length !== 2) {
      throw new Error(`Expected 2 requests, got ${fetchMock.calls.length}`);
    }

    // Final state should be removed
    if (pvb.hasItem("555")) {
      throw new Error("Item should be removed at end");
    }

    // No unconfirmed overlay entries
    const overlayJson = stub.sessionData["pvb:overlay:v1"];
    const overlay = overlayJson ? JSON.parse(overlayJson) : { adds: [], removes: [] };
    const unconfirmed = overlay.adds.filter(a => !a.c).concat(overlay.removes.filter(r => !r.c));
    if (unconfirmed.length > 0) {
      throw new Error("Should have no unconfirmed overlay entries");
    }
  })) { passed++; } else { failed++; }

  // Test 6: Add→remove→add→remove (fast) ends removed with at most 2 requests
  if (await test("Add→remove→add→remove fast ends removed", async () => {
    const stub = createDOMStub({ loggedIn: true, serverItems: [] });
    const responses = [
      { ok: true, data: { count: 1, added: true } },
      { ok: true, data: { count: 0, removed: true } },
    ];
    const fetchMock = createFetchMock(responses);
    const pvb = loadCore(stub, fetchMock);

    pvb.addItem({ variantId: "777", productId: "888", handle: "test" });
    pvb.removeItem("777");
    pvb.addItem({ variantId: "777", productId: "888", handle: "test" });
    pvb.removeItem("777");

    // Wait for all fetches
    await new Promise((r) => setTimeout(r, 200));

    // Should collapse to at most 2 requests (or even 0 if first toggle cancels)
    if (fetchMock.calls.length > 2) {
      throw new Error(`Expected at most 2 requests, got ${fetchMock.calls.length}`);
    }

    // Final state should be removed
    if (pvb.hasItem("777")) {
      throw new Error("Item should be removed at end");
    }
  })) { passed++; } else { failed++; }

  // Test 7: Network failure - exactly 1 request, 1 error, final state = confirmed
  if (await test("Network failure: 1 request, no retry", async () => {
    const stub = createDOMStub({ loggedIn: true, serverItems: [] });
    let callCount = 0;
    const rejectingFetch = (u) => { if (/api\/excluded/.test(String(u))) return Promise.reject(new Error("network")); callCount++; return Promise.reject(new Error("network")); };
    const fetchMock = { fetch: rejectingFetch, calls: [], getCallCount: () => callCount };
    const pvb = loadCore(stub, fetchMock);

    let errorCount = 0;
    stub.window.addEventListener("pvb:error", () => { errorCount++; });

    pvb.addItem({ variantId: "err1", productId: "err1", handle: "test" });

    await new Promise((r) => setTimeout(r, 100));

    if (callCount !== 1) {
      throw new Error(`Expected 1 request, got ${callCount}`);
    }
    if (errorCount !== 1) {
      throw new Error(`Expected 1 pvb:error, got ${errorCount}`);
    }
    // confirmed was false (not in Liquid), so after failure hasItem = false
    if (pvb.hasItem("err1")) {
      throw new Error("hasItem should be false (confirmed state)");
    }
  })) { passed++; } else { failed++; }

  // Test 8: Confirmed-removed item in Liquid, Save fails, hasItem stays false
  if (await test("Confirmed-removed item: Save fails, hasItem false", async () => {
    // serverItems has item, overlay has confirmed remove
    const stub = createDOMStub({ loggedIn: true, serverItems: [{ v: "liq1", p: "liq1", h: "test" }] });
    stub.sessionData["pvb:overlay:v1"] = JSON.stringify({
      adds: [],
      removes: [{ v: "liq1", ts: Date.now(), c: true }]
    });
    const fetchMock = createFetchMock([{ ok: false, code: "TEST_ERROR" }]);
    const pvb = loadCore(stub, fetchMock);

    // Initially hasItem = false (confirmed removed)
    if (pvb.hasItem("liq1")) {
      throw new Error("Initially hasItem should be false (confirmed removed)");
    }

    pvb.addItem({ variantId: "liq1", productId: "liq1", handle: "test" });

    // Optimistically shows saved
    if (!pvb.hasItem("liq1")) {
      throw new Error("After add, hasItem should be true (optimistic)");
    }

    await new Promise((r) => setTimeout(r, 100));

    // After failure, should rollback to confirmed state (false)
    if (pvb.hasItem("liq1")) {
      throw new Error("After failure, hasItem should be false (confirmed state)");
    }
  })) { passed++; } else { failed++; }

  // Test 9: 429 response - 1 request, no retry within 5s
  if (await test("429 response: no retry within 5s", async () => {
    const stub = createDOMStub({ loggedIn: true, serverItems: [] });
    const fetchMock = createFetchMock([
      { ok: false, code: "RATE_LIMITED" },
      { ok: true, data: { count: 1, added: true } }
    ]);
    const pvb = loadCore(stub, fetchMock);

    pvb.addItem({ variantId: "rl1", productId: "rl1", handle: "test" });

    await new Promise((r) => setTimeout(r, 100));

    if (fetchMock.calls.length !== 1) {
      throw new Error(`Expected 1 request after 429, got ${fetchMock.calls.length}`);
    }

    // Try again immediately - should be blocked and return ok: false
    const result = pvb.addItem({ variantId: "rl1", productId: "rl1", handle: "test" });

    await new Promise((r) => setTimeout(r, 100));

    if (fetchMock.calls.length !== 1) {
      throw new Error(`Expected still 1 request (paused), got ${fetchMock.calls.length}`);
    }
    if (result.ok !== false || result.reason !== "rate_limited") {
      throw new Error(`Expected {ok: false, reason: 'rate_limited'}, got ${JSON.stringify(result)}`);
    }
    // hasItem should be false (confirmed state)
    if (pvb.hasItem("rl1")) {
      throw new Error("hasItem should be false (confirmed state after 429)");
    }
  })) { passed++; } else { failed++; }

  // Test 10: 429 pause, then toggle after 5s works
  if (await test("429 pause expires after 5s", async () => {
    const stub = createDOMStub({ loggedIn: true, serverItems: [] });
    const fetchMock = createFetchMock([
      { ok: false, code: "RATE_LIMITED" },
      { ok: true, data: { count: 1, added: true } }
    ]);
    const pvb = loadCore(stub, fetchMock);

    // Stub Date.now to control time
    let fakeTime = Date.now();
    const realNow = Date.now;
    Date.now = () => fakeTime;

    try {
      pvb.addItem({ variantId: "rl2", productId: "rl2", handle: "test" });
      await new Promise((r) => setTimeout(r, 100));

      // Advance time past 5s pause
      fakeTime += 6000;

      // Now should be able to add again
      const result = pvb.addItem({ variantId: "rl2", productId: "rl2", handle: "test" });
      await new Promise((r) => setTimeout(r, 100));

      if (fetchMock.calls.length !== 2) {
        throw new Error(`Expected 2 requests (after pause expired), got ${fetchMock.calls.length}`);
      }
      if (result.ok !== true) {
        throw new Error(`Expected ok: true after pause, got ${JSON.stringify(result)}`);
      }
    } finally {
      Date.now = realNow;
    }
  })) { passed++; } else { failed++; }

  // Test 11: Second toggle within pause has correct hasItem and overlay
  if (await test("Second toggle within 429 pause: hasItem = confirmed, overlay consistent", async () => {
    // Start with confirmed-removed item (in Liquid but overlay has c:true remove)
    const stub = createDOMStub({ loggedIn: true, serverItems: [{ v: "rl3", p: "rl3", h: "test" }] });
    stub.sessionData["pvb:overlay:v1"] = JSON.stringify({
      adds: [],
      removes: [{ v: "rl3", ts: Date.now(), c: true }]
    });
    const fetchMock = createFetchMock([
      { ok: false, code: "RATE_LIMITED" }
    ]);
    const pvb = loadCore(stub, fetchMock);

    // Initially hasItem = false
    if (pvb.hasItem("rl3")) {
      throw new Error("Initially hasItem should be false");
    }

    // First save attempt - gets 429
    pvb.addItem({ variantId: "rl3", productId: "rl3", handle: "test" });
    await new Promise((r) => setTimeout(r, 100));

    // After 429, hasItem should be false (confirmed state)
    if (pvb.hasItem("rl3")) {
      throw new Error("After 429, hasItem should be false");
    }

    // Second toggle within pause - should fail early with rate_limited
    const result = pvb.addItem({ variantId: "rl3", productId: "rl3", handle: "test" });

    if (result.reason !== "rate_limited") {
      throw new Error(`Expected reason: rate_limited, got ${result.reason}`);
    }
    if (pvb.hasItem("rl3")) {
      throw new Error("After paused toggle, hasItem should still be false");
    }

    // Check overlay is consistent (should have confirmed remove)
    const overlayJson = stub.sessionData["pvb:overlay:v1"];
    const overlay = JSON.parse(overlayJson);
    const hasConfirmedRemove = overlay.removes.some(r => r.v === "rl3" && r.c);
    if (!hasConfirmedRemove) {
      throw new Error("Overlay should have confirmed remove for rl3");
    }
  })) { passed++; } else { failed++; }

  // Test 12: Guest mode works with core only (no server module)
  if (await test("Guest mode works with core only", async () => {
    const stub = createDOMStub({ loggedIn: false });
    const fetchMock = createFetchMock([]);
    const pvb = loadCore(stub, fetchMock, false); // Don't load server

    // Guest add should work via localStorage
    const result = pvb.addItem({ variantId: "g1", productId: "g1", handle: "test" });
    if (!result.ok) {
      throw new Error(`Expected ok: true, got ${JSON.stringify(result)}`);
    }
    if (!pvb.hasItem("g1")) {
      throw new Error("hasItem should be true after add");
    }
    if (pvb.getCount() !== 1) {
      throw new Error(`Expected count 1, got ${pvb.getCount()}`);
    }

    // Remove should work
    const removeResult = pvb.removeItem("g1");
    if (!removeResult.ok) {
      throw new Error(`Expected remove ok: true, got ${JSON.stringify(removeResult)}`);
    }
    if (pvb.hasItem("g1")) {
      throw new Error("hasItem should be false after remove");
    }

    // No server requests made
    if (fetchMock.calls.length !== 0) {
      throw new Error(`Expected 0 requests (guest mode), got ${fetchMock.calls.length}`);
    }

    // LocalStorage should have the board
    const stored = stub.localStorage.getItem("pvb:board:v1");
    if (!stored) {
      throw new Error("localStorage should have the board");
    }
  })) { passed++; } else { failed++; }

  // Test 13: Item only in other list - tap does nothing, heart stays filled
  if (await test("Item only in other list: tap does nothing, heart stays filled", async () => {
    // Item in Liquid but d:0 (not in default list)
    const stub = createDOMStub({ loggedIn: true, serverItems: [{ v: "123456", p: "789012", h: "test-prod", d: 0 }] });
    const fetchMock = createFetchMock([]);
    const pvb = loadCore(stub, fetchMock);

    // Initially hasItem = true (it's in another list)
    if (!pvb.hasItem("123456")) {
      throw new Error("hasItem should be true (item in other list)");
    }

    let infoEvent = null;
    stub.window.addEventListener("pvb:info", (e) => { infoEvent = e; });

    // Try to remove - should fail with in_other_list
    const result = pvb.removeItem("123456");
    if (result.ok !== false || result.reason !== "in_other_list") {
      throw new Error(`Expected {ok: false, reason: 'in_other_list'}, got ${JSON.stringify(result)}`);
    }

    // No request made
    if (fetchMock.calls.length !== 0) {
      throw new Error(`Expected 0 requests, got ${fetchMock.calls.length}`);
    }

    // Heart still filled
    if (!pvb.hasItem("123456")) {
      throw new Error("hasItem should still be true");
    }

    // Info event dispatched
    if (!infoEvent || infoEvent.detail.code !== "IN_OTHER_LIST") {
      throw new Error("pvb:info IN_OTHER_LIST should have been dispatched");
    }

    // Second tap should NOT dispatch again
    infoEvent = null;
    pvb.removeItem("123456");
    if (infoEvent) {
      throw new Error("pvb:info should NOT be dispatched on second tap");
    }
  })) { passed++; } else { failed++; }

  // Test 14: picker adds to a second list: one POST with listId, item now multi-list
  if (await test("setLists adds to another list and marks inOtherList", async () => {
    const stub = createDOMStub({ loggedIn: true, serverItems: [{ v: "123456", p: "789012", h: "test-prod", d: 1 }] });
    const fetchMock = createFetchMock([{ ok: true, data: { added: true } }]);
    const pvb = loadCore(stub, fetchMock);
    if (pvb._server.inOtherList("123456")) throw new Error("Should start default-only");
    const item = { variantId: "123456", productId: "789012", handle: "test-prod" };
    const done = await pvb._server.setLists(item, { default: true, l_aaaaaaaa: false }, [{ id: "l_aaaaaaaa", add: true }]);
    if (done.length !== 1) throw new Error(`Expected 1 done change, got ${done.length}`);
    if (fetchMock.calls.length !== 1) throw new Error(`Expected 1 request, got ${fetchMock.calls.length}`);
    const body = JSON.parse(fetchMock.calls[0].opts.body);
    if (fetchMock.calls[0].opts.method !== "POST" || body.listId !== "l_aaaaaaaa") throw new Error("Wrong request");
    if (!pvb.hasItem("123456") || !pvb._server.inOtherList("123456")) throw new Error("Should be saved and in another list");
  })) { passed++; } else { failed++; }

  // Test 15: picker unchecks every list: heart empties
  if (await test("setLists removing all lists empties the heart", async () => {
    const stub = createDOMStub({ loggedIn: true, serverItems: [{ v: "123456", p: "789012", h: "test-prod", d: 1, o: 1 }] });
    const fetchMock = createFetchMock([{ ok: true, data: { removed: true } }, { ok: true, data: { removed: true } }]);
    const pvb = loadCore(stub, fetchMock);
    let removedEvent = false;
    stub.window.addEventListener("pvb:removed", () => { removedEvent = true; });
    const item = { variantId: "123456", productId: "789012", handle: "test-prod" };
    await pvb._server.setLists(item, { default: true, l_aaaaaaaa: true }, [{ id: "default", add: false }, { id: "l_aaaaaaaa", add: false }]);
    if (fetchMock.calls.length !== 2) throw new Error(`Expected 2 requests, got ${fetchMock.calls.length}`);
    if (pvb.hasItem("123456") || pvb.hasHandle("test-prod")) throw new Error("Heart should be empty");
    if (!removedEvent) throw new Error("pvb:removed should fire");
  })) { passed++; } else { failed++; }

  // Test 16: a failed change keeps the old membership
  if (await test("setLists failed POST keeps state", async () => {
    const stub = createDOMStub({ loggedIn: true, serverItems: [] });
    const fetchMock = createFetchMock([{ ok: false, code: "UPSTREAM" }]);
    const pvb = loadCore(stub, fetchMock);
    const item = { variantId: "123456", productId: "789012", handle: "test-prod" };
    const done = await pvb._server.setLists(item, { default: false }, [{ id: "default", add: true }]);
    if (done.length !== 0) throw new Error("No change should be done");
    if (pvb.hasItem("123456")) throw new Error("Heart should stay empty");
  })) { passed++; } else { failed++; }

  // Test 17: logged in, default-only saved item: tap removes (no picker)
  if (await test("tapHeart default-only removes with one DELETE", async () => {
    const stub = createDOMStub({ loggedIn: true, serverItems: [{ v: "123456", p: "789012", h: "test-prod", d: 1 }] });
    const fetchMock = createFetchMock([{ ok: true, data: { removed: true } }]);
    const pvb = loadCore(stub, fetchMock);
    const r = await pvb.tapHeart({ variantId: "123456", productId: "789012", handle: "test-prod" });
    if (!r.ok) throw new Error("Remove should succeed");
    await new Promise((res) => setTimeout(res, 10));
    if (fetchMock.calls.length !== 1 || fetchMock.calls[0].opts.method !== "DELETE") throw new Error("Expected one DELETE");
  })) { passed++; } else { failed++; }

  // Test 18: picker bundle missing: empty heart falls back to a plain save
  if (await test("tapHeart falls back to save when picker cannot load", async () => {
    const stub = createDOMStub({ loggedIn: true, serverItems: [] });
    const fetchMock = createFetchMock([{ ok: true, data: { added: true } }]);
    const pvb = loadCore(stub, fetchMock);
    await pvb.tapHeart({ variantId: "123456", productId: "789012", handle: "test-prod" });
    await new Promise((res) => setTimeout(res, 10));
    if (!pvb.hasItem("123456")) throw new Error("Should be saved");
    if (fetchMock.calls.length !== 1 || fetchMock.calls[0].opts.method !== "POST") throw new Error("Expected one POST");
  })) { passed++; } else { failed++; }

  // Test 19: guest tap saves locally, no network
  if (await test("tapHeart guest saves to localStorage", async () => {
    const stub = createDOMStub({ loggedIn: false });
    const fetchMock = createFetchMock([]);
    const pvb = loadCore(stub, fetchMock);
    await pvb.tapHeart({ variantId: "123456", productId: "789012", handle: "test-prod" });
    if (!pvb.hasHandle("test-prod")) throw new Error("Should be saved");
    if (fetchMock.calls.length !== 0) throw new Error("Guest should not call the API");
  })) { passed++; } else { failed++; }

  // Test 20: picker lists come from the Liquid cache with no request, and follow setLists
  if (await test("Picker lists render from Liquid cache, then follow changes", async () => {
    const stub = createDOMStub({
      loggedIn: true,
      serverItems: [{ v: "123456", p: "789012", h: "test-prod", d: 1, o: 1 }],
      lists: [
        { id: "default", n: "My Wishlist", c: 1, v: ["123456"] },
        { id: "l_aaaaaaaa", n: "Living Room", c: 2, v: ["123456", "999999"] },
      ],
    });
    const fetchMock = createFetchMock([{ ok: true, data: { removed: true } }]);
    const pvb = loadCore(stub, fetchMock);
    const L = await pvb._server.lazy();
    const rows = L.getLists("123456");
    if (fetchMock.calls.length !== 0) throw new Error("Lists must not need a request");
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    if (!byId.default.has || byId.default.count !== 1) throw new Error("Default row wrong");
    if (!byId.l_aaaaaaaa.has || byId.l_aaaaaaaa.count !== 2) throw new Error("Living Room row wrong");
    await pvb._server.setLists({ variantId: "123456", productId: "789012", handle: "test-prod" },
      { default: true, l_aaaaaaaa: true }, [{ id: "l_aaaaaaaa", add: false }]);
    const after = Object.fromEntries(L.getLists("123456").map((r) => [r.id, r]));
    if (after.l_aaaaaaaa.has || after.l_aaaaaaaa.count !== 1) throw new Error("Cache should follow setLists");
    if (pvb._server.inOtherList("123456")) throw new Error("No longer in another list");
  })) { passed++; } else { failed++; }

  // Test 21: toast asked for before its bundle loads still shows once it loads
  if (await test("Toast requested before bundle loads still shows", async () => {
    const stub = createDOMStub({ loggedIn: false, assets: { toast: "/t.js" } });
    const pvb = loadCore(stub, createFetchMock([]));
    pvb.toast("Added to 1 list", "default");
    if (stub.document.scripts.length !== 1) throw new Error("Toast bundle should be requested");
    const shown = [];
    stub.window.__pvbToast = { show: (t, href) => shown.push([t, href]) };
    stub.document.scripts[0].onload();
    await new Promise((res) => setTimeout(res, 10));
    if (shown.length !== 1 || shown[0][0] !== "Added to 1 list" || shown[0][1] !== "/apps/board/wishlist?list=default") {
      throw new Error(`Toast not shown: ${JSON.stringify(shown)}`);
    }
  })) { passed++; } else { failed++; }

  // Test 22: first load of the toast bundle fails (fresh deploy): one retry, then it shows
  if (await test("Toast bundle load fails once, retry shows it", async () => {
    const stub = createDOMStub({ loggedIn: false, assets: { toast: "/t.js" } });
    const pvb = loadCore(stub, createFetchMock([]));
    pvb.toast("Removed from My Wishlist");
    stub.document.scripts[0].onerror();
    await new Promise((res) => setTimeout(res, 900));
    if (stub.document.scripts.length !== 2) throw new Error("Should retry once");
    const shown = [];
    stub.window.__pvbToast = { show: (t) => shown.push(t) };
    stub.document.scripts[1].onload();
    await new Promise((res) => setTimeout(res, 10));
    if (shown[0] !== "Removed from My Wishlist") throw new Error("Toast should show after retry");
  })) { passed++; } else { failed++; }

  // Test 23: login loads the lazy chunk only when there is guest data to hand over
  if (await test("Lazy chunk loads at login only with guest data", async () => {
    const quiet = createDOMStub({ loggedIn: true, serverItems: [], assets: { lazy: "/l.js" } });
    loadCore(quiet, createFetchMock([]), true, false);
    if (quiet.document.scripts.length !== 0) throw new Error("No guest data: lazy chunk should not load");
    const busy = createDOMStub({ loggedIn: true, serverItems: [], assets: { lazy: "/l.js" } });
    busy.localStorage.setItem("pvb:board:v1", JSON.stringify({ items: [{ variantId: "1", productId: "2", handle: "x" }] }));
    loadCore(busy, createFetchMock([]), true, false);
    if (busy.document.scripts.length !== 1) throw new Error("Guest items: lazy chunk should load");
  })) { passed++; } else { failed++; }

  console.log(`\n${passed} passed, ${failed} failed`);
  return failed === 0;
}

runTests().then((ok) => process.exit(ok ? 0 : 1));
