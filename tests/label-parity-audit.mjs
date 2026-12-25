// LP-087: Preview / Image Print / PDF geometry-parity audit. Synthetic data only; never prints.
// Every internal element is measured in millimetres relative to its own label cell in all three outputs and compared.
// Usage: node tests/label-parity-audit.mjs   (exit code 0 = parity gates pass; LP_PARITY_PRESETS=A4,CUSTOM, LP_PARITY_REPORT_ONLY=1 never fails)
import { evidenceFor } from "./lib/workspace.mjs";
import { seedSenderProfile } from "./lib/sender.mjs";
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { PT, pdfPages, r3 } from "./lib/pdf-content.mjs";
import { createCanvas, DOMMatrix, ImageData, loadImage, Path2D } from "@napi-rs/canvas";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const project = resolve(fileURLToPath(new URL("..", import.meta.url)));
const evidence = resolve(process.env.LP_TEST_EVIDENCE_DIR ?? evidenceFor("label-parity"));
const port = process.env.LP_PARITY_PORT ?? "4212", baseUrl = `http://127.0.0.1:${port}`;
const chromePath = process.env.CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const reportOnly = process.env.LP_PARITY_REPORT_ONLY === "1";
// Raster overlay (LP_PARITY_OVERLAY=1, normally with LP_PARITY_DSF=4): corner / edge / interior labels of Preview and Image Print are screenshotted at DSF px per CSS px and
// overlaid on the PDF page rendered at the same px-per-mm; the best-alignment shift and the unmatched-ink ratio are the displacement metrics.
const OVERLAY = process.env.LP_PARITY_OVERLAY === "1" || process.argv.includes("--overlay"), DSF = Number(process.env.LP_PARITY_DSF ?? (OVERLAY ? "4" : "1"));
const OVERLAY_SLOTS = (process.env.LP_PARITY_OVERLAY_SLOTS ?? "0,2,7,15,17").split(",").map(Number);
const OVERLAY_TOL = { shiftMm: Number(process.env.LP_OVERLAY_SHIFT_MM ?? "0.2"), unmatched: Number(process.env.LP_OVERLAY_UNMATCHED ?? "0.06") };
// Chrome snaps glyph origins to whole CSS pixels (0.265 mm) and rounds font ascent/descent, so DOM text sits up to ~1 px from its exact
// model position; widths differ by hinting (< 1.5 %). Tolerances are the rendering precision, nothing looser.
const TOL = { pos: Number(process.env.LP_PARITY_POS_MM ?? "0.30"), size: Number(process.env.LP_PARITY_SIZE_RATIO ?? "0.03"), width: Number(process.env.LP_PARITY_WIDTH_RATIO ?? "0.015"), edge: Number(process.env.LP_PARITY_EDGE_MM ?? "0.25"), stroke: Number(process.env.LP_PARITY_STROKE_MM ?? "0.04") };
const PRESETS = {
  A4: { cols: [6.5, 72.5, 138.5], rowsStart: [14, 59, 104, 149, 194, 239], w: 65, h: 44 },
  CUSTOM: { cols: [0.25, 63.75, 127.25], rowsStart: [0.1675, 42.5005, 84.8335, 127.1665, 169.4995, 211.8325], w: 63, h: 42 },
};
const server = spawn(process.execPath, [join(project, "node_modules", "vite", "bin", "vite.js"), "--host", "127.0.0.1", "--port", port, "--strictPort"], { cwd: project, stdio: "ignore", windowsHide: true, env: { ...process.env, VITE_MONITOR_URL: "" } });

const headers = ["Order ID", "Name", "Cell #", "Address", "Tracking Number", "COD", "Product", "City", "Province", "Nearby Landmark", "Order Date", "Sender", "S.Address"];
const prefixes = ["RGL", "UMS", "VPL", "VPP"];
const DATASET = process.env.LP_PARITY_DATASET ?? "mixed"; // mixed | uniform-rgl | uniform-vpl | uniform-urdu | uniform-urdu-long | uniform-long
const UNIFORM = DATASET.startsWith("uniform");
const COUNT = Number(process.env.LP_PARITY_LABELS ?? (UNIFORM ? "18" : "40"));
const LONG_ADDRESS = "Synthetic House 16 Street 16 Very Long Block Name Extension Colony Phase Two Sector Eleven Near Synthetic Market Road";
const URDU = { name: "محمد علی خان", address: "مکان نمبر 12 گلی نمبر 5 ماڈل ٹاؤن لاہور", addressLong: "مکان نمبر 12 گلی نمبر 5 ماڈل ٹاؤن بلاک سی قریب جامع مسجد مین بازار روڈ ساہیوال پنجاب پاکستان", city: "ساہیوال", province: "پنجاب", landmark: "قریب جامع مسجد" };
const uniformRow = (i) => {
  const n = i + 1, vpl = DATASET === "uniform-vpl", urdu = DATASET.startsWith("uniform-urdu");
  const tracking = `${vpl ? "VPL" : "RGL"}0260${String(10000 + n * 7)}`; // same length every slot, only the digits differ
  const address = urdu ? (DATASET === "uniform-urdu-long" ? URDU.addressLong : URDU.address) : (DATASET === "uniform-long" ? LONG_ADDRESS : "Synthetic Street 12, Model Town");
  // Same-length Order IDs: every slot of a uniformity sheet must differ only in digits.
  return [`SYN-${String(n).padStart(2, "0")}`, urdu ? URDU.name : "Synthetic Receiver", "03001000001", address, tracking, vpl ? "1150" : "", "Synthetic Product", urdu ? URDU.city : "Synthetic City", urdu ? URDU.province : "Punjab", urdu ? URDU.landmark : "Synthetic Landmark", "01-01-26", "Garden Shop", "C/o City Post Office, Sahiwal"];
};
const rows = Array.from({ length: COUNT }, (_, i) => {
  if (UNIFORM) return uniformRow(i);
  const n = i + 1, p = prefixes[i % 4];
  const addr = i % 5 === 0 ? `Synthetic House ${n} Street ${n} Very Long Block Name Extension Colony Phase Two Sector Eleven Near Synthetic Market Road` : `Synthetic Street ${n}`;
  return [`SYN-${n}`, i % 7 === 3 ? `Muhammad Synthetic Long Name ${n}` : `Synthetic Receiver ${n}`, `0300${String(1000000 + n)}`, addr, `${p}${String(26000000 + n * 7919).padStart(9, "0")}`, p === "RGL" || p === "UMS" ? "" : String(1000 + n * 50), `Synthetic Product ${n}`, i % 6 === 2 ? "Muhammadpur Synthetic" : "Synthetic City", i % 9 === 4 ? "Khyber Pakhtunkhwa" : "Punjab", "Synthetic Landmark", "01-01-26", "Garden Shop", "C/o City Post Office, Sahiwal"];
});
const csv = [headers, ...rows].map((r) => r.map((v) => `"${v}"`).join(",")).join("\r\n");

// ---------- DOM extraction (runs in the page / popup) ----------
const domExtract = ({ rootSelector, labelWidthMm }) => {
  const TEXT = [".tracking-value", ".vpl-prefix", ".vpl-declared", ".vpl-commission", ".city-text", ".province-text", ".printed-reference", ".order-id .field-heading", ".contact .field-heading", ".contact-number", ".to-heading", ".receiver-name", ".address-text", ".nearby-label", ".landmark", ".product-label", ".product-value", ".footer-from", ".footer-sender", ".footer-address"];
  const SHAPES = [".vpl-box", ".province-text", ".to-border", ".to-heading", ".order-product-frame", ".product-row-frame", ".footer-rule", ".tracking-divider", ".contact-divider", ".footer-divider", ".barcode-canvas"];
  // stroke thickness of a box in mm: a real CSS border, or the inset box-shadow ring / top / bottom rule that replaced it (LP-087: borders are snapped to device pixels, shadows are not)
  const strokeOf = (cs, k) => { const out = { ring: 0, top: parseFloat(cs.borderTopWidth) / k || 0, bottom: parseFloat(cs.borderBottomWidth) / k || 0 }; for (const m of (cs.boxShadow || "").matchAll(/(-?[\d.]+)px (-?[\d.]+)px (-?[\d.]+)px (-?[\d.]+)px inset/g)) { const y = parseFloat(m[2]) / k, spread = parseFloat(m[4]) / k; if (spread > 0 && parseFloat(m[1]) === 0 && y === 0) out.ring = Math.max(out.ring, spread); else if (y > 0) out.top = Math.max(out.top, y); else if (y < 0) out.bottom = Math.max(out.bottom, -y); } if (out.ring) { out.top = Math.max(out.top, out.ring); out.bottom = Math.max(out.bottom, out.ring); } return out; };
  const root = document.querySelector(rootSelector);
  const labels = [...root.querySelectorAll(":scope > .label, :scope > .empty-label")];
  return labels.map((label, slot) => {
    if (!label.classList.contains("label")) return null;
    const cell = label.getBoundingClientRect();
    const k = cell.width / labelWidthMm; // css px per mm of this renderer
    const rel = (r) => ({ x: (r.left - cell.left) / k, y: (r.top - cell.top) / k, w: r.width / k, h: r.height / k });
    const texts = [];
    for (const sel of TEXT) {
      for (const el of label.querySelectorAll(sel)) {
        const cs = getComputedStyle(el);
        const fontPx = parseFloat(cs.fontSize) / k * (96 / 25.4); // normalised to px at 96 dpi, 1 mm = 3.7795 px
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
          const str = node.textContent;
          if (!str || !str.trim()) continue;
          const lines = []; let cur = null;
          for (let i = 0; i < str.length; i += 1) {
            if (str[i] === "\n") { cur = null; continue; }
            const range = document.createRange(); range.setStart(node, i); range.setEnd(node, i + 1);
            const rect = range.getClientRects()[0]; if (!rect || rect.width === 0 && str[i] === " ") { if (cur) cur.text += str[i]; continue; }
            if (!cur || Math.abs(rect.top - cur.top) > 1) { cur = { text: "", left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }; lines.push(cur); }
            cur.text += str[i]; cur.right = Math.max(cur.right, rect.right); cur.left = Math.min(cur.left, rect.left);
          }
          const elementRect = rel(el.getBoundingClientRect());
          for (const l of lines) texts.push({ sel, elementRect, text: l.text.trim(), left: (l.left - cell.left) / k, right: (l.right - cell.left) / k, top: (l.top - cell.top) / k, bottom: (l.bottom - cell.top) / k, fontPx, bold: Number(cs.fontWeight) >= 600 });
        }
      }
    }
    const shapes = [];
    for (const sel of SHAPES) for (const el of label.querySelectorAll(sel)) {
      const cs = getComputedStyle(el); const r0 = rel(el.getBoundingClientRect()); const st = strokeOf(sel === ".vpl-box" ? getComputedStyle(el, "::after") : cs, k); const bt = st.top, bb = st.bottom;
      if (sel === ".footer-rule") shapes.push({ sel, x: r0.x, y: r0.y, w: r0.w, h: bt, border: bt, display: true });
      else if (sel === ".product-row-frame") { shapes.push({ sel: ".product-row-top", x: r0.x, y: r0.y, w: r0.w, h: bt, border: bt, display: true }); shapes.push({ sel: ".product-row-bottom", x: r0.x, y: r0.y + r0.h - bb, w: r0.w, h: bb, border: bb, display: true }); }
      else if (sel === ".barcode-canvas") {
        // visible bar extent from canvas pixels (the canvas box includes quiet zones)
        const ctx2 = el.getContext("2d"); const { width: cw, height: ch } = el; const px = ctx2.getImageData(0, 0, cw, ch).data;
        let x0 = cw, x1 = -1, y0 = ch, y1 = -1;
        for (let y = 0; y < ch; y += 1) for (let x = 0; x < cw; x += 1) { if (px[(y * cw + x) * 4 + 3] > 40 && px[(y * cw + x) * 4] < 110) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
        const bar = x1 < 0 ? null : { x0: r0.x + x0 / cw * r0.w, x1: r0.x + (x1 + 1) / cw * r0.w, y0: r0.y + y0 / ch * r0.h, y1: r0.y + (y1 + 1) / ch * r0.h };
        shapes.push({ sel, ...r0, border: bt, display: true, bar });
      }
      else shapes.push({ sel, ...r0, border: bt, display: cs.visibility !== "hidden" });
    }
    {
      // the label's own calibrated outline is the ::before box (stroke = inset shadow, box-sizing border-box)
      const pcs = getComputedStyle(label, "::before"); const st = strokeOf(pcs, k);
      shapes.push({ sel: ".label-outline", x: parseFloat(pcs.left) / k, y: parseFloat(pcs.top) / k, w: parseFloat(pcs.width) / k, h: parseFloat(pcs.height) / k, border: st.ring || st.top, display: true });
    }
    const content = label.querySelector(".label-content");
    const ccs = content ? getComputedStyle(content).transform : "none";
    return { slot, texts, shapes, contentTransform: ccs, pxPerMm: k };
  });
};

// ---------- PDF extraction ----------
const helv = {}; // Un-kerned advance sum: PDF Tj output is never kerned (pdf-lib widthOfTextAtSize applies AFM kerning pairs, which would under-measure).
const widthOf = (str, size, bold) => Array.from(str).reduce((sum, ch) => sum + helv[bold ? "b" : "r"].widthOfTextAtSize(ch, size), 0) * PT;
async function pdfCells(bytes, preset) {
  const tmp = await PDFDocument.create(); helv.r = await tmp.embedFont(StandardFonts.Helvetica); helv.b = await tmp.embedFont(StandardFonts.HelveticaBold);
  const pages = await pdfPages(bytes);
  return pages.map((page) => Array.from({ length: 18 }, (_, slot) => {
    const cx0 = preset.cols[slot % 3], cy0 = preset.rowsStart[Math.floor(slot / 3)];
    const toMm = (p) => ({ x0: p.x0 * PT - cx0, x1: p.x1 * PT - cx0, y0: page.heightMm - p.y1 * PT - cy0, y1: page.heightMm - p.y0 * PT - cy0, paint: p.paint, lw: p.lw * PT, color: p.color });
    const paths = page.paths.map(toMm).filter((p) => p.x0 >= -0.8 && p.x1 <= preset.w + 0.8 && p.y0 >= -0.8 && p.y1 <= preset.h + 0.8);
    const texts = page.texts.map((t) => ({ str: t.str, x: t.x * PT - cx0, base: page.heightMm - t.y * PT - cy0, sizePt: t.size, bold: t.bold })).filter((t) => t.x >= -0.5 && t.x <= preset.w + 0.5 && t.base >= -0.5 && t.base <= preset.h + 0.5)
      .map((t) => ({ ...t, width: widthOf(t.str, t.sizePt, t.bold) }));
    return { slot, paths, texts };
  }));
}

const out = { tolerances: TOL, presets: {} };
const overlayResults = {};
// Screenshot of one label with its EXACT fractional origin: Playwright element screenshots round the clip out to whole CSS px (up to +0.26 mm shift), so the
// label rect is read in CSS px and the crop offset inside the integer-aligned capture is returned in device px.
async function shotLabel(target, selector, slot) {
  const loc = target.locator(selector).nth(slot); await loc.scrollIntoViewIfNeeded();
  const r = await loc.evaluate((el) => { const b = el.getBoundingClientRect(); return { x: b.left + scrollX, y: b.top + scrollY, w: b.width, h: b.height }; });
  const cx = Math.floor(r.x), cy = Math.floor(r.y), cw = Math.ceil(r.x + r.w) - cx, ch = Math.ceil(r.y + r.h) - cy;
  const buffer = await target.screenshot({ fullPage: true, clip: { x: cx, y: cy, width: cw, height: ch } });
  return { buffer, offX: Math.round((r.x - cx) * DSF), offY: Math.round((r.y - cy) * DSF) };
}
globalThis.DOMMatrix ??= DOMMatrix; globalThis.ImageData ??= ImageData; globalThis.Path2D ??= Path2D;
const pdfFactory = { create: (w, h) => { const c = createCanvas(w, h); return { canvas: c, context: c.getContext("2d") }; }, reset: (t, w, h) => { t.canvas.width = w; t.canvas.height = h; }, destroy: (t) => { t.canvas.width = 0; t.canvas.height = 0; } };
const inkMask = (canvas) => { const { width, height } = canvas; const px = canvas.getContext("2d").getImageData(0, 0, width, height).data; const mask = new Uint8Array(width * height); for (let i = 0; i < mask.length; i += 1) mask[i] = (px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2]) / 3 < 140 && px[i * 4 + 3] > 40 ? 1 : 0; return { width, height, mask }; };
const dilate = ({ width, height, mask }, r) => { const tmp = new Uint8Array(mask.length), outm = new Uint8Array(mask.length); for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { let v = 0; for (let k = -r; k <= r && !v; k += 1) { const xx = x + k; if (xx >= 0 && xx < width && mask[y * width + xx]) v = 1; } tmp[y * width + x] = v; } for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { let v = 0; for (let k = -r; k <= r && !v; k += 1) { const yy = y + k; if (yy >= 0 && yy < height && tmp[yy * width + x]) v = 1; } outm[y * width + x] = v; } return { width, height, mask: outm }; };
// unmatched ink of A against (dilated) B after shifting A by (dx, dy) px
const unmatched = (A, Bd, dx, dy) => { let ink = 0, miss = 0; for (let y = 0; y < A.height; y += 1) for (let x = 0; x < A.width; x += 1) { if (!A.mask[y * A.width + x]) continue; ink += 1; const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= Bd.width || yy >= Bd.height || !Bd.mask[yy * Bd.width + xx]) miss += 1; } return { ink, miss }; };
async function overlayCompare(bytes, preset, id, shots) {
  const pxPerMm = DSF * 96 / 25.4;
  const doc = await getDocument({ data: Uint8Array.from(bytes), disableWorker: true, useSystemFonts: true }).promise;
  const pdfPage = await doc.getPage(1); const viewport = pdfPage.getViewport({ scale: DSF * 96 / 72 });
  const raster = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height)); const rctx = raster.getContext("2d"); rctx.fillStyle = "#fff"; rctx.fillRect(0, 0, raster.width, raster.height);
  await pdfPage.render({ canvasContext: rctx, viewport, canvasFactory: pdfFactory }).promise;
  await writeFile(join(evidence, `pdf-page1-${id}.png`), raster.toBuffer("image/png"));
  const R = Math.max(1, Math.round(0.13 * pxPerMm)), search = Math.round(0.6 * pxPerMm); // dilation ~0.13 mm; shift search +/-0.6 mm
  const result = {};
  for (const slot of OVERLAY_SLOTS) {
    const cx = preset.cols[slot % 3], cy = preset.rowsStart[Math.floor(slot / 3)];
    for (const kind of ["preview", "print"]) {
      const shot = shots[kind][slot]; const img = await loadImage(shot.buffer); const w = Math.round(preset.w * pxPerMm), h = Math.round(preset.h * pxPerMm);
      const domCanvas = createCanvas(w, h); const dctx = domCanvas.getContext("2d"); dctx.fillStyle = "#fff"; dctx.fillRect(0, 0, w, h); dctx.drawImage(img, shot.offX, shot.offY, w, h, 0, 0, w, h);
      const pdfCrop = createCanvas(w, h); const pctx = pdfCrop.getContext("2d"); pctx.fillStyle = "#fff"; pctx.fillRect(0, 0, w, h); pctx.drawImage(raster, Math.round(cx * pxPerMm), Math.round(cy * pxPerMm), w, h, 0, 0, w, h);
      const A = inkMask(domCanvas), B = inkMask(pdfCrop); const Bd = dilate(B, R), Ad = dilate(A, R);
      const base = unmatched(A, Bd, 0, 0), back = unmatched(B, Ad, 0, 0);
      // displacement: the whole-label shift (dx, dy) of the DOM ink that minimises unmatched ink against the PDF (coarse then fine)
      let best = { dx: 0, dy: 0, miss: base.miss };
      for (let dy = -search; dy <= search; dy += 1) for (let dx = -search; dx <= search; dx += 1) { const m = unmatched(A, Bd, dx, dy).miss; if (m < best.miss || (m === best.miss && Math.hypot(dx, dy) < Math.hypot(best.dx, best.dy))) best = { dx, dy, miss: m }; }
      const key = `${kind}-slot${slot}`;
      const inkBox = (M) => { let x0 = M.width, y0 = M.height, x1 = -1, y1 = -1; for (let y = 0; y < M.height; y += 1) for (let x = 0; x < M.width; x += 1) if (M.mask[y * M.width + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } return { x0: r3(x0 / pxPerMm), y0: r3(y0 / pxPerMm), x1: r3((x1 + 1) / pxPerMm), y1: r3((y1 + 1) / pxPerMm) }; };
      const boxes = { dom: inkBox(A), pdf: inkBox(B), cropPx: [w, h], cropOriginPx: [Math.round(cx * pxPerMm), Math.round(cy * pxPerMm)] };
      result[key] = { bestShiftMm: r3(Math.hypot(best.dx, best.dy) / pxPerMm), shiftXmm: r3(best.dx / pxPerMm), shiftYmm: r3(best.dy / pxPerMm), unmatchedDomInk: r3(base.miss / base.ink), unmatchedPdfInk: r3(back.miss / back.ink), domInkPx: base.ink, pdfInkPx: back.ink, inkBox: boxes };
      // overlay image: red = Preview/Print only, blue = PDF only, black = both
      const over = createCanvas(w, h); const octx = over.getContext("2d"); const od = octx.createImageData(w, h);
      for (let i = 0; i < w * h; i += 1) { const a = A.mask[i], b = B.mask[i]; const j = i * 4; const col = a && b ? [20, 20, 20] : a ? [220, 30, 30] : b ? [30, 60, 230] : [255, 255, 255]; od.data[j] = col[0]; od.data[j + 1] = col[1]; od.data[j + 2] = col[2]; od.data[j + 3] = 255; }
      octx.putImageData(od, 0, 0); await writeFile(join(evidence, `overlay-${id}-${key}.png`), over.toBuffer("image/png"));
    }
  }
  return result;
}
let browser;
try {
  await mkdir(evidence, { recursive: true });
  for (let n = 0; n < 120; n += 1) { try { if ((await fetch(baseUrl)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 250)); if (n === 119) throw new Error("SERVER_TIMEOUT"); }
  browser = await chromium.launch({ headless: true, executablePath: chromePath, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1600, height: 1300 }, acceptDownloads: true, deviceScaleFactor: DSF });
  await seedSenderProfile(context);
  const page = await context.newPage();
  const errors = []; page.on("pageerror", (e) => { errors.push(e.message); if (process.env.LP_PARITY_CONSOLE) console.error("PAGEERROR", e.message.slice(0, 300)); }); page.on("console", (m) => { if (process.env.LP_PARITY_CONSOLE && (m.type() === "error" || process.env.LP_PARITY_CONSOLE === "all")) console.error("CONSOLE", m.text().slice(0, 300)); }); page.on("response", (r) => { if (r.status() >= 400 && process.env.LP_PARITY_CONSOLE) console.error("HTTP", r.status(), r.url()); });
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.locator("#workbook").setInputFiles({ name: "synthetic.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.locator("#applyMapping").waitFor({ timeout: 30000 });
  for (const [key, header] of [["orderId", "Order ID"], ["name", "Name"], ["phone", "Cell #"], ["address", "Address"], ["tracking", "Tracking Number"], ["cod", "COD"], ["product", "Product"], ["city", "City"], ["province", "Province"], ["landmark", "Nearby Landmark"], ["orderDate", "Order Date"], ["senderName", "Sender"], ["senderAddress", "S.Address"]]) {
    const el = page.locator(`[data-map="${key}"]`); if (await el.count()) await el.selectOption({ label: header });
  }
  await page.locator("#applyMapping").click();
  await page.getByText("Review every parcel.").waitFor({ timeout: 30000 });
  if ((await page.locator("#selectAll").innerText()).startsWith("Select")) await page.locator("#selectAll").click();
  for (const id of (process.env.LP_PARITY_PRESETS ?? "A4,CUSTOM").split(",")) {
    const preset = PRESETS[id];
    await page.locator('[data-view="print"]').first().click();
    await page.locator("#paperPreset").selectOption(id);
    // Preview (zoom 1 is the default)
    await page.locator('[data-view="preview"]').first().click();
    await page.waitForFunction(() => document.querySelectorAll(".sheet canvas[data-barcode]").length > 0 && [...document.querySelectorAll(".sheet canvas[data-barcode]")].every((c) => c.dataset.verified === "true"), null, { timeout: 60000 });
    const preview = await page.evaluate(domExtract, { rootSelector: ".sheet", labelWidthMm: preset.w });
    await page.screenshot({ path: join(evidence, `preview-${id}.png`), fullPage: false });
    const shots = { preview: {}, print: {} };
    if (OVERLAY) for (const slot of OVERLAY_SLOTS) shots.preview[slot] = await shotLabel(page, ".sheet > .label, .sheet > .empty-label", slot);
    if (process.env.LP_PARITY_EVAL) console.log("EVAL", id, JSON.stringify(await page.evaluate(`(${process.env.LP_PARITY_EVAL})()`)));
    // Image Print popup
    await page.locator('[data-view="print"]').first().click();
    const popupEvent = page.waitForEvent("popup");
    await page.locator("#printNow").click();
    const popup = await popupEvent; await popup.waitForLoadState("load");
    await popup.waitForFunction(() => [...document.styleSheets].some((sheet) => sheet.href?.endsWith("/label.css")) && document.querySelector(".print-sheet .label .to-heading") && getComputedStyle(document.querySelector(".print-sheet .label")).position === "relative").catch(async (e) => { console.error("POPUP DIAG", JSON.stringify(await popup.evaluate(() => ({ url: location.href, sheets: [...document.styleSheets].map((x) => x.href), label: !!document.querySelector(".print-sheet .label"), pos: document.querySelector(".print-sheet .label") && getComputedStyle(document.querySelector(".print-sheet .label")).position, head: document.head.innerHTML.slice(0, 400) })))); throw e; });
    await popup.evaluate(() => document.fonts.ready);
    await popup.waitForTimeout(1500);
    const print = await popup.evaluate(domExtract, { rootSelector: ".print-sheet", labelWidthMm: preset.w });
    if (OVERLAY) for (const slot of OVERLAY_SLOTS) shots.print[slot] = await shotLabel(popup, ".print-sheet > .label, .print-sheet > .empty-label", slot);
    const trackingOf = (cells) => cells.map((c) => c?.texts.find((t) => t.sel === ".tracking-value")?.text ?? null).join("|");
    if (trackingOf(preview) !== trackingOf(print)) throw new Error("PARITY_DATA_INVALID: preview and print show different labels per slot (a blocked synthetic row shifted the sheet)");
    await popup.screenshot({ path: join(evidence, `print-${id}.png`), fullPage: true });
    await popup.close();
    // PDF
    const download = page.waitForEvent("download", { timeout: 120000 });
    await page.locator("#savePdf").click();
    const bytes = await readFile(await (await download).path());
    await writeFile(join(evidence, `labels-${id}.pdf`), bytes);
    if (process.env.LP_PARITY_EVAL_AFTER_PDF) console.log("EVAL_AFTER_PDF", id, JSON.stringify(await page.evaluate(`(${process.env.LP_PARITY_EVAL_AFTER_PDF})()`)));
    const pdf = (await pdfCells(bytes, preset))[0];
    if (OVERLAY) overlayResults[id] = await overlayCompare(bytes, preset, id, shots);
    out.presets[id] = { preview, print, pdf: pdf.map((c) => ({ slot: c.slot, texts: c.texts, paths: c.paths.map((p) => ({ x0: r3(p.x0), x1: r3(p.x1), y0: r3(p.y0), y1: r3(p.y1), paint: p.paint, lw: r3(p.lw) })) })) };
  }
  if (errors.length) console.error("pageerrors", errors.slice(0, 3));
} finally { await browser?.close(); server.kill(); }

// ---------- comparison ----------
const MM_PER_PX = 25.4 / 96, ASC = 0.905, DESC = 0.212;
const domBase = (t) => t.top + Math.round(ASC * t.fontPx) * MM_PER_PX; // chrome content-area top + (pixel-rounded) ascent
const norm = (s) => s.replace(/\s+/g, " ").trim();
function compareTexts(a, b, label) { // a, b: arrays of {text,left,right,base,ptSize}
  const res = [];
  const pool = [...b];
  for (const t of a) {
    const i = pool.findIndex((x) => norm(x.text) === norm(t.text));
    if (i < 0) { res.push({ text: t.text, missing: label }); continue; }
    const m = pool.splice(i, 1)[0];
    res.push({ text: t.text, sel: t.sel, dLeft: r3(t.left - m.left), dRight: r3(t.right - m.right), dBase: r3(t.base - m.base), sizeRatio: r3(t.pt / m.pt), widthRatio: r3((t.right - t.left) / (m.right - m.left)) });
  }
  return res;
}
const domTexts = (cell) => cell.texts.map((t) => ({ sel: t.sel, text: t.text, left: t.left, right: t.right, base: domBase(t), pt: t.fontPx * 0.75 }));
const pdfTexts = (cell) => cell.texts.map((t) => ({ sel: "pdf", text: t.str, left: t.x, right: t.x + t.width, base: t.base, pt: t.sizePt }));
const summary = {}; const failures = [];
for (const [id, d] of Object.entries(out.presets)) {
  const slots = d.preview.map((c, i) => (c ? i : -1)).filter((i) => i >= 0);
  const rowsOut = { previewVsPrint: [], previewVsPdf: [], printVsPdf: [] };
  const worst = { previewVsPrint: { pos: 0, size: 0, width: 0 }, previewVsPdf: { pos: 0, size: 0, width: 0 }, printVsPdf: { pos: 0, size: 0, width: 0 } };
  for (const slot of slots) {
    const pv = domTexts(d.preview[slot]), pr = d.print[slot] ? domTexts(d.print[slot]) : [], pd = pdfTexts(d.pdf[slot]);
    for (const [name, A, B] of [["previewVsPrint", pv, pr], ["previewVsPdf", pv, pd], ["printVsPdf", pr, pd]]) {
      for (const r of compareTexts(A, B, name)) {
        rowsOut[name].push({ slot, ...r });
        if (r.missing) { failures.push(`${id} slot ${slot} ${name}: text "${r.text}" not found`); continue; }
        const pos = Math.max(Math.abs(r.dLeft + r.dRight) / 2, Math.abs(r.dBase)); // centre drift of the text run, and baseline drift
        const size = Math.abs(r.sizeRatio - 1); const width = Math.abs(r.widthRatio - 1);
        if (width > (worst[name].width ?? 0)) worst[name].worstText = { slot, text: r.text, sel: r.sel, widthRatio: r.widthRatio }; worst[name].pos = Math.max(worst[name].pos, pos); worst[name].size = Math.max(worst[name].size, size); worst[name].width = Math.max(worst[name].width ?? 0, width);
      }
    }
  }
  summary[id] = { worst: Object.fromEntries(Object.entries(worst).map(([k, v]) => [k, { posMm: r3(v.pos), sizeRatio: r3(v.size), widthRatio: r3(v.width), ...(v.worstText ? { worstWidthText: v.worstText } : {}) }])), samples: Object.fromEntries(Object.entries(rowsOut).map(([k, v]) => [k, v.filter((r) => r.slot === 0 || r.slot === 4 || r.slot === 17)])) };
  for (const [name, w] of Object.entries(worst)) {
    if (w.pos > TOL.pos) failures.push(`${id} ${name}: text position differs by ${r3(w.pos)} mm (> ${TOL.pos})`);
    if (w.size > TOL.size) failures.push(`${id} ${name}: text size differs by ${r3(w.size * 100)}% (> ${TOL.size * 100}%)`);
    if (w.width > TOL.width) failures.push(`${id} ${name}: text run width differs by ${r3(w.width * 100)}% (> ${TOL.width * 100}%)`);
  }
  // shape parity (DOM border-box vs PDF outer stroke extent): preview vs print only plus transform report
  const shapeWorst = { previewVsPrint: 0 };
  for (const slot of slots) {
    const a = d.preview[slot].shapes, b = d.print[slot]?.shapes ?? [];
    a.forEach((s, i) => { const t = b[i]; if (!t || t.sel !== s.sel) return; shapeWorst.previewVsPrint = Math.max(shapeWorst.previewVsPrint, Math.abs(s.x - t.x), Math.abs(s.y - t.y), Math.abs(s.w - t.w), Math.abs(s.h - t.h)); });
  }
  // Preview/Print DOM shape vs PDF path (outer extent: stroked paths grow by half their line width, as the DOM border-box includes its border)
  const iou = (p, q) => { const ix = Math.max(0, Math.min(p.x1, q.x1) - Math.max(p.x0, q.x0)), iy = Math.max(0, Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0)); const inter = ix * iy; const u = (p.x1 - p.x0) * (p.y1 - p.y0) + (q.x1 - q.x0) * (q.y1 - q.y0) - inter; return u > 0 ? inter / u : 0; };
  const shapeRows = []; let shapePdfWorst = 0; const barcodeRows = []; const barcodeWorst = { previewVsPrint: 0, previewVsPdf: 0 };
  for (const slot of slots) {
    const paths = d.pdf[slot].paths.map((p) => { const h = p.paint === "fill" ? 0 : p.lw / 2; return { x0: p.x0 - h, x1: p.x1 + h, y0: p.y0 - h, y1: p.y1 + h, paint: p.paint, lw: p.lw }; });
    for (const sh of d.preview[slot].shapes) {
      if (sh.sel === ".barcode-canvas") {
        const bars = d.pdf[slot].paths.filter((p) => p.paint === "fill" && p.y1 - p.y0 > 5 && p.x1 - p.x0 < 1.5 && p.x0 >= sh.x - 0.3 && p.x1 <= sh.x + sh.w + 0.3 && p.y0 >= sh.y - 0.3 && p.y1 <= sh.y + sh.h + 0.3);
        const pv = sh.bar, pr = d.print[slot]?.shapes.find((x) => x.sel === ".barcode-canvas")?.bar;
        if (!bars.length || !pv || !pr) { failures.push(`${id} slot ${slot} barcode: missing bars (pdf ${bars.length}, preview ${!!pv}, print ${!!pr})`); continue; }
        const pd = { x0: Math.min(...bars.map((p) => p.x0)), x1: Math.max(...bars.map((p) => p.x1)), y0: Math.min(...bars.map((p) => p.y0)), y1: Math.max(...bars.map((p) => p.y1)) };
        const diff = (p, q) => Math.max(Math.abs(p.x0 - q.x0), Math.abs(p.x1 - q.x1), Math.abs(p.y0 - q.y0), Math.abs(p.y1 - q.y1));
        const row = { slot, previewVsPrintMm: r3(diff(pv, pr)), previewVsPdfMm: r3(diff(pv, pd)), preview: { w: r3(pv.x1 - pv.x0), h: r3(pv.y1 - pv.y0) }, pdf: { w: r3(pd.x1 - pd.x0), h: r3(pd.y1 - pd.y0) }, bars: bars.length };
        barcodeRows.push(row);
        barcodeWorst.previewVsPrint = Math.max(barcodeWorst.previewVsPrint, row.previewVsPrintMm); barcodeWorst.previewVsPdf = Math.max(barcodeWorst.previewVsPdf, row.previewVsPdfMm);
        continue;
      }
      const box = { x0: sh.x, x1: sh.x + sh.w, y0: sh.y, y1: sh.y + sh.h };
      let best = null, bi = 0; for (const p of paths) { const v = iou(box, p); if (v > bi) { bi = v; best = p; } }
      const row = { slot, sel: sh.sel, domBorderMm: r3(sh.border), pdfStrokeMm: best && best.paint === "stroke" ? r3(best.lw) : null, iou: r3(bi), dx0: best ? r3(box.x0 - best.x0) : null, dx1: best ? r3(box.x1 - best.x1) : null, dy0: best ? r3(box.y0 - best.y0) : null, dy1: best ? r3(box.y1 - best.y1) : null };
      shapeRows.push(row);
      if (row.pdfStrokeMm !== null && sh.border > 0 && Math.abs(row.pdfStrokeMm - row.domBorderMm) > TOL.stroke) failures.push(`${id} slot ${slot} ${sh.sel}: stroke thickness DOM ${row.domBorderMm} mm vs PDF ${row.pdfStrokeMm} mm (> ${TOL.stroke})`);
      if (!best || bi < 0.6) { failures.push(`${id} slot ${slot} shape ${sh.sel}: no matching PDF shape (best IoU ${r3(bi)})`); continue; }
      shapePdfWorst = Math.max(shapePdfWorst, Math.abs(row.dx0), Math.abs(row.dx1), Math.abs(row.dy0), Math.abs(row.dy1));
    }
  }
  summary[id].shapeWorstPreviewVsPdfMm = r3(shapePdfWorst);
  summary[id].barcodeWorstMm = { previewVsPrint: r3(barcodeWorst.previewVsPrint), previewVsPdf: r3(barcodeWorst.previewVsPdf) };
  summary[id].barcodeSamples = barcodeRows.filter((r) => r.slot === 0 || r.slot === 2 || r.slot === 17);
  if (barcodeWorst.previewVsPrint > TOL.edge) failures.push(`${id} barcode Preview vs Print differs by ${r3(barcodeWorst.previewVsPrint)} mm`);
  if (barcodeWorst.previewVsPdf > TOL.edge) failures.push(`${id} barcode Preview vs PDF differs by ${r3(barcodeWorst.previewVsPdf)} mm (> ${TOL.edge})`);
  summary[id].shapeSamples = shapeRows.filter((r) => r.slot === 0 || r.slot === 2);
  if (shapePdfWorst > TOL.edge) failures.push(`${id} previewVsPdf: shape edge differs by ${r3(shapePdfWorst)} mm (> ${TOL.edge})`);
  summary[id].shapeWorstPreviewVsPrintMm = r3(shapeWorst.previewVsPrint);
  if (shapeWorst.previewVsPrint > TOL.edge) failures.push(`${id} previewVsPrint: shape box differs by ${r3(shapeWorst.previewVsPrint)} mm`);
  summary[id].contentTransforms = { preview: d.preview.map((c) => c?.contentTransform), print: d.print.map((c) => c?.contentTransform) };
}

// ---------- LP-088 uniformity: every slot, relative to its OWN origin, must equal slot 0 (identical content in all slots) ----------
const UNI_TOL = { dom: Number(process.env.LP_UNI_DOM_MM ?? "0.02"), pdf: Number(process.env.LP_UNI_PDF_MM ?? "0.01"), font: 0.01 };
const uniformity = {};
if (UNIFORM) for (const [id, d] of Object.entries(out.presets)) {
  const preset = PRESETS[id]; const W = preset.w, H = preset.h;
  const arabic = (t) => /[\u0600-\u06FF]/.test(t);
  const domItems = (cell) => ({
    texts: cell.texts.filter((t) => t.text).map((t) => ({ key: t.sel + "|" + t.text, x0: t.left, x1: t.right, y0: t.top, y1: t.bottom, font: t.fontPx, er: t.elementRect })),
    shapes: cell.shapes.filter((s2) => s2.sel !== ".label-outline" && s2.display).map((s2) => ({ key: s2.sel, x0: s2.x, x1: s2.x + s2.w, y0: s2.y, y1: s2.y + s2.h, bar: s2.bar })),
  });
  const pdfItems = (cell) => {
    const outline = cell.paths.filter((p) => p.paint === "stroke").sort((p, q) => (q.x1 - q.x0) * (q.y1 - q.y0) - (p.x1 - p.x0) * (p.y1 - p.y0))[0];
    return {
      texts: cell.texts.map((t) => { const em = t.sizePt * PT; return { key: t.str, x0: t.x, x1: t.x + t.width, y0: t.base - 0.9 * em, y1: t.base + 0.21 * em, font: t.sizePt }; }),
      shapes: (() => {
        // Barcode bars are data dependent (tracking digits differ per slot): compare their ENVELOPE, one shape, like the DOM canvas.
        const rest = cell.paths.filter((p) => p !== outline);
        const isBar = (p) => p.paint === "fill" && !p.lw && p.y1 - p.y0 >= 6 && p.x1 - p.x0 < 3;
        const bars = rest.filter(isBar);
        const others = rest.filter((p) => !isBar(p));
        const env = bars.length ? [{ x0: Math.min(...bars.map((p) => p.x0)), x1: Math.max(...bars.map((p) => p.x1)), y0: Math.min(...bars.map((p) => p.y0)), y1: Math.max(...bars.map((p) => p.y1)), lw: 0 }] : [];
        return [...others, ...env].map((p, i) => ({ key: "path" + i, x0: p.x0, x1: p.x1, y0: p.y0, y1: p.y1, lw: p.lw }));
      })(),
    };
  };
  const margins = (it) => { const all = [...it.texts, ...it.shapes]; const x0 = Math.min(...all.map((q) => q.x0)), x1 = Math.max(...all.map((q) => q.x1)), y0 = Math.min(...all.map((q) => q.y0)), y1 = Math.max(...all.map((q) => q.y1)); return { left: r3(x0), right: r3(W - x1), top: r3(y0), bottom: r3(H - y1), contentW: r3(x1 - x0), contentH: r3(y1 - y0) }; };
  const result = { margins: {}, worst: {} };
  for (const [kind, cells, tol] of [["preview", d.preview, UNI_TOL.dom], ["print", d.print, UNI_TOL.dom], ["pdf", d.pdf, UNI_TOL.pdf]]) {
    const items = cells.map((c) => (c ? (kind === "pdf" ? pdfItems(c) : domItems(c)) : null));
    const ref = items[0]; let worst = 0, worstWhat = "";
    result.margins[kind] = items.map((it, slot) => (it ? { slot, ...margins(it) } : null));
    items.forEach((it, slot) => {
      if (!it || slot === 0) return;
      for (const group of ["texts", "shapes"]) {
        if (it[group].length !== ref[group].length) { failures.push(`${id} uniformity ${kind} slot ${slot}: ${group} count ${it[group].length} vs slot 0 ${ref[group].length}`); continue; }
        it[group].forEach((q, i) => {
          const r0 = ref[group][i];
          if (kind !== "pdf" && group === "texts" && r0.key.split("|")[0] !== q.key.split("|")[0]) { failures.push(`${id} uniformity ${kind} slot ${slot}: element order differs (${q.key} vs ${r0.key})`); return; }
          const dev = Math.max(Math.abs(q.x0 - r0.x0), Math.abs(q.x1 - r0.x1), Math.abs(q.y0 - r0.y0), Math.abs(q.y1 - r0.y1), q.er && r0.er ? Math.max(Math.abs(q.er.x - r0.er.x), Math.abs(q.er.y - r0.er.y), Math.abs(q.er.w - r0.er.w), Math.abs(q.er.h - r0.er.h)) : 0, q.bar && r0.bar ? Math.max(Math.abs(q.bar.x0 - r0.bar.x0), Math.abs(q.bar.x1 - r0.bar.x1), Math.abs(q.bar.y0 - r0.bar.y0), Math.abs(q.bar.y1 - r0.bar.y1)) : 0);
          // glyph runs differ in width only when their digits differ (tracking); compare their LEFT/baseline-derived box edges that are content independent
          const isTrackingRun = /tracking-value|^[A-Z]{3}0260/.test(q.key);
          const edge = isTrackingRun && group === "texts" ? Math.max(Math.abs((q.x0 + q.x1) / 2 - (r0.x0 + r0.x1) / 2), Math.abs(q.y0 - r0.y0), Math.abs(q.y1 - r0.y1)) : dev;
          const fontDev = q.font !== undefined && r0.font !== undefined ? Math.abs(q.font - r0.font) : 0;
          if (edge > worst) { worst = edge; worstWhat = `slot ${slot} ${group}[${i}] ${q.key}`; }
          if (fontDev > UNI_TOL.font) failures.push(`${id} uniformity ${kind} slot ${slot}: font size differs by ${r3(fontDev)} (${q.key})`);
        });
      }
    });
    result.worst[kind] = { mm: r3(worst), where: worstWhat };
    if (worst > tol) failures.push(`${id} uniformity ${kind}: slot geometry differs from slot 0 by ${r3(worst)} mm (> ${tol}) at ${worstWhat}`);
  }
  uniformity[id] = result;
}
out.uniformity = uniformity;
out.summary = summary; out.failures = failures; out.overlay = overlayResults; out.dsf = DSF;
for (const [id, res] of Object.entries(overlayResults)) for (const [key, r] of Object.entries(res)) {
  if (r.bestShiftMm > OVERLAY_TOL.shiftMm) failures.push(`${id} overlay ${key}: best-alignment shift ${r.bestShiftMm} mm (> ${OVERLAY_TOL.shiftMm})`);
  if (r.unmatchedDomInk > OVERLAY_TOL.unmatched || r.unmatchedPdfInk > OVERLAY_TOL.unmatched) failures.push(`${id} overlay ${key}: unmatched ink ${r.unmatchedDomInk}/${r.unmatchedPdfInk} (> ${OVERLAY_TOL.unmatched})`);
}
await writeFile(join(evidence, "parity.json"), JSON.stringify(out, null, 1));
const brief = Object.fromEntries(Object.entries(summary).map(([k, v]) => [k, { worst: v.worst, shapeWorstPreviewVsPrintMm: v.shapeWorstPreviewVsPrintMm, shapeWorstPreviewVsPdfMm: v.shapeWorstPreviewVsPdfMm, barcodeWorstMm: v.barcodeWorstMm }]));
const uniBrief = Object.fromEntries(Object.entries(uniformity).map(([k, v]) => [k, { worst: v.worst }]));
console.log(JSON.stringify({ brief, uniformity: uniBrief, overlay: overlayResults, failureCount: failures.length, firstFailures: failures.slice(0, 25), evidence }, null, 1));
if (failures.length && !reportOnly) process.exitCode = 1;
