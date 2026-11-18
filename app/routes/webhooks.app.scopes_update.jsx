import { authenticate } from "../shopify.server";
import { log } from "../utils/log.server.js";

export const action = async ({ request }) => {
  const { payload, shop } = await authenticate.webhook(request);

  log.info("webhook.scopes_update", { shop, scopes: payload.current?.toString() });

  return new Response();
};
