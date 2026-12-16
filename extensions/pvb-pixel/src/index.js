/**
 * PVB Web Pixel: subscribes to pvb_* custom events and sends to ingest endpoint.
 * Runs in the Web Pixel sandbox with analytics=true customer privacy.
 * Sends raw clientId to server; hashing happens server-side with the secret salt.
 */
import { register } from "@shopify/web-pixels-extension";

register(({ analytics, init, settings }) => {
  // Get shop domain from init data
  const shop = init.data?.shop?.myshopifyDomain || settings.accountID || "";
  const ingestUrl = settings.ingestUrl || "";
  const key = settings.key || "";

  if (!ingestUrl || !key) {
    return;
  }

  // Send event to ingest endpoint with shop and key
  // Uses fetch with keepalive, Content-Type text/plain to avoid preflight
  async function sendEvent(type, payload, clientId) {
    const body = JSON.stringify({
      type,
      clientId: clientId || null,
      shop,
      key,
      ...payload,
    });
    try {
      await fetch(ingestUrl, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body,
        keepalive: true,
      });
    } catch {
      // swallow silently
    }
  }

  // Subscribe to PVB custom events
  const eventMap = {
    pvb_button_impression: "button_impression",
    pvb_button_save: "button_save",
    pvb_button_unsave: "button_unsave",
    pvb_drawer_open: "drawer_open",
    pvb_share_open: "share_open",
    pvb_ask_someone_click: "ask_someone_click",
    pvb_share_channel: "share_channel",
    pvb_drawer_add_all: "drawer_add_all",
    pvb_wishlist_add: "wishlist_add",
    pvb_smart_save_undo: "smart_save_undo",
    pvb_wishlist_remove: "wishlist_remove",
    pvb_second_opinion_intro_shown: "second_opinion_intro_shown",
    pvb_second_opinion_intro_try: "second_opinion_intro_try",
    pvb_second_opinion_intro_dismiss: "second_opinion_intro_dismiss",
    pvb_second_opinion_new_badge_click: "second_opinion_new_badge_click",
    pvb_second_opinion_howitworks_open: "second_opinion_howitworks_open",
    pvb_second_opinion_moment_prompt_shown: "second_opinion_moment_prompt_shown",
    pvb_second_opinion_moment_prompt_click: "second_opinion_moment_prompt_click",
    pvb_rec_shown: "rec_shown",
    pvb_rec_click: "rec_click",
    pvb_rec_save: "rec_save",
  };

  for (const [customEvent, eventType] of Object.entries(eventMap)) {
    analytics.subscribe(customEvent, (event) => {
      const data = event.customData || {};
      const payload = {};

      if (data.boardId) payload.boardId = data.boardId;
      if (data.channel) payload.meta = { channel: data.channel };
      if (Number.isInteger(data.count)) payload.meta = { ...payload.meta, count: data.count };
      // Smart Save: source and product only
      if (data.source || data.productId) {
        payload.meta = { ...payload.meta, source: data.source, productId: data.productId ? String(data.productId) : undefined };
      }

      sendEvent(eventType, payload, event.clientId);
    });
  }
});
