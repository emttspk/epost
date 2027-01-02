# AGENTS.md — ePost.pk permanent instructions

Authoritative instructions for every person or AI agent working in this repository. Read this file and run the identity preflight **before every GitHub or Cloudflare operation**. It holds identifiers only. Never store passwords, access tokens, private keys, session cookies or recovery codes here or anywhere in the repository.

## Identity

| Item | Value |
|---|---|
| Brand | ePost.pk (independent software; not affiliated with Pakistan Post) |
| Products | Labels, Money Orders, Tracking, Complaints — always in this order (EPOST-006A). Public information site + one private unified customer workspace (`/workspace/`). Labels (early access), Money Orders (early access, complete forms printed), Tracking and Complaints (early access: customer-entered records / drafts + official-channel handoff) |
| Workspace | `D:\ePost\` — application `D:\ePost\epost-app\` |
| GitHub owner / repository | `emttspk` — `https://github.com/emttspk/epost.git` (visibility: see *Repository visibility*) |
| Cloudflare account | `dd397cd2f671b5ece7e36218146efc98` |
| Zone / dashboard | `epost.pk` — https://dash.cloudflare.com/dd397cd2f671b5ece7e36218146efc98/epost.pk |
| Owner's browser profile for manual dashboard work | recorded locally in `D:\ePost\PRIVATE_IDENTITY.md` (not published) |

## Isolation

**ePost.pk is a completely independent project (EPOST-006B, permanent owner instruction).** No shared infrastructure, credentials, databases, administrative privileges, runtime dependencies or customer data with GISUPP, Garden Shop, Free Seeds, Hoja or SeedExpress. Approved boundaries and resource identifiers: [docs/PROJECT_ISOLATION.md](docs/PROJECT_ISOLATION.md) and `docs/PROJECT_ISOLATION.json` (protected). **Before any deployment, secret change or other Cloudflare change, verify ownership and resource bindings:** `scripts/epost-cloudflare-preflight.ps1` and `scripts/epost-isolation-audit.ps1 -Purpose read` / `-Purpose deploy` must pass (the deploy and staging-test scripts run them and stop on failure).

Do not access, modify or deploy anything belonging to Garden Shop (`gardenshop/freeseeds`), Garden Shop Label Printer, Free Seeds, SeedExpress or Hoja: no repositories, databases, Workers, tokens, DNS, authentication profiles, Git credentials or WhatsApp/Meta systems. The original project `D:\free seeds\` stays unchanged. The former read-only exception for the Money Order reference (EPOST-005A-CLOSE) is closed (EPOST-006B): parity is now proven against the approved reference output stored in this repository (`tests/fixtures/mo-reference/`), so nothing reads the original project; reading it again needs a new owner decision. Never write there, never touch its 73 cache/evidence files, never bypass its Cloudflare Access login, never copy its identities or data. Never switch or edit the machine-wide GitHub or Cloudflare login. There is no fallback account: if ePost access is missing, stop and report it.

## Approved tools and browserless policy

- Git and GitHub: `git` with the repository-local helper; GitHub CLI only through `scripts\epost-gh.ps1`.
- Cloudflare: Wrangler only through `scripts\epost-wrangler.ps1`; API calls with the ePost token.
- Browser use is limited to the owner creating or revoking tokens and giving consent. Never read or export Chrome cookies, saved passwords or browser session tokens.
- Do not run `gh auth login`, `gh auth switch`, `wrangler login` or `git config --global`.

## Credentials

Stored in Windows Credential Manager and injected only while a command runs: `ePost/github-fine-grained-token`, `ePost/cloudflare-EPOST-CF-READ`, `ePost/cloudflare-EPOST-CF-DEPLOY` (not created yet). No global API keys. See `docs/BROWSERLESS_ACCESS.md` and `docs/CREDENTIAL_ROTATION.md`. An agent may use them only for a task the owner has authorized that needs them. Never print a token value and never ask the owner to paste one into a chat.

## Preflight

The git preflight reports three separate things and never treats one as another: **identity** (who the token is), **account permission** (informational) and **token write access** (a `git push --dry-run` that GitHub authorizes with the token). A push is proven only by `scripts\epost-git-verify-push.ps1` (remote SHA equals local SHA).

```powershell
.\scripts\epost-preflight.ps1            # GitHub and Cloudflare
.\scripts\epost-git-preflight.ps1 -ForPush
.\scripts\epost-cloudflare-preflight.ps1 -Environment staging -Purpose read
```

A failed preflight forbids the operation.

## Repository visibility

`emttspk/epost` is **public by explicit owner decision** (confirmed 2026-12-25 when the EPOST-002A-FINAL task text said private; the owner answered "Public is approved"). Treat every commit and the full history as permanently published. `PublicRepositoryApproved` in `scripts/lib/EPost.Common.psm1` records this; set it to `$false` to require a private repository again.

## Deployment authorization

Owner authorization for EPOST-003 (2026-12-25): manage the ePost.pk repository, build the website and deploy it to the dedicated ePost Cloudflare account — staging first, then https://epost.pk. Everything else stays gated: No deployment, DNS change, route activation, resource creation or subscription outside that authorization, and never any billing or payment collection. Procedure and limits: `docs/LAUNCH_CONFIGURATION.md` and `docs/DEPLOYMENT_GUARDRAILS.md`. Deploy only with `scripts/epost-deploy.ps1` (deploy credential only, DNS backup before any routing change, production only after a passing staging test, removes nothing). Never force-push or rewrite remote history. Protect `main` with review; do not merge without the owner's approval.

## Printing engine requirements

- Every variable value printed on a label comes from the customer's uploaded file (receiver and parcel) or the customer's saved sender profile (sender). No hardcoded sender, recipient, address, contact, amount, reference, article number or business identity, and no silent fallback.
- Never generate official tracking or article numbers. Internal IDs do not appear on labels.
- A missing required value blocks printing with a clear message; a missing optional value is left blank.
- **Text length never blocks printing (owner, EPOST-007C).** Results are pass, warning (long text: printed whole, smaller) or error (real data fault, that record only). Never truncate, hide or drop customer text. Specification: `docs/LABEL_FIELDS.md`; guards: `tests/label-overflow.test.ts`, `tests/label-overflow.mjs`. Do not add a length or fit rule to `printBlocker`.
- Preserve the approved sizes, offsets, 18-up imposition, calibration and money-order front/back alignment (`test-evidence/approved-label-layout.png` and the audits in `tests/`). Change geometry only with owner approval.
- No CNIC in label fields or sender profiles. The Seller/Sender CNIC is required and is saved in the customer's account (`data/moCnic`, owner 2027-01-02); no other CNIC is stored.
- Uploaded files are untrusted data: never execute macros or formulas.
- Money-order output is released for the registered workspace (EPOST-MO-004), complete forms; physical validation is pending.

## Testing and output

Use fictional records only. All test output stays under `D:\ePost\` (default `D:\ePost\epost-app-test-workspace\`). Never write to `D:\free seeds\` or `F:\Garden-Shop-Label-Printer-Workspace\`. Development servers bind to `127.0.0.1` only.

## Protected protocols (change only with the owner)

This file, `docs/*`, `scripts/*`, `.github/CODEOWNERS` and `tests/protocol-guard.test.ts` are protected: `CODEOWNERS` requires the owner's review and the guard test fails if the identities, the browserless/no-fallback rules or the access scripts drift. Do not weaken the guard test to make a change pass. `rules.md` only summarises and points here; AGENTS.md is the single rule file.

## Money Orders reference (EPOST-005A-CLOSE)

Owner decision 2026-12-26: the existing Money Order print format of the original project (commit `d234caf`, its MO Print tab and form artwork) is the approved implementation reference; no separate updated draft is outstanding.

- Parity evidence: `docs/MONEY_ORDER_PARITY.json` (SHA-256 of every `src/mo` module and the form artwork; `tests/mo-parity.test.ts` fails if any changes without re-baselining), `tests/mo-reference-parity.mjs` (same fictional records through this project, PDFs compared pixel by pixel with the approved reference output stored in `tests/fixtures/mo-reference/`; every request outside the local dev server is blocked and fails the run; since EPOST-006B it needs no other project) and the 8 ported browser scripts. Result 2026-12-26: 12 of 12 pages identical in both scenarios (full saved layout; filled CNIC), worst 3 differing pixels per million.
- Intentional differences only: public wording is "Money Orders" (never `MO-51` in customer-visible text, PDF metadata or layout names; guarded); no hardcoded sender, footer or business identity (every value comes from the customer's upload or profile); Order ID/Product optional; repeated-header and sheet-selection handling.
- Any change under `src/mo/` or `MO 51/` is a printing-protocol change: owner review, rerun the parity test and the 8 MO browser scripts, re-baseline the manifest.
- Calibration: `src/mo-calibration.ts` / `scripts/make-mo-calibration.mjs` (A4 landscape two-form sheet, duplex check, 100 mm scale check, hand-filled record). It records nothing.
- Superseded by EPOST-MO-004 for the released forms: public activation stayed OFF (`VITE_ENABLE_MONEY_ORDERS` unset) until the owner supplies physical print evidence for the form stock and printer and confirms the form-use requirements with the issuing postal authority. Never state that Money Orders were physically printed, accepted or legally approved without that evidence.

## Money Orders: approved forms (EPOST-MO-003, released by EPOST-MO-004)

Owner decisions 2026-12-31. The three forms are final and Money Orders are released in the registered workspace (`VITE_ENABLE_MONEY_ORDERS=false` closes them). Owner physical print validation is PENDING; never state that Money Orders or labels were physically verified or approved by any postal authority without evidence.

- **Templates:** VPL and VPP use M.O.-51 (Revised), COD uses U.M.O.-1 (a), an independent money transfer uses M.O.B. These are the only templates in the app. The earlier engine (`src/mo/`, `MO 51/`, `app/`) is a development-only reference; no page of a build imports it. History is never rewritten.
- **Parties:** VPL, VPP, COD: remitter = buyer, payee = seller. M.O.B: the actual sender and receiver, with no shipment, article number or buyer/seller wording.
- **Amounts:** VPL/VPP net = gross less `calculateCommission`; the Money Order shows and prints the net, including «قیمت طلب» (owner instruction). COD deducts nothing. One shipment stays one record and one receivable; commission is never deducted twice.
- **Label amount (protected):** VPL/VPP print `net+commission` (owner: "925+75 on label, MO will show/print 925"), summing to the collection amount; COD prints the full amount alone. Limits and checks apply to the collection amount. A collection amount not larger than its commission blocks that label.
- **Weight block (protected):** `200g` in its own box on the row of the VPL/VPP/COD caption, between the barcode column and the amount box (`weight` in `src/layout.ts`); not on the product line; never invented; never on a Money Order. Label size is unchanged.
- **Limits:** ordinary and VP money order Rs. 20,000 per form; urgent money order under UMS-COD Rs. 100,000; COD article Rs. 100,000.
- **Several forms:** above Rs. 20,000 VPL/VPP prints several forms (`src/mo-forms/split.ts`), commission per form, total = sum. Basis: established local practice reported by the owner, which is operational evidence, not a regulatory authorization; no official rule was found, and the screen says so. A form not larger than its commission is manual review. COD and M.O.B above their limit are blocked. Never split to get round a limit or a due-diligence rule.
- **COD class:** below 2,000 g letter, 2,000 to 30,000 g parcel (owner's working rule). VPL is a letter, VPP a parcel. A COD record without a weight still gets its money order, with neither Letter nor Parcel struck out (owner, 2027-01-01: COD money orders must not drop off a mixed sheet); a weight of 0 or above 30,000 g waits for correction.
- **Left for postal staff:** relationship, source of income and purpose (DG Circular 09/2024) are never filled or fabricated.
- **Artwork (owner, 2027-01-01):** released builds include the three form backgrounds and print the complete form on plain A4. The owner was told that the artwork is then publicly downloadable from the site, that reproduction rights are unconfirmed and that postal acceptance is unproven. It is still never committed to Git: builds read it from `../Money_Order_Forms_Source/` (`html/`, and `pdf/` made by `scripts/render-mo-artwork.mjs`). A machine without it, or `EPOST_MO_ARTWORK=exclude`, builds the values-only app.
- **Physical output:** A4, two per sheet, 148.5 × 210 mm halves, scale 0.954545, 3.6 mm offset; or one form per page. A side with nothing to print gets no page. The first-sheet calibration warning stays until the owner records physical evidence.
- **PDF:** direct download (`src/mo-forms/pdf.ts`): vector Latin text, Urdu shaped by the browser and embedded as reused images. The Seller/Sender CNIC is required and is saved in the customer's account (`data/moCnic`, owner 2027-01-02); no other CNIC is stored. CNICs are never logged or used in samples.

## Progress reporting

Short pulses: Task | Progress % | Current activity | Test result | Blocker | Next action. Percentages are computed from verified acceptance gates only, never estimated.

## Locked design reference

Owner decision 2027-01-01 (EPOST-THEME-002): the airmail theme in [docs/THEME_SPECIFICATION.md](docs/THEME_SPECIFICATION.md) replaces the green master design. `design/master/` stays as history. The homepage headline is "Labels, Money Orders, Tracking & Complaints"; the four prominent services are, in this order, Print shipping labels, Prepare Money Orders, Track shipments, Lodge complaints (EPOST-006A). Do not redesign without the owner. Public pages are generated by `scripts/build-pages.mjs` (styles in `site/`); the customer workspace is served under `/workspace/` (label engine at `/workspace/labels/`; `/app/` redirects there).

## Public-site rules

- Never claim official Pakistan Post affiliation, endorsement or integration. Never simulate live postal data. Tracking = customer-entered records + official link; Complaints = customer-reviewed draft + official-channel handoff (ePost.pk submits nothing).
- Never show "MO-51" or any legacy name (Garden Shop, Free Seeds, FS-…) on a public page. `tests/site-smoke.mjs` fails the build if they appear.
- Demonstration data is always labelled as demonstration data. Unfinished services are marked Early access or Coming soon.
- Free early access only: no subscription, no payment collection, no billing code active (`EPOST_BILLING_ENABLED` stays false). Usage/subscription architecture may be prepared but not activated.
- Signed-out visitors get no cookies, analytics or third-party requests. Signing in sets one strictly necessary HttpOnly session cookie (see docs/ACCOUNT_ARCHITECTURE.md). Forms post only to same-origin Worker endpoints; customer records and credentials never enter Git.
- Money Orders are released in the registered workspace (EPOST-MO-004): complete forms (see Artwork), physical validation pending; public pages claim no postal approval.
- Printing services may be described as working only after the applicable privacy, form-use, isolation and print-validation gates pass. Physical printing is never reported as verified without physical evidence (owner-supplied photos/scans of real prints on the named printers).

## Label mappings

Receiver fields come from the uploaded file via the mapping UI; sender fields come only from the saved sender profile (owner, 2026-12-27: never from the file; the profile is completed in Labels, on the dashboard or in Settings, never for a single record; `src/workspace/sender.ts`); there are no defaults and no fallbacks. A required value that is missing blocks printing. Protected field list: `docs/LABEL_FIELDS.md` (EPOST-006E).

## Regression standard

Before any push or deploy: `npm run typecheck`, `npm test` (unit incl. protocol guard and worker), `npm run build`, `npm run test:site`, all browser/PDF scripts in `tests/` (L01–L25 via dynamic-labels, geometry, parity, uniformity, preset switch, MO scripts), `npm audit`, a secret/e-mail/legacy-name scan of every outgoing commit, and the original-project fingerprint (`D:\free seeds\` unchanged; 73 cache files in `F:\Garden-Shop-Label-Printer-Workspace\tmp` untouched until the owner approves the exact reviewed list). Repair, test, verify, repeat. Vitest runs with `pool: "vmThreads"` (vite.config.ts) because the default process pool failed intermittently with "Cannot read properties of undefined (reading 'config')" and no tests collected; keep that setting. Do not run two browser-suite copies at once (fixed ports).

## Launch policy

Public website launched in free early-access mode under the EPOST-003 authorization. Payments and subscriptions are not live (Money Orders: see EPOST-MO-004) (accounts: see the EPOST-004/005 section); each needs a separate owner decision. `rules.md` is a short pointer to this file.

## Customer accounts and services (EPOST-004/005)

Owner authorization (2026-12-25): build free customer registration, verification, sign-in/recovery, individual/business accounts, dashboard, profiles, account deletion and an admin console; deploy staging first, then production. Architecture, schema, API and the 13 security invariants are in `docs/ACCOUNT_ARCHITECTURE.md` (protected).

- Free access only; no payment code; usage counters are counts only.
- Account data lives only in the `Directory`/`Account` Durable Objects; the Worker derives the account from the session cookie, never from a request parameter. Never log or print passwords, tokens, cookies, session ids or customer records.
- Status 2026-12-26: public registration is OPEN on production (`REGISTRATION_MODE=open`) after the controlled production test (real delivery, confirmation, welcome, sign-in, recovery, deletion) passed. To close it again: `scripts/epost-worker-secret.ps1 -Name REGISTRATION_MODE -Environment production -Value closed`. A temporary allow-list uses `REGISTRATION_ALLOWLIST` and is removed with `-Delete`.
- Registration is controlled by the Worker secret `REGISTRATION_MODE` (`closed` default, `allowlist`, `open`; `REGISTRATION_ALLOWLIST` lists addresses for `allowlist`). A mail API key alone NEVER opens registration. Open it only after staging email-delivery and security tests pass and a controlled production registration + password recovery succeed (EPOST-005A). Never invent or fake a verification path in production; `MAIL_MODE=outbox` / `outbox+send` are command-line test modes only (never in `wrangler.jsonc`).
- Email: Resend, sending domain `mail.epost.pk` (dedicated subdomain; DNS records added only through `scripts/epost-resend-setup.ps1` after a DNS backup; existing Firebase/mail/unrelated DNS untouched). The Worker holds only a sending-only key (`RESEND_API_KEY`) and `MAIL_FROM`; the temporary Full-access setup key lives only in Windows Credential Manager (`resend-admin`) and is revoked after setup (`-RevokeSetupKey`). Mail templates: confirmation, welcome (once, after confirmation), password reset, existing-account notice; no tracking or marketing.
- Staging is private (`STAGING_KEY` secret; header `x-epost-staging-key` or one-time `?stagekey=`). The workers.dev address must not be advertised.
- Printing readiness: Labels are early access/pilot (test one sheet; no physical print evidence yet). Money Orders are available to registered customers (EPOST-MO-004) with physical validation pending. The Seller/Sender CNIC is required and is saved in the customer's account (`data/moCnic`, owner 2027-01-02); no other CNIC is stored. Calibration sheets are generated by the workspace; a physical result is recorded only from owner evidence.
- Regression additions: `tests/account-core.test.ts` (unit), `tests/account-api.mjs` (30 checks, local Worker; A27 allow-list, A28 expired links, A29 welcome mail, A30 duplicate account), `tests/account-ui.mjs` (24 checks), `tests/account-journey.mjs` (homepage → register → verify → sender profile → labels → dashboard, desktop + mobile), `tests/email-delivery.mjs` (real delivery on private staging), plus the existing unit tests, 15 browser/PDF scripts and `tests/site-smoke.mjs`.
- GitHub: default branch `main` and branch protection via `scripts/epost-github-protect.ps1` (needs the fine-grained token's Administration permission; never force-push).

## Shipment tracking, aging, complaints and administration (EPOST-006)

Details: [docs/TRACKING_ARCHITECTURE.md](docs/TRACKING_ARCHITECTURE.md). Locks:
- No scraping or automated access to postal systems or restricted dashboards; no fabricated statuses. Statuses are customer-recorded or customer-supplied, always with source and time. Official links are opened by the customer.
- Article numbers are text: never altered beyond trimming, never generated. Reforwarded articles are separate dispatch records. Payment status is independent of shipment status.
- Aging levels are internal reminders (defaults 7/14/21/30 days), not official commitments; delivered/returned never alert.
- Complaints are prepared, never submitted, by ePost.pk. A complaint is "submitted" only with a real reference typed by the customer. Never invent a reference.
- Admin console: verified address in `ADMIN_EMAILS` only, counts only (no customer content), every action logged. Administrators: only the owner's own addresses (owner, 2027-01-01: more than one; never written in Git, reports or logs), with no plan limits. Change the list only with the procedure in docs/PROJECT_ISOLATION.md. Billing stays disabled.
- Git: use `scripts/epost-push.ps1` (preflight, then guarded push); the tracked `pre-push` hook fails closed. Never push from `main` or to `main`: open a pull request. Never chain a push behind a pipe that masks a failed preflight.

## Unified customer workspace (EPOST-006A) — protected protocols

Owner decisions 2026-12-26. Change only with the owner; `tests/workspace.test.ts` and `tests/workspace-ui.mjs` guard them.

- **Permanent service sequence:** Labels, Money Orders, Tracking, Complaints — on homepage cards, navigation, buttons, menus, footer, dashboard, mobile layout and service descriptions. The single source is `SERVICE_ORDER` in `scripts/build-pages.mjs`; every list of the four services carries `data-service-order` and is checked.
- **Customer journey:** Homepage → free registration or sign-in → the unified workspace. After confirmation the customer signs in once and lands on the dashboard (`/workspace/`). Signed-in visitors' service buttons, and the public `/labels/`, `/money-orders/`, `/tracking/`, `/complaints/` pages, open the module in the workspace directly. Public information pages stay public for visitors.
- **Private routes:** everything under `/workspace/` needs a session (the Worker withholds the HTML; signed-out visitors go to `/login/?next=…`). Old bookmarks: `/dashboard/` → `/workspace/`, `/account/` → `/workspace/settings/`, `/app/` → `/workspace/labels/`. Post-login destinations come only from the fixed list in `site/api.js`.
- **Workspace design (airmail, EPOST-THEME-002):** navy sidebar with the ePost logo, white active item with a red edge, light canvas, shared account menu and responsive off-canvas sidebar (`site/workspace.css`, `site/workspace.js`, `workspaceShell` in `scripts/build-pages.mjs`), following the dashboard layout of the earlier master design. Sidebar order: Dashboard, Labels, Money Orders, Tracking, Complaints, Shipments, Payments, Settings. Real customer data only; new accounts show zero counts and empty states.
- **Labels:** a native workspace module since EPOST-006C (see below). The proven printing engine is unchanged (`src/label-output.ts`). `/app/` is a development-only page for the print regression suite and is never part of a build.
- **Money Orders:** share the shell; released by EPOST-MO-004 (see the approved forms section); the reference-parity rules above apply to the retired engine only.
- **Shipment summary e-mails OFF (permanent):** no scheduled or on-demand summaries, no summary buttons or settings. `/api/summary*` answers 410, there is no scheduled handler or cron trigger, `emailSummary` is always stored as false. Registration verification, welcome and password-recovery e-mails stay. Dashboard aging notifications stay active. This is an owner-approved scope decision, not an unfinished feature.
- **Regression additions:** `tests/workspace.test.ts` (unit: order, sidebar, shell, private routes, legacy redirects, summary off), `tests/workspace-ui.mjs` (18 browser checks, desktop + mobile, with screenshots in the test workspace).

## Project isolation and ownership (EPOST-006B) — protected protocols

Owner instruction 2026-12-27. Change only with the owner; `tests/isolation.test.ts`, `tests/isolation-network.mjs` and `tests/admin-transfer.mjs` guard it.

- **Owner and administrator:** the ePost owner's personal accounts are the administrators (addresses in the production `ADMIN_EMAILS` secret; recorded locally in `D:\ePost\PRIVATE_IDENTITY.md`). No other project's account holds ePost privileges. The guard test fails if a known personal or former administrator address is committed (it stores only hashes).
- **Resources:** only those listed in `docs/PROJECT_ISOLATION.json` (2 Workers, 2 KV namespaces, 4 Durable Object namespaces, 3 custom domains, the listed secret names). Staging and production never share a data store. No D1, R2, queues, service bindings or cron triggers unless the owner approves a manifest change. Unbound pre-existing resources are listed under `unbound_pending_owner` until the owner decides.
- **Deployment guard:** the Cloudflare preflight rejects any wrangler.jsonc whose `account_id` values are not all the ePost account, whose Worker names or KV IDs differ from the manifest, whose staging and production KV coincide, or that adds an unapproved binding, and it stops before reading any credential. `scripts/epost-isolation-audit.ps1` checks the live account (both tokens) and is run by every deploying script.
- **No legacy runtime dependency:** runtime code, the built site and the browser may contact only the hosts in `allowed_runtime_hosts`. No Garden Shop, Free Seeds or GISUPP endpoint (including garden-shop-label-printer-staging.pages.dev), database, Worker, credential, asset or configuration. Printing assets and regression fixtures live in this repository. Historical provenance stays in `docs/SOURCE_PROVENANCE.md` as documentation only.
- **Forms never expose credentials:** every form in the generated pages is `method="post"`, and forms that hold a password or token are served with a disabled submit button that only their script enables (`safeForms` in `scripts/build-pages.mjs`). Otherwise a submit before the script loads would put the password into the address bar.
- **Storage wording:** the workspace and the privacy page state accurately what stays in the browser (files, unsaved batches) and what the account stores (sender profiles, column matches, confirmed shipments, batches the customer chose to save).
- **Regression additions:** `tests/isolation.test.ts` (unit: resource IDs, data isolation, fail-closed guards, offline wrong-account preflight runs, removed administrator, cross-project dependency scan), `tests/isolation-network.mjs` (browser: every request of every page stays on the site's origin; local build and, with `SITE_URL`, the deployed site), `tests/admin-transfer.mjs` (11 checks: old → both → new owner only on persisted state), `tests/mo-reference-parity.mjs` (fixture-based).

## Single upload and shared batch (EPOST-006C) — protected protocols

Owner instruction 2026-12-27. Details, schema and data flow: [docs/SHARED_BATCH_ARCHITECTURE.md](docs/SHARED_BATCH_ARCHITECTURE.md). Change only with the owner; `tests/shared-batch.test.ts`, `tests/batches-api.mjs`, `tests/workspace-flow.mjs`, `tests/workspace-parity.mjs` and `tests/workspace-benchmark.mjs` guard it.

- **One upload:** customers import a file only on the dashboard. Labels, Money Orders, Tracking and Complaints use that batch and never ask for it again. A file is parsed and validated once.
- **Files stay in the browser.** A batch reaches the account only after the customer ticks the consent box, and then only the fields in `site/batch-schema.js`.
- **Draft is not dispatch:** importing or printing never creates a shipment. Only the customer's confirmation in Tracking does.
- **Complaints: pending only.** `complaintBlock` (`site/ship-core.js`) is the single eligibility rule, applied in the browser and by the server on creation and approval. One active complaint per dispatch.
- **No legacy application** in any build: no `/app/` page, import wizard or embedded engine page. No gated Money Order form in the bundle.
- **One printing engine:** labels come from `src/label-output.ts`, Money Orders from `src/mo-forms/` (EPOST-MO-003); modules never re-implement output.
- **Credentials never in an address:** besides the POST-only forms, the Worker replaces any page address that carries a password parameter with the clean one (`CREDENTIAL_PARAMS` in `worker/index.ts`). A new password field needs a name from that list. The Worker writes no logs.

## Customer experience and quota protection (EPOST-006D) — protected protocols

Owner instruction 2026-12-27. Change only with the owner; `tests/experience.test.ts`, `tests/experience-api.mjs` and `tests/experience-ui.mjs` guard it.

- **Registration:** after submission the form is replaced by the submitted screen. The answer is identical for new and existing addresses; only the mailbox owner learns the difference. Never state that an e-mail was delivered; say so when the mail service refused it.
- **One-click confirmation:** e-mail button → automatic confirmation → Sign in. No second confirm button. Loading the page changes nothing (mail scanners); only the page's script confirms, and only while the page is visible. Confirmation is atomic and repeatable: a link that already succeeded answers success. It never signs anybody in and never grants administrator access.
- **Label sizes:** customers get A4 only. The 190.5 × 254 mm sheet needs the administrator's permission per customer (`users.layouts`, enforced by the server for the permission and the stored preference). Its geometry stays in the engine unchanged.
- **Selection:** one selection per batch (`src/workspace/selection.ts`), by record number, shared by all modules, changed only by the customer. No check, filter, layout or module may remove records from it. Labels print exactly the selected records that pass the check; every other selected record is counted with its reason.
- **Labels screen stays short (owner, 2026-12-27):** sender, count, warnings, Print and PDF; everything else under More options; no control without a choice. A product that does not fit is printed, not left off (EPOST-007C replaced the earlier one-click removal). A product that is really an address or phone number is left off for that record only (`misplacedProduct`), with the count stated; valid products of the same file always print (EPOST-006E: never drop a whole column). Choosing the same file again offers its columns.
- **Article and contact numbers (owner, 2026-12-27):** an article number is RGL, UMS, VPL, VPP, PAR or COD and exactly 8 digits. A record has Mobile 1, Mobile 2 and WhatsApp number; at least one is required, each one given is 03XX-XXXXXXX (11 digits), and the first one given is printed. One source: `src/workspace/rules.ts` and `ARTICLE_FORMAT` in `site/ship-core.js`. **COD (permanent owner rule, EPOST-006F): zero Money Order commission; the full amount is printed, recorded and followed, nothing added or deducted; no settlement deduction is assumed without evidence. One source: `moneyOrderCommission` in `src/tracking-rules.ts`.** COD uses the urgent money order form with no deduction (EPOST-MO-003). A label prints one contact number (Mobile 1, else Mobile 2, else WhatsApp); the others stay in the record. No further number or layout change without approval.
- **Column matches:** an optional column whose content looks like addresses or phone numbers is not used until the customer chooses it.
- **Administrators:** every confirmed address in `ADMIN_EMAILS` is an administrator (EPOST-MO-005 replaced the one-administrator transfer lock). Removing an address ends its access at once.
- **Shared daily limit:** run `scripts/epost-quota.ps1` before any staging or production test. Intensive tests run locally only. Never loop a staging suite. The Worker stops large imports at `DAILY_BULK_ROWS` so that sign-in keeps working. Workers Paid needs the owner's approval.

## Column mapping (EPOST-007A) — protected protocols

Owner instruction 2026-12-28. Rules: [docs/COLUMN_MAPPING.md](docs/COLUMN_MAPPING.md). Change only with the owner; `tests/column-map.test.ts` and `tests/mapping.mjs` guard it.

- **Every upload is confirmed** on the column screen before validation or labels, also tracking and payments files. Never import silently.
- **Never assign address data to a phone or product field.** A column is judged by its values; one column fills one field (contact numbers may share one with a tick).
- **Saved mappings** only preselect, per customer and per set of column names.
- **Edit mapping** never changes recorded shipments, payments or complaints and never creates a second batch.
- **Header-only screen (EPOST-007B, owner 2026-12-28):** a compact table, ePost Field | Uploaded Column Header; no sample values or record contents. Suggestions come only from exact approved header names (listed in docs/COLUMN_MAPPING.md), never from column position or contents; contents may only hold back or refuse a choice. Columns without a header are ignored by default.
- **Do not start EPOST-008** until the owner has verified mapping and import accuracy and the EPOST-007C correction has passed.

## Payment reconciliation (EPOST-007) — protected protocols

Owner instruction 2026-12-28. Rules, storage and the published tariff: [docs/PAYMENT_RECONCILIATION.md](docs/PAYMENT_RECONCILIATION.md). Change only with the owner; `tests/payments.test.ts`, `tests/payment-store.test.ts` and `tests/payments.mjs` guard it.

- **COD limit:** Rs. 100,000 for each COD parcel, never per batch. One source: `MAX_COD_AMOUNT` in `site/ship-core.js`. An amount that cannot be recorded stops the dispatch with its reason; a shipment is never saved without its amount.
- **Net remittance (owner, 2026-12-31, EPOST-MO-003):** a new VPL/VPP dispatch stores gross (`amount`) and `commission` separately and expects gross less commission; COD expects the full amount. Records from before this rule keep their gross expectation until the customer chooses "Expect the net amount" (reversible, in the history). Nothing is rewritten silently and nothing is deducted twice.
- **VPL and VPP commission (owner, 2026-12-28):** the published Money Order table, Rs. 75 up to and including Rs. 10,000 and Rs. 100 above that up to Rs. 20,000; larger amounts per Rs. 20,000. One source: `calculateCommission`. COD has none.
- **Records only:** no money is moved and no postal deduction is assumed. One position rule: `moneyOf`.
- **Append-only history:** entries are never changed or deleted; a mistake is reversed by a new entry. One exception (owner, 2027-01-02): an administrator may erase all records of their own account (Settings → Clear my records, password required, logged). Customers cannot.
- **Conflicts** (paid and returned, paid and cancelled, more than expected) always wait for the customer.
- **Payments file:** the same receipt is never counted twice; a plain "Amount" column is never taken as received; re-forwarded dispatches stay separate.

## Commercial plans, identity and printing freeze (EPOST-MO-005) — protected protocols
- Prices and allowances come only from `site/plans.js` and the administrator's saved plans. New accounts are Free. No payment collection; billing stays off.
- Paid features are enforced by the server; a locked icon is never the protection. A plan change never deletes records. Customers never manage their own plan or allowances.
- Usage: counted once per unique record, atomically, in Pakistan calendar months. See [docs/PLANS_AND_ENTITLEMENTS.md](docs/PLANS_AND_ENTITLEMENTS.md).
- Registered business names never change; contact details change only with administrator approval. Duplicate files are refused. See [docs/BUSINESS_IDENTITY.md](docs/BUSINESS_IDENTITY.md).
- Labels and Money Order output are frozen: [docs/PRINTING_SPECIFICATION.md](docs/PRINTING_SPECIFICATION.md).
- Merge first, deploy second: `scripts/epost-deploy.ps1` refuses a production deployment unless the checkout is clean and equals `origin/main`.

## Dashboard (EPOST-DASHBOARD-001) — protected protocols

Owner instruction 2027-01-01. Layout: [docs/DASHBOARD_SPECIFICATION.md](docs/DASHBOARD_SPECIFICATION.md). Change only with the owner; `tests/workspace-ui.mjs`, `tests/account-ui.mjs`, `tests/commerce-ui.mjs` guard it.

- Three sections in this order: four figures that stay in view, four service cards with monthly usage, Import shipments with the batch below it.
- No other panels on the dashboard. Details live in their modules; account activity is in Settings. The records themselves are never removed by a layout change.
- A figure the plan does not include shows a lock, never a zero.

## Capacity and quota (EPOST-LAUNCH-001A) — protected protocols

Owner instruction 2027-01-02. Policy: [docs/QUOTA_AND_CAPACITY.md](docs/QUOTA_AND_CAPACITY.md). Change only with the owner; `tests/quota.test.ts` and `tests/routing.mjs` guard it.

- Documents are processed in the browser; the server holds accounts, plan enforcement and confirmed records only.
- Production serves `/assets/*` and `/samples/*` without the Worker. No private file may ever be placed there or excluded from it.
- Run `scripts/epost-quota.ps1` (all limits) before staging or production tests: 50 % stops tests, 80 % is reported to the owner. Never exhaust a live limit.
- No migration of the account, DNS or resources and no paid plan without the owner’s separate approval.
- The published plan table is kept as it is (owner, 2027-01-02): Free is 25 Labels and 25 Money Orders per job and 1,000 of each per month.
- ePost keeps its own Cloudflare account; a GISUPP migration is cancelled permanently. Stay on Free until a limit approaches, then ask the owner before buying Paid.
