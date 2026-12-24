# Third-party notices

ePost.pk application code is owner-controlled. The production bundle (`dist/`) includes the third-party components below; their full license texts are in `licenses/`. Development-only tools (Vite, Vitest, TypeScript, esbuild, Rollup, Playwright-core, pdfjs-dist, @napi-rs/canvas, @cloudflare/workers-types) are not shipped in `dist/`; their licenses are in `node_modules/<package>/` and are MIT or Apache-2.0.

| Component | Version | License | Shipped in bundle | Notice file |
|---|---|---|---|---|
| pdf-lib | 1.17.1 | MIT | yes | `licenses/pdf-lib-1.17.1-LICENSE.txt` |
| @pdf-lib/standard-fonts | 1.0.0 | MIT | yes | `licenses/pdf-lib_standard-fonts-1.0.0-LICENSE.txt` |
| @pdf-lib/upng | 1.0.1 | MIT | yes | `licenses/pdf-lib_upng-1.0.1-LICENSE.txt` |
| pako | 1.0.11 | MIT AND Zlib | yes | `licenses/pako-1.0.11-LICENSE.txt` |
| tslib | 1.14.1 | 0BSD | yes | `licenses/tslib-1.14.1-LICENSE.txt` |
| JsBarcode | 3.12.3 | MIT | yes | `licenses/jsbarcode-3.12.3-LICENSE.txt` |
| read-excel-file | 9.3.14 | MIT | yes | `licenses/read-excel-file-9.3.14-LICENSE.txt` |
| fflate | 0.8.3 | MIT | yes | `licenses/fflate-0.8.3-LICENSE.txt` |
| unzipper-esm | 0.13.3 | MIT | yes | `licenses/unzipper-esm-0.13.3-LICENSE.txt` |
| saxen | 11.2.0 | MIT | yes | `licenses/saxen-11.2.0-LICENSE.txt` |
| worker-f | 0.1.21 | MIT | yes | `licenses/worker-f-0.1.21-LICENSE.txt` |
| html2canvas | 1.4.1 | MIT | yes | `licenses/html2canvas-1.4.1-LICENSE.txt` |
| css-line-break | 2.1.0 | MIT | yes | `licenses/css-line-break-2.1.0-LICENSE.txt` |
| text-segmentation | 1.0.3 | MIT | yes | `licenses/text-segmentation-1.0.3-LICENSE.txt` |
| utrie | 1.0.2 | MIT | yes | `licenses/utrie-1.0.2-LICENSE.txt` |
| base64-arraybuffer | 1.0.2 | MIT | yes | `licenses/base64-arraybuffer-1.0.2-LICENSE.txt` |
| @zxing/library | 0.21.3 | MIT | yes (lazy chunk) | `licenses/zxing_library-0.21.3-LICENSE.txt` |
| @zxing/text-encoding | 0.9.0 | Unlicense OR Apache-2.0 | optional | `licenses/zxing_text-encoding-0.9.0-LICENSE.txt` |
| ts-custom-error | 3.3.1 | MIT | yes | `licenses/ts-custom-error-3.3.1-LICENSE.txt` |
| node-int64 | 0.4.0 | MIT | dependency | `licenses/node-int64-0.4.0-LICENSE.txt` |
| graceful-fs | 4.2.11 | ISC | dependency | `licenses/graceful-fs-4.2.11-LICENSE.txt` |
| Noto Naskh Arabic (@fontsource) | 5.3.0 | SIL OFL 1.1 | yes (font files) | `licenses/fontsource_noto-naskh-arabic-5.3.0-LICENSE.txt` |
| Lucide icons (design handoff PNGs) | — | ISC | not yet (design/ only) | `licenses/lucide-icons-design-assets-LICENSE.txt` |

The money-order template (`MO 51/`) references the Noto Nastaliq Urdu web font from Google Fonts (SIL OFL 1.1). The renderer's Content-Security-Policy blocks that external load, so no font file is redistributed.

Official postal form layout, wording and marks reproduced by the money-order template are **not** licensed by this file. Public or commercial release of form-based output is gated pending the owner's rights and requirements review.
