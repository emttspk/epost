/**
 * Direct Money Order PDF (EPOST-MO-004): the values at the approved positions, over the vector form pages when the build has them (otherwise for
 * printing onto official stock). Latin text is vector
 * Helvetica (same widths as the Arial of the preview). Urdu needs shaping and direction, so the browser draws each such line once and it is
 * embedded as a small image, reused wherever it repeats. Each form page is embedded once and reused.
 */
import type { PDFEmbeddedPage, PDFImage } from "pdf-lib";
import type { MoFormData } from "./data";
import { MO_FORM_FIELDS, MO_STRIKES, type Field } from "./fields";
import { REQUEST_BOX, REQUEST_TYPE, requestText, type RedeliveryRequest } from "./request";
import { ARTWORK_PAGE_MM } from "./artwork-layout.js";
import { fitValue, hasValues, MO_ARTWORK, MO_FORM_GEOMETRY, MO_OFFSET_MM, MO_SCALE, type Placed } from "./render";

const PT_MM = 25.4 / 72, PX_MM = 96 / 25.4, MM_PT = 72 / 25.4, DPI_MM = 300 / 25.4, PAD_MM = 1.2;
/** What the standard PDF fonts can encode (direction isolates are dropped for Latin text). */
const PLAIN = /^[\x20-\x7e\xa0-\xff€‘’“”–—•…]*$/u;

export async function moPdf(sheets: readonly (readonly (MoFormData | null)[])[], onProgress?: (done: number, total: number) => void, forms?: Readonly<Record<MoFormData["form"], string>>): Promise<Blob> {
  const { PDFDocument, StandardFonts, rgb, Duplex, PrintScaling } = await import("pdf-lib");
  const pdf = await PDFDocument.create(), regular = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  await Promise.all(["400", "700"].map((weight) => document.fonts.load(`${weight} 12px "MoValueUrdu"`, "ابپ")));
  const measure = document.createElement("canvas").getContext("2d")!, images = new Map<string, PDFImage>();
  const font = (weight: boolean, pt: number) => `${weight ? 700 : 400} ${pt * PT_MM * PX_MM}px Arial, MoValueUrdu`;
  const pageHeight = MO_FORM_GEOMETRY.sheetHeightMm * MM_PT;

  /** The re-delivery request drawn once by the browser (Urdu shaping and direction) and reused for the parts of one shipment. */
  const requests = new Map<string, PDFImage>(), boxHeight = (r: RedeliveryRequest) => REQUEST_BOX.bottom - REQUEST_BOX.top[r.form];
  const requestImage = async (request: RedeliveryRequest) => {
    const key = JSON.stringify(request);
    let image = requests.get(key);
    if (!image) requests.set(key, image = await pdf.embedPng(drawRequest(request, boxHeight(request))));
    return image;
  };

  const backgrounds = new Map<string, PDFEmbeddedPage[]>();
  const background = async (form: MoFormData["form"]) => {
    let pages = backgrounds.get(form);
    if (!pages) backgrounds.set(form, pages = await pdf.embedPdf(forms![form], [0, 1]));
    return pages;
  };

  for (let s = 0; s < sheets.length; s += 1) {
    if (s % 20 === 0) { onProgress?.(s, sheets.length); await new Promise((done) => setTimeout(done)); }
    const halves = sheets[s];
    for (const side of ["front", "back"] as const) {
      // Overprinting: a side with nothing to print gets no page, so it cannot use up an official form.
      if (!halves.some((data) => data && (forms || hasValues(data, side)))) continue;
      const page = pdf.addPage([halves.length * MO_FORM_GEOMETRY.halfWidthMm * MM_PT, pageHeight]);
      for (let h = 0; h < halves.length; h += 1) {
        const data = halves[h];
        if (!data) continue;
        if (data.blocked.length) throw new Error("MO_FORM_BLOCKED");
        const originMm = h * MO_FORM_GEOMETRY.halfWidthMm + MO_OFFSET_MM;
        if (forms) page.drawPage((await background(data.form))[side === "front" ? 0 : 1], { x: originMm * MM_PT, y: pageHeight - ARTWORK_PAGE_MM * MO_SCALE * MM_PT, width: MO_ARTWORK.widthMm * MO_SCALE * MM_PT, height: ARTWORK_PAGE_MM * MO_SCALE * MM_PT });
        const draw = async (at: Placed, isBold: boolean): Promise<void> => {
          const sizeMm = at.pt * PT_MM, baselineMm = at.height / 2 + sizeMm * (0.905 - 0.212) / 2;
          const plain = at.text.replace(/[⁦-⁩]/gu, "");
          if (!at.rtl && PLAIN.test(plain)) {
            const face = isBold ? bold : regular, size = at.pt * MO_SCALE;
            const textMm = face.widthOfTextAtSize(plain, size) / MM_PT / MO_SCALE;
            const offset = at.align === "center" ? (at.width - textMm) / 2 : at.align === "right" ? at.width - textMm : 0;
            page.drawText(plain, { x: (originMm + (at.left + offset) * MO_SCALE) * MM_PT, y: pageHeight - (at.top + baselineMm) * MO_SCALE * MM_PT, size, font: face });
            return;
          }
          const boxWidth = at.width + 2 * PAD_MM, boxHeight = at.height + 2 * PAD_MM;
          const key = JSON.stringify([at.text, at.width, at.height, at.pt, at.align, at.rtl, isBold]);
          let image = images.get(key);
          if (!image) {
            const canvas = document.createElement("canvas");
            canvas.width = Math.ceil(boxWidth * MO_SCALE * DPI_MM); canvas.height = Math.ceil(boxHeight * MO_SCALE * DPI_MM);
            const context = canvas.getContext("2d")!;
            context.scale(canvas.width / (boxWidth * PX_MM), canvas.height / (boxHeight * PX_MM));
            context.font = font(isBold, at.pt); context.direction = at.rtl ? "rtl" : "ltr"; context.textAlign = at.align === "center" ? "center" : at.align === "right" ? "right" : "left";
            const x = PAD_MM + (at.align === "center" ? at.width / 2 : at.align === "right" ? at.width : 0);
            context.fillText(at.text, x * PX_MM, (PAD_MM + baselineMm) * PX_MM);
            images.set(key, image = await pdf.embedPng(canvas.toDataURL("image/png")));
            canvas.width = canvas.height = 0;
          }
          page.drawImage(image, { x: (originMm + (at.left - PAD_MM) * MO_SCALE) * MM_PT, y: pageHeight - (at.top - PAD_MM + boxHeight) * MO_SCALE * MM_PT, width: boxWidth * MO_SCALE * MM_PT, height: boxHeight * MO_SCALE * MM_PT });
        };
        for (const field of MO_FORM_FIELDS[data.form].filter((f: Field) => f.side === side && data.values[f.id])) {
          const isBold = Boolean(field.bold);
          const { placed } = fitValue({ text: data.values[field.id], slots: field.slots, pt: field.pt, align: field.align, kind: field.kind }, (value, pt) => { measure.font = font(isBold, pt); return measure.measureText(value).width / PX_MM; });
          for (const at of placed) await draw(at, isBold);
        }
        if (side === "back" && data.request) {
          const height = boxHeight(data.request);
          page.drawImage(await requestImage(data.request), { x: (originMm + REQUEST_BOX.left * MO_SCALE) * MM_PT, y: pageHeight - (REQUEST_BOX.top[data.request.form] + height) * MO_SCALE * MM_PT, width: REQUEST_BOX.width * MO_SCALE * MM_PT, height: height * MO_SCALE * MM_PT });
        }
        if (side === "front" && data.form !== "mob" && data.strike) {
          for (const [x, y, w] of MO_STRIKES[data.form][data.strike]) {
            const lineY = pageHeight - y * MO_SCALE * MM_PT;
            page.drawLine({ start: { x: (originMm + x * MO_SCALE) * MM_PT, y: lineY }, end: { x: (originMm + (x + w) * MO_SCALE) * MM_PT, y: lineY }, thickness: 0.35 * MO_SCALE * MM_PT, color: rgb(0, 0, 0) });
          }
        }
      }
    }
  }
  // Whole forms are two-sided: ask the viewer to flip on the long edge and not to shrink the page. A viewer or printer may ignore this.
  if (forms) { const prefs = pdf.catalog.getOrCreateViewerPreferences(); prefs.setDuplex(Duplex.DuplexFlipLongEdge); prefs.setPrintScaling(PrintScaling.None); }
  const bytes = await pdf.save();
  return new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: "application/pdf" });
}

/** Right-to-left paragraphs, justified by word spacing, on a canvas of the request's box. */
function drawRequest(request: RedeliveryRequest, heightMm: number): string {
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(REQUEST_BOX.width * MO_SCALE * DPI_MM); canvas.height = Math.ceil(heightMm * MO_SCALE * DPI_MM);
  const context = canvas.getContext("2d")!, width = REQUEST_BOX.width * PX_MM;
  context.scale(canvas.width / width, canvas.height / (heightMm * PX_MM));
  context.direction = "rtl"; context.textAlign = "right"; context.fillStyle = context.strokeStyle = "#000";
  const font = (bold: boolean, mm: number) => `${bold ? 700 : 400} ${mm * PX_MM}px MoValueUrdu, Arial`;
  const { date, lines } = requestText(request);
  let top = 0;
  for (const { role, text } of lines) {
    const type = REQUEST_TYPE[role], step = type.mm * type.line * PX_MM;
    context.font = font(role !== "body", type.mm);
    const rows: string[] = [];
    for (const word of text.split(" ")) {
      const joined = rows.length ? `${rows[rows.length - 1]} ${word}` : word;
      if (rows.length && context.measureText(joined).width <= width) rows[rows.length - 1] = joined; else rows.push(word);
    }
    rows.forEach((row, i) => {
      const y = top + step * 0.72, gaps = row.split(" ").length - 1;
      context.wordSpacing = role === "body" && i < rows.length - 1 && gaps ? `${(width - context.measureText(row).width) / gaps}px` : "0px";
      if (role === "from") { context.textAlign = "left"; context.fillText(row, 0, y); context.textAlign = "right"; }
      else context.fillText(row, width, y);
      if (role === "heading") { context.lineWidth = 0.09 * PX_MM; context.strokeText(row, width, y); }
      context.wordSpacing = "0px";
      if (role === "heading" && i === 0) { context.font = font(false, REQUEST_TYPE.body.mm); context.textAlign = "left"; context.fillText(date, 0, y); context.textAlign = "right"; context.font = font(true, type.mm); }
      top += step;
    });
    top += type.after * PX_MM;
  }
  const url = canvas.toDataURL("image/png"); canvas.width = canvas.height = 0;
  return url;
}
