# Deployment guardrails

Deployment is authorized only for the EPOST-003 website launch (owner decision 2026-12-25), only through `scripts/epost-deploy.ps1`, staging first. See `docs/LAUNCH_CONFIGURATION.md`. Any other deployment, DNS change or resource still needs explicit owner approval.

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

## Shape (approved by EPOST-003)

One Worker with static assets (`dist/`), the headers in `public/_headers`, and a KV namespace for the two forms; `epost-staging` on workers.dev first, then the apex and `www` via custom domains. `api.epost.pk` is left alone until its current purpose is known.

## Always forbidden

Changing another project's resources; global API keys; force-push; publishing the money-order form output before its rights review.

## Merge-first gate (EPOST-MO-005)
For production, `scripts/epost-deploy.ps1` fetches `origin/main` and stops unless `HEAD` equals it and there are no uncommitted or untracked files.
Staging may be deployed from a feature branch.
