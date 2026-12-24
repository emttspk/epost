// Renders pages of a label PDF to PNG for visual inspection: node tests/label-pdf-render.mjs <pdf> <outPrefix> [scale]
import "./lib/workspace.mjs";
import { readFile, writeFile } from "node:fs/promises";
import { createCanvas, DOMMatrix, ImageData, Path2D } from "@napi-rs/canvas";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
globalThis.DOMMatrix ??= DOMMatrix; globalThis.ImageData ??= ImageData; globalThis.Path2D ??= Path2D;
const [pdfPath, prefix, scale = "3"] = process.argv.slice(2);
const doc = await getDocument({ data: Uint8Array.from(await readFile(pdfPath)), disableWorker: true, useSystemFonts: true }).promise;
const factory = { create: (w, h) => { const c = createCanvas(w, h); return { canvas: c, context: c.getContext("2d") }; }, reset: (t, w, h) => { t.canvas.width = w; t.canvas.height = h; }, destroy: () => {} };
for (const n of new Set([1, Math.ceil(doc.numPages / 2), doc.numPages])) {
  const page = await doc.getPage(n); const viewport = page.getViewport({ scale: Number(scale) });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height)); const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport, canvasFactory: factory }).promise;
  await writeFile(`${prefix}-p${n}.png`, canvas.toBuffer("image/png"));
  console.log(`${prefix}-p${n}.png`);
}
