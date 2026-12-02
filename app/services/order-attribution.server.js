/**
 * Order attribution service: shared logic for webhook and backfill.
 * Extracts PVB board from order attributes, records event.
 */
import { track } from "../lib/analytics.server.js";
import { getSettings } from "../models/settings.server.js";
import { getBoardByRef } from "../models/board.server.js";
import { addBuyerTag } from "./customer-tag.server.js";
import { splitOrderValue } from "./board-snapshot.server.js";
import { log } from "../utils/log.server.js";

/**
 * Attribute an order to a board if it has _pvb_board attribute.
 * Used by both webhook and backfill script.
 *
 * Note: _pvb_board cart attribute contains boardRef (16-char public identifier),
 * not the shareToken. The boardRef is stored as boardId in analytics events.
 *
 * @param {string} shop - Shop domain
 * @param {object} order - Order payload (webhook or API response)
 * @param {object|null} admin - Admin API client (optional, for tagging)
 * @returns {Promise<{ok: boolean, boardRef?: string, skipped?: boolean}>}
 */
export async function attributeOrder(shop, order, admin = null) {
  // Look for _pvb_board in note_attributes (cart attributes)
  const noteAttributes = order.note_attributes || order.noteAttributes || [];
  const pvbAttr = noteAttributes.find(
    (attr) => attr.name === "_pvb_board" || attr.key === "_pvb_board"
  );

  if (!pvbAttr || !pvbAttr.value) {
    // Not a PVB order
    return { ok: true, skipped: true };
  }

  const boardRef = pvbAttr.value;

  // Validate the boardRef exists (prevents fake attribution)
  const board = await getBoardByRef(shop, boardRef);
  if (!board) {
    log.warn("order.attribution_unknown_ref", { shop });
    return { ok: true, skipped: true };
  }

  // Order ID in GID format
  const orderId =
    order.admin_graphql_api_id ||
    order.id ||
    (order.legacyResourceId
      ? `gid://shopify/Order/${order.legacyResourceId}`
      : null);

  if (!orderId) {
    log.warn("order.attribution_no_id", { shop, boardRef });
    return { ok: false };
  }

  // Customer GID (null for guest checkouts)
  const customerId =
    order.customer?.admin_graphql_api_id || order.customer?.id || null;

  // Convert subtotal to cents
  const subtotalStr =
    order.current_subtotal_price ||
    order.currentSubtotalPriceSet?.shopMoney?.amount ||
    "0";
  const subtotal = parseFloat(subtotalStr);
  const orderValueCents = Math.round(subtotal * 100);

  // Line-level split: lines carrying this board in the _pvb_board property.
  // Without any such line (old method) the whole order counts.
  const lineNodes = (order.line_items || order.lineItems || []).map((l) => ({
    title: l.title || l.name,
    quantity: l.quantity,
    customAttributes: (l.properties || l.customAttributes || []).map((p) => ({ key: p.name || p.key, value: p.value })),
    discountedTotalSet: {
      shopMoney: { amount: String((parseFloat(l.price || "0") * (Number(l.quantity) || 1)) - parseFloat(l.total_discount || "0")) },
    },
  }));
  const split = lineNodes.length > 0
    ? splitOrderValue(lineNodes, boardRef, orderValueCents)
    : { attribution: "whole_order", boardValueCents: orderValueCents };
  const valueCents = split.boardValueCents;

  const currencyCode =
    order.currency ||
    order.currentSubtotalPriceSet?.shopMoney?.currencyCode ||
    "USD";

  // Order name like "#1001", truncate to 20 chars max
  const orderName = (order.name || "").slice(0, 20);

  // No customer id or order id in analytics; the order itself stays in Shopify
  const accepted = track(shop, {
    type: "order_from_board",
    boardRef,
    meta: { orderName, valueCents, currencyCode },
  });

  if (accepted) {
    log.info("order.attributed", { shop, boardRef, orderName });
  }

  // Tag the customer if admin is provided and configured
  if (customerId && admin) {
    const settings = await getSettings(shop);
    if (settings.buyerTag) {
      const tagResult = await addBuyerTag(admin, customerId, settings.buyerTag);
      if (!tagResult.ok) {
        log.warn("order.tag_failed", { shop, code: tagResult.code });
      }
    }
  }

  return { ok: accepted, boardRef };
}
