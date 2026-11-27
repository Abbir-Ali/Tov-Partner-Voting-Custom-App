/**
 * POST /jobs/cleanup - scheduled cleanup (hourly cron by the hosting team).
 * Auth: header X-PVB-Job-Secret must equal env PVB_JOB_SECRET (timing-safe).
 * Shops: env PVB_SHOPS (comma-separated *.myshopify.com); ?shop= limits to one of them.
 * ?dryRun=1 lists what would be deleted without deleting. See docs/DEPLOY.md "Jobs".
 */
import { handleCleanupRequest } from "../lib/jobs.server.js";

export const action = ({ request }) => handleCleanupRequest(request);

// GET is not allowed (no secret in URLs)
export const loader = () =>
  new Response(JSON.stringify({ ok: false, error: "method_not_allowed" }), {
    status: 405,
    headers: { "Content-Type": "application/json" },
  });
