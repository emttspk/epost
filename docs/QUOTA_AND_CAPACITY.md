# Quota, capacity and lightweight architecture (EPOST-LAUNCH-001A)

Owner instruction 2027-01-02: launch reliability, minimum server use, low cost. Change only with the owner.
Guards: `tests/quota.test.ts`, `tests/routing.mjs`.

## What runs where
- In the customer's browser: file reading, column matching, validation, previews, Labels, Money Orders and PDFs. IndexedDB is the working store.
- On the server: accounts, sessions, plan and usage enforcement, confirmed shipments, payments, complaints, and batch copies the customer chose to save.
- No polling, no scheduled jobs, no server-side document generation.

## Static files
- Production serves `/assets/*` and `/samples/*` directly (`run_worker_first`). They are free and do not count against the daily request limit.
- Everything else runs the Worker first: every page, `/api/*` and `/workspace/*` (including the customer-only Money Order artwork). Never add a
  negative pattern that covers private content.
- Their headers come from `public/_headers`. Staging keeps the Worker in front of every request so that it stays private.

## Limits (Workers Free, read 2027-01-02)
| Limit | Per day | Shared by |
|---|---|---|
| Worker requests | 100,000 | production and staging |
| Durable Object requests / duration | 100,000 / 13,000 GB-s | production and staging |
| SQLite rows read / written | 5,000,000 / 100,000 | production and staging |
| KV reads / writes, deletes, lists | 100,000 / 1,000 each | production and staging |
| Stored data | 5 GB SQLite, 1 GB KV | production and staging |
Daily limits reset at 00:00 UTC (05:00 in Pakistan). Past a limit, requests fail until the reset.

## Rules
- Run `scripts/epost-quota.ps1` before any staging or production test. It reads every limit above; the highest decides.
- **50 %:** no staging tests (`epost-staging-e2e.ps1` stops itself). Assess before any other nonessential work.
- **80 %:** tell the owner. Suspend test runs, imports for testing and nonessential deployments.
- Never exhaust a live limit to test it; rehearse with `-Usage <file>` and the unit tests.
- Sign-in and printing come before bulk work: large imports stop at `DAILY_BULK_ROWS` while sign-in and usage claims continue.
- When a limit is hit: the customer's browser work is kept, nobody is signed out, nothing retries in a loop, nothing is charged twice,
  and nothing prints if the allowance cannot be checked.

## Write budget
Measured with `node tests/unit-cost.mjs <out.json>` (local Workers runtime, EPOST-LAUNCH-001B):
| Operation | Rows written |
|---|---|
| 20,000 imported shipments | 69,194 (three per record plus usage marks; about 89,000 while the batch index existed) |
| One status update each for 20,000 | 20,080 |
| Counting a print job of 20,000 labels | 259 |
| Counting a print job of 25 labels | about 26 |
Measure before adding an index, a counter or a second statement: each adds rows written, the scarcest daily limit.
Not done, because they need a rebuild or a second counting format: `shipments` as a WITHOUT ROWID table (one row less per record) and
fewer usage buckets.

## Infrastructure decision (owner, EPOST-LAUNCH-001B)
- ePost keeps its own Cloudflare account. The move into the GISUPP account is cancelled permanently: do not plan or propose it again.
- Stay on Workers Free until use approaches a limit, then ask the owner to buy Workers Paid (USD 5 a month). No purchase without that approval.
- The warning is not automatic: it comes from running `scripts/epost-quota.ps1` (exit 3 at 80 %) or from the Cloudflare dashboard.
- One account's 20,000-record import uses about 69 % of a Free day's writes, and the app's shared `DAILY_BULK_ROWS` guard stops such a
  file partway. Buy the Paid plan before taking on a customer who imports thousands of shipments a day.
