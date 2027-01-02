# Customer accounts — architecture, schema and security invariants (EPOST-004/005)

Protected document (see AGENTS.md). Change only with the owner.

## Architecture

One Cloudflare Worker (`worker/`) serves static assets and the API. No new paid service: customer data lives in two **SQLite-backed Durable Objects** (free plan) plus the existing KV namespace for the two public forms.

| Component | Role |
|---|---|
| `Directory` (singleton `main`) | users, one-time tokens, sessions, rate-limit counters, audit log, test outbox. Holds **no** business data. |
| `Account` (one object per user, addressed by `idFromName(user.id)`) | that customer's documents (`blobs`) and activity counts. |
| KV `EPOST_FORMS` | early-access sign-ups (`early:<sha256(email)>`), contact messages, form rate counters. |
| Mail | `worker/mail.ts`: Resend over HTTPS using the Worker secrets `RESEND_API_KEY` and `MAIL_FROM`. Without both, `/api/config` reports `registration:false` and registration is closed. |

Browser: `site/api.js`, `site/auth.js`, `site/workspace.js` (shared workspace shell), `site/dashboard.js`, `site/registers.js` (Shipments), `site/payments.js` (Payments), `site/account.js`, `site/admin.js`; `site/sync.js` mirrors the three label-workspace keys and the shipment notebook to the account (`src/boot.ts` runs it before `src/main.ts`). The label/Money-Order engines are unchanged and still run entirely in the browser.

## Directory schema

`users(id, email UNIQUE, pw, type individual|business, name, status active|suspended, verified_at, created_at, last_login_at, early_access, tos_at)` ·
`tokens(hash PK = sha256(token), user_id, purpose verify|reset, expires_at)` ·
`sessions(hash PK = sha256(token), user_id, created_at, expires_at, seen_at)` ·
`rate(key = sha256(label), count, reset_at)` · `audit(at, user_id, event)` (last 2000) · `outbox` (test mode only).
Password: scrypt N=2^15 r=8 p=1, 16-byte salt, parameters stored per hash. Verify token 48 h, reset token 1 h, session 14 days sliding.

## Account documents (`blobs`, validated by `worker/validate.ts`)

`business` {businessName, contactName, phone, city, province, website} · `profiles` {activeId, profiles[≤20] of the sender-profile fields in `src/sender.ts` + ≤10 custom} · `templates` (saved column mappings, ≤50) · `lastMapping` · `shipments` (≤2000: id, article, booked, amount, status, payment). Activity: `labels_printed`, `labels_pdf`, `profile_saved`, `shipment_added`, … with counts only.

## API (all JSON, same-origin, `no-store`)

Public: `GET config`, `POST auth/{register,resend,verify,login,forgot,reset}`, `GET me` (null when signed out), `POST early-access`, `POST contact`.
Session: `POST auth/logout`, `PATCH me`, `POST me/password`, `POST me/delete`, `GET me/export`, `GET|PUT data/<name>`, `GET dashboard`, `POST activity`.
Administrator (address in the `ADMIN_EMAILS` Worker secret **and** verified): `GET admin/stats|users|early`, `POST admin/users/<id>/status`. Non-admins get 404.
Pages under `/workspace/` (EPOST-006A: dashboard, labels, money-orders, tracking, complaints, shipments, payments, settings) and `/admin/` are withheld (302 to `/login/?next=…`) without a valid session; `/admin/` is 404 for customers; all are `no-store` + `noindex`. Retired bookmarks redirect: `/dashboard/` → `/workspace/`, `/account/` → `/workspace/settings/`, `/app/` → `/workspace/labels/`. A signed-in customer opening `/labels/`, `/money-orders/`, `/tracking/` or `/complaints/` is sent to the module in the workspace. Post-login destinations are limited to the fixed workspace paths and `/admin/` (`safeNext` in `site/api.js`).

## Security invariants (tests: `tests/account-api.mjs` A01–A26, `tests/account-ui.mjs`, `tests/account-core.test.ts`)

1. The account object is chosen only from the verified session (`ACCOUNT.idFromName(user.id)` appears once); no request parameter selects an account.
2. Only SHA-256 of tokens and session ids is stored; session cookie `__Host-epost_session` is HttpOnly, Secure, SameSite=Lax, no Domain.
3. Every non-GET API call requires a same-origin `Origin` and `application/json`.
4. Registration and reset never reveal whether an address exists; login errors are identical for unknown address and wrong password (a dummy hash is computed).
5. Rate limits (Directory counters keyed by hashes): register 5/h/IP, login 20/15 min/IP and 6/15 min per address+IP, forgot/resend/verify/reset/password/delete limits.
6. Password change and reset revoke other sessions; suspension revokes all; deletion removes the user, tokens, sessions, the Account object and the linked early-access record.
7. CNIC is refused in every stored document (server-side) except `moCnic`, which holds only the Money Order Seller/Sender number per sender profile (owner, 2027-01-02). It is included in the account export and never put in browser storage or logs.
8. Early-access sign-ups never create accounts. Registering with the same address links the single existing record (`accountLinkedAt`) — no duplicates.
9. Administrators see account metadata only, never customer business documents.
10. Uploaded spreadsheets are parsed in the browser and never sent to the Worker; formulas are never executed (existing rule); the 10 MB limit stays in `src/main.ts`.
11. Browser copies belong to one customer: `epost-sync-owner` marks the owner; a different customer signing in wipes the previous copy; sign-out clears it.
12. No billing: no payment provider code exists (`tests/account-core.test.ts` forbids it); usage counters (`activity`) are counts only and activate nothing.
13. Test switches (`MAIL_MODE=outbox`, `outbox+send`) are command-line vars of test runs only; `wrangler.jsonc` must never contain them or any secret (guard test).

## Worker secrets (set with `scripts/epost-worker-secret.ps1`, never in Git)

`STAGING_KEY` (staging only: every request needs it), `ADMIN_EMAILS`, `RESEND_API_KEY` (sending-only key), `MAIL_FROM`, `REGISTRATION_MODE` (`closed` default | `allowlist` | `open`), `REGISTRATION_ALLOWLIST` (comma-separated addresses, used by `allowlist`).

## Registration gate and email (EPOST-005A)

- `/api/config` reports `registration:true` only when mail is configured AND `REGISTRATION_MODE` is `open` or `allowlist`. In `allowlist` mode (a short controlled production test) the form is shown but the server refuses every address that is not listed, with the same generic "not open yet" message and no mail sent. An unknown or missing mode is `closed`. A mail API key alone never opens registration.
- Mail goes through Resend from the dedicated subdomain `mail.epost.pk` (`scripts/epost-resend-setup.ps1` adds only the missing DNS records after a backup, verifies the domain, creates the sending-only key and sets the Worker secrets). Mails: confirmation, welcome (sent once when the address is confirmed), password reset, existing-account notice. HTML is escaped; no remote fonts, no tracking pixels; the welcome mail states the service is independent of Pakistan Post.
- Test mode `MAIL_MODE=outbox+send` stores the message in the test outbox AND sends it, so real delivery can be checked on private staging (`tests/email-delivery.mjs`); it is never set on production.
- Rollback of registration: `scripts/epost-worker-secret.ps1 -Name REGISTRATION_MODE -Environment production -Value closed` takes effect immediately; existing accounts keep working.

## Rollback

Worker versions: `wrangler rollback` (deploy credential) or redeploy the previous commit (`08bd62e` is the static-site-only release). Durable Object data is additive (new classes); rolling back code leaves the data intact. DNS backups: `D:\ePost\planning\EPOST-003\backups\` and `EPOST-004-005\backups\`.

## Saved batches and credential safety (EPOST-006C)
- Batches a customer chose to save live in that customer's `Account` object (`batches`, `batch_chunks`). Schema, limits and requests: [SHARED_BATCH_ARCHITECTURE.md](SHARED_BATCH_ARCHITECTURE.md). They are part of the export and of account deletion.
- Sign-in forms use POST and stay disabled until their script runs; pages send `Referrer-Policy: no-referrer`. If an address still carries a password parameter, the Worker answers with a redirect to the clean address (`withoutCredentials`, `worker/index.ts`).

## Registration, confirmation and permissions (EPOST-006D)
- `tokens.state`: `open`, `used` or `old` (replaced by a newer e-mail). Used confirmation tokens stay 365 days as hashes only, so that repeating a confirmation answers `already: true`. Error codes: `expired`, `replaced`. Confirmation is one transaction inside the `Directory` object, so simultaneous requests take effect once and send one welcome mail.
- Registering again before confirming replaces the password, account type and name; the older link stops working. Registering a confirmed address changes nothing and mails its owner. Both answers are identical, including the `mail` flag.
- `users.layouts`: extra label sizes (`CUSTOM`), set by `POST admin/users/<id>/layouts` and logged. `labelPrefs` {layout, safe, accent, product, sender} is a document of the account; a layout without permission is refused (403) and read back as A4. Printing itself happens in the browser, so the size list there is a product rule, not a security boundary.
- `meta`: ownership proof and the daily write budget. When the database cannot answer, workspace pages return a 503 page and keep the session.
