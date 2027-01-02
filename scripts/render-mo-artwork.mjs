// Renders the supplied form pages once into small vector PDFs, which the direct PDF download places under the values.
// Reads and writes outside the repository (the artwork is never committed): node scripts/render-mo-artwork.mjs
import { mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { ARTWORK_PAGE_MM, layoutArtwork } from "../src/mo-forms/artwork-layout.js";
import { chromeExecutable } from "../tests/lib/chrome.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const base = resolve(process.env.EPOST_MO_ARTWORK_DIR ?? resolve(root, "../Money_Order_Forms_Source/html"));
const out = resolve(base, "../pdf"), font = (w) => pathToFileURL(resolve(root, `node_modules/@fontsource/noto-nastaliq-urdu/files/noto-nastaliq-urdu-arabic-${w}-normal.woff2`)).href;
const files = { vp: "VP Money Order Form A5 Final.html", cod: "COD Money Order Form UMO-1a.html", mob: "Money Order Form M.O.B.html" };
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: chromeExecutable() }), page = await browser.newPage();
for (const [key, name] of Object.entries(files)) {
  // The same two sections the preview draws, with the same page rules.
  const sections = readFileSync(resolve(base, name), "utf8").match(/<section\b[\s\S]*?<\/section>/gu).map((section) => layoutArtwork(section.replace(/'FormNastaleeq',/gu, ""))).join("");
  const faces = [400, 500, 700].map((w) => `@font-face{font-family:'Noto Nastaliq Urdu';font-weight:${w};src:url(${font(w)}) format('woff2')}`).join("");
  const temp = resolve(out, `${key}.render.html`);
  (await import("node:fs")).writeFileSync(temp, `<!doctype html><meta charset="utf-8"><style>${faces}@page{size:148mm ${ARTWORK_PAGE_MM}mm;margin:0}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}html,body{margin:0;padding:0;width:148mm}section.page{width:148mm!important;height:210mm!important;overflow:hidden;break-after:page}section.page[style*="overflow:visible"]{overflow:visible}</style>${sections}`);
  await page.goto(pathToFileURL(temp).href, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.pdf({ path: resolve(out, `${key}.pdf`), preferCSSPageSize: true, printBackground: true });
  (await import("node:fs")).rmSync(temp);
  console.log(key, statSync(resolve(out, `${key}.pdf`)).size, "bytes");
}
await browser.close();
