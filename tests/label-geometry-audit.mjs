// LP-086: measures the ACTUAL label PDF (content-stream coordinates), not the HTML preview. Synthetic data only.
// Usage: node tests/label-geometry-audit.mjs [outJson]   (exit code 0 = all geometry gates pass)
import { evidenceFor } from "./lib/workspace.mjs";
import { seedSenderProfile } from "./lib/sender.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas, DOMMatrix, ImageData, Path2D } from "@napi-rs/canvas";
import { chromium } from "playwright-core";
import { PDFDocument, PDFName, PDFRawStream, StandardFonts, decodePDFRawStream } from "pdf-lib";

const project = resolve(fileURLToPath(new URL("..", import.meta.url)));
const evidence = resolve(process.env.LP_TEST_EVIDENCE_DIR ?? evidenceFor("label-geometry"));
const outJson = process.argv[2] ? resolve(process.argv[2]) : join(evidence, "geometry.json");
const port = "4211", baseUrl = `http://127.0.0.1:${port}`;
const chromePath = process.env.CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PT = 25.4 / 72;
const server = spawn(process.execPath, [join(project, "node_modules", "vite", "bin", "vite.js"), "--host", "127.0.0.1", "--port", port, "--strictPort"], { cwd: project, stdio: "ignore", windowsHide: true, env: { ...process.env, VITE_MONITOR_URL: "" } });
const headers = ["Order ID", "Name", "Cell #", "Address", "Tracking Number", "COD", "Product", "City", "Province", "Nearby Landmark", "Order Date", "Sender", "S.Address"];
const prefixes = ["RGL", "UMS", "VPL", "VPP"];
const COUNT = Number(process.env.LP_AUDIT_LABELS ?? "40"); // 18 + 18 + 4: full pages plus a partial final page
const rows = Array.from({ length: COUNT }, (_, i) => {
  const n = i + 1, p = prefixes[i % 4];
  const longAddr = i % 5 === 0 ? `Synthetic House ${n} Street ${n} Very Long Block Name Extension Colony Phase Two Sector Eleven Near Synthetic Market Road` : `Synthetic Street ${n}`;
  return [`SYN-${n}`, `Synthetic Receiver ${n}`, `0300${String(1000000 + n)}`, longAddr, `${p}${String(26000000 + n * 7919).padStart(9, "0")}`, p === "RGL" || p === "UMS" ? "" : String(1000 + n * 50), `Synthetic Product ${n}`, "Synthetic City", "Punjab", "Synthetic Landmark", "01-01-26", "Garden Shop", "C/o City Post Office, Sahiwal"];
});
const csv = [headers, ...rows].map((r) => r.map((v) => `"${v}"`).join(",")).join("\r\n");

import { helvBold, interpret, multiply, pdfPages, r3 } from "./lib/pdf-content.mjs";
async function measure(bytes, preset) {
  const pages = await pdfPages(bytes);
  const cells = []; // per page, per slot: outline (largest stroked path ≈ label border), barcode bars, tracking text
  pages.forEach((page, pageIdx) => {
    const toMm = (p) => ({ x0: p.x0 * PT, x1: p.x1 * PT, y0: page.heightMm - p.y1 * PT, y1: page.heightMm - p.y0 * PT, paint: p.paint, lw: p.lw * PT, color: p.color });
    const mm = page.paths.map(toMm);
    for (let slot = 0; slot < 18; slot += 1) {
      const col = slot % 3, row = Math.floor(slot / 3);
      const cx0 = preset.cols[col], cy0 = preset.rowsStart[row], cx1 = cx0 + preset.w, cy1 = cy0 + preset.h;
      const inside = mm.filter((p) => p.x0 >= cx0 - 0.6 && p.x1 <= cx1 + 0.6 && p.y0 >= cy0 - 0.6 && p.y1 <= cy1 + 0.6);
      if (!inside.length) continue;
      const outline = inside.filter((p) => p.paint !== "fill").sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0))[0];
      const candidates = inside.filter((p) => p.paint === "fill" && p.color.every((c) => c === 0) && p.x1 - p.x0 < 0.9 && p.x1 - p.x0 > 0.05 && p.y1 - p.y0 > 4 && p.y1 - p.y0 < 12 && p.y1 < cy0 + 0.42 * preset.h);
      const groups = new Map(); for (const p of candidates) { const k = Math.round((p.y1 - p.y0) * 20); groups.set(k, [...(groups.get(k) ?? []), p]); }
      const bars = [...groups.values()].sort((a, b) => b.length - a.length)[0] ?? [];
      const inner = inside.filter((p) => p !== outline).filter((p) => p.paint !== "fill" || !bars.includes(p) || true);
      const extent = inner.length ? { x0: Math.min(...inner.map((p) => p.x0)) - cx0, x1: Math.max(...inner.map((p) => p.x1)) - cx0, y0: Math.min(...inner.map((p) => p.y0)) - cy0, y1: Math.max(...inner.map((p) => p.y1)) - cy0 } : null;
      const texts = page.texts.filter((t) => { const x = t.x * PT, y = page.heightMm - t.y * PT; return x >= cx0 && x <= cx1 && y >= cy0 && y <= cy1; });
      const barBox = bars.length ? { x0: Math.min(...bars.map((b) => b.x0)), x1: Math.max(...bars.map((b) => b.x1)), y0: Math.min(...bars.map((b) => b.y0)), y1: Math.max(...bars.map((b) => b.y1)) } : null;
      cells.push({ page: pageIdx + 1, slot, cell: { x0: cx0, y0: cy0 }, outline, bars: bars.length, barBox, extent, barBoxRel: barBox ? { x0: barBox.x0 - cx0, x1: barBox.x1 - cx0, y0: barBox.y0 - cy0, y1: barBox.y1 - cy0 } : null, minBarMm: bars.length ? Math.min(...bars.map((b) => b.x1 - b.x0)) : null, texts: texts.map((t) => ({ x: t.x * PT - cx0, y: page.heightMm - t.y * PT - cy0, size: t.size, str: t.str, bold: t.bold })) , inside });
    }
  });
  return { pages: pages.map((p) => ({ widthMm: r3(p.widthMm), heightMm: r3(p.heightMm) })), cells };
}

const PRESETS = {
  A4: { cols: [6.5, 72.5, 138.5], rowsStart: [14, 59, 104, 149, 194, 239], w: 65, h: 44 },
  CUSTOM: { cols: [0.25, 63.75, 127.25], rowsStart: [0.1675, 42.5005, 84.8335, 127.1665, 169.4995, 211.8325], w: 63, h: 42 },
};

let browser;
const result = {};
try {
  await mkdir(evidence, { recursive: true });
  for (let n = 0; n < 120; n += 1) { try { if ((await fetch(baseUrl)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 250)); if (n === 119) throw new Error("SERVER_TIMEOUT"); }
  browser = await chromium.launch({ headless: true, executablePath: chromePath, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1200 }, acceptDownloads: true });
  await seedSenderProfile(context);
  await context.route("**/*", (route) => { const u = route.request().url(); return u.startsWith(`${baseUrl}/`) || u.startsWith("data:") || u.startsWith("blob:") ? route.continue() : route.abort(); });
  const page = await context.newPage();
  const logs = []; page.on("pageerror", (e) => logs.push(e.message));
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.locator("#workbook").setInputFiles({ name: "synthetic.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.locator("#applyMapping").waitFor({ timeout: 30000 });
  for (const [key, header] of [["orderId", "Order ID"], ["name", "Name"], ["phone", "Cell #"], ["address", "Address"], ["tracking", "Tracking Number"], ["cod", "COD"], ["product", "Product"], ["city", "City"], ["province", "Province"], ["landmark", "Nearby Landmark"], ["senderName", "Sender"], ["senderAddress", "S.Address"]]) {
    const el = page.locator(`[data-map="${key}"]`); if (await el.count()) await el.selectOption({ label: header });
  }
  await page.locator("#applyMapping").click();
  await page.getByText("Review every parcel.").waitFor({ timeout: 30000 });
  if ((await page.locator("#selectAll").innerText()).startsWith("Select")) await page.locator("#selectAll").click();
  await page.locator('[data-view="print"]').first().click();
  for (const id of (process.env.LP_AUDIT_PRESETS ?? "A4,CUSTOM").split(",")) {
    await page.locator("#paperPreset").selectOption(id);
    const download = page.waitForEvent("download", { timeout: 120000 });
    await page.locator("#savePdf").click();
    const bytes = await readFile(await (await download).path());
    await writeFile(join(evidence, `labels-${id}.pdf`), bytes);
    result[id] = await measure(bytes, PRESETS[id]);
    result[id].bytes = bytes.length;
  }
  if (logs.length) console.error("pageerrors", logs.slice(0, 3));
} finally {
  await browser?.close();
  server.kill();
}

// ---- report ----
const summary = {};
for (const [id, data] of Object.entries(result)) {
  const p = PRESETS[id]; const first = data.cells.filter((c) => c.page === 1);
  const colW = [0, 1, 2].map((c) => { const cell = first.find((x) => x.slot === c || x.slot === 15 + c) ?? first.filter((x) => x.slot % 3 === c)[0]; return cell && cell.outline ? r3(cell.outline.x1 - cell.outline.x0) : null; });
  const perColumn = [0, 1, 2].map((c) => { const w = data.cells.filter((x) => x.slot % 3 === c && x.outline).map((x) => x.outline.x1 - x.outline.x0); return { min: r3(Math.min(...w)), max: r3(Math.max(...w)) }; });
  const perRow = [0, 1, 2, 3, 4, 5].map((r) => { const h = data.cells.filter((x) => Math.floor(x.slot / 3) === r && x.outline).map((x) => x.outline.y1 - x.outline.y0); return h.length ? { min: r3(Math.min(...h)), max: r3(Math.max(...h)) } : null; });
  const overlaps = []; // vertical outline overlap between a row and the next in the same column
  const bars = data.cells.filter((c) => c.barBox).map((c) => ({ w: c.barBox.x1 - c.barBox.x0, h: c.barBox.y1 - c.barBox.y0, minBar: c.minBarMm, slot: c.slot, page: c.page }));
  const trackText = data.cells.map((c) => c.texts.filter((t) => /^[A-Z]{3}\d{9}$/.test(t.str))[0]).filter(Boolean);
  const phoneBounds = data.cells.map((c) => { const t = c.texts.find((x) => /^0\d{10}$/.test(x.str)); if (!t) return null; const w = Array.from(t.str).reduce((sum, ch) => sum + helvBold.widthOfTextAtSize(ch, t.size), 0) * PT; return { digits: t.str.length, left: t.x, right: t.x + w, outlineRight: c.outline.x1 - c.cell.x0, outlineLeft: c.outline.x0 - c.cell.x0 }; }).filter(Boolean);
  const phone = data.cells.map((c) => { const t = c.texts.find((x) => /^0\d{10}$/.test(x.str)); return t ? { t, c } : null; }).filter(Boolean);
  summary[id] = { pages: data.pages.length, mediaBox: data.pages[0], labels: data.cells.length, outlineWidthsPerColumn: perColumn, outlineHeightsPerRow: perRow,
    barcodeWidthMm: bars.length ? { min: r3(Math.min(...bars.map((b) => b.w))), max: r3(Math.max(...bars.map((b) => b.w))) } : null,
    barcodeHeightMm: bars.length ? { min: r3(Math.min(...bars.map((b) => b.h))), max: r3(Math.max(...bars.map((b) => b.h))) } : null,
    trackingFontPt: trackText.length ? { min: r3(Math.min(...trackText.map((t) => t.size))), max: r3(Math.max(...trackText.map((t) => t.size))) } : null,
    phoneLabelsFound: phone.length,
    phoneClearance: { minLeftToDividerMm: r3(Math.min(...phoneBounds.map((p) => p.left - (0))) ), minRightToBorderMm: r3(Math.min(...phoneBounds.map((p) => p.outlineRight - p.right))), elevenDigitsAll: phoneBounds.every((p) => p.digits === 11) },
    gaps: (() => { const c = (s0) => first.find((x) => x.slot === s0); const o0 = c(0), o1 = c(1), o3 = c(3); return o0 && o1 && o3 ? { columnGapMm: r3((p.cols[1] + (o1.outline.x0 - o1.cell.x0)) - (p.cols[0] + (o0.outline.x1 - o0.cell.x0))), rowGapMm: r3((p.rowsStart[1] + (o3.outline.y0 - o3.cell.y0)) - (p.rowsStart[0] + (o0.outline.y1 - o0.cell.y0))) } : null; })(),
    contentSizeBySlot: Array.from({ length: 18 }, (_, s2) => { const c = first.find((x) => x.slot === s2); return c?.extent ? [r3(c.extent.x1 - c.extent.x0), r3(c.extent.y1 - c.extent.y0)] : null; }),
    borderClearance: (() => { const m = { left: 99, right: 99, top: 99, bottom: 99 }; for (const c of data.cells) { if (!c.extent) continue; m.left = Math.min(m.left, c.extent.x0 - (c.outline.x0 - c.cell.x0)); m.right = Math.min(m.right, (c.outline.x1 - c.cell.x0) - c.extent.x1); m.top = Math.min(m.top, c.extent.y0 - (c.outline.y0 - c.cell.y0)); m.bottom = Math.min(m.bottom, (c.outline.y1 - c.cell.y0) - c.extent.y1); } return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, r3(v)])); })(),
    extentsBySlot: Array.from({ length: 18 }, (_, s2) => { const c = first.find((x) => x.slot === s2); return c?.extent ? Object.fromEntries(Object.entries(c.extent).map(([k, v]) => [k, r3(v)])) : null; }),
    barBySlot: Array.from({ length: 18 }, (_, s2) => { const c = first.find((x) => x.slot === s2); return c?.barBoxRel ? Object.fromEntries(Object.entries(c.barBoxRel).map(([k, v]) => [k, r3(v)])) : null; }),
    phoneBySlot: Array.from({ length: 18 }, (_, s2) => { const c = first.find((x) => x.slot === s2); const t = c?.texts.find((x) => /^0\d{10}$/.test(x.str)); return t ? { x: r3(t.x), y: r3(t.y), size: r3(t.size), cell: c.slot } : null; }),
    trackBySlot: Array.from({ length: 18 }, (_, s2) => { const c = first.find((x) => x.slot === s2); const t = c?.texts.find((x) => /^[A-Z]{3}\d{9}$/.test(x.str)); return t ? { x: r3(t.x), y: r3(t.y), size: r3(t.size) } : null; }), perSlotOutline: Array.from({ length: 18 }, (_, s) => { const c = first.find((x) => x.slot === s); return c?.outline ? [r3(c.outline.x0 - c.cell.x0), r3(c.outline.y0 - c.cell.y0), r3(c.outline.x1 - c.outline.x0), r3(c.outline.y1 - c.outline.y0)] : null; }) };
  void colW; void overlaps;
}
const failures = [];
for (const [id, d] of Object.entries(summary)) {
  for (const [k, v] of Object.entries(d.outlineWidthsPerColumn)) if (v.max - v.min > 0.01) failures.push(id + " column outline width varies " + k);
  if (Math.max(...d.outlineWidthsPerColumn.map((v) => v.max)) - Math.min(...d.outlineWidthsPerColumn.map((v) => v.min)) > 0.01) failures.push(id + " unequal column widths");
  if (Math.max(...d.outlineHeightsPerRow.filter(Boolean).map((v) => v.max)) - Math.min(...d.outlineHeightsPerRow.filter(Boolean).map((v) => v.min)) > 0.01) failures.push(id + " unequal row heights");
  const sizes = d.contentSizeBySlot.filter(Boolean); const w = sizes.map((x) => x[0]); const h = sizes.map((x) => x[1]);
  if (id === "CUSTOM" && (Math.max(...w) - Math.min(...w) > 0.3 || Math.max(...h) - Math.min(...h) > 0.3)) failures.push("CUSTOM content size differs between slots " + JSON.stringify([Math.min(...w), Math.max(...w), Math.min(...h), Math.max(...h)]));
  if (id === "CUSTOM") for (const [k, v] of Object.entries(d.borderClearance)) if (v < 0.3) failures.push("CUSTOM content within 0.3 mm of border (" + k + "=" + v + ")");
  if (d.barcodeHeightMm.min < (id === "A4" ? 9.5 : 8.0)) failures.push(id + " barcode height too small " + d.barcodeHeightMm.min);
  if (d.barcodeWidthMm.min < (id === "A4" ? 30 : 27.5)) failures.push(id + " barcode width < 25 mm " + d.barcodeWidthMm.min);
  if (d.trackingFontPt.min < 7.0) failures.push(id + " tracking font < 7.0 pt " + d.trackingFontPt.min);
  if (!d.phoneClearance.elevenDigitsAll || d.phoneClearance.minRightToBorderMm < 1.5) failures.push(id + " phone clearance " + JSON.stringify(d.phoneClearance));
  if (d.labels !== COUNT) failures.push(id + " label count " + d.labels);
}
// Locked CUSTOM sheet: 190.5 x 254 mm, 63 x 42 mm cells, 3 x 6 = 18 per sheet, 0.5 mm / 0.333 mm gaps (cell pitch 63.5 / 42.333 mm).
{
  const c = summary.CUSTOM; const near = (v, e, tol = 0.01) => Math.abs(v - e) <= tol;
  if (!near(c.mediaBox.widthMm, 190.5, 0.05) || !near(c.mediaBox.heightMm, 254, 0.05)) failures.push("CUSTOM MediaBox " + JSON.stringify(c.mediaBox));
  if (c.pages !== Math.ceil(COUNT / 18)) failures.push("CUSTOM page count " + c.pages);
  const pitchX = PRESETS.CUSTOM.cols[1] - PRESETS.CUSTOM.cols[0], pitchY = PRESETS.CUSTOM.rowsStart[1] - PRESETS.CUSTOM.rowsStart[0];
  if (!near(pitchX - PRESETS.CUSTOM.w, 0.5) || !near(pitchY - PRESETS.CUSTOM.h, 0.333, 0.001)) failures.push("CUSTOM gap constants drifted");
  const ref = c.perSlotOutline[0];
  c.perSlotOutline.forEach((o, i) => { if (!o || o.some((v, k) => !near(v, ref[k]))) failures.push("CUSTOM slot " + i + " outline differs from slot 0 " + JSON.stringify(o)); });
  const lab = result.CUSTOM.cells.filter((x) => x.page === 1).length; if (lab !== 18) failures.push("CUSTOM labels on page 1 = " + lab);
  if (!c.gaps || !near(c.gaps.columnGapMm, 0.5 + 2 * ref[0], 0.02) || !near(c.gaps.rowGapMm, 0.333 + 2 * ref[1], 0.02)) failures.push("CUSTOM border gaps " + JSON.stringify(c.gaps));
}
summary.failures = failures;
await writeFile(outJson, JSON.stringify({ summary }, null, 2));
console.log(JSON.stringify(summary, null, 1));
if (failures.length) { console.error("GEOMETRY GATES FAILED:\n" + failures.join("\n")); process.exitCode = 1; }
void createCanvas; void DOMMatrix; void ImageData; void Path2D; void assert;
