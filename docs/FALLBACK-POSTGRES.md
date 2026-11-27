# Fallback to Postgres

A recovery path if metaobjects hit a wall in production.

## When to consider it

Only for measurable, sustained problems:

- **p95 POST vote latency > 2 s** for a week in production (check `logs/app.log` timing entries)
- **Shopify rate-limit errors** appearing consistently in logs (`THROTTLED` responses)
- **Metaobject entry count near 1,000,000** for any type (Shopify limit)
- **A query metaobjects cannot do** that the product requires (no joins, limited filters)

Do not switch for one-off slowness or a single bad day.

## What stays the same

- All routes (proxy, webhooks, admin pages)
- UI (vote page, results page, share sheet, board drawer)
- Theme extension (app embed, app blocks)
- The 4 model files keep their exported function names and arguments: `board.server.js`, `voter.server.js`, `vote.server.js`, `settings.server.js`

We kept the function signatures stable on purpose.

## What changes

Restore these files from the `pre-metaobjects` tag (commit `98374de`):

- `app/models/board.server.js`
- `app/models/voter.server.js`
- `app/models/vote.server.js`
- `app/models/settings.server.js`
- `app/services/pixel.server.js`
- `app/services/storefront-config.server.js`
- `app/services/notify.server.js`

Then re-apply fixes made after the tag:

1. **boardRef** — 16-char public identifier instead of exposing shareToken
2. **Tokens [a-z0-9]** — handles use only lowercase letters and digits
3. **Keyed lock** — per-voter lock to prevent duplicate votes
4. **Optimistic done screen** — show done immediately, verify POST in background
5. **Speed work** — memoized voters, parallel reads, non-blocking side effects

## Data migration

A one-off script (not written yet) would:

1. Read all `pvb_board`, `pvb_voter`, `pvb_settings` metaobjects via the Admin API
2. Transform each entry back to the Prisma schema shape
3. Insert into Postgres tables (Board, Voter, Vote, ShopSettings)
4. Verify counts match before switching traffic

## Effort estimate

**3–5 developer days**, driven by:

- Re-applying the 5 post-tag fixes to the Prisma-based models
- Writing and testing the data migration script
- Regression testing the full flow (share, vote, results, notifications)

## Note for H09

When Prisma is removed from the app, keep:

- This document (`docs/FALLBACK-POSTGRES.md`)
- The `pre-metaobjects` tag in git history
- Do not delete `prisma/migrations` from git history (reachable from the tag)

Prisma removed in H09 (merged to main as 'Merge task-41-remove-prisma (H09)'); restore from tag pre-metaobjects.
