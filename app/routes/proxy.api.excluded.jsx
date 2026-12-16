import { authenticate } from "../shopify.server.js";
import { getAdminClient } from "../services/admin-token.server.js";
import { getSettings } from "../models/settings.server.js";
import { getExcluded } from "../services/excluded.server.js";
import { withTiming } from "../lib/timing.server.js";
import { log } from "../utils/log.server.js";

// GET /apps/board/api/excluded (via App Proxy)
// Handles of products that can not be saved (exclude tag, gift cards). Public product data only;
// the page hides their hearts and any pieces saved before the tag was added.
const HEADERS = { "Cache-Control": "public, max-age=60" };

export const loader = async ({ request }) => {
  return withTiming("GET /excluded", async () => {
    await authenticate.public.appProxy(request);
    const shop = new URL(request.url).searchParams.get("shop") ?? "";
    if (!shop) return Response.json({ ok: false, code: "SETUP" }, { status: 503, headers: { "Cache-Control": "no-store" } });
    try {
      const admin = await getAdminClient(shop);
      const settings = await getSettings(shop);
      if (!settings.enabled) return Response.json({ ok: true, h: [] }, { headers: HEADERS });
      const ex = await getExcluded(admin, shop, settings);
      return Response.json({ ok: true, h: [...ex.handles].slice(0, 500) }, { headers: HEADERS });
    } catch {
      log.warn("excluded.route_failed", { code: "UPSTREAM" });
      return Response.json({ ok: false, code: "UPSTREAM" }, { status: 503, headers: { "Cache-Control": "no-store" } });
    }
  });
};
