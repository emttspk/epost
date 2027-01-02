# Shared batch: one upload for four services (EPOST-006C)

Protected document. One spreadsheet is imported once on the workspace dashboard and is then used by Labels, Money Orders, Tracking and Complaints. No module asks for the file again.

## Data flow

1. **File → browser.** The dashboard (`src/workspace/importer.ts`) hands the file to a Web Worker (`import.worker.ts`). It is parsed once (`src/import-file.ts`, limits 25 MB and 20,000 records). The workbook is never sent. A copy of the file stays in this browser (IndexedDB `files`) so that the columns can be corrected; it is deleted with the batch and at sign-out (EPOST-007A).
2. **Matching and confirmation (EPOST-007A).** `src/workspace/match.ts` suggests columns by name, `site/column-map.js` withholds a column whose values do not suit the field, and nothing is built until the customer confirms the column screen. Saved mappings, Edit mapping and older batches: [COLUMN_MAPPING.md](COLUMN_MAPPING.md). Sender columns are ignored: the sender is always a saved profile. A file that was imported before opens its batch. The columns used and not used are kept with the batch on this device and shown on the dashboard. No value is removed at import; Labels leaves off a product only for the record whose product is an address or phone number.
3. **Validation, once.** `buildRows` applies the label engine's rules and stores the result with each record. `checkRecord` (`src/workspace/rules.ts`) adds the owner's rules: an article number is RGL, UMS, VPL, VPP, PAR or COD and 8 digits; at least one of Mobile 1 (`phone`), Mobile 2 and WhatsApp number is given, and each given number is 03XX-XXXXXXX (11 digits). The first given number is printed. Batches stored earlier are checked again when they are opened. `rowProblem` is the single "needs correction" rule. A module adds only its own check: label layout, value-payable amount, dispatch date, complaint eligibility.
4. **Working copy.** IndexedDB `epost-workspace` (`batches`, `rows` in parts of 1,000), tied to the signed-in customer. Another customer's data is deleted when the next customer signs in; sign-out deletes the database. A service outage never deletes anything.
5. **Account copy, only with consent.** The customer ticks "Save this batch in my account". The server refuses to create a batch without `consent: true`.
6. **Modules** read the working copy (or load the account copy) and draw only what is visible: 10 records per page (or 25/50), one sheet at a time, PDFs on request.

A batch record is a **draft**. Importing a file, printing a label or creating a PDF never records a booking or dispatch. A shipment exists only after the customer confirms the hand-over in Tracking.

## Schema

`site/batch-schema.js` is the one definition used by the browser, the Worker and the tests. A stored record is an array of text values in this fixed order (append only, never reorder):

`orderId, orderDate, serial, name, phone, address, tracking, cod, product, city, province, landmark, senderName, senderAddress, dispatchDate, mobile2, whatsapp, weight, reforward`

`senderName` and `senderAddress` stay in the order for older batches but are always written empty and ignored when read.

Values are kept as text exactly as given, including leading zeros and amounts. E-mail, social name and every other column are not part of the schema.

| Store (Account Durable Object, one per customer) | Content |
|---|---|
| `batches` | id, name, total, invalid, consent time, created, updated |
| `batch_chunks` | batch, part number, count, JSON text of 250 records |
| `shipments.batch` | the batch a confirmed dispatch came from |

Limits: 20,000 records per batch, 20 batches and 60,000 records per account.

| Request | Purpose |
|---|---|
| `GET /api/batches` | list |
| `PUT /api/batches/:id` | create (consent needed) or describe |
| `PUT /api/batches/:id/chunks/:n` | store one part; repeating it replaces it, so no duplicates |
| `GET /api/batches/:id/chunks?from=` | up to 2,000 records |
| `GET /api/batches/:id/state` | which articles are confirmed as dispatched |
| `DELETE /api/batches/:id` | delete; confirmed shipments stay |
| `GET /api/complaints/eligible` | shipments a complaint may be prepared for |

The Worker takes the account from the session only. A batch id of another account answers 404.

## No duplicates

The same file (SHA-256 of its content) opens the batch it already created. Confirming a dispatch twice links the existing shipment. The same article with another dispatch date is asked for and becomes its own dispatch.

## Complaint eligibility

`complaintBlock` in `site/ship-core.js` is the single rule for browser and server. Eligible: a confirmed dispatch, not in the future, status "Pending verification" or "In transit", and no active complaint (draft, approved, submitted) for the same dispatch. The server applies it when a draft is created **and again when it is approved**. ePost.pk submits nothing.

## Printing

`src/label-output.ts` is the one label engine (preview, print, PDF); `src/mo/` is the one Money Order engine and is unchanged. `/app/` is a development-only page that the print regression suite drives; it is not part of a build. `tests/workspace-parity.mjs` compares the modules with the approved engine and the approved Money Order PDFs.

The Money Orders module shows records, amounts and validation. Its preview, print and PDF code loads only with `VITE_ENABLE_MONEY_ORDERS=true` (or in development), so a gated build does not contain the form.

## Privacy

Administrators see counts only. The account export contains saved batches; deleting the account deletes them. The privacy page describes all of this.

## Performance

Measured by `tests/workspace-benchmark.mjs`, 2026-12-27, Chrome 159, local site, fictional records:

| Records | Upload to first preview | Previous release | Parse | Validate | Slowest module opens | Account copy, if chosen |
|---|---|---|---|---|---|---|
| 100 | 0.3 s | 0.6 s | 32 ms | 4 ms | 0.3 s | 17 kB |
| 1,000 | 0.3 s | 1.7 s | 35 ms | 27 ms | 0.2 s | 177 kB |
| 4,000 | 0.5 s | 5.0 s | 49 ms | 93 ms | 0.2 s | 717 kB |
| 20,000 | 1.5 s | not possible (limit 5,000) | 137 ms | 512 ms | 0.4 s | 3.6 MB |

An import sends 0 bytes of customer data.

## Selection and label check (EPOST-006D)
- IndexedDB `epost-workspace` version 2 adds `selection`: the selected record numbers of each batch. A new batch starts with every record selected. It stays in this browser and is deleted with the batch.
- Tables show 10, 25 or 50 records per page (10 at first) with page, filtered and full selection.
- `src/workspace/label-check.ts` runs the label engine's own check for every record. The dashboard and Labels both show how many records can be printed and why the others cannot. "Valid" means complete data; it does not mean that the text fits a label.

## Server use (EPOST-LAUNCH-001A)
See [QUOTA_AND_CAPACITY.md](QUOTA_AND_CAPACITY.md).
