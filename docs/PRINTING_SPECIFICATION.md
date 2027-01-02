# Printing freeze (accepted at EPOST-MO-005) — protected

Change label or Money Order output only with the owner's approval and new evidence.

- Labels: `src/label-output`, A4 18-up (custom size by permission). Field rules: [LABEL_FIELDS.md](LABEL_FIELDS.md).
- Money Orders: the three approved forms (`src/mo-forms/`), 148 × 210 mm, two per A4 landscape; positions in `fields.ts`; commission and splitting in
  `tracking-rules` and `split.ts`.
- Page order of whole forms: front 1, back 1, front 2, back 2. The PDF asks for long-edge flip and no scaling (`Duplex`, `PrintScaling`); a viewer or
  printer may ignore this, so the customer is told to use Actual size and flip on the long edge.
- Each form's two PDF pages are embedded once per file and reused.
- Only M.O.B has variable fields on the reverse. "Front side only" (official pre-printed stock) prints the values only.
- The official artwork is never committed. A build puts it in one file, `/workspace/mo-artwork.json`, which needs a signed-in session. A signed-in
  customer can still obtain it.
- Unresolved until there is evidence: physical printing, the right to use the forms, postal acceptance.

## Owner report (2027-01-01)

The owner reports using their own printed forms for three years, and that the article barcodes are tracked in the postal system; the owner does not treat form use or barcodes as a launch issue. This is the owner's operating experience, not a print test of this software recorded here.

## Re-delivery request on the back (owner, 2027-01-02)

A VPL, VPP or COD record whose Reforward column says yes prints the sender's re-delivery request below the fold line of that money order's back page, also in front-side-only mode. It is the sender's own letter, signed with the seller's name and dated on the day of printing; it must never carry a post office's heading, reference number or official's signature. Text and position: `src/mo-forms/request.ts`. M.O.B never has it.
