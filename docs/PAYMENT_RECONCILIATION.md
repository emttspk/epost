# Payment reconciliation (EPOST-007)

Protected document. Owner instruction 2026-12-28. Change only with the owner; `tests/payments.test.ts`, `tests/payment-store.test.ts` and `tests/payments.mjs` guard it.

ePost.pk keeps the customer's own record of expected and received amounts. It moves no money, contacts no postal system and assumes no postal deduction.

## Rules

- **COD limit:** Rs. 100,000 for each COD parcel, never per batch (`MAX_COD_AMOUNT`, `site/ship-core.js`). Labels, dispatch confirmation, entry, file import and corrections refuse a higher amount. An older record above the limit stays readable and its other fields can be edited.
- **No shipment without its amount:** a COD, VPL or VPP article with a missing, zero or unusable amount cannot be dispatched. A repeated shipment file without an amount never erases the expected one.
- **COD commission:** none, full amount (EPOST-006F, `moneyOrderCommission`).
- **Net remittance (EPOST-MO-003, owner 2026-12-31):** `shipments.amount` is the gross collection, `shipments.commission` the VPL/VPP commission, and the expected receipt is their difference (`netOf`). NULL commission = recorded before the rule: the gross is still expected until the customer reviews it in Payments (`POST /api/payments/:shipment` `net`, reversible with `undo`). The column was added in place; no row is rewritten.
- **Position of a dispatch:** one function, `moneyOf`: Open, Part received, Received, Closed by return, Needs your decision, No amount. A receipt or a return closes the open amount once. A cancelled dispatch has nothing to follow.
- **Conflicts:** paid and returned, paid and cancelled, or more received than expected. Never resolved automatically. The customer corrects the status, reverses the entry, or accepts it with a reason. A later change of the status or amount asks again.
- **History:** `payment_events` is append-only (database triggers refuse changes and deletions). A mistake is reversed by a new entry. A shipment with a history cannot be removed, only cancelled. Deleting the account deletes everything.
- **Repeats:** a form entry carries a key, a file receipt is identified by dispatch, date, amount and reference. Neither is recorded twice. A file receipt that was already typed by hand, or that the customer reversed, is listed and not recorded again. A second equal payment needs its own reference.
- **Re-forwarded articles:** each dispatch has its own payment. A file row that could belong to several dispatches needs a dispatch date.
- **Payments file:** uploaded in Tracking (the one file box there). Only a column that says received or paid is used, never a plain "Amount". The result is shown before anything is recorded; unclear rows are listed, not guessed.

## Storage and requests

`shipments.received` (NULL = no history yet; an earlier payment mark counts and becomes the first entry) and `shipments.accepted` hold the current position. Both were added in place; no customer row is rewritten.

| Request | Purpose |
|---|---|
| `GET /api/payments/:shipment` | position and history |
| `POST /api/payments/:shipment` | `receive`, `undo`, `accept` |
| `POST /api/payments/import` | up to 500 receipts, `dryRun` previews |
| `GET /api/payments/export` | history as CSV |
| `GET /api/shipments?money=due\|conflict\|received\|returned\|any` | list by position |

## Published Pakistan Post tariff (read 2026-12-28)

Reference only. ePost.pk does not calculate postage or Urgent Money Order fees.

| Subject | Published | Source on pakpost.gov.pk |
|---|---|---|
| COD limit per article | Rs. 100,000 | `cod_rates.php`; `2023-10-04-UMS-COD-RATE.pdf` |
| COD delivery | up to Rs. 50,000 at the door, above that at the post office window | same |
| COD charges | paid by the sender at booking; the recipient pays only the declared value | `2023-10-04-UMS-COD-RATE.pdf`, point 4 |
| Ordinary Money Order commission | up to and including Rs. 10,000: Rs. 75; above that up to Rs. 20,000: Rs. 100 | `2023-09-17-ordinery-money-order-rate.pdf` |

**VPL and VPP commission (owner approval 2026-12-28; printed on labels as net+commission since EPOST-MO-004):** follows the published table, so exactly Rs. 10,000 costs Rs. 75 (before: Rs. 100). Only 10,000, 30,000, 50,000, 70,000 and 90,000 changed, each by Rs. 25. The table ends at Rs. 20,000; for larger amounts ePost.pk adds Rs. 100 for each full Rs. 20,000 and applies the table to the rest. One source: `calculateCommission` in `src/tracking-rules.ts`.

## Outstanding safeguards (recorded in EPOST-007A, not built)

- No switch turns payment writes off.
- Payment data has no separate backup or export job; a customer can export their own history.
- Rolling back a release before EPOST-007 does not carry payment marks on shipments with history, and such shipments could then be removed. Roll forward instead of back past EPOST-007.
