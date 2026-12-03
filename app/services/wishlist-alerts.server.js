/**
 * Wishlist alerts: Price Drop, Back In Stock, Low Stock.
 *
 * The evaluate* functions are pure. They take a product or inventory change and
 * the saver index entry (pvb_product_savers, handle = product id) and return the
 * alerts to send plus the updated savers list.
 *
 * Baselines live on each saver entry inside the existing `savers` JSON:
 *   lastPrice (number), lastQty (number), lastAlertAt (ISO string).
 * The first change seen for a saver only records the baseline.
 *
 * Logs hold codes and counts only. No email, key or customer id.
 */

import { acquireLock } from "../lib/keyed-lock.server.js";
import { getByHandle, upsert, gql } from "../lib/store.server.js";
import { getAdminClient } from "./admin-token.server.js";
import { getSettings } from "../models/settings.server.js";
import { sendWishlistEvent, lookupCustomerEmail } from "./notify.server.js";
import { log } from "../utils/log.server.js";

// Technical safety limit per webhook (not a merchant setting)
export const MAX_SENDS_PER_WEBHOOK = 50;

const DAY_MS = 24 * 60 * 60 * 1000;

function toCents(value) {
  const n = typeof value === "string" ? parseFloat(value) : value;
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

function toQty(value) {
  const n = typeof value === "string" ? parseInt(value, 10) : value;
  return Number.isInteger(n) ? n : null;
}

function inCooldown(saver, now, cooldownDays) {
  if (!saver.lastAlertAt) return false;
  const last = Date.parse(saver.lastAlertAt);
  if (!Number.isFinite(last)) return false;
  return now - last < cooldownDays * DAY_MS;
}

function readSavers(entry) {
  return Array.isArray(entry?.savers) ? entry.savers : [];
}

/**
 * Price check for one variant.
 * @param {{variantId: string, price: string|number}} change
 * @param {{savers?: object[]}|null} entry saver index entry
 * @param {{priceDropMinPercent: number, alertCooldownDays: number}} settings
 * @param {{now?: number, cap?: number}} [opts] cap = sends still allowed
 * @returns {{alerts: object[], savers: object[], changed: boolean, capped: number}}
 */
export function evaluatePriceChange(change, entry, settings, opts = {}) {
  const now = opts.now ?? Date.now();
  const cap = opts.cap ?? MAX_SENDS_PER_WEBHOOK;
  const variantId = String(change.variantId);
  const newCents = toCents(change.price);
  const savers = readSavers(entry).map((s) => ({ ...s }));
  const alerts = [];
  let changed = false;
  let capped = 0;
  if (newCents === null) return { alerts, savers, changed, capped };

  for (const saver of savers) {
    if (String(saver.variantId) !== variantId) continue;
    const oldCents = toCents(saver.lastPrice);
    if (oldCents === null || oldCents <= 0) {
      // First time seen: record the baseline only
      saver.lastPrice = newCents / 100;
      changed = true;
      continue;
    }
    if (newCents >= oldCents) {
      if (newCents > oldCents) {
        saver.lastPrice = newCents / 100;
        changed = true;
      }
      continue;
    }
    // Compare in cents: drop% >= min%  <=>  (old - new) * 100 >= min * old
    const bigEnough = (oldCents - newCents) * 100 >= settings.priceDropMinPercent * oldCents;
    if (!bigEnough) continue; // keep the baseline so small drops add up

    if (inCooldown(saver, now, settings.alertCooldownDays)) {
      saver.lastPrice = newCents / 100;
      changed = true;
      continue;
    }
    if (alerts.length >= cap) {
      capped++; // left untouched, picked up on the next change
      continue;
    }
    alerts.push({
      metric: "Price Drop",
      customerId: String(saver.customerId),
      variantId,
      oldPrice: oldCents / 100,
      newPrice: newCents / 100,
    });
    saver.lastPrice = newCents / 100;
    saver.lastAlertAt = new Date(now).toISOString();
    changed = true;
  }
  return { alerts, savers, changed, capped };
}

/**
 * Stock check for one variant (total quantity).
 * Back In Stock: 0 or less to above 0.
 * Low Stock: above the threshold to the threshold or below, but not 0.
 * @param {{variantId: string, quantity: number}} change
 * @returns {{alerts: object[], savers: object[], changed: boolean, capped: number}}
 */
export function evaluateInventoryChange(change, entry, settings, opts = {}) {
  const now = opts.now ?? Date.now();
  const cap = opts.cap ?? MAX_SENDS_PER_WEBHOOK;
  const variantId = String(change.variantId);
  const qty = toQty(change.quantity);
  const savers = readSavers(entry).map((s) => ({ ...s }));
  const alerts = [];
  let changed = false;
  let capped = 0;
  if (qty === null) return { alerts, savers, changed, capped };

  for (const saver of savers) {
    if (String(saver.variantId) !== variantId) continue;
    const oldQty = toQty(saver.lastQty);
    if (oldQty === null) {
      saver.lastQty = qty;
      changed = true;
      continue;
    }
    if (oldQty === qty) continue;

    let metric = null;
    if (oldQty <= 0 && qty > 0) metric = "Back In Stock";
    else if (oldQty > settings.lowStockThreshold && qty > 0 && qty <= settings.lowStockThreshold) metric = "Low Stock";

    if (!metric) {
      saver.lastQty = qty;
      changed = true;
      continue;
    }
    if (inCooldown(saver, now, settings.alertCooldownDays)) {
      saver.lastQty = qty;
      changed = true;
      continue;
    }
    if (alerts.length >= cap) {
      capped++;
      continue;
    }
    alerts.push({
      metric,
      customerId: String(saver.customerId),
      variantId,
      oldQty,
      newQty: qty,
    });
    saver.lastQty = qty;
    saver.lastAlertAt = new Date(now).toISOString();
    changed = true;
  }
  return { alerts, savers, changed, capped };
}

// ---------------------------------------------------------------------------
// Orchestration (used by the webhook routes). Never throws.
// ---------------------------------------------------------------------------

function alertsActive(settings) {
  return Boolean(settings?.wishlistAlertsEnabled && settings.notificationsEnabled && settings.klaviyoKeyEncrypted);
}

function pickInfo(info) {
  return {
    title: info?.title || "",
    handle: info?.handle || "",
    imageUrl: info?.imageUrl || "",
  };
}

function buildProperties(shop, alert, info, variantTitle) {
  const p = pickInfo(info);
  const props = {
    product_title: p.title,
    variant_title: variantTitle || "",
    product_url: p.handle ? `https://${shop}/products/${p.handle}` : "",
    image_url: p.imageUrl,
    variant_id: alert.variantId,
  };
  if (alert.metric === "Price Drop") {
    props.old_price = alert.oldPrice.toFixed(2);
    props.new_price = alert.newPrice.toFixed(2);
  } else {
    props.old_quantity = alert.oldQty;
    props.new_quantity = alert.newQty;
  }
  return props;
}

/**
 * Looks up each saver's email (once per customer) and sends the events.
 * `deps` replaces collaborators in the check script.
 * @returns {Promise<{sent: number, failed: number}>}
 */
export async function sendAlerts(shop, admin, alerts, info, variantTitles, deps = {}) {
  const lookup = deps.lookupEmail || lookupCustomerEmail;
  const send = deps.sendEvent || sendWishlistEvent;
  const emails = new Map();
  let sent = 0;
  let failed = 0;
  for (const alert of alerts) {
    try {
      if (!emails.has(alert.customerId)) {
        emails.set(alert.customerId, await lookup(admin, `gid://shopify/Customer/${alert.customerId}`));
      }
      const email = emails.get(alert.customerId);
      if (!email) {
        failed++;
        continue;
      }
      const res = await send(shop, {
        metric: alert.metric,
        email,
        properties: buildProperties(shop, alert, info, variantTitles?.get(alert.variantId)),
      }, deps.sendDeps || {});
      if (res?.ok) sent++;
      else failed++;
    } catch {
      failed++;
    }
  }
  return { sent, failed };
}

async function applyAndSend(shop, admin, productId, evaluate, info, variantTitles, deps) {
  const settings = await (deps.getSettings || getSettings)(shop);
  if (!alertsActive(settings)) return { skipped: "off" };

  const release = await (deps.acquireLock || acquireLock)(`savers:${productId}`);
  let result;
  try {
    const entry = await (deps.getByHandle || getByHandle)(admin, "pvb_product_savers", productId);
    if (!entry || readSavers(entry).length === 0) return { skipped: "no_savers" };
    result = evaluate(entry, settings);
    if (result.changed) {
      await (deps.upsert || upsert)(admin, "pvb_product_savers", productId, { savers: result.savers });
    }
  } finally {
    release();
  }

  if (result.capped > 0) log.warn("wishlist_alerts.capped", { shop, productId, capped: result.capped });
  const out = await sendAlerts(shop, admin, result.alerts, info, variantTitles, deps);
  log.info("wishlist_alerts.done", { shop, productId, alerts: result.alerts.length, sent: out.sent, failed: out.failed });
  return { ...out, alerts: result.alerts.length, capped: result.capped };
}

/**
 * products/update payload (REST shape): handles price drops.
 */
export async function processProductUpdate(shop, admin, payload, deps = {}) {
  try {
    const productId = String(payload?.id ?? "");
    if (!/^\d+$/.test(productId)) return { skipped: "bad_payload" };
    const variants = Array.isArray(payload.variants) ? payload.variants : [];
    const info = { title: payload.title, handle: payload.handle, imageUrl: payload.image?.src };
    const titles = new Map(variants.map((v) => [String(v.id), v.title]));

    const evaluate = (entry, settings) => {
      let current = entry;
      const merged = { alerts: [], savers: readSavers(entry), changed: false, capped: 0 };
      for (const v of variants) {
        const r = evaluatePriceChange(
          { variantId: String(v.id), price: v.price },
          current,
          settings,
          { now: deps.now, cap: MAX_SENDS_PER_WEBHOOK - merged.alerts.length },
        );
        merged.alerts.push(...r.alerts);
        merged.savers = r.savers;
        merged.changed = merged.changed || r.changed;
        merged.capped += r.capped;
        current = { savers: r.savers };
      }
      return merged;
    };
    return await applyAndSend(shop, admin, productId, evaluate, info, titles, deps);
  } catch (err) {
    log.warn("wishlist_alerts.failed", { shop, step: "product", code: err?.code || "error" });
    return { skipped: "error" };
  }
}

const INVENTORY_QUERY = `
  query AlertInventoryItem($id: ID!) {
    inventoryItem(id: $id) {
      variant {
        id
        title
        inventoryQuantity
        image { url }
        product { id title handle featuredImage { url } }
      }
    }
  }
`;

/**
 * inventory_levels/update payload: handles Back In Stock and Low Stock.
 * The total quantity of the variant is read from the Admin API.
 */
export async function processInventoryUpdate(shop, admin, payload, deps = {}) {
  try {
    const itemId = String(payload?.inventory_item_id ?? "");
    if (!/^\d+$/.test(itemId)) return { skipped: "bad_payload" };
    const data = await (deps.gql || gql)(admin, INVENTORY_QUERY, { id: `gid://shopify/InventoryItem/${itemId}` });
    const variant = data?.inventoryItem?.variant;
    const product = variant?.product;
    if (!variant || !product) return { skipped: "no_variant" };

    const productId = String(product.id).replace(/^gid:\/\/shopify\/Product\//, "");
    const variantId = String(variant.id).replace(/^gid:\/\/shopify\/ProductVariant\//, "");
    if (!/^\d+$/.test(productId) || !/^\d+$/.test(variantId)) return { skipped: "bad_payload" };
    const info = {
      title: product.title,
      handle: product.handle,
      imageUrl: variant.image?.url || product.featuredImage?.url,
    };
    const evaluate = (entry, settings) =>
      evaluateInventoryChange({ variantId, quantity: variant.inventoryQuantity }, entry, settings, { now: deps.now });
    return await applyAndSend(shop, admin, productId, evaluate, info, new Map([[variantId, variant.title]]), deps);
  } catch (err) {
    log.warn("wishlist_alerts.failed", { shop, step: "inventory", code: err?.code || "error" });
    return { skipped: "error" };
  }
}

// Used by the routes when the webhook gives no admin client
export async function adminFor(shop, admin) {
  if (admin) return admin;
  try {
    return await getAdminClient(shop);
  } catch {
    return null;
  }
}
