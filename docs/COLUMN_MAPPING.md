# Column mapping (protected, EPOST-007A)

How a customer's columns become fields. Change this only with the owner's approval. Guarded by `tests/column-map.test.ts`, `tests/mapping.mjs` and `tests/protocol-guard.test.ts`.

## Rules

1. **Every upload is confirmed.** After a CSV or XLSX file is chosen, the column screen shows before anything is validated, stored or printed: each field with the chosen column and sample values, the required fields, "Not in my file", the columns that are not used, the warnings, and the worksheet choice. Only **Confirm columns** builds records. The same applies to a tracking or payments file.
2. **Address data is never assigned to a phone or product field automatically.** **A column is judged by its values, not only its name** (`site/column-map.js`, first 200 non-empty values). A column that does not suit a field is not suggested for it, and the reason is shown.
3. **Refused** (no tick overrides it): text such as names or addresses in Mobile 1, Mobile 2 or WhatsApp; text or phone numbers as an amount; phone numbers or addresses as the article number; phone numbers as the address; one column in two fields. Only the three contact fields may share a column, with a tick.
4. **Needs a tick:** a Product column that is mostly addresses or phone numbers, and other doubtful matches.
5. **Nothing is guessed to fill a gap.** An optional field without a suitable column stays blank. A column without a header gets the name "Column N (no name)" and never answers for an unmapped field.
6. **Saved mappings** are kept in the customer's own account, one for each set of column names (any order), column names only, at most 50. They fill the screen in; the customer still confirms. A saved choice never puts a doubtful column into the product field. A repeated column name is never preselected. The earlier single "last mapping" is no longer read for columns.
7. **Edit mapping** on the dashboard reopens the screen for an imported batch. The file is kept in this browser (never uploaded) until the batch is deleted or the customer signs out; without it the customer chooses the file again, and a file with other records is refused. Fields whose column did not change keep the customer's corrections. The batch keeps its identity, so no duplicate appears. Shipments, payments and complaints already recorded are never changed.
8. **Older batches** (imported before this release) are pointed out on the dashboard until their columns are confirmed.
9. **Payments file:** a column named like the amount to collect (Amount, COD, Value) is never offered as Amount received.
