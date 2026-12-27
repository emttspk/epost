# Shipment tracking, aging, complaints and administration (EPOST-006)

Owner authorization: task EPOST-006 (2026-12-26). Everything here is free early access; billing stays disabled. This file records the schemas, sources, rules and
restrictions. Change them only with the owner. The shared rules live in ONE file, `site/ship-core.js`, imported by the browser pages, the Worker and the tests.

## What is and is not automatic
- ePost.pk does **not** scrape, call or log in to any postal system, dashboard or restricted page. No live statuses are fabricated.
- Every status is recorded by the customer (`manual`) or comes from a tracking file the customer supplies (`customer_import`). Each record keeps its **source** and **timestamp**
  (`statusSource`, `statusAt`). A record that was never verified shows "Pending verification".
- The official public page for an article is opened by the customer: `https://ep.gov.pk/emtts/EPTrack_Live.aspx?ArticleIDz=<article>` (`officialTrackUrl()`).
- Future providers: `registerProvider()` in the core accepts only an object with `authorised: true`, a valid id and `lookup()`. `providers` is empty; source id `provider:<id>` is reserved. A provider needs
  an authorised channel (licensed API or customer export) and a new owner decision.

## Shipment record (table `shipments`, one per customer inside the customer's own Account Durable Object)
`id`, `article` (text exactly as entered, trimmed; leading zeros kept; never generated), `akey` (upper-case, spaces/`-/._` removed; duplicate matching only), `dno` (dispatch number, 1 = first),
`booked` (dispatch date, `YYYY-MM-DD`, PKT), `recipient`, `destination`, `service` (`RGL|UMS|VPL|VPP|PARCEL|EMS|OTHER|""`), `amount` (PKR receivable, nullable), `payment` (`pending|received|none`, **independent of status**; the payment position and its history: [PAYMENT_RECONCILIATION.md](PAYMENT_RECONCILIATION.md)),
`notes`, `status` (`unverified|transit|delivered|returned`), `ssource`, `sat`, `origin` (`api|legacy`), `created`, `updated`. `UNIQUE(akey, dno)`. Limit 20,000 per customer.
- **Duplicate** = same article and same dispatch date. **Reforward** = same article, different date: added only when the customer confirms, as a separate dispatch record (`dno` 2, 3, …).
- Import (`POST /api/shipments/import`, ≤ 500 rows per request, every row re-validated on the server; `dryRun` previews). Policies: `onDuplicate` skip|update (details only, never status), `onReforward` skip|add.
- CSV (comma/semicolon/tab, BOM) and `.xlsx` (first sheet, shared strings; numeric cells are flagged because Excel drops leading zeros) are parsed in the browser; column mapping is suggested from header names and always confirmed by the customer. Dates are day-first.
- Status transitions: open → anything; a delivered/returned shipment changes only as an explicit **correction** (confirmed by the customer). Status dates cannot be in the future.
- Earlier `shipments` document (`/api/data/shipments`) is still accepted: it is migrated once into the table; later writes touch only rows with `origin='legacy'`.

## Aging (internal business alerts, not official delivery commitments)
Defaults 0–7 Normal, 8–14 Attention, 15–21 Delayed, 22–30 Urgent, >30 Critical; thresholds are customer settings (`settings` document: four increasing whole numbers ≤ 365). Age = whole days from dispatch date to today (PKT).
Open shipments at Attention or worse raise a dashboard alert; delivered/returned shipments never alert. Shipment summary e-mails are OFF by permanent owner decision (EPOST-006A): no on-demand or scheduled summaries; every `/api/summary*` request answers 410; there is no scheduled job and the `emailSummary` setting is always stored as `false`. Aging notifications appear on the workspace dashboard only. Verification, welcome and password-recovery mail are unaffected.
Scheduled (automatic) e-mail digests are **not** enabled: they need a Worker cron trigger and a new owner decision.

## Complaints (table `complaints`)
`draft → approved → submitted → closed`. A draft is built from selected shipments (≤ 50) and the customer's reason. `submitted` requires the **reference typed from the postal operator's acknowledgement**, the submission date
(not in the future) and an approved draft; ePost.pk never creates, guesses or auto-fills a reference and never submits anything. Follow-up date defaults to 7 days after submission; due follow-ups show on the dashboard. Every step is kept in `history`.
Official complaint page: `https://ep.gov.pk/complaints.asp` (opened by the customer).

Since EPOST-006C a complaint can be prepared only for a **confirmed dispatch with a pending delivery** and only once per dispatch (`complaintBlock`, applied in the browser and by the server; `GET /api/complaints/eligible`). Records normally come from the shared batch: see [SHARED_BATCH_ARCHITECTURE.md](SHARED_BATCH_ARCHITECTURE.md).

## Administration
Strict server-side authorization: the session user must be verified AND listed in the `ADMIN_EMAILS` Worker secret; every other caller gets 404. Admin requests are rate-limited and each view/action is written to `admin_audit` (admin id, action, target id; newest 1000).
The console shows registered/confirmed/suspended/active counts and **usage counts** per customer (shipments, labels, Money Orders, complaints prepared) through `worker/admin-usage.ts`, which can call `usage()` only: no shipment, complaint, profile or mapping content.
Support tools: suspend/restore, sign out everywhere, resend confirmation. Administrator accounts cannot be changed from the console. `billing` is `false`; usage counters exist so per-customer measurement can be added later.
**The production `ADMIN_EMAILS` secret is set only after the owner confirms the designated administrator address.**

## Git release safeguards
- `.githooks/pre-push` (enabled by `scripts/epost-git-setup.ps1` as `core.hooksPath`) runs `scripts/git-guard.mjs`: it blocks pushes with `main` checked out, to `main`/`master`, deletions, non-fast-forward (force) updates, any remote except `origin` = `https://github.com/emttspk/epost`, and **fails closed** if the guard, node or the push facts are missing.
- `scripts/epost-push.ps1` runs the full preflight first and stops (exit 1, nothing pushed) when it fails; use it instead of calling `git push`. Never put a push behind a pipe that hides the preflight's exit code.
- Releases: push the feature branch, open a pull request into `main` (`scripts/epost-gh.ps1 pr create …`), merge it after staging verification. `scripts/epost-github-protect.ps1 -RequirePullRequests` makes pull requests mandatory for everyone, including administrators; force-push and deletion of `main` stay blocked.
- Tests: `tests/git-guard.test.ts` (pure evaluator, real-git hook behaviour, push-wrapper behaviour, preflight exit code).

## Tests
`tests/ship-core.test.ts` (dates, article numbers, aging boundaries, transitions, duplicates/reforwards, CSV/XLSX, mapping, complaint rules, 20,000-row performance), `tests/tracking-api.mjs` (13 API checks including isolation and admin), `tests/tracking-ui.mjs` (17 browser checks, desktop + mobile, axe).
