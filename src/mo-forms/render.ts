/**
 * Preview documents for the supplied forms (EPOST-MO-002). The artwork HTML is passed in by the caller (it is not stored here) and is drawn
 * unchanged. Physical output is the established one: A4 landscape, two halves of 148.5 x 210 mm, the same fit factor as the current engine.
 */
import { layoutArtwork } from "./artwork-layout.js";
import type { MoFormData } from "./data";
import { REQUEST_BOX, REQUEST_TYPE, requestText } from "./request";
import { MO_FORM_FIELDS, MO_STRIKES, type Field } from "./fields";

/** The established physical output, equal to the earlier engine's (tests/mo-forms.test.ts holds them equal). */
export const MO_FORM_GEOMETRY = Object.freeze({ halfWidthMm: 148.5, sheetHeightMm: 210, uniformScale: Math.min(148.5 / 148, 210 / 220) });
export const MO_ARTWORK = Object.freeze({ widthMm: 148, heightMm: 210 });
export const MO_SCALE = MO_FORM_GEOMETRY.uniformScale;
export const MO_OFFSET_MM = (MO_FORM_GEOMETRY.halfWidthMm - MO_ARTWORK.widthMm * MO_SCALE) / 2;

export type Face = "front" | "back";
const escape = (value: string) => value.replace(/[&<>"]/gu, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The two <section> pages of one supplied form, without its web-font links or locally installed font alias. */
export function artworkPages(html: string): readonly [string, string] {
  const pages = html.match(/<section\b[\s\S]*?<\/section>/gu);
  if (pages?.length !== 2 || /<script\b|<iframe\b|<img\b|\son\w+=/iu.test(pages.join(""))) throw new Error("MO_ARTWORK_UNEXPECTED");
  const own = pages.map((page) => layoutArtwork(page.replace(/'FormNastaleeq',/gu, "")));
  return [own[0], own[1]];
}

export const hasValues = (data: MoFormData, face: Face): boolean => (face === "back" && Boolean(data.request)) || MO_FORM_FIELDS[data.form].some((field: Field) => field.side === face && data.values[field.id]);

function values(data: MoFormData, face: Face): string {
  const fields = MO_FORM_FIELDS[data.form].filter((field: Field) => field.side === face);
  const boxes = fields.filter((field) => data.values[field.id]).map((field) =>
    `<div class="mo-value" data-field="${field.id}" data-kind="${field.kind}" data-pt="${field.pt}" data-align="${field.align}" data-bold="${field.bold ? 700 : 400}" data-slots="${escape(JSON.stringify(field.slots))}" data-text="${escape(data.values[field.id])}"></div>`);
  const strikes = face === "front" && data.form !== "mob" && data.strike
    ? MO_STRIKES[data.form][data.strike].map(([x, y, w]) => `<div class="mo-strike" style="left:${x}mm;top:${y}mm;width:${w}mm"></div>`) : [];
  return boxes.join("") + strikes.join("") + (face === "back" && data.request ? requestBlock(data.request) : "");
}

/** The re-delivery request as page text; the PDF draws the same lines (pdf.ts). */
function requestBlock(request: NonNullable<MoFormData["request"]>): string {
  const { date, lines } = requestText(request);
  const line = ({ role, text }: (typeof lines)[number]) => {
    const type = REQUEST_TYPE[role], style = `margin:0 0 ${type.after}mm;font-size:${type.mm}mm;line-height:${type.line};font-weight:${role === "body" ? 400 : 700}`;
    if (role === "heading") return `<p style="${style};display:flex;justify-content:space-between;align-items:center"><b style="-webkit-text-stroke:0.09mm #000">${escape(text)}</b><span style="font-size:${REQUEST_TYPE.body.mm}mm;font-weight:400">${escape(date)}</span></p>`;
    return `<p style="${style};text-align:${role === "from" ? "end" : "justify"}">${escape(text)}</p>`;
  };
  return `<div class="mo-request" dir="rtl" style="position:absolute;left:${REQUEST_BOX.left}mm;width:${REQUEST_BOX.width}mm;top:${REQUEST_BOX.top[request.form]}mm;color:#000;font-family:'MoValueUrdu',Arial,sans-serif">${lines.map(line).join("")}</div>`;
}

/** One half sheet (or a whole individual page): the artwork and its values share one scaled coordinate system. */
function half(data: MoFormData | null, pages: Readonly<Record<string, readonly [string, string]>>, face: Face): string {
  if (!data) return `<div class="mo-half"></div>`;
  if (data.blocked.length) throw new Error("MO_FORM_BLOCKED");
  return `<div class="mo-half"><div class="mo-form" data-form="${data.form}" style="left:${MO_OFFSET_MM}mm;transform:scale(${MO_SCALE})">${pages[data.form][face === "front" ? 0 : 1]}${values(data, face)}</div></div>`;
}

/** `halves` of one length 1 = an individual form; length 2 = the two-per-A4 sheet. */
export function previewDocument(halves: readonly (MoFormData | null)[], artwork: Readonly<Record<string, readonly [string, string]>>, face: Face, fontCss: string): string {
  return page(`Money Order preview ${face}`, halves.length, fontCss, halves.map((data) => half(data, artwork, face)).join(""), "overflow:hidden;height:210mm");
}

/** Every page of a batch in print order: each sheet's front, then its back, with the halves in the same places (as the approved imposition does). */
export function printDocument(sheets: readonly (readonly (MoFormData | null)[])[], artwork: Readonly<Record<string, readonly [string, string]>>, fontCss: string, valuesOnly = false): string {
  // Overprinting official stock: a side with nothing to print gets no page, so it cannot use up a form.
  const pages = sheets.flatMap((halves) => (["front", "back"] as const).filter((face) => !valuesOnly || halves.some((data) => data && hasValues(data, face))).map((face) => `<div class="mo-page">${halves.map((data) => half(data, artwork, face)).join("")}</div>`));
  return page("Money Orders", sheets[0]?.length ?? 2, fontCss, pages.join(""), "");
}

function page(title: string, halfCount: number, fontCss: string, body: string, bodyStyle: string): string {
  const width = halfCount * MO_FORM_GEOMETRY.halfWidthMm;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>${fontCss}
    @page{size:${width}mm ${MO_FORM_GEOMETRY.sheetHeightMm}mm;margin:0}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}
    html,body{margin:0;padding:0;width:${width}mm;background:#fff}body{direction:ltr;${bodyStyle}}
    body,.mo-page{display:flex}body:has(.mo-page){display:block}.mo-page{width:${width}mm;height:210mm;overflow:hidden;break-after:page}
    .mo-half{position:relative;flex:0 0 148.5mm;height:210mm;overflow:hidden}.mo-form{position:absolute;top:0;width:148mm;height:210mm;transform-origin:top left}
    section.page{width:148mm!important;height:210mm!important;overflow:hidden}
    .mo-line{position:absolute;white-space:pre;color:#000;font-family:Arial,'MoValueUrdu',sans-serif;unicode-bidi:plaintext}
    .mo-strike{position:absolute;height:0;border-top:0.35mm solid #000}
  </style></head><body>${body}</body></html>`;
}

export type Placed = Readonly<{ text: string; left: number; top: number; width: number; height: number; pt: number; align: string; rtl: boolean }>;
export type ValueSpec = Readonly<{ text: string; slots: readonly (readonly number[])[]; pt: number; align: string; kind: string }>;

/**
 * Places one value on its ruled lines (mm on the 148 x 210 form). The ONE fit rule of the preview, the print window and the PDF. Text is never cut:
 * it wraps onto the ruled lines and then gets smaller. `width` measures a string in mm at a point size.
 */
export function fitValue({ text, slots, pt: base, align, kind }: ValueSpec, width: (value: string, pt: number) => number): { placed: Placed[]; pt: number; fits: boolean } {
  const PT_MM = 25.4 / 72;
  if (kind === "digits") {
    const [x, y, w, h] = slots[0];
    return { placed: [...text].map((digit, i) => ({ text: digit, left: x + (i * w) / text.length, top: y, width: w / text.length, height: h, pt: base, align: "center", rtl: false })), pt: base, fits: true };
  }
  const rtl = (text.match(/[A-Za-z\u0600-\u06FF]/u)?.[0] ?? "A") >= "\u0600";
  const words = text.split(/\s+/u).filter(Boolean);
  for (let pt = base; pt >= 3; pt -= 0.25) {
    const lineHeight = pt * PT_MM * (rtl ? 1.55 : 1.18);
    // One line per ruled line at normal sizes; smaller text may put several lines on the same rule.
    const spaces = slots.flatMap(([x, y, w, h]) => { const n = Math.max(1, Math.floor(h / lineHeight)); return Array.from({ length: n }, (_, k) => ({ x, w, bottom: y + h - (n - 1 - k) * lineHeight })); });
    const lines: string[] = [""];
    let fits = true;
    for (const word of words) {
      const at = lines.length - 1, joined = lines[at] ? `${lines[at]} ${word}` : word;
      if (width(joined, pt) <= spaces[at].w - 0.6) { lines[at] = joined; continue; }
      if (lines[at] && lines.length < spaces.length && width(word, pt) <= spaces[lines.length].w - 0.6) { lines.push(word); continue; }
      fits = false;
      break;
    }
    if (!fits && pt - 0.25 >= 3) continue;
    // Below the floor the whole text is still shown on the last attempt and reported as not fitting.
    const shown = fits ? lines : [text];
    // The ruled line is the bottom of its slot: small text is lifted so that the rule does not run through it.
    const lift = Math.max(0, 0.9 - lineHeight * 0.22);
    return { pt, fits, placed: shown.map((content, i) => ({ text: content, left: spaces[i].x, top: spaces[i].bottom - lift - Math.min(lineHeight, spaces[i].bottom - lift), width: spaces[i].w, height: lineHeight, pt, align: align === "left" && rtl ? "right" : align, rtl })) };
  }
  return { placed: [], pt: base, fits: false };
}

/** Lays the values out inside a preview or print document. Returns the size used for each field so that very small text can be reported. */
export function layoutMoValues(root: Document = document): { field: string; form: string; pt: number; lines: number; fits: boolean }[] {
  const PT_MM = 25.4 / 72, PX_MM = 96 / 25.4;
  const context = root.createElement("canvas").getContext("2d")!;
  return [...root.querySelectorAll<HTMLElement>(".mo-value")].map((box) => {
    const bold = box.dataset.bold;
    const { placed, pt, fits } = fitValue({ text: box.dataset.text!, slots: JSON.parse(box.dataset.slots!) as number[][], pt: Number(box.dataset.pt), align: box.dataset.align!, kind: box.dataset.kind! },
      (value, size) => { context.font = `${bold} ${size * PT_MM * PX_MM}px Arial, MoValueUrdu`; return context.measureText(value).width / PX_MM; });
    for (const at of placed) {
      const line = root.createElement("div");
      line.className = "mo-line";
      line.textContent = at.text;
      line.dir = at.rtl ? "rtl" : "ltr";
      line.style.cssText = `font-weight:${bold};left:${at.left}mm;top:${at.top}mm;width:${at.width}mm;height:${at.height}mm;line-height:${at.height}mm;font-size:${at.pt}pt;text-align:${at.align}`;
      box.append(line);
    }
    return { field: box.dataset.field!, form: box.closest<HTMLElement>(".mo-form")!.dataset.form!, pt, lines: box.dataset.kind === "digits" ? 1 : placed.length, fits };
  });
}
