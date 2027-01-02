import type { PDFDocument, PDFPage } from "pdf-lib";
import { FIELDS, type ImportMapping, type Order } from "./types";
import { normalizeTrackingReference, trackingLabelDisplay } from "./tracking-rules";
import { normalizeWeight } from "./weight";
import { applySender, type SenderBinding, type SenderProfile } from "./sender";

export const TEMPLATE_VERSION = "epost-paper-presets-v5";
export const LABELS_PER_PAGE = 18;
export const LABEL_WIDTH_MM = 65;
export const LABEL_HEIGHT_MM = 44;
export const A4 = { width: 210, height: 297 } as const;
export const A4_LABEL_COLUMNS_MM = [6.5, 72.5, 138.5] as const;
export const A4_LABEL_ROWS_MM = [14, 59, 104, 149, 194, 239] as const;
export const MM_TO_POINTS = 72 / 25.4;
export type PaperPresetId = "A4" | "CUSTOM";
export type PaperPreset = {
  id: PaperPresetId;
  label: string;
  widthMm: number;
  heightMm: number;
  labelWidthMm: number;
  labelHeightMm: number;
  columns: 3;
  rows: 6;
  columnGapMm: number;
  rowGapMm: number;
  columnStartsMm: readonly number[];
  rowStartsMm: readonly number[];
  marginWarning?: string;
  /** LP-088: CUSTOM sheet uses ONE compact label layout inside the common printer-safe rectangle (identical in all 18 slots). */
  safeFrame?: boolean;
};
export const PAPER_PRESETS = {
  A4: {
    id: "A4", label: "A4 · 65 × 44 mm labels", widthMm: 210, heightMm: 297,
    labelWidthMm: 65, labelHeightMm: 44, columns: 3, rows: 6,
    columnGapMm: 1, rowGapMm: 1, columnStartsMm: A4_LABEL_COLUMNS_MM,
    rowStartsMm: A4_LABEL_ROWS_MM,
  },
  CUSTOM: {
    id: "CUSTOM", label: "Custom · 190.5 × 254 mm · 63 × 42 mm labels", widthMm: 190.5, heightMm: 254, safeFrame: true,
    labelWidthMm: 63, labelHeightMm: 42, columns: 3, rows: 6,
    columnGapMm: 0.5, rowGapMm: 0.333, columnStartsMm: [0.25, 63.75, 127.25],
    rowStartsMm: [0.1675, 42.5005, 84.8335, 127.1665, 169.4995, 211.8325],
    marginWarning: "This custom sheet leaves only 0.25 mm side and 0.1675 mm top/bottom margins. Use only printer hardware that supports near-edge printing; driver clipping may occur.",
  },
} as const satisfies Record<PaperPresetId, PaperPreset>;
export function getPaperPreset(id: PaperPresetId = "A4"): PaperPreset {
  return PAPER_PRESETS[id];
}
export function pagePoints(preset: PaperPreset = PAPER_PRESETS.A4) {
  return { width: preset.widthMm * MM_TO_POINTS, height: preset.heightMm * MM_TO_POINTS };
}
export const A4_POINTS = {
  width: A4.width * MM_TO_POINTS,
  height: A4.height * MM_TO_POINTS,
} as const;

export function addA4Page(pdf: PDFDocument, preset: PaperPreset = PAPER_PRESETS.A4): PDFPage {
  const size = pagePoints(preset);
  return pdf.addPage([size.width, size.height]);
}

export function normalizeHeader(value: unknown): string {
  return String(value ?? "").trim().toLocaleLowerCase().replace(/[._-]+/g, " ").replace(/\s+/g, " ");
}

export function findAmbiguousMappings(headers: string[]): Array<{ key: keyof ImportMapping; label: string; headers: string[] }> {
  return FIELDS.flatMap((field) => {
    const matches = headers.filter((header) => field.aliases.some((alias) => normalizeHeader(alias) === normalizeHeader(header)));
    return matches.length > 1 ? [{ key: field.key, label: field.label, headers: matches }] : [];
  });
}

/**
 * Repeated column names are renamed "Name (2)", "Name (3)" so each column stays selectable. `duplicates` lists every ambiguous
 * name; those are never auto-mapped, so the customer has to choose the column explicitly.
 */
export function dedupeHeaders(headers: string[]): { headers: string[]; duplicates: string[] } {
  const taken = new Set<string>();
  const duplicates = new Set<string>();
  const result = headers.map((header) => {
    if (!header) return header;
    const base = normalizeHeader(header);
    let name = header;
    for (let copy = 2; taken.has(normalizeHeader(name)); copy += 1) {
      name = `${header} (${copy})`;
      duplicates.add(base);
    }
    taken.add(normalizeHeader(name));
    return name;
  });
  return { headers: result, duplicates: result.filter((name) => duplicates.has(normalizeHeader(name.replace(/ \(\d+\)$/u, "")))) };
}

export function detectMapping(headers: string[], ambiguous: readonly string[] = []): ImportMapping {
  const mapping = Object.fromEntries(FIELDS.map(({ key }) => [key, ""])) as ImportMapping;
  for (const field of FIELDS) {
    const matches = headers.filter((candidate) => field.aliases.some((alias) => normalizeHeader(alias) === normalizeHeader(candidate)));
    if (matches.length === 1 && !ambiguous.includes(matches[0])) mapping[field.key] = matches[0];
  }
  return mapping;
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i + 1] === '"') { cell += '"'; i += 1; }
      else quoted = !quoted;
    } else if (char === "," && !quoted) { row.push(cell); cell = ""; }
    else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell); cell = "";
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
    } else cell += char;
  }
  if (quoted) throw new Error("CSV_UNCLOSED_QUOTE");
  row.push(cell);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}

export function safeContactRemoval(address: string, phone: string): { address: string; removed: boolean } {
  const candidate = phone.trim();
  if (!candidate || candidate.length < 7) return { address, removed: false };
  const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(^|[\\s,;])${escaped}(?=$|[\\s,;])`).exec(address);
  if (!match) return { address, removed: false };
  const cleaned = (address.slice(0, match.index) + match[0].replace(candidate, "") + address.slice(match.index + match[0].length))
    .replace(/\s+([,;])/g, "$1").replace(/([,;])\s*([,;])/g, "$1").replace(/^[\s,;]+|[\s,;]+$/g, "").replace(/\s{2,}/g, " ");
  return { address: cleaned, removed: true };
}

/** Collapse spreadsheet-only layout whitespace for display while retaining the raw source separately. */
const ADDRESS_TERMS = new Map([
  ["house", "House"], ["street", "Street"], ["road", "Road"], ["rd", "Rd"], ["lane", "Lane"],
  ["main", "Main"], ["block", "Block"], ["sector", "Sector"], ["phase", "Phase"], ["colony", "Colony"], ["town", "Town"],
  ["city", "City"], ["village", "Village"], ["district", "District"], ["apartment", "Apartment"],
  ["flat", "Flat"], ["plot", "Plot"], ["near", "Near"], ["opposite", "Opposite"],
]);

export function normalizeAddressText(value: string): string {
  return value
    .replace(/[\t\r\n]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .replace(/\b[A-Za-z]+\b/gu, (word) => ADDRESS_TERMS.get(word.toLowerCase()) ?? word);
}

export function normalizePakistaniPhone(value: string): string | undefined {
  const compact = value.trim().replace(/[\s().\-/–—,:;]/gu, "");
  if (!/^\+?\d+$/u.test(compact)) return undefined;
  if (/^03\d{9}$/u.test(compact)) return compact;
  if (/^3\d{9}$/u.test(compact)) return `0${compact}`;
  const international = /^(?:\+?92)(3\d{9})$/u.exec(compact);
  return international ? `0${international[1]}` : undefined;
}

function monthStamp(value: unknown, date1904: boolean): string {
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    const day = String(value.getUTCDate()).padStart(2, "0");
    const month = String(value.getUTCMonth() + 1).padStart(2, "0");
    const year = String(value.getUTCFullYear()).slice(-2);
    return `${day}-${month}-${year}`;
  }
  if (typeof value === "number" && Number.isFinite(value) && value >= (date1904 ? 0 : 1) && value <= 2_958_465) {
    const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
    const date = new Date(epoch + Math.floor(value) * 86_400_000);
    if (Number.isFinite(date.getTime())) {
      const day = String(date.getUTCDate()).padStart(2, "0");
      const month = String(date.getUTCMonth() + 1).padStart(2, "0");
      const year = String(date.getUTCFullYear()).slice(-2);
      return `${day}-${month}-${year}`;
    }
  }
  return textValue(value);
}

function textValue(value: unknown): string {
  return value === null || value === undefined ? "" : String(value).trim();
}

export function normalizeRows(headers: string[], rows: unknown[][], mapping: ImportMapping, sourceIsCsv = false, date1904 = false, sender?: { binding: SenderBinding; profile: SenderProfile | undefined }): Order[] {
  // A column without a name must never answer for a field that has no column (EPOST-007A).
  const headerIndex = new Map(headers.map((header, index) => [header, index] as const).filter(([header]) => header !== ""));
  const orders = rows.map((cells, index) => {
    const value = (key: keyof ImportMapping): string => {
      const mapped = mapping[key];
      const column = headerIndex.get(mapped);
      return column === undefined ? "" : textValue(cells[column]);
    };
    const order: Order = {
      rowNumber: index + 2, serial: value("serial"), orderId: value("orderId"), orderDate: sourceIsCsv ? value("orderDate") : monthStamp(cells[headerIndex.get(mapping.orderDate) ?? -1], date1904), name: value("name"), email: value("email"), phone: value("phone"), mobile2: value("mobile2"), whatsapp: value("whatsapp"),
      address: normalizeAddressText(value("address")), sourceAddress: value("address"), facebookName: value("facebookName"), tracking: value("tracking"), cod: value("cod"),
      product: value("product"), weight: normalizeWeight(value("weight"), mapping.weight), city: value("city"), province: value("province"), landmark: value("landmark"), reforward: value("reforward"),
      senderName: value("senderName"), senderAddress: value("senderAddress"), warnings: [],
    };
    if (value("weight") && !order.weight) order.warnings.push("Weight was not used: give it in grams or kg, with the unit in the value or the column name.");
    if (!sourceIsCsv && order.phone && typeof cells[headerIndex.get(mapping.phone) ?? -1] === "number") order.warnings.push("Phone cell was numeric; verify leading zeros against the original source.");
    const importedPhone = order.phone;
    const deduped = safeContactRemoval(order.address, importedPhone);
    if (deduped.removed) {
      order.address = deduped.address;
      order.warnings.push("Exact contact match removed from displayed address; original source is retained in the editor.");
    }
    const normalizedPhone = normalizePakistaniPhone(importedPhone);
    if (normalizedPhone) order.phone = normalizedPhone;
    else if (importedPhone) order.warnings.push("Contact number is invalid; enter a Pakistani mobile number with 11 digits.");
    if (!order.name) order.warnings.push("Receiver name is required.");
    if (!order.phone) order.warnings.push("Contact number is missing.");
    if (!order.address) order.warnings.push("Delivery address is required.");
    if (!order.tracking) order.warnings.push("Tracking number is missing; barcode cannot be generated.");
    if (!order.city || !order.province) order.warnings.push("Destination city or province is missing; confirm before printing.");
    if (order.tracking.trim()) {
      const display = trackingLabelDisplay(order.tracking, order.cod);
      if (display.error) order.warnings.push(display.error);
    }
    return order;
  });
  if (sender) applySender(orders, mapping, sender.binding, sender.profile);
  for (const order of orders) {
    if (!order.senderName) order.warnings.push("Sender name is missing.");
    if (!order.senderAddress) order.warnings.push("Sender address is missing.");
  }
  const phones = new Map<string, number[]>(), tracks = new Map<string, number[]>();
  orders.forEach((order, index) => {
    const phone = normalizePakistaniPhone(order.phone) ?? order.phone.replace(/\D/g, "");
    const tracking = normalizeTrackingReference(order.tracking);
    if (phone) { const group = phones.get(phone); if (group) group.push(index); else phones.set(phone, [index]); }
    if (tracking) { const group = tracks.get(tracking); if (group) group.push(index); else tracks.set(tracking, [index]); }
  });
  for (const group of phones.values()) if (group.length > 1) group.forEach((index) => orders[index].warnings.push("Duplicate contact number."));
  for (const group of tracks.values()) if (group.length > 1) group.forEach((index) => orders[index].warnings.push("Duplicate tracking number."));
  return orders;
}

export function pageForIndex(index: number): { page: number; slot: number } {
  if (!Number.isInteger(index) || index < 0) throw new Error("LABEL_INDEX_INVALID");
  return { page: Math.floor(index / LABELS_PER_PAGE) + 1, slot: index % LABELS_PER_PAGE };
}

export function pagesForCount(count: number, startPosition = 1): number {
  if (!Number.isInteger(count) || count < 0 || !Number.isInteger(startPosition) || startPosition < 1 || startPosition > LABELS_PER_PAGE) throw new Error("SHEET_POSITION_INVALID");
  return count === 0 ? 0 : Math.ceil((startPosition - 1 + count) / LABELS_PER_PAGE);
}

/**
 * The one text fitter of every label output. `fits` says whether the text fits the approved layout (its box, at minFont or larger).
 * The returned lines always hold the whole text (EPOST-007C): when it does not fit, it is wrapped and printed smaller, never cut or dropped.
 */
export function fitText(ctx: CanvasRenderingContext2D, value: string, width: number, height: number, options: { maxFont: number; minFont: number; lineHeight?: number; bold?: boolean; fontFamily?: string; noWrap?: boolean }): { fontSize: number; lines: string[]; fits: boolean } {
  // Label text is drawn without kerning in every output (the PDF base-14 fonts do not kern), so widths measured here match all three.
  ctx.fontKerning = "none";
  const words = value.trim().split(/\s+/).filter(Boolean);
  const lineHeight = options.lineHeight ?? 1.15;
  if (options.noWrap) {
    for (let size = options.maxFont; size >= options.minFont; size -= 0.25) {
      ctx.font = `${options.bold ? "700 " : ""}${size}px ${options.fontFamily ?? "Arial"}`;
      if (ctx.measureText(value).width <= width && size * lineHeight <= height)
        return { fontSize: size, lines: [value], fits: true };
    }
  }
  const wrap = (size: number) => {
    ctx.font = `${options.bold ? "700 " : ""}${size}px ${options.fontFamily ?? "Arial"}`;
    const lines: string[] = [];
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= width) {
        current = candidate;
        continue;
      }
      if (current) lines.push(current);
      current = "";
      const characters = typeof Intl.Segmenter === "function"
        ? [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(word)].map((item) => item.segment)
        : [...word];
      for (const character of characters) {
        if (ctx.measureText(current + character).width > width && current) {
          lines.push(current);
          current = character;
        } else current += character;
      }
    }
    if (current) lines.push(current);
    return lines;
  };
  if (!options.noWrap) {
    for (let size = options.maxFont; size >= options.minFont; size -= 0.25) {
      const lines = wrap(size);
      if (lines.length * lineHeight * size <= height) return { fontSize: size, lines, fits: true };
    }
    const lines = wrap(options.minFont);
    if (lines.length * lineHeight * options.minFont <= height) return { fontSize: options.minFont, lines, fits: true };
  }
  // Longer than the approved layout holds: the largest size at which all of it is inside the box.
  for (let size = options.maxFont; ; size = size > 1 ? size - 0.25 : size * 0.8) {
    const lines = wrap(size);
    if (size < 0.01 || (lines.length * lineHeight * size <= height && lines.every((line) => ctx.measureText(line).width <= width))) return { fontSize: size, lines, fits: false };
  }
}

export function safeCsvCell(value: string): string {
  const safe = /^[\s\u0000-\u001f]*[=+\-@]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function labelBox(index: number, startPosition = 1, preset: PaperPreset = PAPER_PRESETS.A4): { x: number; y: number; page: number; slot: number } {
  if (!Number.isInteger(startPosition) || startPosition < 1 || startPosition > LABELS_PER_PAGE) throw new Error("SHEET_POSITION_INVALID");
  const absolute = startPosition - 1 + index;
  const slot = absolute % LABELS_PER_PAGE;
  const col = slot % preset.columns, row = Math.floor(slot / preset.columns);
  return { x: preset.columnStartsMm[col], y: preset.rowStartsMm[row], page: Math.floor(absolute / LABELS_PER_PAGE) + 1, slot };
}
