# Label fields (protected, EPOST-006E)

What an approved label shows, where each value comes from and what happens when it is missing. Change this only with the owner's approval. The printing engine is `src/label-output.ts`; positions, sizes and fonts are in `src/layout.ts` and are not described or changed here.

| Field on the label | Source | When it is missing or wrong |
|---|---|---|
| Article number and barcode | file: Tracking Number | does not print, reason shown |
| Postal service box (VPL, VPP, COD) | prefix of the article number | unknown prefix does not print |
| Payable amount | file: COD | VPL, VPP and COD do not print without a valid amount; RGL, UMS and PAR show none |
| Commission | calculated, VPL and VPP only | COD has none: the full amount is printed alone (permanent owner rule, EPOST-006F) |
| City, province | file | does not print, reason shown |
| Order ID with caption | file | optional: value and caption stay away |
| Contact number (one place) | file: Mobile 1, else Mobile 2, else WhatsApp | at least one is required; the others stay with the record and are never printed (owner, EPOST-006F) |
| Receiver name, address | file | does not print, reason shown |
| Near by with caption | file | optional |
| Product with caption | file | optional; see below |
| From: sender name | saved sender profile only | nothing prints; "Add sender" / "Edit sender" on the spot |
| From: sender address, city, telephone | saved sender profile only | nothing prints; the telephone may also be part of the address |

## Rules

1. Sender columns of a file are never used; the import names them as not used. There is no default sender.
2. The product is judged for each record (`misplacedProduct` in `src/workspace/match.ts`). Only a value that is the record's address or a phone number is left off, the number of such labels is stated, and the customer can print them anyway. A valid product is never dropped because of other records.
3. Every field comes from the column the customer confirmed ([COLUMN_MAPPING.md](COLUMN_MAPPING.md), EPOST-007A). No import step removes a value. Which column each value came from, and which columns are not used, is shown on the dashboard and can be corrected with Edit mapping.
4. A From line that is too long for its approved place is reported in the sender form and stops the label; it is never cut.
5. A label on screen without a sender says "Sender missing". That text is never printed.
6. `npm run test:label-fields` compares every field of every record in the dashboard preview, the sheet, the print window and the PDF. It must pass before a release.
