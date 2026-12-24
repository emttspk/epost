# Configuration namespaces

The EPOST-002 application is browser-local and needs **no** runtime configuration or secrets. This file reserves names for later tasks so that nothing can collide with — or accidentally connect to — Garden Shop, Free Seeds, SeedExpress or Hoja resources.

## Current (browser build, optional)

| Name | Default | Meaning |
|---|---|---|
| `VITE_MONITOR_URL` | empty | Optional audit endpoint. Empty = local-only mode. CSP `connect-src 'self'` blocks any other origin. |
| `VITE_ADMIN_URL` | empty | Optional "Back to Admin" link. Empty = link hidden. |

## Reserved for future ePost services (names only, no values exist)

| Domain | Names | Notes |
|---|---|---|
| Environment | `EPOST_ENV` = `development` \| `staging` \| `production` | Every server resource name is suffixed with the environment |
| Authentication | `EPOST_AUTH_PROVIDER`, `EPOST_AUTH_ISSUER`, `EPOST_AUTH_AUDIENCE`, `EPOST_SESSION_SECRET` | Secret values only in the Cloudflare secret store |
| Customer & shipment records | D1 binding `EPOST_DB` → database `epost-<env>` | Tenant-scoped tables (EPOST-001 plan 07) |
| Complaint records | tables in `EPOST_DB` | Customer-submitted only |
| Payment reconciliation | tables in `EPOST_DB` | Append-only |
| Private file storage | R2 binding `EPOST_FILES` → bucket `epost-files-<env>` | Private, no public URLs |
| Subscription entitlements | `EPOST_BILLING_ENABLED=false`, `EPOST_FREE_ACCESS=true` | Billing stays disabled until owner approval |
| Cloudflare account | `CLOUDFLARE_ACCOUNT_ID=dd397cd2f671b5ece7e36218146efc98` | See `ACCOUNTS_AND_ACCESS.md` |

## Forbidden names / resources

Never reuse: `DB`, `RECEIPTS`, `EVENTS`, `DEPLOYMENT_STATE`, `LABEL_AUDIT_DB`, `ACCESS_TEAM_DOMAIN`, `ACCESS_AUDIENCE`, `STAFF_EMAILS`, `SUPER_ADMIN_EMAILS`, `AUDIT_ACTOR_KEY`, `AUDIT_CHAIN_KEY`, any `META_*`, `WHATSAPP_*`, `COD_*`, `PAYMENT_*` GFS flag, or any database/bucket/worker ID from the original projects.

Development uses local Miniflare/D1 and synthetic data only.
