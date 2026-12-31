// Money Order sample previews and visual checks (EPOST-MO-002, revised EPOST-MO-004). Fictional data only.
// Needs the supplied artwork, which is not stored in this repository.
// Usage: node tests/mo-forms-preview.mjs [outputDir] [sourceHtmlDir] [nastaliqPackageDir]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { PDFDocument } from "pdf-lib";
import { chromium } from "playwright-core";
import { createServer } from "vite";
import { chromeExecutable } from "./lib/chrome.mjs";

const out = resolve(process.argv[2] ?? "../planning/EPOST-MO-004");
const source = resolve(process.argv[3] ?? "../Money_Order_Forms_Source/html");
const fontDir = resolve(process.argv[4] ?? "node_modules/@fontsource/noto-nastaliq-urdu");
const files = { vp: "VP Money Order Form A5 Final.html", cod: "COD Money Order Form UMO-1a.html", mob: "Money Order Form M.O.B.html" };
if (!Object.values(files).every((name) => existsSync(join(source, name))) || !existsSync(join(fontDir, "400.css"))) {
  console.log("SKIPPED: supplied form artwork or Urdu font not present on this machine.");
  process.exit(0);
}

const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: "custom", logLevel: "error" });
const load = (path) => server.ssrLoadModule(path);
const { shipmentForm, shipmentForms, mobForm } = await load("/src/mo-forms/data.ts");
const { previewDocument, artworkPages, layoutMoValues, fitValue, MO_SCALE, MO_OFFSET_MM } = await load("/src/mo-forms/render.ts");
const { MO_FORM_FIELDS } = await load("/src/mo-forms/fields.ts");
const { imposeMoCandidates } = await load("/src/mo/imposition.ts");

const artwork = Object.fromEntries(Object.entries(files).map(([key, name]) => [key, artworkPages(readFileSync(join(source, name), "utf8"))]));
const dataUri = (path) => `data:font/woff2;base64,${readFileSync(path).toString("base64")}`;
const nastaliq = ["400", "500", "600", "700"].map((w) => readFileSync(join(fontDir, `${w}.css`), "utf8")
  .replace(/url\(\.\/files\/([\w-]+\.woff2)\) format\('?woff2'?\)(,\s*url\([^)]*\) format\('?woff'?\))?/gu, (_, file) => `url(${dataUri(join(fontDir, "files", file))}) format('woff2')`)).join("\n");
const naskh = (weight) => `@font-face{font-family:'MoValueUrdu';font-weight:${weight};src:url(${dataUri(`node_modules/@fontsource/noto-naskh-arabic/files/noto-naskh-arabic-arabic-${weight}-normal.woff2`)}) format('woff2');unicode-range:U+600-6FF,U+750-77F,U+FB50-FDFF,U+FE70-FEFF,U+200C-200F}`;
const fontCss = `${nastaliq}\n${naskh(400)}\n${naskh(700)}`;

// ---- fictional data only
const now = new Date();
const seller = { businessName: "Sample Traders (Fictional)", senderName: "Sample Seller", address: "Shop 0, Example Market, Demo Road", city: "Lahore", district: "", province: "Punjab", postalCode: "00000", telephone: "0300-0000000", email: "" };
const urduSeller = { ...seller, senderName: "نمونہ فروش", address: "دکان ۰، مثالی مارکیٹ، نمونہ روڈ", city: "لاہور", province: "پنجاب" };
const row = (tracking, cod, extra = {}) => ({ orderDate: "", name: "Sample Buyer", phone: "0300-1111111", mobile2: "", whatsapp: "", address: "House 00, Street 0, Example Colony", sourceAddress: "", tracking, cod, city: "Multan", province: "Punjab", landmark: "", senderName: "", senderAddress: "", ...extra });
const cnics = { buyerCnic: "0000000000002", sellerCnic: "0000000000001" };
const mobInput = {
  remitter: { name: "Sample Remitter", address: "House 0, Sample Road, Example Town, Quetta", phone: "0300-2222222", cnic: "0000000000003", postcode: "00000" },
  payee: { name: "نمونہ وصول کنندہ", address: "مکان ۰، گلی نمبر ۰، مثالی محلہ، پشاور", phone: "0300-3333333", cnic: "0000000000004", postcode: "00000" },
  amount: "5,000", message: "Sample message only (fictional).",
};
const split = shipmentForms(row("VPL00000008", "45500"), seller, cnics, now);
const samples = [
  { id: "A_VPL", title: "VPL, gross Rs. 10,000", data: shipmentForm(row("VPL00000001", "10000"), seller, cnics, now) },
  { id: "B_VPP", title: "VPP, gross Rs. 10,000", data: shipmentForm(row("VPP00000002", "10000", { name: "نمونہ خریدار", address: "مکان ۰، گلی نمبر ۰، مثالی کالونی", city: "ملتان", province: "پنجاب" }), urduSeller, cnics, now) },
  { id: "C_COD_Letter", title: "COD, 1 kg, Rs. 10,000", data: shipmentForm(row("COD00000003", "10000", { address: "مکان ۰، مثالی کالونی", landmark: "Near Example School" }), seller, { ...cnics, weightKg: 1 }, now) },
  { id: "D1_COD_2000g", title: "COD, exactly 2,000 g, Rs. 10,000", data: shipmentForm(row("COD00000004", "10000", { weight: "2000" }), seller, cnics, now) },
  { id: "D2_COD_3000g", title: "COD, 3,000 g, Rs. 10,000", data: shipmentForm(row("COD00000009", "10000", { weight: "3000" }), seller, cnics, now) },
  { id: "E_MOB", title: "M.O.B independent transfer, Rs. 5,000", data: mobForm(mobInput, now) },
  ...split.forms.map((data, i) => ({ id: `F${i + 1}_VPL_45500_form_${i + 1}_of_${split.forms.length}`, title: "Several forms for one article (local practice)", data })),
];
const longEnglish = `${"Flat 0, Block Example, Sample Heights, Demonstration Avenue, Near the Fictional Water Tower, ".repeat(5)}Sector Z`;
const longUrdu = "مکان نمبر صفر، گلی نمبر صفر، مثالی محلہ، نزد فرضی ٹینکی، نمونہ ٹاؤن، ".repeat(6);
const longName = "Muhammad Sample Abdul Example Rehman Fictional Khan Demonstration";
const stress = [
  { id: "S1_VPL_long_English", data: shipmentForm(row("VPL00000005", "100000", { name: longName, address: longEnglish }), { ...seller, address: longEnglish }, cnics, now) },
  { id: "S2_VPP_long_Urdu", data: shipmentForm(row("VPP00000006", "99999", { name: "محمد نمونہ عبدالمثال الرحمٰن فرضی خان", address: longUrdu }), { ...urduSeller, address: longUrdu }, cnics, now) },
  { id: "S3_COD_long_mixed", data: shipmentForm(row("COD00000007", "99999", { address: `${longUrdu} ${longEnglish.slice(0, 200)}` }), { ...seller, address: longEnglish }, { ...cnics, weightKg: 2 }, now) },
  { id: "S4_MOB_long", data: mobForm({ remitter: { ...mobInput.remitter, name: longName, address: longEnglish }, payee: { ...mobInput.payee, address: longUrdu }, amount: "20,000", message: "Fictional long message for the coupon. ".repeat(6) }, now) },
];
for (const sample of [...samples, ...stress]) if (sample.data.blocked.length) throw new Error(`${sample.id}: ${sample.data.blocked.join(" ")}`);

// ---- rendering
const browser = await chromium.launch({ headless: true, executablePath: chromeExecutable() });
const DPI = 300, PX = DPI / 96;
const context = await browser.newContext({ deviceScaleFactor: PX });
const external = [];
await context.route("**/*", (route) => { external.push(route.request().url()); return route.abort(); });

async function open(halves, face) {
  const page = await context.newPage();
  const widthMm = halves.length * 148.5;
  await page.setViewportSize({ width: Math.round((widthMm * 96) / 25.4), height: Math.round((210 * 96) / 25.4) });
  await page.setContent(previewDocument(halves, artwork, face, fontCss), { waitUntil: "load" });
  await page.evaluate(async () => {
    await Promise.all(["16px MoValueUrdu", "bold 16px MoValueUrdu", "16px 'Noto Nastaliq Urdu'", "bold 16px 'Noto Nastaliq Urdu'"].map((font) => document.fonts.load(font, "روپیہ")));
    await document.fonts.ready;
  });
  const report = await page.evaluate(`(() => { ${fitValue.toString()}; return (${layoutMoValues.toString()})(); })()`); // both run inside the preview page
  await page.evaluate(() => document.fonts.ready);
  return { page, report, widthMm };
}

const pdfOf = async (page, widthMm) => page.pdf({ width: `${widthMm}mm`, height: "210mm", printBackground: true, preferCSSPageSize: true });
async function savePdf(parts, path, widthMm) {
  const merged = await PDFDocument.create();
  for (const bytes of parts) {
    const part = await PDFDocument.load(bytes);
    if (part.getPageCount() !== 1) throw new Error(`PDF_FACE_OVERFLOW ${path}`);
    for (const copied of await merged.copyPages(part, [0])) merged.addPage(copied);
  }
  for (const page of merged.getPages()) {
    const { width, height } = page.getSize();
    if (Math.abs(width * (25.4 / 72) - widthMm) > 0.5 || Math.abs(height * (25.4 / 72) - 210) > 0.5) throw new Error(`PDF_SIZE ${path} ${width} x ${height}`);
  }
  writeFileSync(path, await merged.save());
}

async function pixels(buffer) {
  const image = await loadImage(buffer), canvas = createCanvas(image.width, image.height), c = canvas.getContext("2d");
  c.drawImage(image, 0, 0);
  return { data: c.getImageData(0, 0, image.width, image.height).data, width: image.width, height: image.height };
}
const dark = (img, i) => img.data[i] + img.data[i + 1] + img.data[i + 2] < 450;

/** Checks one rendered face: nothing wider than its line, and how much of each value's ink lands on printed artwork. */
async function inspect(page) {
  const geometry = await page.evaluate(() => [...document.querySelectorAll(".mo-value")].map((value) => ({
    field: value.dataset.field,
    lines: [...value.querySelectorAll(".mo-line")].map((line) => {
      const box = line.getBoundingClientRect(), range = document.createRange();
      range.selectNodeContents(line);
      const ink = range.getBoundingClientRect();
      return { left: box.left, top: box.top, right: box.right, bottom: box.bottom, overflow: Math.max(box.left - ink.left, ink.right - box.right, 0) };
    }),
  })));
  const only = async (css) => { const style = await page.addStyleTag({ content: css }); const shot = await pixels(await page.screenshot()); await style.evaluate((node) => node.remove()); return shot; };
  const form = await only(".mo-value,.mo-strike,.mo-mark{visibility:hidden}");
  const text = await only("section.page{visibility:hidden}.mo-strike,.mo-mark{visibility:hidden}");
  return geometry.map(({ field, lines }) => {
    let ink = 0, hit = 0;
    for (const line of lines) {
      for (let y = Math.max(0, Math.floor(line.top * PX)); y < Math.min(text.height, Math.ceil(line.bottom * PX)); y++) {
        for (let x = Math.max(0, Math.floor(line.left * PX)); x < Math.min(text.width, Math.ceil(line.right * PX)); x++) {
          const i = (y * text.width + x) * 4;
          if (dark(text, i)) { ink++; if (dark(form, i)) hit++; }
        }
      }
    }
    return { field, ink, overlap: ink ? hit / ink : 0, overflowMm: Math.max(...lines.map((l) => l.overflow)) * (25.4 / 96), outside: lines.some((l) => l.bottom > (210 * 96) / 25.4 + 1 || l.top < -1) };
  });
}

/** Ink extents of one A4 face in mm, per half. */
function extents(img) {
  return [0, 1].map((h) => {
    let left = 1e9, right = -1, top = 1e9, bottom = -1;
    const from = Math.floor((img.width / 2) * h), to = Math.floor((img.width / 2) * (h + 1));
    for (let y = 0; y < img.height; y++) for (let x = from; x < to; x++) if (dark(img, (y * img.width + x) * 4)) { left = Math.min(left, x - from); right = Math.max(right, x - from); top = Math.min(top, y); bottom = Math.max(bottom, y); }
    const mm = (px) => Math.round((px / DPI) * 254) / 10;
    return right < 0 ? null : { left: mm(left), right: mm(right), top: mm(top), bottom: mm(bottom) };
  });
}

for (const dir of ["previews/individual", "previews/two-per-A4", "previews/annotated", "previews/stress", "pdf/individual", "pdf/two-per-A4"]) mkdirSync(join(out, dir), { recursive: true });
const checks = [], sheetsInk = {};

for (const [group, list] of [["sample", samples], ["stress", stress]]) {
  for (const sample of list) {
    const parts = [];
    for (const face of ["front", "back"]) {
      const { page, report, widthMm } = await open([sample.data], face);
      const found = await inspect(page);
      for (const item of found) checks.push({ sample: sample.id, face, ...item, ...report.find((r) => r.field === item.field) });
      const png = join(out, "previews", group === "sample" ? "individual" : "stress", `${sample.id}_${face}.png`);
      await page.screenshot({ path: png });
      if (group === "sample") {
        parts.push(await pdfOf(page, widthMm));
        const boxes = MO_FORM_FIELDS[sample.data.form].filter((field) => field.side === face).flatMap((field) => field.slots.map((slot, i) => ({ id: i ? "" : field.id, slot })));
        await page.evaluate((list) => {
          const form = document.querySelector(".mo-form");
          for (const { id, slot: [x, y, w, h] } of list) {
            const box = document.createElement("div");
            box.style.cssText = `position:absolute;left:${x}mm;top:${y}mm;width:${w}mm;height:${h}mm;border:0.15mm solid #d00;box-sizing:border-box;background:rgba(220,0,0,.04)`;
            if (id) box.innerHTML = `<span style="position:absolute;right:0;bottom:100%;font:4.2pt Arial;color:#d00;background:rgba(255,255,255,.85);white-space:nowrap;direction:ltr">${id} ${[x, y].map((n) => Math.round(n * 10) / 10)} ${w}×${h}</span>`;
            form.append(box);
          }
        }, boxes);
        await page.screenshot({ path: join(out, "previews/annotated", `${sample.id}_${face}.png`) });
      }
      await page.close();
    }
    if (parts.length) await savePdf(parts, join(out, "pdf/individual", `${sample.id}.pdf`), 148.5);
  }
}

// ---- the existing two-per-A4 arrangement, through the existing imposition
for (const [name, pair] of [["A-B_VPL_VPP", samples.slice(0, 2)], ["C-D1_COD", samples.slice(2, 4)], ["D2_COD", samples.slice(4, 5)], ["E_MOB", samples.slice(5, 6)], ["F_split", samples.slice(6)]]) {
  const imposed = imposeMoCandidates(pair.map((sample, sourceIndex) => ({ sourceIndex, data: sample.data })));
  const parts = [];
  for (const sheet of imposed.sheets) {
    for (const face of ["front", "back"]) {
      const { page, widthMm } = await open([sheet[face].left.data, sheet[face].right?.data ?? null], face);
      const shot = await page.screenshot({ path: join(out, "previews/two-per-A4", `${name}_sheet${sheet.sheetNumber}_${face}.png`) });
      sheetsInk[`${name}_${sheet.sheetNumber}_${face}`] = extents(await pixels(shot));
      parts.push(await pdfOf(page, widthMm));
      await page.close();
    }
  }
  await savePdf(parts, join(out, "pdf/two-per-A4", `${name}.pdf`), 297);
}
await browser.close();
await server.close();

const strip = ({ data, ...rest }) => ({ ...rest, data });
writeFileSync(join(out, "preview-results.json"), JSON.stringify({ generatedFor: now.toISOString(), scale: MO_SCALE, offsetMm: MO_OFFSET_MM, samples: samples.map(strip), stress: stress.map(({ id, data }) => ({ id, review: data.review })), checks, sheetsInk, externalRequests: external.length }, null, 1));

const problems = checks.filter((c) => !c.fits || c.overflowMm > 0.5 || c.outside || !c.ink);
const overlapping = checks.filter((c) => c.overlap > 0.12).sort((a, b) => b.overlap - a.overlap);
console.log(`fields checked: ${checks.length}; external requests: ${external.length}`);
console.log("problems:", problems.length ? problems.map((c) => `${c.sample} ${c.face} ${c.field} fits=${c.fits} overflow=${c.overflowMm.toFixed(2)} ink=${c.ink} outside=${c.outside}`).join("\n  ") : "none");
console.log("ink on printed artwork >12%:", overlapping.map((c) => `\n  ${c.sample} ${c.face} ${c.field} ${(c.overlap * 100).toFixed(0)}% at ${c.pt}pt`).join("") || "none");
console.log("small text (<6pt):", checks.filter((c) => c.pt < 6).map((c) => `${c.sample}:${c.field}=${c.pt}`).join(", ") || "none");
if (problems.length || external.length) process.exitCode = 1;
