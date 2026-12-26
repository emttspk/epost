// Money Orders calibration sheet: a plain-paper alignment check for the A4-landscape, two-forms-per-sheet layout. It draws NO field data and records NO
// result: whether a physical print is aligned is something only a person holding the paper can judge. Geometry equals MO_FORM_GEOMETRY (the numbers
// the Money Orders renderer and PDF use); layout coordinates are millimetres from the top-left corner of each A5 half.
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

/** Same numbers as MO_FORM_GEOMETRY in src/mo/renderer.ts (kept local so this module has no browser-only imports; tests/mo-parity.test.ts asserts they are equal). */
export const MO_CALIBRATION_GEOMETRY = Object.freeze({ sheetWidthMm: 297, sheetHeightMm: 210, halfWidthMm: 148.5, halfHeightMm: 210, sourceWidthMm: 148, sourceHeightMm: 220, uniformScale: Math.min(148.5 / 148, 210 / 220) });

const PT = 72 / 25.4;
export async function buildMoCalibrationPdf(): Promise<Uint8Array> {
  const g = MO_CALIBRATION_GEOMETRY;
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = g.sheetWidthMm * PT, H = g.sheetHeightMm * PT;
  const formW = g.sourceWidthMm * g.uniformScale, formH = g.sourceHeightMm * g.uniformScale, inset = (g.halfWidthMm - formW) / 2;
  const black = rgb(0, 0, 0), grey = rgb(0.72, 0.72, 0.72);

  const face = (title: string) => {
    const page = pdf.addPage([W, H]);
    const X = (mm: number) => mm * PT, Y = (mm: number) => H - mm * PT;
    page.drawText(title, { x: X(6), y: Y(4.2), size: 8, font: bold });
    for (const half of [0, 1]) {
      const ox = half * g.halfWidthMm;
      // 10 mm grid in half coordinates (x from the half's left edge, y from the top); labels every 50 mm.
      for (let mm = 10; mm < g.halfWidthMm; mm += 10) { page.drawLine({ start: { x: X(ox + mm), y: Y(0) }, end: { x: X(ox + mm), y: Y(g.halfHeightMm) }, thickness: 0.2, color: grey }); if (mm % 50 === 0) page.drawText(String(mm), { x: X(ox + mm) + 1, y: Y(g.halfHeightMm - 2), size: 6, font }); }
      for (let mm = 10; mm < g.halfHeightMm; mm += 10) { page.drawLine({ start: { x: X(ox), y: Y(mm) }, end: { x: X(ox + g.halfWidthMm), y: Y(mm) }, thickness: 0.2, color: grey }); if (mm % 50 === 0) page.drawText(String(mm), { x: X(ox) + 1, y: Y(mm) + 1.5, size: 6, font }); }
      // the scaled form area exactly as the renderer places it, with 5 mm corner marks and a centre cross
      const fx = ox + inset;
      page.drawRectangle({ x: X(fx), y: Y(formH), width: X(formW), height: X(formH), borderWidth: 0.6, borderColor: black });
      for (const [cx, cy, dx, dy] of [[fx, 0, 1, 1], [fx + formW, 0, -1, 1], [fx, formH, 1, -1], [fx + formW, formH, -1, -1]] as const) {
        page.drawLine({ start: { x: X(cx), y: Y(cy) }, end: { x: X(cx + dx * 5), y: Y(cy) }, thickness: 1, color: black });
        page.drawLine({ start: { x: X(cx), y: Y(cy) }, end: { x: X(cx), y: Y(cy + dy * 5) }, thickness: 1, color: black });
      }
      const mx = fx + formW / 2, my = formH / 2;
      page.drawLine({ start: { x: X(mx - 6), y: Y(my) }, end: { x: X(mx + 6), y: Y(my) }, thickness: 0.8, color: black });
      page.drawLine({ start: { x: X(mx), y: Y(my - 6) }, end: { x: X(mx), y: Y(my + 6) }, thickness: 0.8, color: black });
      page.drawText(`Form ${half + 1} (${half ? "right" : "left"} half)  ${formW.toFixed(1)} x ${formH.toFixed(1)} mm`, { x: X(fx + 8), y: Y(12), size: 8, font });
    }
    // fold/centre line between the two A5 halves, drawn in short dashes
    for (let mm = 0; mm < g.sheetHeightMm; mm += 6) page.drawLine({ start: { x: X(g.halfWidthMm), y: Y(mm) }, end: { x: X(g.halfWidthMm), y: Y(Math.min(mm + 3, g.sheetHeightMm)) }, thickness: 0.6, color: black });
    return page;
  };
  face("ePost.pk Money Orders calibration - PAGE 1 (front side). Print at 100% / actual size. Contains no customer data.");
  face("ePost.pk Money Orders calibration - PAGE 2 (back side). Print on the reverse of page 1, then hold both to the light.");

  const p3 = pdf.addPage([W, H]);
  let y = H - 20 * PT;
  const wrap = (s: string, size: number, f: typeof font, max: number) => { const out: string[] = []; let cur = ""; for (const word of s.split(" ")) { const next = cur ? `${cur} ${word}` : word; if (f.widthOfTextAtSize(next, size) > max && cur) { out.push(cur); cur = word; } else cur = next; } if (cur) out.push(cur); return out; };
  const line = (s: string, size = 10, f = font) => { for (const part of wrap(s, size, f, W - 32 * PT)) { p3.drawText(part, { x: 16 * PT, y, size, font: f }); y -= size * 1.4; } y -= size * 0.3; };
  line("ePost.pk Money Orders calibration - how to check your printer", 15, bold);
  line(`Sheet: A4 landscape ${g.sheetWidthMm} x ${g.sheetHeightMm} mm  -  two forms per sheet  -  form area ${formW.toFixed(1)} x ${formH.toFixed(1)} mm on each ${g.halfWidthMm} x ${g.halfHeightMm} mm half.`, 9);
  y -= 4;
  for (const s of [
    "1. Print PAGES 1 and 2 on plain A4 paper at actual size / 100%: no 'fit to page', no scaling, headers and footers off, landscape. Print page 2 on the reverse of page 1 (try the duplex setting you intend to use).",
    "2. Measure the 100 mm square below with a ruler. It must be exactly 100 mm wide and 100 mm tall. If not, scaling is on: fix the print settings and print again.",
    "3. Hold the sheet to the light with both sides visible. The outlines and corner marks of page 1 and page 2 must coincide. If page 2 is shifted or upside-down, your duplex flip setting is wrong for this printer: record which setting made them coincide.",
    "4. Lay a blank copy of the real form stock under the printed sheet (or hold it to the light). Each outline should sit on the printed form with an even margin. Note any shift in millimetres using the 10 mm grid (left/right, up/down).",
    "5. The grid numbers are layout coordinates: millimetres from the top-left corner of each half. Use them to adjust field positions in the Money Orders layout, then repeat with plain paper before using real form stock.",
    "6. This sheet records no result and ePost.pk cannot see your printer. Keep your own note below. Do not use real forms until a plain-paper test matches. Whether a form may be printed and used for postal service is for you to confirm with the issuing postal authority.",
  ]) { line(s, 9.5); y -= 2; }
  const side = 100 * PT, sy = Math.max(y - side - 4 * PT, 16 * PT);
  p3.drawRectangle({ x: 16 * PT, y: sy, width: side, height: side, borderWidth: 0.75, borderColor: black });
  p3.drawText("100 mm x 100 mm scale check", { x: 16 * PT + 4, y: sy + side / 2, size: 9, font });
  // hand-filled record box (left blank on purpose)
  const bx = 130 * PT;
  p3.drawText("Your own record (fill in by hand):", { x: bx, y: sy + side - 8, size: 9, font: bold });
  ["Printer and driver:", "Paper / form stock:", "Print scale (must be 100%):", "Measured square (mm):", "Shift page 1: left/right ____ mm  up/down ____ mm", "Page 2 coincides with page 1:  yes / no   duplex flip setting: ______", "Date and who checked:"].forEach((label, i) => {
    const ly = sy + side - 24 - i * 13 * PT / 2.2;
    p3.drawText(label, { x: bx, y: ly, size: 8.5, font });
    if (i < 4 || i === 6) p3.drawLine({ start: { x: bx + 150, y: ly - 2 }, end: { x: W - 16 * PT, y: ly - 2 }, thickness: 0.4, color: black });
  });
  pdf.setTitle("ePost.pk Money Orders calibration sheet");
  pdf.setProducer("ePost.pk");
  return pdf.save();
}
