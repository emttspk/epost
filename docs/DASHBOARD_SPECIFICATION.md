# Customer dashboard (EPOST-DASHBOARD-001) — protected

| Order | Section | Contents |
|---|---|---|
| 1 | Figures (sticky under the header) | Shipments, Payments received, Money Orders pending, Needs follow-up; each opens its module |
| 2 | Service cards | Labels, Money Orders, Tracking, Complaints; batch note and this month's usage |
| 3 | Import shipments | Upload Excel or CSV, sample file, drag and drop; then existing batch, columns, validation and record selection |

Desktop: four per row. Phones: two per row; figures are compact (no icon or sub-note).

Where removed panels went: latest shipments → Shipments; aging levels → Tracking; complaint follow-ups → Complaints; reconciliation → Payments; senders → Settings; labels prepared, saved column matches and recent activity → Settings → Account activity. Each module shows its own monthly usage.

Free plan: Shipments, Payments received, Money Orders pending and Needs follow-up are paid modules and show a lock.

## Clear my records (administrators)

Settings, administrators only, own account, password required. Removes shipments, payment history, complaints, saved batches, uploaded-file names and activity. Keeps login, sender profiles, column matches, settings, plan and monthly usage counts. Logged. Guarded by `tests/commerce-api.mjs` C14.
