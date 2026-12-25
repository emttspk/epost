// Calibration sheets: a generated PDF that lets a customer check, on plain paper held against their label stock, that their printer prints at
// 100% and where its edges fall. Geometry comes from PAPER_PRESETS (the same numbers the label engine uses). It records NO result: whether a
// physical print is aligned is something only the customer can see and report.
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { PAPER_PRESETS, type PaperPresetId } from "./engine";

const PT = 72 / 25.4;
export async function buildCalibrationPdf(id: PaperPresetId): Promise<Uint8Array> {
  const preset = PAPER_PRESETS[id];
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const w = preset.widthMm * PT, h = preset.heightMm * PT;

  // Page 1: the label grid, exactly as the engine lays it out. Thin outlines, a centre cross and the slot number in every cell.
  const page = pdf.addPage([w, h]);
  const line = { thickness: 0.35, color: rgb(0, 0, 0) };
  let slot = 1;
  for (let r = 0; r < preset.rows; r++) for (let c = 0; c < preset.columns; c++) {
    const x = preset.columnStartsMm[c] * PT, top = preset.rowStartsMm[r] * PT;
    const lw = preset.labelWidthMm * PT, lh = preset.labelHeightMm * PT, y = h - top - lh;
    page.drawRectangle({ x, y, width: lw, height: lh, borderWidth: 0.35, borderColor: rgb(0, 0, 0) });
    const cx = x + lw / 2, cy = y + lh / 2, k = 4 * PT;
    page.drawLine({ start: { x: cx - k, y: cy }, end: { x: cx + k, y: cy }, ...line });
    page.drawLine({ start: { x: cx, y: cy - k }, end: { x: cx, y: cy + k }, ...line });
    for (const [px, py] of [[x, y], [x + lw, y], [x, y + lh], [x + lw, y + lh]]) { // 2 mm corner marks inside each cell
      const dx = px === x ? 1 : -1, dy = py === y ? 1 : -1, m = 2 * PT;
      page.drawLine({ start: { x: px, y: py }, end: { x: px + dx * m, y: py }, ...line });
      page.drawLine({ start: { x: px, y: py }, end: { x: px, y: py + dy * m }, ...line });
    }
    page.drawText(String(slot++), { x: x + 2 * PT, y: y + lh - 5 * PT, size: 8, font: bold });
  }
  // Millimetre scale along the top and left page edges (tick every 10 mm, label every 50 mm) to read the printer's unprinted margin.
  for (let mm = 0; mm <= preset.widthMm; mm += 10) { page.drawLine({ start: { x: mm * PT, y: h }, end: { x: mm * PT, y: h - (mm % 50 === 0 ? 3 : 1.5) * PT }, ...line }); if (mm % 50 === 0 && mm) page.drawText(String(mm), { x: mm * PT + 1, y: h - 6.5 * PT, size: 5, font }); }
  for (let mm = 0; mm <= preset.heightMm; mm += 10) { page.drawLine({ start: { x: 0, y: h - mm * PT }, end: { x: (mm % 50 === 0 ? 3 : 1.5) * PT, y: h - mm * PT }, ...line }); if (mm % 50 === 0 && mm) page.drawText(String(mm), { x: 3.5 * PT, y: h - mm * PT - 2, size: 5, font }); }

  // Page 2: instructions and a 100 mm scale-check square.
  const p2 = pdf.addPage([w, h]);
  let y = h - 22 * PT;
  const text = (s: string, size = 10, f = font) => { p2.drawText(s, { x: 18 * PT, y, size, font: f, maxWidth: w - 36 * PT, lineHeight: size * 1.35 }); y -= size * 1.8; };
  text("ePost.pk label calibration sheet", 16, bold);
  text(`Sheet: ${preset.label}  ·  ${preset.columns} x ${preset.rows} labels  ·  page ${preset.widthMm} x ${preset.heightMm} mm`, 9);
  y -= 6;
  for (const s of [
    "1. Print PAGE 1 on plain paper. In the browser or PDF viewer choose: actual size / 100%, no scaling, headers and footers off, portrait, no duplex.",
    "2. Measure the square below with a ruler. It must be exactly 100 mm wide and 100 mm tall. If it is not, scaling is on: fix the print settings and print again.",
    "3. Hold the printed page and your label sheet against a window or light. Every outline should sit on a label. Note by how many millimetres the outlines are shifted (left/right, up/down).",
    "4. Use the printed mm scale on page 1 to see how far the printer leaves a blank margin at each edge. Outlines cut off at an edge mean the printer cannot print that close to the edge.",
    "5. If the shift is small and the same on every label, adjust the printer driver or tray position and repeat. Do not load real labels until one plain-paper test matches.",
    "6. This sheet does not record a result. Keep your own note of the printer, paper and settings that gave a good alignment.",
  ]) { text(s, 10); y -= 3; }
  const side = 100 * PT, sy = Math.max(y - side - 10 * PT, 20 * PT);
  p2.drawRectangle({ x: 18 * PT, y: sy, width: side, height: side, borderWidth: 0.75, borderColor: rgb(0, 0, 0) });
  p2.drawText("100 mm x 100 mm scale check", { x: 18 * PT + 4, y: sy + side / 2, size: 9, font });
  return pdf.save();
}
