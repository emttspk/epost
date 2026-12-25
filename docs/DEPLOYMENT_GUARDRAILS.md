# Deployment guardrails

Nothing is deployed and no deployment command is enabled.

## Before any deployment (each needs explicit owner approval)

1. Owner approves the target (staging or production), the resources and the DNS effect.
2. A current read-only inventory from the Cloudflare API (records, proxied flags, Workers routes, Pages projects, SSL mode) is saved for comparison and rollback.
3. `EPOST-CF-DEPLOY` is created with only the permissions the approved architecture needs.
4. `epost-preflight.ps1` and `epost-git-preflight.ps1 -ForPush` pass; tests and build pass; secret scan is clean.
5. Deploy to a staging hostname first; production separately.

## Existing DNS (public lookups, 2026-12-25) — preserve

- `epost.pk`, `www`, `api`: proxied through Cloudflare. All three answer HTTP 404 `Application not found`, which looks like a hosting platform with no application attached. Confirm the origin in the dashboard before changing anything; an unclaimed origin can be a takeover risk.
- TXT on the apex: `firebase=epost-auth` and SPF for `_spf.firebasemail.com`. Something (Firebase e-mail sign-in) may depend on them.
- No MX and no DMARC record found.

## Planned shape (not approved)

Static build (`dist/`) served by Cloudflare (Workers static assets or Pages) with the headers in `public/_headers`; `staging.epost.pk` first, then the apex and `www`. `api.epost.pk` is left alone until its current purpose is known.

## Always forbidden

Changing another project's resources; global API keys; force-push; publishing the money-order form output before its rights review.
