# Label fields (protected, EPOST-006E)

What an approved label shows, where each value comes from and what happens when it is missing. Change this only with the owner's approval. The printing engine is `src/label-output.ts`; positions, sizes and fonts are in `src/layout.ts` and are not described or changed here.

| Field on the label | Source | When it is missing or wrong |
|---|---|---|
| Article number and barcode | file: Tracking Number | does not print, reason shown |
| Postal service box (VPL, VPP, COD) | prefix of the article number | unknown prefix does not print |
| Payable amount | file: COD | VPL, VPP and COD do not print without a valid amount; RGL, UMS and PAR show none |
| Commission, after the amount (`9925+75`) | calculated from the amount (owner, 2026-12-31, EPOST-MO-004) | VPL/VPP: the large figure is the net (collection less commission), then `+commission`; the two add up to what the receiver pays; the commission is the total of all the shipment's money order forms. COD prints the full amount alone |
| City, province | file | does not print, reason shown |
| Order ID with caption | file | optional: value and caption stay away |
| Contact number (one place) | file: Mobile 1, else Mobile 2, else WhatsApp | at least one is required; the others stay with the record and are never printed (owner, EPOST-006F) |
| Receiver name, address | file | does not print, reason shown |
| Near by with caption | file | optional |
| Product with caption | file | optional; see below |
| Weight, own block (`200g`) | file or record: Weight (g) | optional: nothing prints; a weight without a clear unit is not used; on the row of the VPL/VPP/COD caption, between the barcode column and the amount box |
| From: sender name | saved sender profile only | nothing prints; "Add sender" / "Edit sender" on the spot |
| From: sender address, city, telephone | saved sender profile only | nothing prints; the telephone may also be part of the address |

## Validation (EPOST-007C)

Every record has exactly one of three results, decided for that record only; one record never blocks another.

| Result | Meaning | Print and PDF |
|---|---|---|
| Pass | valid and inside the approved layout | yes |
| Warning | a text field is longer than its approved place (sender name, sender address and telephone, receiver name, address, near by, product, order ID, city, province, any other printed text) | **yes**, the whole text in smaller, wrapped lines, inside the same box |
| Error | a real data fault: missing mandatory value, wrong article number, invalid amount or contact number, a barcode too dense to scan | no, for that record only, with its reason |

- Text length and overflow never block, cut, hide or drop anything. One fitter (`fitText` in `src/engine.ts`) serves the preview, the print window and the PDF. Above the approved minimum size nothing changed; below it the text wraps and shrinks until all of it is inside the box. Label, box, paper and barcode geometry never change for it.
- A zoomed preview is fitted at paper size and then scaled, so lines break as on paper.
- The dashboard and Labels count printable records, how many of those have warnings, and blocked records. A warning never lowers the printable count. The record list says "Prints." with the field names, can show only those, and each record and the sender can be edited.
- Very long text can become too small to read. The warning asks the customer to check the preview; physical legibility is proven only by a physical print.

## Rules

1. Sender columns of a file are never used; the import names them as not used. There is no default sender.
2. The product is judged for each record (`misplacedProduct` in `src/workspace/match.ts`). Only a value that is the record's address or a phone number is left off, the number of such labels is stated, and the customer can print them anyway. A valid product is never dropped because of other records.
3. Every field comes from the column the customer confirmed ([COLUMN_MAPPING.md](COLUMN_MAPPING.md), EPOST-007A). No import step removes a value. Which column each value came from, and which columns are not used, is shown on the dashboard and can be corrected with Edit mapping.
4. A From line that is too long for its approved place is reported in the sender form. It prints whole, in smaller text (see Validation below); it is never cut.
5. A label on screen without a sender says "Sender missing". That text is never printed.
6. `npm run test:label-overflow` (long text, English and Urdu, beside real errors) must pass before a release.
7. `npm run test:label-fields` compares every field of every record in the dashboard preview, the sheet, the print window and the PDF. It must pass before a release.
