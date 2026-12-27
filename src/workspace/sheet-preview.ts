/** One label sheet on screen, drawn by the shared label output engine (identical markup, fonts and geometry to print and PDF). */
import "@fontsource/noto-naskh-arabic/arabic-400.css";
import "@fontsource/noto-naskh-arabic/arabic-700.css";
import "../../public/label.css";
import type { PaperPreset } from "../engine";
import type { LabelItem, LabelOutput } from "../label-output";

export function sheetScale(preset: PaperPreset, available: number): number { return Math.max(0.35, Math.min(1, available / (preset.widthMm * 96 / 25.4))); }
/** `slots` holds the labels of this sheet; empty slots stay blank. The first `used` slots of a part-used sheet are marked on screen only. */
export function drawSheet(root: HTMLElement, output: LabelOutput, preset: PaperPreset, slots: Array<LabelItem | undefined>, zoom: number, used = 0): void {
  const style = `--zoom:${zoom};--page-width:${preset.widthMm}mm;--page-height:${preset.heightMm}mm;--label-width:${preset.labelWidthMm}mm;--label-height:${preset.labelHeightMm}mm;--page-padding-x:${preset.columnStartsMm[0]}mm;--page-padding-y:${preset.rowStartsMm[0]}mm;--grid-gap-x:${preset.columnGapMm}mm;--grid-gap-y:${preset.rowGapMm}mm`;
  root.innerHTML = `<div class="sheet" style="${style}">${slots.map((item, slot) => item ? output.labelMarkup(item.row, item.index, slot) : `<div class="empty-label" aria-hidden="true">${slot < used ? "Used" : ""}</div>`).join("")}</div>`;
  void drawBarcodes(root, output, new Map(slots.flatMap((item) => (item ? [[item.index, item] as const] : []))));
}
/** One label at reading size (dashboard). */
export function drawLabel(root: HTMLElement, output: LabelOutput, item: LabelItem): void {
  root.innerHTML = `<div class="individual-preview">${output.labelMarkup(item.row, item.index, 0)}</div>`;
  void drawBarcodes(root, output, new Map([[item.index, item]]));
}
async function drawBarcodes(root: HTMLElement, output: LabelOutput, items: Map<number, LabelItem>): Promise<void> {
  await document.fonts.ready;
  output.measureLabels(root);
  await Promise.all([...root.querySelectorAll<HTMLCanvasElement>("canvas[data-barcode]")].map(async (canvas) => {
    const index = Number(canvas.dataset.barcode), tracking = items.get(index)?.row.tracking;
    if (!tracking) return;
    try {
      await output.renderBarcode(canvas, tracking);
      if (!output.sizeBarcode(canvas, index)) return;
      await output.verifyBarcode(canvas, tracking); canvas.dataset.verified = "true"; // decoded back from the drawn bars
    } catch { canvas.dataset.verified = "false"; output.flagLabel(canvas.closest<HTMLElement>(".label"), index, "Generated barcode could not be decoded; verify this tracking value before printing."); }
  }));
}
