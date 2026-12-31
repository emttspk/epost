import {
  LABEL_HEIGHT_MM,
  LABEL_WIDTH_MM,
  PAPER_PRESETS,
  type PaperPreset,
  fitText,
} from "./engine";

const PX_PER_MM = 96 / 25.4;
const ARABIC_SCRIPT = /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]/u;
const NON_LATIN = /[^\u0000-\u00ff]/u;
const ARABIC_FONT = '"Noto Naskh Arabic", Arial, sans-serif';

export const CODE128_LAYOUT = {
  moduleWidthPx: 2,
  heightPx: 82,
  horizontalQuietZonePx: 10,
  verticalQuietZonePx: 1,
  minimumModuleMm: 0.19,
} as const;

/** Printed tracking value: larger than the pre-LP-086 9 px / 2 mm box (≈5.6 pt effective). */
export const TRACKING_TEXT_FONT_PX = { max: 13, min: 6.5 } as const;
/** Em-box line height: keeps the large tracking glyph box inside its field (and the printer safe edge) on screen, in print and in PDF. */
export const TRACKING_TEXT_LINE_HEIGHT = 1.16;
export const CONTACT_TEXT_PADDING_MM = 0.9;

/**
 * LP-087: every text fit parameter in ONE table. The DOM (Preview and Image Print), the PDF and the print blocker all read it, so a
 * field can never be fitted with different limits, weights or line heights in different outputs. Weights are limited to regular and
 * bold (700) because the PDF's Helvetica-Bold is metrically Arial Bold: CSS 800/900 would render in Arial Black on Windows.
 */
export const TEXT_FIT = {
  tracking: { max: 13, min: 6.5, bold: true, wrap: false, lineHeight: 1.16 },
  reference: { max: 11, min: 8, bold: false, wrap: false, lineHeight: 1 },
  product: { max: 10, min: 6.5, bold: true, wrap: false, lineHeight: 1 },
  weight: { max: 8, min: 6, bold: true, wrap: false, lineHeight: 1 },
  vplPrefix: { max: 6.5, min: 5.5, bold: true, wrap: false, lineHeight: 0.95 },
  city: { max: 15, expandedMax: 20, arabicMax: 10.5, min: 7, bold: true, wrap: true, lineHeight: 0.95 },
  province: { max: 9.5, min: 6, bold: true, wrap: false },
  receiver: { max: 12, min: 9, bold: true, wrap: true, lineHeight: 1 },
  address: { max: 11, min: 8, bold: false, wrap: true, lineHeight: 1.08 },
  nearby: { max: 9.5, min: 7.5, bold: true, wrap: false, lineHeight: 1 },
  landmark: { max: 9.5, min: 7.5, bold: true, wrap: true, lineHeight: 1 },
  contact: { max: 12, min: 9, bold: true, wrap: false, lineHeight: 1 },
  toTag: { max: 12, min: 10, bold: true, wrap: false, lineHeight: 1 },
  productLabel: { max: 7.5, min: 6.5, bold: true, wrap: false, lineHeight: 1 },
  footerFrom: { max: 12, min: 9, bold: true, wrap: false, lineHeight: 1 },
  footerSender: { max: 10, min: 6.5, bold: true, wrap: false, lineHeight: 1 },
  footerAddress: { max: 8, min: 6.5, bold: false, wrap: false, lineHeight: 1 },
  amount: { max: 20, min: 8 },
} as const;
/** Fixed (not fitted) caption size in CSS px, scaled by the slot's font scale. */
export const FIELD_HEADING_FONT_PX = 6.3;
export const FIELD_HEADING_COLOR = "#4f554e";
/** Horizontal paddings and insets (mm at 65 x 44 scale) shared by CSS and PDF. */
export const TRACKING_PADDING_MM = 0.2;
export const TO_TAG_PADDING_MM = 1.0;
export const FOOTER_FROM_PADDING_MM = 0.6;
export const PROVINCE_PILL_PADDING_X_MM = 1.6;
export const PROVINCE_PILL_PADDING_Y_MM = 0.15;
export const PROVINCE_PILL_RADIUS_MM = 1.2;
/** Caption and value rows inside the Order ID / Contact boxes (mm at 44 mm label height). */
export const FIELD_HEADING_BOX_MM = { top: 0.1, height: 1.3 };
export const FIELD_VALUE_TOP_MM = 1.35;
/** Ascent/descent of Arial/Helvetica as fractions of the font size; baseline = line top + size * (lineHeight / 2 + (ASCENT - DESCENT) / 2). */
export const FONT_ASCENT = 0.905;
export const FONT_DESCENT = 0.212;
/**
 * Baseline of line `lineIndex` (px from the top of the text block) the way Chrome lays it out: ascent and descent are rounded to whole
 * pixels, the leftover line height is split evenly above and below. Shared by the PDF so its text sits where the DOM's does.
 */
export function chromeBaselinePx(fontPx: number, lineHeight: number, lineIndex: number): number {
  const ascent = Math.round(FONT_ASCENT * fontPx), descent = Math.round(FONT_DESCENT * fontPx);
  const line = lineHeight * fontPx;
  return lineIndex * line + (line - (ascent + descent)) / 2 + ascent;
}

export { A4_LABEL_COLUMNS_MM, A4_LABEL_ROWS_MM } from "./engine";

export function usesArabicScript(text: string): boolean {
  return ARABIC_SCRIPT.test(text);
}

export function usesComplexScript(text: string): boolean {
  return NON_LATIN.test(text);
}

export function labelFontFamily(text: string): string {
  return usesArabicScript(text) ? ARABIC_FONT : "Arial, sans-serif";
}

export function formatVpl(value: string): string {
  const amount = value.trim()
    .replace(/^(?:(?:VPL|COD|Rs\.?)\s*)+/i, "")
    .replace(/\s*\/\-\s*$/, "");
  return amount ? `VPL ${amount}/-` : "VPL AMOUNT NEEDED";
}

export const LABEL_LAYOUT = {
  widthMm: LABEL_WIDTH_MM,
  heightMm: LABEL_HEIGHT_MM,
  outline: { x: 0.4, y: 0.4, width: 64.2, height: 43.2, radius: 1, stroke: 0.2 },
  trackingText: { x: 1.0, y: 0.6, width: 32.8, height: 3.6 },
  barcode: { x: 1.0, y: 4.2, width: 32.8, height: 10.0 },
  trackingDivider: { x: 34.0, y: 0.5, width: 0.25, height: 14.0 },
  vpl: { x: 44.4, y: 0.5, width: 19.4, height: 7.0 },
  // On the row of the VPL/VPP/COD caption, between the barcode column and the amount box (owner, EPOST-MO-004).
  weight: { x: 35.0, y: 0.8, width: 8.8, height: 2.4 },
  destination: { x: 34.7, y: 7.7, width: 29, height: 6.8 },
  city: { x: 35.1, y: 7.9, width: 28.2, height: 4.0 },
  province: { x: 35.1, y: 12.1, width: 28.2, height: 2.4 },
  orderProduct: { x: 1.3, y: 14.8, width: 62.4, height: 4.7 },
  orderId: { x: 1.3, y: 14.8, width: 30.8, height: 4.7 },
  contactDivider: { x: 32.5, y: 15.0, width: 0.25, height: 4.3 },
  contact: { x: 33.1, y: 14.8, width: 30.6, height: 4.7 },
  contactIcon: { x: 33.9, y: 15.3, width: 2.18, height: 3.7 },
  to: { x: 1.3, y: 19.8, width: 62.4, height: 15.8, radius: 1 },
  toTag: { x: 1.8, y: 20.1, width: 7.1, height: 2.8 },
  name: { x: 9.5, y: 20.1, width: 53.5, height: 2.8 },
  address: { x: 9.5, y: 23.2, width: 53.5, height: 7.7 },
  nearbyLabel: { x: 2, y: 31.2, width: 10.5, height: 3.5 },
  landmark: { x: 12.8, y: 31.2, width: 49.5, height: 3.5 },
  product: { x: 1.3, y: 35.9, width: 62.4, height: 3.1 },
  productLabel: { x: 2, y: 36.05, width: 8.5, height: 2.7 },
  productValue: { x: 11, y: 36.05, width: 52, height: 2.7 },
  footer: { x: 1.3, y: 39.2, width: 62.4, height: 4.2 },
  footerFrom: { x: 1.6, y: 39.65, width: 9.0, height: 3.3 },
  footerSender: { x: 11.1, y: 39.6, width: 18.8, height: 3.4 },
  footerDivider: { x: 30.4, y: 39.6, width: 0.25, height: 3.3 },
  footerAddress: { x: 31.2, y: 39.65, width: 31.8, height: 3.3 },
} as const;

/** Mobile-phone icon that replaces the "Contact Number" caption (shared by the DOM SVG and the PDF vector drawing; viewBox units). */
export const CONTACT_ICON = {
  viewWidth: 10, viewHeight: 17, radius: 1.7,
  screen: { x: 1.5, y: 2.4, width: 7, height: 10.6 },
  dot: { cx: 5, cy: 14.9, r: 0.85 },
} as const;

export type BoxMm = { x: number; y: number; width: number; height: number };
export type LabelBoxesBase = {
  [Key in Exclude<keyof typeof LABEL_LAYOUT, "widthMm" | "heightMm">]: BoxMm;
};

export type LabelBoxes = LabelBoxesBase;

type FrameBoxName = Exclude<keyof typeof LABEL_LAYOUT, "widthMm" | "heightMm" | "outline">;

/**
 * LP-088 uniform safe-frame layout (CUSTOM sheet). ONE compact table in millimetres, relative to the frame origin, used identically for all 18
 * slots: every block has the same X/Y, width, height and padding inside every label regardless of column or row. The frame itself is placed at
 * the same label coordinates in every slot (see safeFrameRect), so the printer's non-imageable sheet edge only decides the size of the common
 * rectangle, never a per-slot offset. Vertical budget (31.7 mm): tracking 2.9 + barcode 8.25 | order/contact 3.8 | To 11.7 | product 2.2 | footer 2.3.
 */
export const SAFE_FRAME_LAYOUT: Record<FrameBoxName, BoxMm> & { designWidthMm: number; designHeightMm: number } = {
  designWidthMm: 53.0,
  designHeightMm: 31.7,
  trackingText: { x: 0.0, y: 0.1, width: 29.9, height: 2.9 },
  barcode: { x: 0.0, y: 3.0, width: 29.9, height: 8.25 },
  trackingDivider: { x: 30.2, y: 0.1, width: 0.25, height: 11.1 },
  vpl: { x: 30.8, y: 0.1, width: 22.2, height: 5.4 },
  // No free space beside the amount box in this compact layout: the tracking text gives up the room, only on a label that has a weight.
  weight: { x: 22.4, y: 0.15, width: 7.5, height: 2.3 },
  destination: { x: 30.8, y: 5.6, width: 22.2, height: 5.65 },
  city: { x: 31.1, y: 5.75, width: 21.6, height: 3.3 },
  province: { x: 31.1, y: 9.2, width: 21.6, height: 2.0 },
  orderProduct: { x: 0.0, y: 11.4, width: 53.0, height: 3.8 },
  orderId: { x: 0.0, y: 11.4, width: 26.1, height: 3.8 },
  contactDivider: { x: 27.2, y: 11.55, width: 0.25, height: 3.5 },
  contact: { x: 27.7, y: 11.4, width: 25.3, height: 3.8 },
  contactIcon: { x: 28.5, y: 11.8, width: 1.76, height: 3.0 },
  to: { x: 0.0, y: 15.3, width: 53.0, height: 11.7 },
  toTag: { x: 0.5, y: 15.4, width: 6.3, height: 2.4 },
  name: { x: 7.5, y: 15.45, width: 45.2, height: 2.3 },
  address: { x: 0.5, y: 17.95, width: 52.0, height: 6.43 },
  nearbyLabel: { x: 0.5, y: 24.55, width: 9.2, height: 2.2 },
  landmark: { x: 10.0, y: 24.55, width: 42.7, height: 2.2 },
  product: { x: 0.0, y: 27.1, width: 53.0, height: 2.2 },
  productLabel: { x: 0.5, y: 27.2, width: 7.4, height: 2.0 },
  productValue: { x: 8.4, y: 27.2, width: 44.3, height: 2.0 },
  footer: { x: 0.0, y: 29.4, width: 53.0, height: 2.3 },
  footerFrom: { x: 0.4, y: 29.45, width: 7.8, height: 2.2 },
  footerSender: { x: 9.0, y: 29.45, width: 15.6, height: 2.2 },
  footerDivider: { x: 25.6, y: 29.45, width: 0.25, height: 2.2 },
  footerAddress: { x: 26.4, y: 29.45, width: 26.2, height: 2.2 },
};

/** Padding/inset unit of the safe-frame layout (the old per-slot scale × preset ratio, now one constant for every slot). */
export const SAFE_FRAME_UNIT = { x: 0.911, y: 0.836 } as const;
/** Fit limits (TEXT_FIT max/min) are multiplied by this in the safe-frame layout, same value for every slot. */
export const SAFE_FRAME_FONT_SCALE = 0.876;

/** Padding/inset unit (mm per layout unit) for a preset: preset ratio for the legacy scaled layout, a constant for the safe frame. */
export function layoutUnit(preset: PaperPreset): { x: number; y: number } {
  return preset.safeFrame ? SAFE_FRAME_UNIT : { x: preset.labelWidthMm / LABEL_WIDTH_MM, y: preset.labelHeightMm / LABEL_HEIGHT_MM };
}

/** Geometry constants that depend on the layout mode, all in final millimetres. */
export function layoutParams(preset: PaperPreset) {
  const u = layoutUnit(preset);
  const frame = Boolean(preset.safeFrame);
  return {
    unitX: u.x, unitY: u.y,
    vplPrefixHeight: frame ? 1.3 : 1.6 * u.y, vplAmountTop: frame ? 1.5 : 1.8 * u.y, vplAmountHeight: frame ? 3.7 : 5 * u.y,
    expandedHeight: frame ? 11.15 : 14 * u.y, expandedCityHeight: frame ? 6.1 : 7.4 * u.y, zoneBottom: frame ? 11.25 : 14.5 * u.y,
    cityFallback: frame ? 3.9 : 4.4 * u.y, cityFallbackExpanded: frame ? 5.2 : 5.6 * u.y,
    nameFallbackHeight: 4.25 * u.y,
  };
}

/** Sub-boxes of the VPL/VPP capsule (prefix caption and amount line), shared by DOM and PDF. */
export function vplContentBoxes(preset: PaperPreset): { prefix: BoxMm; amount: BoxMm } {
  const { vpl } = labelBoxes(preset);
  const p = layoutParams(preset);
  return {
    prefix: { x: vpl.x + 0.3 * p.unitX, y: vpl.y + 0.1 * p.unitY, width: vpl.width - 0.6 * p.unitX, height: p.vplPrefixHeight },
    amount: { x: vpl.x + 0.3 * p.unitX, y: vpl.y + p.vplAmountTop, width: vpl.width - 0.6 * p.unitX, height: p.vplAmountHeight },
  };
}

/** Outline of the label itself: always the calibrated, untransformed label-coordinate outline. */
function scaledOutline(preset: PaperPreset): BoxMm {
  const o = LABEL_LAYOUT.outline;
  const scaleX = preset.labelWidthMm / LABEL_WIDTH_MM, scaleY = preset.labelHeightMm / LABEL_HEIGHT_MM;
  return { x: o.x * scaleX, y: o.y * scaleY, width: o.width * scaleX, height: o.height * scaleY };
}

export function labelBoxes(preset: PaperPreset = PAPER_PRESETS.A4): LabelBoxes {
  if (preset.safeFrame) {
    const { designWidthMm: _w, designHeightMm: _h, ...frame } = SAFE_FRAME_LAYOUT;
    return { outline: scaledOutline(preset), ...frame } as LabelBoxes;
  }
  const { widthMm: _width, heightMm: _height, ...boxes } = LABEL_LAYOUT;
  const scaleX = preset.labelWidthMm / LABEL_WIDTH_MM;
  const scaleY = preset.labelHeightMm / LABEL_HEIGHT_MM;
  return Object.fromEntries(Object.entries(boxes).map(([key, box]) => [key, {
    x: box.x * scaleX, y: box.y * scaleY, width: box.width * scaleX, height: box.height * scaleY,
  }])) as LabelBoxes;
}

export const HP_P2055_IMAGEABLE_EDGE_MM = 4.233;
export const HP_P2055_PRINT_ALLOWANCE_MM = 1;
export const HP_P2055_SAFE_EDGE_MM = HP_P2055_IMAGEABLE_EDGE_MM + HP_P2055_PRINT_ALLOWANCE_MM;

export type LabelContentTransform = { offsetX: number; offsetY: number; scaleX: number; scaleY: number };

const IDENTITY_LABEL_CONTENT_TRANSFORM: LabelContentTransform = { offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1 };

/** Content stays this far inside the label's own border so inner boxes never touch or cross it. */
export const LABEL_BORDER_CLEARANCE_MM = 0.4;
export const TEXT_EM_ALLOWANCE_MM = 0.35;

/**
 * LP-088: the largest content rectangle, in label coordinates, that is printable in EVERY slot of the sheet. A slot's own interval is bounded by
 * the label's inner border clearance and, only for the sheet's outer columns/rows, by the printer's non-imageable edge measured from the SHEET
 * edge. The common rectangle is the intersection over all slots, so it is the same for every label (the physical constraint is reported, not hidden).
 */
export function safeFrameRect(preset: PaperPreset): BoxMm {
  const outline = scaledOutline(preset);
  const inner = {
    left: outline.x + LABEL_BORDER_CLEARANCE_MM, right: outline.x + outline.width - LABEL_BORDER_CLEARANCE_MM,
    top: outline.y + LABEL_BORDER_CLEARANCE_MM, bottom: outline.y + outline.height - LABEL_BORDER_CLEARANCE_MM,
  };
  const axis = (count: number, starts: readonly number[], pageSize: number, low: number, high: number): [number, number] => {
    let lo = low, hi = high;
    for (let index = 0; index < count; index += 1) {
      const start = starts[index];
      if (start === undefined) throw new Error("LABEL_SLOT_INVALID");
      if (index === 0) lo = Math.max(lo, HP_P2055_SAFE_EDGE_MM - start);
      if (index === count - 1) hi = Math.min(hi, pageSize - HP_P2055_SAFE_EDGE_MM - start);
    }
    return [lo, hi];
  };
  const [x0, x1] = axis(preset.columns, preset.columnStartsMm, preset.widthMm, inner.left, inner.right);
  const [y0, y1] = axis(preset.rows, preset.rowStartsMm, preset.heightMm, inner.top, inner.bottom);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/**
 * LP-088 shared geometry model. On the CUSTOM sheet EVERY slot receives the SAME transform: scale 1 and the one offset that centres the compact
 * safe-frame layout in the common safe rectangle. No column- or row-dependent repositioning exists. Other presets (and CUSTOM with the safe-area
 * option off) use the identity transform on the scaled A4 layout. Paper, cell positions, gaps and the MediaBox are never touched.
 */
export function labelContentTransform(preset: PaperPreset, slot: number): LabelContentTransform {
  if (!Number.isInteger(slot) || slot < 0 || slot >= preset.rows * preset.columns) throw new Error("LABEL_SLOT_INVALID");
  if (!preset.safeFrame) return IDENTITY_LABEL_CONTENT_TRANSFORM;
  const rect = safeFrameRect(preset);
  const spareX = rect.width - SAFE_FRAME_LAYOUT.designWidthMm, spareY = rect.height - SAFE_FRAME_LAYOUT.designHeightMm;
  if (spareX < -1e-9 || spareY < -1e-9) throw new Error("PRINT_SAFE_AREA_UNAVAILABLE");
  // Centred horizontally. Vertically the spare is placed above the content (minus a 0.03 mm bottom reserve): the topmost glyph em box rises above its field, the bottom text never does.
  return { offsetX: rect.x + spareX / 2, offsetY: rect.y + Math.max(spareY / 2, spareY - 0.03), scaleX: 1, scaleY: 1 };
}

export function transformLabelContentBox(box: BoxMm, transform: LabelContentTransform): BoxMm {
  return {
    x: transform.offsetX + box.x * transform.scaleX,
    y: transform.offsetY + box.y * transform.scaleY,
    width: box.width * transform.scaleX,
    height: box.height * transform.scaleY,
  };
}

export type ResolvedLabelGeometry = {
  transform: LabelContentTransform;
  /** Font scale applied to every fitted text so glyphs are never distorted. */
  fontScale: number;
  /** Padding/inset unit (mm per layout unit) for this slot: layout unit × transform scale. */
  unitX: number;
  unitY: number;
  map: (box: BoxMm) => BoxMm;
  /** Every layout box already resolved for this sheet slot (the outline is the label's own border and is never transformed). */
  boxes: LabelBoxes;
};

/**
 * LP-087: the ONE resolved physical geometry. Preview, Image Print and PDF all take their boxes, scales and font scale from here,
 * so the printer-safe adjustment is resolved once per slot and never applied a second time by a renderer.
 */
export function resolveLabelGeometry(preset: PaperPreset, slot: number): ResolvedLabelGeometry {
  const transform = labelContentTransform(preset, slot);
  const map = (box: BoxMm) => transformLabelContentBox(box, transform);
  const raw = labelBoxes(preset);
  const boxes = Object.fromEntries(Object.entries(raw).map(([name, box]) => [name, name === "outline" ? box : map(box)])) as LabelBoxes;
  const unit = layoutUnit(preset);
  return {
    transform,
    fontScale: preset.safeFrame ? SAFE_FRAME_FONT_SCALE : Math.min(transform.scaleX, transform.scaleY),
    unitX: unit.x * transform.scaleX, unitY: unit.y * transform.scaleY,
    map, boxes,
  };
}

export function transformLabelContentPoint(point: { x: number; y: number }, transform: LabelContentTransform) {
  return {
    x: transform.offsetX + point.x * transform.scaleX,
    y: transform.offsetY + point.y * transform.scaleY,
  };
}

/** The tracking number's field: narrower only where the weight block has to share its row (safe-frame layout). */
export function trackingTextBox(preset: PaperPreset, hasWeight: boolean): BoxMm {
  const { trackingText, weight } = labelBoxes(preset);
  return hasWeight && preset.safeFrame ? { ...trackingText, width: weight.x - 0.2 - trackingText.x } : trackingText;
}

export function recipientBoxes(ctx: CanvasRenderingContext2D, name: string, preset: PaperPreset = PAPER_PRESETS.A4) {
  const boxes = labelBoxes(preset);
  const p = layoutParams(preset);
  const initial = boxes.name;
  const fs = preset.safeFrame ? SAFE_FRAME_FONT_SCALE : 1;
  const initialFit = fitTextMm(ctx, name, initial.width, initial.height, 12 * fs, 9 * fs, true, 1);
  const nameBox: BoxMm = { ...initial, height: initialFit.fits ? initial.height : p.nameFallbackHeight };
  const addressY = nameBox.y + nameBox.height + 0.2;
  return {
    name: nameBox,
    address: {
      ...boxes.address,
      y: addressY,
      height: boxes.nearbyLabel.y - 0.2 * p.unitY - addressY,
    },
  };
}

export function destinationBoxes(
  ctx: CanvasRenderingContext2D,
  city: string,
  province: string,
  preset: PaperPreset = PAPER_PRESETS.A4,
  expanded = false,
  hasWeight = false,
) {
  const boxes = labelBoxes(preset);
  const p = layoutParams(preset);
  const scaleX = p.unitX, scaleY = p.unitY;
  const fs = preset.safeFrame ? SAFE_FRAME_FONT_SCALE : 1;
  // An expanded destination starts below the weight block where the two would share the space.
  const shift = expanded && hasWeight && boxes.weight.x > boxes.trackingDivider.x ? boxes.weight.y + boxes.weight.height + 0.2 * scaleY - boxes.vpl.y : 0;
  const container: BoxMm = expanded
    ? { ...boxes.destination, y: boxes.vpl.y + shift, height: p.expandedHeight - shift }
    : boxes.destination;
  const cityBase: BoxMm = expanded
    ? { x: container.x + 0.4 * scaleX, y: container.y + 0.4 * scaleY, width: container.width - 0.8 * scaleX, height: shift ? Math.min(p.expandedCityHeight, p.expandedHeight - shift - 3.2 * scaleY) : p.expandedCityHeight }
    : boxes.city;
  const provinceBase: BoxMm = expanded
    ? { x: container.x + 0.4 * scaleX, y: 0, width: container.width - 0.8 * scaleX, height: 0 }
    : boxes.province;
  const cityFits = fitTextMm(ctx, city, cityBase.width, cityBase.height, 18 * fs, 7 * fs, true, 0.95).fits;
  const initialProvinceY = expanded ? cityBase.y + cityBase.height + 0.2 * scaleY : provinceBase.y;
  const initialProvinceHeight = expanded ? p.zoneBottom - initialProvinceY : provinceBase.height;
  const provinceFits = fitTextMm(ctx, province, provinceBase.width, initialProvinceHeight, 11 * fs, 6 * fs, true, 1).fits;
  const longProvince = province.trim().length > 15 || !provinceFits;
  const cityHeight = longProvince ? cityBase.height - 0.4 * scaleY : !cityFits ? (shift ? cityBase.height : expanded ? p.cityFallbackExpanded : p.cityFallback) : cityBase.height;
  const provinceY = cityBase.y + cityHeight + 0.2 * scaleY;
  return {
    container,
    city: { ...cityBase, height: cityHeight },
    province: { ...provinceBase, y: provinceY, height: p.zoneBottom - provinceY },
  };
}

export type CommissionExpressionFit = { fontSize: number; commissionFontSize: number; fits: boolean };

/** Fits the declared amount plus the smaller, lighter commission as one unbroken line. */
export function fitCommissionExpression(
  ctx: CanvasRenderingContext2D,
  declaredAmount: string,
  commission: number | undefined,
  widthPx: number,
  heightPx: number,
  maxFontPx = 20,
  minFontPx = 9,
): CommissionExpressionFit {
  const extra = commission === undefined ? "" : `+${commission}`;
  // Below minFontPx the line is still returned whole, with fits false (EPOST-007C).
  for (let size = maxFontPx; size > 0.5; size -= 0.25) {
    const commissionSize = size * 0.3;
    ctx.fontKerning = "none";
    ctx.font = `700 ${size}px Arial, sans-serif`;
    const amountWidth = ctx.measureText(declaredAmount).width;
    ctx.font = `500 ${commissionSize}px Arial, sans-serif`;
    const commissionWidth = ctx.measureText(extra).width;
    if (amountWidth + commissionWidth + 1 <= widthPx && size * 1.05 <= heightPx) {
      return { fontSize: size, commissionFontSize: commissionSize, fits: size >= minFontPx };
    }
  }
  return { fontSize: minFontPx, commissionFontSize: minFontPx * 0.3, fits: false };
}

export function fitTextMm(
  ctx: CanvasRenderingContext2D,
  text: string,
  widthMm: number,
  heightMm: number,
  maxFontPx: number,
  minFontPx: number,
  bold = false,
  lineHeight = 1.15,
  wrap = true,
) {
  return fitText(
    ctx,
    text,
    widthMm * PX_PER_MM,
    heightMm * PX_PER_MM,
    { maxFont: maxFontPx, minFont: minFontPx, bold, lineHeight, fontFamily: labelFontFamily(text), noWrap: !wrap },
  );
}

export function fitTextPx(
  ctx: CanvasRenderingContext2D,
  text: string,
  widthPx: number,
  heightPx: number,
  maxFontPx: number,
  minFontPx: number,
  bold = false,
  lineHeight = 1.15,
  wrap = true,
) {
  return fitText(ctx, text, widthPx, heightPx, {
    maxFont: maxFontPx,
    minFont: minFontPx,
    bold,
    lineHeight,
    fontFamily: labelFontFamily(text),
    noWrap: !wrap,
  });
}
