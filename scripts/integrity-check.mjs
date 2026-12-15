#!/usr/bin/env node
/**
 * Wishlist integrity: runs the sequences that touch the stored list against an
 * in-memory metafield (no store access) and asserts piece counts never drop
 * unexpectedly and every count rule agrees.
 *
 * Usage: node scripts/integrity-check.mjs
 */
import {
  getWishlist, addItem, removeItem, mergeItems, createList, editWishlist, deleteList, removeEverywhere, setUnpicked, changeVariant,
} from "../app/models/wishlist.server.js";

const CID = "gid://shopify/Customer/1";

// In-memory admin: one customer metafield with digest checks
function fakeAdmin(initial) {
  let value = initial ? JSON.stringify(initial) : null;
  let digest = 1;
  const reply = (data) => ({ json: async () => ({ data }) });
  return {
    peek: () => (value ? JSON.parse(value) : null),
    graphql: async (query, opts) => {
      await new Promise((r) => setTimeout(r, Math.random() * 3));
      if (query.includes("GetCustomerWishlist")) {
        return reply({ customer: { id: CID, metafield: value ? { value, compareDigest: String(digest) } : null } });
      }
      const input = opts.variables.metafields[0];
      if (String(input.compareDigest ?? "") !== (value ? String(digest) : "")) {
        return reply({ metafieldsSet: { metafields: [], userErrors: [{ code: "STALE_OBJECT", message: "stale" }] } });
      }
      value = input.value;
      digest++;
      return reply({ metafieldsSet: { metafields: [{ id: "m", value, compareDigest: String(digest) }], userErrors: [] } });
    },
  };
}

const item = (n, saveType) => ({ variantId: String(46700000000 + n), productId: String(86000000000 + n), handle: "p-" + n, ...(saveType ? { saveType } : {}) });
const total = (wl) => wl.lists.reduce((s, l) => s + l.items.length, 0);
const inList = (wl, id, n) => (wl.lists.find((l) => l.id === id)?.items || []).some((i) => i.variantId === String(46700000000 + n));

// One count rule: list count = items in that list; pill = distinct pieces outside Saved for You
function counts(wl) {
  const perList = Object.fromEntries(wl.lists.map((l) => [l.id, l.items.length]));
  const pill = new Set(wl.lists.filter((l) => l.id !== "saved-for-you").flatMap((l) => l.items.map((i) => i.variantId))).size;
  return { perList, pill, total: total(wl) };
}
function agree(wl, label) {
  const c = counts(wl);
  const sum = Object.values(c.perList).reduce((a, b) => a + b, 0);
  assert(sum === c.total, label + ": list counts add up to total");
  assert(c.pill <= c.total, label + ": pill never above total");
  const ids = wl.lists.flatMap((l) => l.items.map((i) => i.variantId + "@" + l.id));
  assert(new Set(ids).size === ids.length, label + ": no duplicate in one list");
}

let pass = 0, fail = 0;
function assert(c, m) { if (!c) throw new Error(m); }
async function test(name, fn) {
  try { await fn(); pass++; console.log("✓ " + name); } catch (e) { fail++; console.log("✗ " + name + ": " + e.message); }
}

async function seeded(n = 10) {
  const admin = fakeAdmin(null);
  for (let i = 1; i <= n; i++) { const r = await addItem(admin, CID, item(i)); if (!r.ok) throw new Error("seed " + i + " " + JSON.stringify(r)); }
  return admin;
}

await test("smart save -> Undo -> smart save -> hand save keeps counts", async () => {
  const admin = await seeded(10);
  await addItem(admin, CID, item(50, "smart"));
  let wl = admin.peek();
  assert(inList(wl, "saved-for-you", 50) && total(wl) === 11, "smart lands in Saved for You");
  const r = await removeItem(admin, CID, "46700000050", "saved-for-you");
  assert(r.ok, "undo ok");
  wl = admin.peek();
  assert(!wl.lists.some((l) => l.id === "saved-for-you"), "empty Saved for You is not stored");
  assert(total(wl) === 10, "10 after undo");
  await addItem(admin, CID, item(50, "smart"));
  await addItem(admin, CID, item(50));
  wl = admin.peek();
  assert(inList(wl, "default", 50) && !inList(wl, "saved-for-you", 50), "hand save moves it out");
  assert(total(wl) === 11, "11 after hand save");
  agree(wl, "after hand save");
});

await test("Undo when Saved for You is already gone is a no-op", async () => {
  const admin = await seeded(3);
  const r = await removeItem(admin, CID, "46700000099", "saved-for-you");
  assert(r.ok && r.data.removed === false, "idempotent");
  assert(total(admin.peek()) === 3, "count unchanged");
});

await test("move into a project keeps the piece once, counts agree", async () => {
  const admin = await seeded(5);
  const c = await createList(admin, CID, "Project");
  const lid = c.data.list?.id || c.data.id || admin.peek().lists.find((l) => l.name === "Project").id;
  await addItem(admin, CID, item(60, "smart"));
  await addItem(admin, CID, item(60), lid);
  const wl = admin.peek();
  assert(inList(wl, lid, 60) && !inList(wl, "saved-for-you", 60), "moved");
  assert(total(wl) === 6, "6 pieces");
  agree(wl, "after move");
});

await test("piece in a project can also be smart saved (both lists)", async () => {
  const admin = await seeded(4);
  await addItem(admin, CID, item(2, "smart"));
  const wl = admin.peek();
  assert(inList(wl, "default", 2) && inList(wl, "saved-for-you", 2), "in both");
  assert(counts(wl).pill === 4, "pill counts distinct pieces outside Saved for You");
});

await test("guest merge: smart goes to Saved for You, hand save leaves it", async () => {
  const admin = await seeded(3);
  assert(total(admin.peek()) === 3, "seeded 3 but " + total(admin.peek()));
  await mergeItems(admin, CID, [item(70, "smart"), item(71)]);
  let wl = admin.peek();
  assert(inList(wl, "saved-for-you", 70) && inList(wl, "default", 71), "split on merge");
  await mergeItems(admin, CID, [item(70)]);
  wl = admin.peek();
  assert(!inList(wl, "saved-for-you", 70) && inList(wl, "default", 70), "hand merge takes it out");
  assert(total(wl) === 5, "no piece lost, got " + wl.lists.map((l) => l.id + ":" + l.items.map((i) => i.variantId.slice(-2))));
  agree(wl, "after merge");
});

await test("legacy smart item in default migrates once and nothing drops", async () => {
  const admin = fakeAdmin({ v: 1, lists: [{ id: "default", name: "My Wishlist", visibility: "private", items: [
    { ...item(1) }, { ...item(2, "smart") }, { ...item(3, "smart") },
  ] }] });
  const a = await getWishlist(admin, CID);
  assert(total(a) === 3, "3 after read");
  assert(inList(a, "saved-for-you", 2) && inList(a, "default", 1), "migrated");
  const b = await getWishlist(admin, CID);
  assert(JSON.stringify(counts(a)) === JSON.stringify(counts(b)), "idempotent");
  await new Promise((r) => setTimeout(r, 50));
  const stored = admin.peek();
  assert(total(stored) === 3 && inList(stored, "saved-for-you", 2) && !inList(stored, "default", 2), "migration persisted");
});

await test("concurrent adds, removes and page loads lose nothing", async () => {
  const admin = await seeded(10);
  const ops = [];
  for (let i = 100; i < 120; i++) ops.push(addItem(admin, CID, item(i)));
  for (let i = 1; i <= 5; i++) ops.push(removeItem(admin, CID, String(46700000000 + i)));
  for (let i = 0; i < 8; i++) ops.push(getWishlist(admin, CID));
  await Promise.all(ops);
  const wl = admin.peek();
  assert(total(wl) === 10 + 20 - 5, "expected 25, got " + total(wl) + " " + wl.lists.map((l) => l.id + ":" + l.items.length));
  agree(wl, "after concurrent");
});

await test("write guard refuses a write that drops unrequested pieces", async () => {
  const admin = await seeded(12);
  const r = await editWishlist(admin, CID, (wl) => { wl.lists[0].items.splice(0, 6); return { write: true, result: { ok: true } }; });
  assert(!r.ok && r.error === "WRITE_GUARD", "refused: " + JSON.stringify(r));
  assert(total(admin.peek()) === 12, "nothing removed, got " + total(admin.peek()));
  const one = await editWishlist(admin, CID, (wl) => { wl.lists[0].items.splice(0, 1); return { write: true, result: { ok: true } }; });
  assert(one.ok && total(admin.peek()) === 11, "a single remove still passes");
});

await test("guest merge of several hand saves that sit in Saved for You passes the guard", async () => {
  const admin = await seeded(3);
  for (const n of [80, 81, 82]) { await addItem(admin, CID, item(n)); await addItem(admin, CID, item(n, "smart")); }
  const r = await mergeItems(admin, CID, [item(80), item(81), item(82), item(83)]);
  assert(r.ok, "merge ok: " + JSON.stringify(r));
  const wl = admin.peek();
  assert(!wl.lists.some((l) => l.id === "saved-for-you") && total(wl) === 7, "cleaned and counted: " + total(wl));
});

await test("deleteList with several pieces and removeEverywhere across lists pass the guard", async () => {
  const admin = await seeded(2);
  const c = await createList(admin, CID, "A");
  const lid = admin.peek().lists.find((l) => l.name === "A").id;
  for (const n of [90, 91, 92, 93]) await addItem(admin, CID, item(n), lid);
  await addItem(admin, CID, item(90));
  const e = await removeEverywhere(admin, CID, String(46700000000 + 90));
  assert(e.ok && total(admin.peek()) === 5, "removeEverywhere ok: " + JSON.stringify(e));
  const d = await deleteList(admin, CID, lid);
  assert(d.ok && total(admin.peek()) === 2, "deleteList ok: " + JSON.stringify(d));
  assert(c.ok, "list created");
});

await test("Select Variant flag: set from a card save, cleared by picking, same on a second device", async () => {
  const admin = await seeded(10);
  await addItem(admin, CID, item(60));
  const r = await setUnpicked(admin, CID, ["46700000060"], true);
  assert(r.ok, "flag set ok");
  // A second device reads the same stored list
  let wl = await getWishlist(admin, CID);
  const flagged = (w, n) => w.lists.some((l) => l.items.some((i) => i.variantId === String(46700000000 + n) && i.u === 1));
  assert(flagged(wl, 60) && total(wl) === 11, "flag is stored on the item, no piece lost");
  // A flag for a piece that is not saved changes nothing
  await setUnpicked(admin, CID, ["46799999999"], true);
  assert(total(admin.peek()) === 11, "unknown variant adds nothing");
  // Confirming the same variant clears the flag
  await setUnpicked(admin, CID, ["46700000060"], false);
  assert(!flagged(admin.peek(), 60), "confirm clears the flag");
  // Changing the variant drops the flag too
  await setUnpicked(admin, CID, ["46700000060"], true);
  const c = await changeVariant(admin, CID, "default", "46700000060", "46700000061", "86000000060");
  assert(c.ok, "change ok");
  wl = admin.peek();
  assert(inList(wl, "default", 61) && !flagged(wl, 61) && !wl.lists.some((l) => l.items.some((i) => i.u)), "new variant has no flag");
  assert(total(wl) === 11, "count unchanged after variant change");
  // Moving a flagged piece to another list keeps the flag
  await setUnpicked(admin, CID, ["46700000062"], true).catch(() => {});
  await addItem(admin, CID, item(62));
  await setUnpicked(admin, CID, ["46700000062"], true);
  const mv = await createList(admin, CID, "Move");
  const lid2 = admin.peek().lists.find((l) => l.name === "Move").id;
  await addItem(admin, CID, item(62), lid2);
  await removeItem(admin, CID, "46700000062", "default");
  assert(inList(admin.peek(), lid2, 62) && admin.peek().lists.find((l) => l.id === lid2).items[0].u === 1, "moved piece keeps the flag " + JSON.stringify(mv));
  // Smart Save pieces are never flagged
  await addItem(admin, CID, item(70, "smart"));
  await setUnpicked(admin, CID, ["46700000070"], true);
  assert(!flagged(admin.peek(), 70), "smart piece is not flagged");
  agree(admin.peek(), "after flag steps");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
