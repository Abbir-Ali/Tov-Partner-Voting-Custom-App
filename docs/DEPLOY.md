# Deploy Handover (TOV staging / production)

This document is for the backend team that hosts the app. It grows with H20; today it covers scheduled jobs.

## Runtime

- **No database.** Nothing to provision or migrate. All data lives in Shopify metaobjects and a customer metafield on the shop. `DATABASE_URL` is not used.
- Node 22 (`>=22.12`). Build with `npm ci && npm run build`, start with `npm run start` (the Dockerfile does this).
- Sessions use in-memory storage, so run **one instance** for now; a restart only means the next admin load re-authenticates.
- `logs/` must be writable: analytics events go to `logs/events.log` (10 MB, 3 files) and stdout when `ANALYTICS_DRIVER=log` (default).

**Environment** (see `.env.example`)

| Variable | Value |
|---|---|
| `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `SHOPIFY_APP_URL`, `SCOPES` | From the Partner app config. |
| `APP_ENCRYPTION_KEY` | 32-byte base64 key for Klaviyo keys at rest. |
| `APP_EVENT_SALT` | Salt for hashing visitor ids in events. |
| `PVB_JOB_SECRET`, `PVB_SHOPS` | Cleanup job, see below. |
| `ANALYTICS_DRIVER` | `log` (default) or `pipeline`. |
| `ANALYTICS_PIPELINE_URL`, `ANALYTICS_PIPELINE_SECRET` | Only for `pipeline`; without both, events fall back to the log. |
| `LOG_DEBUG` | `1` for debug lines in the app log. |

Fallback: the Postgres version is at git tag `pre-metaobjects` (see `docs/FALLBACK-POSTGRES.md`).

## Jobs

### `POST /jobs/cleanup`

Runs housekeeping for each shop the app is installed on:

- deletes **expired boards** (more than 7 days past `expires_at`) and their voters;
- deletes **orphan voters** (voter metaobjects whose board no longer exists);
- retries **pending "voting done" emails** (voters who finished in the last 24 hours and weren't notified yet).

At most 250 deletes per run per shop; safe to run again (a second run deletes what the first one left).

**Environment**

| Variable | Value |
|---|---|
| `PVB_JOB_SECRET` | Long random string (e.g. `openssl rand -hex 32`). Required; without it every call returns 401. |
| `PVB_SHOPS` | Comma-separated shop domains the job runs for, e.g. `tov-staging.myshopify.com`. |

**Schedule:** hourly. The job is idempotent, so a missed or double run is harmless.

```sh
curl -fsS -X POST "https://<app-host>/jobs/cleanup" \
  -H "X-PVB-Job-Secret: $PVB_JOB_SECRET"
```

Options:

- `?dryRun=1` lists what would be deleted (board refs and short voter refs, never tokens) without deleting.
- `?shop=<shop>.myshopify.com` runs one shop from `PVB_SHOPS`.

**Response** (JSON, HTTP 200):

```json
{ "ok": true, "results": [ { "shop": "tov-staging.myshopify.com", "dryRun": false, "boardsDeleted": 0, "votersDeleted": 3, "notifyRetried": 0, "durationMs": 2140 } ] }
```

| Status | Meaning |
|---|---|
| 200 | Ran (check `ok` and each result's `error`) |
| 400 | `PVB_SHOPS` empty or `?shop=` not in it |
| 401 | Missing or wrong `X-PVB-Job-Secret` |
| 405 | Not a POST |

**Notes**

- Send the secret only in the header (never in the URL). The app never logs it.
- The admin Home also retries pending emails when it loads, at most every 10 minutes per shop, as a fallback if the cron stops.
- The app keeps caches and locks in memory: run **one instance** (or move these to Redis later). Analytics events go to `logs/events.log` and **stdout**; collect stdout if files don't persist.
