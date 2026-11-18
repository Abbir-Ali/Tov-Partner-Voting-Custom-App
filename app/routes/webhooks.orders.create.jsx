/**
 * Orders webhook: orders/create
 * Records order_from_board event when cart has _pvb_board attribute.
 * Idempotent via unique (shop, orderId) constraint.
 * Stores order ID, subtotal, currency, board ID, and customer GID (never name/email).
 */
import { authenticate } from "../shopify.server.js";
import { attributeOrder } from "../services/order-attribution.server.js";

export const action = async ({ request }) => {
  const { payload, shop, admin } = await authenticate.webhook(request);

  await attributeOrder(shop, payload, admin);

  return new Response(null, { status: 200 });
};
