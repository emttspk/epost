// LP-089: preset-switch regression. CUSTOM -> A4 -> CUSTOM -> A4 (and the HP safe-area toggle) in ONE page session, with a real PDF download, an Image Print popup and the
// Sheet Preview at every step. Every output is measured in millimetres against its own label origin; the content must fill the label (no inner gaps on A4), repeated
// downloads must be identical, the MediaBox must match the preset, and CUSTOM must keep its accepted 5.0 mm safe frame. Synthetic data only; never prints.
// Usage: node tests/label-preset-switch-audit.mjs   (exit 0 = pass; LP_TEST_EVIDENCE_DIR overrides the evidence folder)
import { evidenceFor } from "./lib/workspace.mjs";
import { seedSenderProfile } from "./lib/sender.mjs";
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { PT, pdfPages, r3 } from "./lib/pdf-content.mjs";

const project = resolve(fileURLToPath(new URL("..", import.meta.url)));
const evidence = resolve(process.env.LP_TEST_EVIDENCE_DIR ?? evidenceFor("label-preset-switch"));
const port = process.env.LP_SWITCH_PORT ?? "4214", baseUrl = `http://127.0.0.1:${port}`;
const chromePath = process.env.CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const DATASET = process.env.LP_SWITCH_DATASET ?? "latin"; // latin | urdu
const PRESETS = {
  A4: { w: 65, h: 44, page: [210, 297], cols: [6.5, 72.5, 138.5], rows: [14, 59, 104, 149, 194, 239], maxMargin: { left: 1.5, right: 1.5, top: 1.0, bottom: 1.3 } },
  CUSTOM: { w: 63, h: 42, page: [190.5, 254], cols: [0.25, 63.75, 127.25], rows: [0.1675, 42.5005, 84.8335, 127.1665, 169.4995, 211.8325], minMargin: { left: 4.8, right: 4.8, top: 5.0, bottom: 4.9 }, maxMargin: { left: 5.3, right: 5.3, top: 5.5, bottom: 5.4 } },
};
// [preset, HP safe-area option]; the option exists only on CUSTOM and its state is kept while A4 is selected
const STEPS = [["CUSTOM", true], ["A4", true], ["CUSTOM", true], ["A4", true], ["CUSTOM", false], ["A4", true], ["CUSTOM", true]];
const headers = ["Order ID", "Name", "Cell #", "Address", "Tracking Number", "COD", "Product", "City", "Province", "Nearby Landmark", "Order Date", "Sender", "S.Address"];
const urdu = DATASET === "urdu";
const row = (i) => [`SYN-${i + 1}`, urdu ? "محمد علی خان" : "Synthetic Receiver", "03001000001", urdu ? "مکان نمبر 12 گلی نمبر 5 ماڈل ٹاؤن لاہور" : "Synthetic Street 12, Model Town", `RGL0260${10000 + (i + 1) * 7}`, i % 2 ? "1150" : "", urdu ? "سبزیوں کے بیج" : "Synthetic Product", urdu ? "لاہور" : "Synthetic City", urdu ? "پنجاب" : "Punjab", urdu ? "جامع مسجد کے قریب" : "Synthetic Landmark", "01-01-26", "Garden Shop", "C/o City Post Office, Sahiwal"];
const csv = [headers, ...Array.from({ length: 18 }, (_, i) => row(i))].map((r) => r.map((v) => `"${v}"`).join(",")).join("\r\n");

const server = spawn(process.execPath, [join(project, "node_modules", "vite", "bin", "vite.js"), "--host", "127.0.0.1", "--port", port, "--strictPort"], { cwd: project, stdio: "ignore", windowsHide: true, env: { ...process.env, VITE_MONITOR_URL: "" } });
const failures = [], report = [];
const fail = (m) => { failures.push(m); console.error("FAIL", m); };

// DOM: per label, margins of every .layout-box (+ the label size) relative to the label's own origin; the barcode canvas and text boxes are all layout boxes.
const domMargins = ({ rootSelector }) => {
  const mm = 25.4 / 96, root = document.querySelector(rootSelector);
  return [...root.querySelectorAll(":scope > .label")].map((label) => {
    const c = label.getBoundingClientRect();
    const boxes = [...label.querySelectorAll(".layout-box")].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
    const x0 = Math.min(...boxes.map((r) => r.left)), x1 = Math.max(...boxes.map((r) => r.right)), y0 = Math.min(...boxes.map((r) => r.top)), y1 = Math.max(...boxes.map((r) => r.bottom));
    return { w: c.width * mm, h: c.height * mm, left: (x0 - c.left) * mm, right: (c.right - x1) * mm, top: (y0 - c.top) * mm, bottom: (c.bottom - y1) * mm, boxes: boxes.length };
  });
};
const spread = (cells) => ({ left: [Math.min(...cells.map((c) => c.left)), Math.max(...cells.map((c) => c.left))], right: [Math.min(...cells.map((c) => c.right)), Math.max(...cells.map((c) => c.right))], top: [Math.min(...cells.map((c) => c.top)), Math.max(...cells.map((c) => c.top))], bottom: [Math.min(...cells.map((c) => c.bottom)), Math.max(...cells.map((c) => c.bottom))] });

function pdfCellMargins(page, preset) {
  const H = page.heightMm;
  const cells = [];
  for (let k = 0; k < 18; k += 1) {
    const ox = preset.cols[k % 3], oy = preset.rows[Math.floor(k / 3)];
    const inCell = (x0, y0, x1, y1) => x0 >= ox - 0.5 && x1 <= ox + preset.w + 0.5 && y0 >= oy - 0.5 && y1 <= oy + preset.h + 0.5;
    const shapes = page.paths.map((s) => ({ x0: s.x0 * PT, x1: s.x1 * PT, y0: H - s.y1 * PT, y1: H - s.y0 * PT, lw: s.lw * PT })).filter((s) => inCell(s.x0, s.y0, s.x1, s.y1));
    const outline = [...shapes].sort((p, q) => (q.x1 - q.x0) * (q.y1 - q.y0) - (p.x1 - p.x0) * (p.y1 - p.y0))[0];
    const items = shapes.filter((s) => s !== outline);
    const texts = page.texts.map((t) => ({ x: t.x * PT, y: H - t.y * PT, size: t.size })).filter((t) => t.x >= ox && t.x <= ox + preset.w && t.y >= oy && t.y <= oy + preset.h);
    const x0 = Math.min(...items.map((s) => s.x0), ...texts.map((t) => t.x)), x1 = Math.max(...items.map((s) => s.x1));
    const y0 = Math.min(...items.map((s) => s.y0)), y1 = Math.max(...items.map((s) => s.y1));
    cells.push({ w: preset.w, h: preset.h, left: x0 - ox, right: ox + preset.w - x1, top: y0 - oy, bottom: oy + preset.h - y1, outline: outline ? [r3(outline.x0 - ox), r3(outline.y0 - oy), r3(outline.x1 - outline.x0), r3(outline.y1 - outline.y0)] : null, fonts: [...new Set(texts.map((t) => r3(t.size)))].sort((a, b) => a - b).join(" ") });
  }
  return cells;
}

let browser;
try {
  await mkdir(evidence, { recursive: true });
  for (let n = 0; n < 120; n += 1) { try { if ((await fetch(baseUrl)).ok) break; } catch {} await new Promise((r) => setTimeout(r, 250)); if (n === 119) throw new Error("SERVER_TIMEOUT"); }
  browser = await chromium.launch({ headless: true, executablePath: chromePath, args: ["--no-sandbox"] });
  const context = await browser.newContext({ viewport: { width: 1600, height: 1300 }, acceptDownloads: true });
  await seedSenderProfile(context);
  const page = await context.newPage();
  await page.goto(baseUrl, { waitUntil: "networkidle" });
  await page.locator("#workbook").setInputFiles({ name: "synthetic.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await page.locator("#applyMapping").waitFor({ timeout: 30000 });
  for (const [key, header] of [["orderId", "Order ID"], ["name", "Name"], ["phone", "Cell #"], ["address", "Address"], ["tracking", "Tracking Number"], ["cod", "COD"], ["product", "Product"], ["city", "City"], ["province", "Province"], ["landmark", "Nearby Landmark"], ["orderDate", "Order Date"], ["senderName", "Sender"], ["senderAddress", "S.Address"]]) {
    const el = page.locator(`[data-map="${key}"]`); if (await el.count()) await el.selectOption({ label: header });
  }
  await page.locator("#applyMapping").click();
  await page.getByText("Review every parcel.").waitFor({ timeout: 30000 });
  if ((await page.locator("#selectAll").innerText()).startsWith("Select")) await page.locator("#selectAll").click();

  const first = {}; // preset id (+ safe flag) -> first PDF measurement, every repeat must equal it
  for (const [step, [id, safe]] of STEPS.entries()) {
    const preset = PRESETS[id], tag = `step${step + 1} ${id}${id === "CUSTOM" && !safe ? " safe-area OFF" : ""}`;
    await page.locator('[data-view="print"]').first().click();
    await page.locator("#paperPreset").selectOption(id);
    if (id === "CUSTOM") { const box = page.locator("#hpP2055SafeArea"); if ((await box.isChecked()) !== safe) await box.setChecked(safe); }
    await page.locator('[data-view="preview"]').first().click();
    await page.waitForFunction(() => document.querySelectorAll(".sheet canvas[data-barcode]").length > 0 && [...document.querySelectorAll(".sheet canvas[data-barcode]")].every((c) => c.dataset.verified === "true"), null, { timeout: 60000 });
    const preview = await page.evaluate(domMargins, { rootSelector: ".sheet" });
    await page.locator('[data-view="print"]').first().click();
    const popupEvent = page.waitForEvent("popup");
    await page.locator("#printNow").click();
    const popup = await popupEvent; await popup.waitForLoadState("load");
    await popup.waitForFunction(() => document.querySelector(".print-sheet .label .to-heading") && getComputedStyle(document.querySelector(".print-sheet .label")).position === "relative");
    await popup.evaluate(() => document.fonts.ready); await popup.waitForTimeout(1500);
    const print = await popup.evaluate(domMargins, { rootSelector: ".print-sheet" });
    await popup.close();
    const download = page.waitForEvent("download", { timeout: 120000 });
    await page.locator("#savePdf").click();
    const bytes = await readFile(await (await download).path());
    await writeFile(join(evidence, `step${step + 1}-${id}${safe ? "" : "-safeoff"}.pdf`), bytes);
    const pages = await pdfPages(bytes), pdfPage = pages[0];
    const pdf = pdfCellMargins(pdfPage, preset);
    // gates
    if (Math.abs(pdfPage.widthMm - preset.page[0]) > 0.05 || Math.abs(pdfPage.heightMm - preset.page[1]) > 0.05) fail(`${tag}: MediaBox ${r3(pdfPage.widthMm)} x ${r3(pdfPage.heightMm)} mm, expected ${preset.page.join(" x ")}`);
    for (const [kind, cells] of [["preview", preview], ["print", print], ["pdf", pdf]]) {
      if (id === "CUSTOM" && !safe) break; // legacy scaled layout (option off): only MediaBox and cross-output parity are gated
      if (cells.length !== 18) { fail(`${tag} ${kind}: ${cells.length} labels, expected 18`); continue; }
      const sp = spread(cells);
      for (const side of ["left", "right", "top", "bottom"]) {
        const [lo, hi] = sp[side];
        if (hi - lo > (kind === "pdf" ? 0.01 : 0.02)) fail(`${tag} ${kind}: ${side} margin differs between slots (${r3(lo)}..${r3(hi)} mm)`);
        if (hi > preset.maxMargin[side]) fail(`${tag} ${kind}: ${side} margin ${r3(hi)} mm > ${preset.maxMargin[side]} mm - unintended inner gap`);
        if (preset.minMargin && lo < preset.minMargin[side]) fail(`${tag} ${kind}: ${side} margin ${r3(lo)} mm < ${preset.minMargin[side]} mm - outside the printer-safe frame`);
      }
    }
    // Preview / Image Print / PDF use the same geometry: the DOM margins of preview and print are identical, the PDF is within the text-box vs glyph precision
    const pv = preview[0], pr = print[0], pd = pdf[0];
    for (const side of ["left", "right", "top", "bottom"]) {
      if (Math.abs(pv[side] - pr[side]) > 0.02) fail(`${tag}: preview vs print ${side} margin ${r3(pv[side])} vs ${r3(pr[side])} mm`);
      if (Math.abs(pv[side] - pd[side]) > 0.6) fail(`${tag}: preview vs pdf ${side} margin ${r3(pv[side])} vs ${r3(pd[side])} mm`);
    }
    const key = `${id}${id === "CUSTOM" && !safe ? "-safeoff" : ""}`, sig = JSON.stringify({ m: [pd.left, pd.right, pd.top, pd.bottom].map(r3), o: pd.outline, f: pd.fonts, mb: pdfPage.widthMm.toFixed(2) + "x" + pdfPage.heightMm.toFixed(2) });
    if (first[key] === undefined) first[key] = sig; else if (first[key] !== sig) fail(`${tag}: PDF differs from the first ${key} download after preset switching (${sig} vs ${first[key]})`);
    const row = { step: step + 1, preset: id, safeArea: safe, mediaBoxMm: [r3(pdfPage.widthMm), r3(pdfPage.heightMm)], pdfMargins: [pd.left, pd.right, pd.top, pd.bottom].map(r3), previewMargins: [pv.left, pv.right, pv.top, pv.bottom].map(r3), printMargins: [pr.left, pr.right, pr.top, pr.bottom].map(r3), pdfFonts: pd.fonts };
    report.push(row); console.log(JSON.stringify(row));
  }
} finally { await browser?.close(); server.kill(); }
await writeFile(join(evidence, "preset-switch.json"), JSON.stringify({ dataset: DATASET, report, failures }, null, 1));
console.log(failures.length ? `FAILED (${failures.length})` : "PASS preset switch / repeated PDF / safe-area toggle");
process.exit(failures.length ? 1 : 0);
