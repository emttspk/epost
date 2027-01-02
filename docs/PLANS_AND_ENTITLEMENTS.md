# Plans, entitlements and usage accounting (EPOST-MO-005) — protected

## One definition
`site/plans.js` is the only place that states prices and allowances. The account database is seeded from it; plans saved in the administrator console
replace the seeded figures. Nothing else may hardcode a price or an allowance.

| Plan | PKR/month | Labels job / month | Money Orders job / month | Tracked / month | Complaints / month | Payments |
|---|---|---|---|---|---|---|
| Free | 0 | 25 / 1,000 | 25 / 1,000 | locked | locked | locked |
| Business | 1,500 | 250 / 2,500 | 250 / 2,500 | 2,500 | 250 | yes |
| Premium | 2,500 | 500 / 5,000 | 500 / 5,000 | 5,000 | 500 | yes |
| Platinum | 15,000 | no fixed limit / 25,000 | no fixed limit / 25,000 | 25,000 | 2,500 | yes, with priority support |

- Administrators (confirmed addresses in the `ADMIN_EMAILS` Worker secret) have every feature and no allowance, whatever plan is set.\n- Every other account is Free unless an administrator sets a plan with start and optional expiry date (both inclusive, Pakistan days). A trial needs an expiry.
- Own allowances per customer (fair-use exceptions) override the plan's figures while the subscription runs.
- An expired, not-yet-started or removed plan means Free. Records are never deleted by a plan change; paid modules are locked, and "Download my data" still includes them.
- No online payment exists. "Request upgrade" only records a request.

## Enforcement
Server-side: shipment, tracking, payment and complaint routes answer `403 {code:"plan"}` without the feature. Lock icons in the page only explain.

## Usage accounting
- Periods are Pakistan calendar months (UTC+5); counters start again at 00:00 on the 1st.
- "Per batch" means per print or PDF job.
- The browser sends one-way 64-bit fingerprints to `POST /api/usage/claim` before it prints. The account object checks and records them in one step,
  so concurrent requests cannot pass a limit. A job that does not fit is refused whole.
- A fingerprint is charged once, ever: reprinting an unchanged label or Money Order is free, also in a later month. The print date is not part of it.
  Identical records in one job are numbered, so each is counted.
- One Money Order credit per generated form. Tracking counts a dispatch record (article and dispatch date) when first recorded; complaints count a
  case when first created. Views, edits and follow-ups are free.
- Limits of this design: label and Money Order documents are produced in the customer's browser. A person who alters their own browser code can
  avoid the count, and nobody can stop a downloaded PDF from being printed again.

## Large jobs
Labels print in parts of 5,000; Money Order print windows in parts of 100 records; Money Order PDFs are split into files of about 1,000 forms.
