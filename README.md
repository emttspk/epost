# ePost.pk — Labels and Money Orders (private development workspace)

Independent browser-based workspace for preparing and printing shipping **Labels** and **Money Orders**. It is the first, migrated stage of ePost.pk (task EPOST-002). **Tracking** and **Complaints** are planned products and are not implemented here.

ePost.pk is independent software and is not affiliated with Pakistan Post.

## What it does today

- Import CSV / Excel (XLSX) files in the browser; review and map columns.
- Labels: A4 (65 × 44 mm, 18 per sheet) and Custom (190.5 × 254 mm, 63 × 42 mm, 18 per sheet) presets, Code 128 barcodes, browser printing and PDF export, calibration offsets, local reprint references.
- Money Orders: front/back preparation, reusable millimetre layout editor, optional session-only sender CNIC, two-up imposition and batch PDF.
- Everything runs locally in the browser. No account, server, database, telemetry or payment.

Money-order output is preparation and printing only: it does not issue a postal instrument, move funds or prove official acceptance. The money-order template is kept in this **private** workspace; public or commercial release of form-based output is gated pending a rights/requirements review.

## Development

Requirements: Node.js 18+ (verified with 24.22.3) and npm.

```powershell
npm ci            # locked install
npm run dev       # http://127.0.0.1:5173 (bound to localhost only)
npm run typecheck
npm test          # vitest unit tests
npm run build     # type check + production build to dist/
```

Browser/PDF audits (`npm run test:browser`, `test:label-*`, `test:mo-*`, `node tests/<script>.mjs`) need Google Chrome (`CHROME_PATH` to override). Test output goes to `LP_WORKSPACE`, default `<repo>/../epost-app-test-workspace` — keep it **outside** the repository, otherwise the Vite file watcher fails on Chrome's locked temp files. Tests use synthetic data only. Automated PDF checks are not physical printer verification.

## Project records

- `docs/ACCOUNTS_AND_ACCESS.md` — which GitHub / Cloudflare accounts belong to ePost, browserless CLI access.
- `docs/CONFIGURATION_NAMESPACES.md` — reserved environment/binding names; isolation rules.
- `docs/SOURCE_PROVENANCE.md` — origin of the migrated print engine.
- `THIRD_PARTY_NOTICES.md`, `licenses/` — third-party licenses.
- `design/master/` — approved master design package (handoff only, not served).
