/**
 * Analytics event schema: every event type in use, who may send it, and its
 * allowed meta keys with value checks. Shared by server events (track) and the
 * pixel/proxy ingest. Unknown types and meta keys are dropped.
 * No tokens, handles, emails or customer ids are ever part of an event.
 */

const SHARE_CHANNELS = ["whatsapp", "email", "copy", "native", "sms"];

// Meta value checks
const int = (v) => Number.isInteger(v) && v >= 0 && v < 1e9;
const ref = (v) => typeof v === "string" && /^[A-Za-z0-9_-]{6,40}$/.test(v);
const numericId = (v) => typeof v === "string" && /^\d{1,20}$/.test(v);
const short = (v) => typeof v === "string" && v.length > 0 && v.length <= 40;
const oneOf = (list) => (v) => list.includes(v);
const currency = (v) => typeof v === "string" && /^[A-Z]{3}$/.test(v);

/**
 * type -> { client: may come from the pixel/proxy ingest, meta: { key: check } }
 * Top-level fields (boardRef, listRef, productId, variantId, sessionId) are checked in analytics.server.js.
 */
export const EVENT_SCHEMA = {
  // Storefront (pixel / results page)
  button_impression: { client: true, meta: {} },
  button_save: { client: true, meta: {} },
  button_unsave: { client: true, meta: {} },
  drawer_open: { client: true, meta: {} },
  share_open: { client: true, meta: {} },
  ask_someone_click: { client: true, meta: {} },
  share_channel: { client: true, meta: { channel: oneOf(SHARE_CHANNELS) } },
  drawer_add_all: { client: true, meta: { added: int, failed: int } },
  results_add_loved: { client: true, meta: { added: int, failed: int } },
  results_add_maybe: { client: true, meta: { added: int, failed: int } },
  results_add_pass: { client: true, meta: { added: int, failed: int } },
  wishlist_add: { client: true, meta: { source: oneOf(["smart", "manual", "picker"]) } },
  wishlist_remove: { client: true, meta: { source: oneOf(["picker"]) } },
  smart_save_undo: { client: true, meta: {} },
  // Second Opinion launch
  second_opinion_intro_shown: { client: true, meta: {} },
  second_opinion_intro_try: { client: true, meta: {} },
  second_opinion_intro_dismiss: { client: true, meta: {} },
  second_opinion_new_badge_click: { client: true, meta: {} },
  second_opinion_howitworks_open: { client: true, meta: {} },
  second_opinion_moment_prompt_shown: { client: true, meta: {} },
  second_opinion_moment_prompt_click: { client: true, meta: {} },
  // Piece view recommendations
  rec_shown: { client: true, meta: { count: int } },
  rec_click: { client: true, meta: {} },
  rec_save: { client: true, meta: {} },

  // Server
  board_shared: { client: false, meta: {} },
  partner_opened: { client: false, meta: {} },
  vote_completed: { client: false, meta: { votersDone: int, votersInvited: int } },
  results_opened: { client: false, meta: { status: oneOf(["SHARED", "VOTED"]) } },
  notify_sent: { client: false, meta: {} },
  wishlist_event_sent: { client: false, meta: { metric: oneOf(["Added to Wishlist", "Wishlist Shared", "Price Drop", "Back In Stock", "Low Stock"]) } },
  list_share_public: { client: false, meta: {} },
  list_unshare: { client: false, meta: {} },
  list_link_rotated: { client: false, meta: {} },
  list_to_board: { client: false, meta: { itemCount: int } },
  order_from_board: { client: false, meta: { orderName: short, valueCents: int, currencyCode: currency } },
};

export const SCHEMA_CHECKS = { ref, numericId };
export { SHARE_CHANNELS };
