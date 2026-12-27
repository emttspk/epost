# ePost.pk project isolation (EPOST-006B)

ePost.pk is a completely independent project. It shares no infrastructure, credentials, databases, administrative privileges, runtime dependencies or customer data with any other project (in particular GISUPP, Garden Shop, Garden Shop Label Printer, Free Seeds, Hoja or SeedExpress). This file records the approved boundaries; the machine-readable copy is [`PROJECT_ISOLATION.json`](PROJECT_ISOLATION.json). Both are protected (CODEOWNERS) and enforced by `tests/isolation.test.ts`, `tests/isolation-network.mjs`, `tests/admin-transfer.mjs`, `scripts/epost-cloudflare-preflight.ps1` and `scripts/epost-isolation-audit.ps1`.

Identifiers only. No secret value, token, password, cookie or personal e-mail address belongs here or anywhere in the repository (the repository is public).

## Approved owner and accounts

| Boundary | Approved value |
|---|---|
| Owner | The ePost owner's personal account (address recorded locally in `D:\ePost\PRIVATE_IDENTITY.md`, never in Git) |
| GitHub | `emttspk/epost` (user-owned; the only collaborator is `emttspk`, role admin) |
| Cloudflare account | `dd397cd2f671b5ece7e36218146efc98` (exactly one member: the owner; the audit fails if a second member appears) |
| Zone | `epost.pk` (`9afdef6cb3b0d4f9dbfba0a67e2649cf`) |
| Workspace | `D:\ePost\epost-app` |
| Administrator | Exactly one: the owner's address, held only in the production `ADMIN_EMAILS` Worker secret and effective only for a confirmed account |
| Mail | Resend, sending domain `mail.epost.pk`, sending-only key `RESEND_API_KEY` (Worker secret) |

## Resource matrix (verified 2026-12-27 by `scripts/epost-isolation-audit.ps1`)

| Resource | Production | Staging |
|---|---|---|
| Worker | `epost` | `epost-staging` |
| Custom domains | `epost.pk`, `www.epost.pk` | `staging.epost.pk` (private: `STAGING_KEY`) |
| KV (`EPOST_FORMS`) | `5c583633ed9947e8841f5b246a67226c` (`epost-forms`) | `d5a4a16a60a14398b389c1d6cfacc199` (`epost-forms-staging`) |
| Durable Objects | `epost_Account`, `epost_Directory` | `epost-staging_Account`, `epost-staging_Directory` |
| Customer data | Production Durable Objects + production KV only | Staging Durable Objects + staging KV only (fictional test data) |
| D1, Queues, Hyperdrive, service bindings | none | none |
| Scheduled triggers (cron) | none (summary e-mails permanently off) | none |
| Secret names | `ADMIN_EMAILS`, `MAIL_FROM`, `REGISTRATION_MODE`, `RESEND_API_KEY` | `MAIL_FROM`, `REGISTRATION_MODE`, `RESEND_API_KEY`, `STAGING_KEY` |
| workers.dev / preview URLs | off | off |
| CI/CD | none (no GitHub workflows, environments or Actions secrets in use); deployment only from the workspace through `scripts/epost-deploy.ps1` | same |

Credentials (Windows Credential Manager on the owner's machine only): `ePost/github-fine-grained-token`, `ePost/cloudflare-EPOST-CF-READ`, `ePost/cloudflare-EPOST-CF-DEPLOY`, `ePost/worker-STAGING_KEY-staging`. Both Cloudflare tokens see exactly one account and one zone (verified).

Awaiting an owner decision (inside the ePost account, not bound to any ePost Worker, not inspected, not changed): one R2 bucket created on 2026-05-18, before ePost work began (`unbound_pending_owner` in the JSON; the audit reports it as WARN, and any other unbound resource as FAIL), and several DNS records that pre-date ePost and are not used by it (listed only in the private EPOST-006B report). Pages projects cannot be listed with either ePost token; the owner confirms them in the dashboard.

## Runtime dependencies

The only hosts the ePost runtime may contact: its own origins (`epost.pk`, `www.epost.pk`, `staging.epost.pk`), `api.resend.com` (Worker, mail delivery) and `ep.gov.pk` (official link the customer opens). Fonts, scripts, images and the printing engine are served from the ePost build. The Money Orders form template contains an inert font link that the renderer parses without loading; generated pages forbid remote requests by CSP.

The label and Money Order printing implementation was migrated from an earlier project (provenance: `docs/SOURCE_PROVENANCE.md`) and is now an independent ePost component. Its regression fixtures live in this repository (`tests/fixtures/mo-reference/`: the owner-approved reference output of 2026-12-26, fictional records, metadata sanitized). No test, script, build step or page reads or contacts the original project or its staging site.

## Rules for every agent and person

1. Before any deployment, secret change or other Cloudflare change, run `scripts/epost-cloudflare-preflight.ps1` and `scripts/epost-isolation-audit.ps1 -Purpose read` and `-Purpose deploy`. `epost-deploy.ps1`, `epost-staging-e2e.ps1` and `epost-email-e2e.ps1` do this themselves and stop on any failure. A failure means: stop and report; there is no fallback account.
2. Never add a binding, Worker, data store, domain or secret name that is not in `PROJECT_ISOLATION.json`; changing the manifest needs the owner.
3. Staging and production never share a data store.
4. Never commit a real e-mail address of the owner or an administrator (the guard test checks hashes of the known addresses).
5. Never contact, copy from or depend on another project's endpoints, databases, Workers, credentials or assets. Never modify the original project.

## Administrator transfer procedure (verified by `tests/admin-transfer.mjs`)

1. The new administrator registers and confirms an ordinary account on https://epost.pk.
2. Set `ADMIN_EMAILS` to the new address **first**, then the current one (`scripts/epost-worker-secret.ps1 -Name ADMIN_EMAILS -Environment production -Value ...`).
3. The new administrator signs in and opens `/admin/`. This proves the access and removes every other address at once (EPOST-006D); the previous one becomes an ordinary customer (admin pages answer 404). The KV key `ops:owner-proven` records the time.
4. Then set `ADMIN_EMAILS` to the new address only.
5. Remove the previous administrator's account only if it holds no legitimate customer data and the owner agrees.
