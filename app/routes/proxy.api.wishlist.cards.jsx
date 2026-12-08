import { authenticate } from "../shopify.server.js";
import { getAdminClient } from "../services/admin-token.server.js";
import { getSettings } from "../models/settings.server.js";
import { fetchCards } from "../services/cards.server.js";
import { withTiming } from "../lib/timing.server.js";
import { log } from "../utils/log.server.js";

const NO_STORE = { "Cache-Control": "no-store" };
const MAX_IDS = 120;
const ID_RE = /^\d{6,20}$/;
const COUNTRY_RE = /^[A-Z]{2}$/;

function json(body, status = 200) {
  return Response.json(body, { status, headers: NO_STORE });
}

// GET /apps/board/api/wishlist/cards?v=<id,id,...>&country=US (via App Proxy)
// Guests and logged-in shoppers; no customer data is read or returned.
export const loader = async ({ request }) => {
  return withTiming("GET /wishlist/cards", async () => {
    await authenticate.public.appProxy(request);

    const url = new URL(request.url);
    const shop = url.searchParams.get("shop") ?? "";
    if (!shop) return json({ ok: false, code: "SETUP" }, 503);

    const ids = [...new Set((url.searchParams.get("v") || "").split(",").filter((x) => ID_RE.test(x)))].slice(0, MAX_IDS);
    if (!ids.length) return json({ ok: false, code: "INVALID" }, 400);
    const countryRaw = (url.searchParams.get("country") || "").toUpperCase();
    const country = COUNTRY_RE.test(countryRaw) ? countryRaw : "";

    try {
      const admin = await getAdminClient(shop);
      const settings = await getSettings(shop);
      if (!settings.enabled) return json({ ok: false, code: "DISABLED" }, 404);
      return json({ ok: true, cards: await fetchCards(admin, ids, country) });
    } catch {
      log.warn("wishlist.cards_failed", { code: "UPSTREAM" });
      return json({ ok: false, code: "UPSTREAM" }, 503);
    }
  });
};
