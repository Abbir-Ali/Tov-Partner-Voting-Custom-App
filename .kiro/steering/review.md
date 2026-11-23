# PVB Code Review Checklist

Use this checklist for every handoff review. Report findings only; do not edit code.

## Security

- **Secrets**: No token, API secret, pixel key, Klaviyo key or customer email is logged, returned to the client or committed.
- **Auth**: App proxy routes keep `authenticate.public.appProxy`; webhooks keep `authenticate.webhook`; secrets compared timing-safe.
- **Input**: Every value from the request is validated; metaobject filter values pass the allow-list; JSON body size limits kept.

## Architecture

- **Client/server**: No client file imports `*.server.js`.
- **Imports**: `node scripts/routes-import-check.mjs` passes (catches broken imports that lint misses).
- **Errors**: No unhandled throw becomes a 500 on public routes (proxy, pixel); errors log a code, not `err.message`.
- **Metaobjects**: Hot paths use handles, not filters (~3s index lag); writes send only changed fields; cache updated on write.
- **Liquid JSON**: Never `{% render %}` inside a `<script type="application/json">` block; Shopify adds HTML comments around app snippets that break JSON parsing.

## Limits

- **Build size**: Bundle limits unchanged (on-page ≤10KB, lazy ≤25KB, vote page ≤20KB).
- **Rate limits**: Shopify API rate limits kept; retry on THROTTLED.

## Brand

- **Copy**: TOV voice rules for any customer-facing text (no emoji, no exclamation-mark hype, Title Case CTAs).

## Severity levels

- **High**: Security issue, data leak, or broken auth.
- **Medium**: Bug, missing validation, or architectural violation.
- **Low**: Style, naming, or minor improvement.
