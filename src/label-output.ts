/**
 * Label output engine: the ONE implementation of the approved label markup, fit checks, Code 128 barcode, browser print sheet and vector PDF.
 * Moved unchanged out of src/main.ts (EPOST-006C) so the workspace Labels module and the regression harness (/app/) print through identical
 * code. Printing protocol: geometry, fonts, fit rules and barcode sizes live here and in layout.ts only; do not fork them per screen.
 */
import type { Order } from "./types";
import type { LabelCaptions } from "./sender";
import { addA4Page, labelBox, MM_TO_POINTS, normalizePakistaniPhone, pagePoints, pagesForCount, type PaperPreset } from "./engine";
import { chromeBaselinePx, FIELD_HEADING_BOX_MM, FIELD_HEADING_FONT_PX, FIELD_VALUE_TOP_MM, FOOTER_FROM_PADDING_MM, PROVINCE_PILL_PADDING_X_MM, PROVINCE_PILL_PADDING_Y_MM, PROVINCE_PILL_RADIUS_MM, TEXT_FIT, TO_TAG_PADDING_MM, TRACKING_PADDING_MM, vplContentBoxes, resolveLabelGeometry, layoutUnit, CODE128_LAYOUT, CONTACT_ICON, CONTACT_TEXT_PADDING_MM, destinationBoxes, fitCommissionExpression, fitTextMm, fitTextPx, labelBoxes, labelContentTransform, labelFontFamily, recipientBoxes, trackingTextBox, transformLabelContentBox, usesArabicScript, usesComplexScript } from "./layout";
import { trackingLabelDisplay } from "./tracking-rules";
import { weightText } from "./weight";

export type LabelItem = { row: Order; index: number };
/** What a screen provides: its records and output choices. Read live, so a screen may change them between calls. */
export interface LabelHost {
  readonly rows: Order[];
  readonly captions: LabelCaptions;
  readonly zoom: number;
  readonly colorAccent: boolean;
  paper(): PaperPreset;
  onPrintRequested(counts: { labels: number; pages: number }): void | Promise<void>;
  onPrintBlocked(message: string): void;
}

export const esc = (value: unknown) =>
  String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);

let fitContext: CanvasRenderingContext2D | null | undefined;

export function createLabelOutput(host: LabelHost) {
function boxStyle(box: { x: number; y: number; width: number; height: number }) {
  return `style="--box-x:${box.x}mm;--box-y:${box.y}mm;--box-width:${box.width}mm;--box-height:${box.height}mm"`;
}

function labelMarkup(row: Order, index: number, slot = 0) {
  const preset = host.paper();
  const geometry = resolveLabelGeometry(preset, slot);
  const boxes = geometry.boxes;
  const phone = normalizePakistaniPhone(row.phone);
  const display = trackingLabelDisplay(row.tracking, row.cod);
  const destination = { container: geometry.map(destinationBoxes(document.createElement("canvas").getContext("2d")!, row.city, row.province, preset, display.expandDestination, Boolean(row.weight)).container) };
  const blockedReason = printBlocker(row);
  const prefixClass = display.prefix === "UNKNOWN" ? "prefix-unknown" : `prefix-${display.prefix.toLowerCase()}`;
  const trackingBox = display.showAmountBox
    ? `<div class="vpl-box layout-box ${display.error ? "invalid-amount" : ""}" ${boxStyle(boxes.vpl)} aria-label="${esc(display.error ?? `${display.prefix} ${display.printedAmount}${display.commission ? `+${display.commission}` : ""}`)}"><strong class="vpl-prefix layout-box">${display.prefix}</strong><div class="vpl-amount layout-box"><span class="vpl-declared">${display.printedAmount ?? "FIX AMOUNT"}</span>${display.commission ? `<span class="vpl-commission">+${display.commission}</span>` : ""}</div></div>`
    : display.prefix === "UNKNOWN"
      ? `<div class="prefix-warning layout-box" ${boxStyle(boxes.vpl)}>CHECK PREFIX</div>`
      : "";
  return `<article class="label ${prefixClass} ${host.colorAccent ? "color-accent" : ""} ${blockedReason ? "layout-overflow" : ""}" data-label-index="${index}" data-slot="${slot}" data-paper-preset="${preset.id}" data-tracking-prefix="${display.prefix}" style="--label-width:${preset.labelWidthMm}mm;--label-height:${preset.labelHeightMm}mm;--sx:${geometry.unitX};--sy:${geometry.unitY};--fs:${geometry.fontScale}"><div class="label-content">
    <span class="tracking-value layout-box" ${boxStyle(row.weight ? geometry.map(trackingTextBox(preset, true)) : boxes.trackingText)}->${esc(row.tracking)}</span>
    <canvas class="barcode-canvas layout-box" ${boxStyle(boxes.barcode)} data-barcode="${index}" data-source="${esc(row.tracking)}" aria-label="Code 128 barcode"></canvas>
    <span class="tracking-divider layout-box" ${boxStyle(boxes.trackingDivider)} aria-hidden="true"></span>
    ${trackingBox}
    ${row.weight ? `<strong class="weight-box layout-box" ${boxStyle(boxes.weight)} aria-label="Weight ${esc(weightText(row))}">${esc(weightText(row))}</strong>` : ""}
    <div class="destination layout-box ${display.expandDestination ? "expanded-destination" : ""}" ${boxStyle(destination.container)}><strong class="city-text layout-box">${esc(row.city)}</strong><span class="province-text layout-box">${esc(row.province)}</span></div>
    <div class="order-product-frame layout-box" ${boxStyle(boxes.orderProduct)} aria-hidden="true"></div>
    <div class="order-id layout-box" ${boxStyle(boxes.orderId)}><span class="field-heading">${row.orderId ? esc(host.captions.order) : ""}</span><strong class="printed-reference">${esc(row.orderId)}</strong></div>
    <span class="contact-divider layout-box" ${boxStyle(boxes.contactDivider)} aria-hidden="true"></span>
    <svg class="contact-icon layout-box" ${boxStyle(boxes.contactIcon)} viewBox="0 0 ${CONTACT_ICON.viewWidth} ${CONTACT_ICON.viewHeight}" preserveAspectRatio="none" role="img" aria-label="Mobile"><rect width="${CONTACT_ICON.viewWidth}" height="${CONTACT_ICON.viewHeight}" rx="${CONTACT_ICON.radius}" fill="#000"/><rect x="${CONTACT_ICON.screen.x}" y="${CONTACT_ICON.screen.y}" width="${CONTACT_ICON.screen.width}" height="${CONTACT_ICON.screen.height}" fill="#fff"/><circle cx="${CONTACT_ICON.dot.cx}" cy="${CONTACT_ICON.dot.cy}" r="${CONTACT_ICON.dot.r}" fill="#fff"/></svg>
    <div class="contact layout-box" ${boxStyle(boxes.contact)}><strong class="contact-number">${phone ? esc(phone) : ""}</strong></div>
    <div class="to-border layout-box" ${boxStyle(boxes.to)} aria-hidden="true"></div>
    <b class="to-heading layout-box" ${boxStyle(boxes.toTag)}>To:</b>
    <strong class="receiver-name layout-box" ${boxStyle(boxes.name)}>${esc(row.name)}</strong>
    <div class="address-text layout-box" ${boxStyle(boxes.address)}>${esc(row.address)}</div>
    <strong class="nearby-label layout-box" ${boxStyle(boxes.nearbyLabel)}>${row.landmark ? esc(host.captions.nearby) : ""}</strong>
    <div class="landmark layout-box" ${boxStyle(boxes.landmark)}>${esc(row.landmark)}</div>
    <div class="product-row-frame layout-box" ${boxStyle(boxes.product)} aria-hidden="true"></div>
    <b class="product-label layout-box" ${boxStyle(boxes.productLabel)}>${row.product ? esc(host.captions.product) : ""}</b>
    <strong class="product-value layout-box" ${boxStyle(boxes.productValue)}>${esc(row.product)}</strong>
    <div class="footer-rule layout-box" ${boxStyle(boxes.footer)} aria-hidden="true"></div>
    <strong class="footer-from layout-box" ${boxStyle(boxes.footerFrom)}>From:</strong>
    <b class="footer-sender layout-box" ${boxStyle(boxes.footerSender)}>${esc(row.senderName)}</b>
    <span class="footer-divider layout-box" ${boxStyle(boxes.footerDivider)} aria-hidden="true"></span>
    <span class="footer-address layout-box" ${boxStyle(boxes.footerAddress)}>${esc(row.senderAddress)}</span>
  </div></article>`;
}

/** Fields that are too long for their approved place. The label still prints them whole, in smaller text. */
function layoutWarnings(row: Order): string[] {
  const context = (fitContext ??= document.createElement("canvas").getContext("2d"));
  if (!context) return ["text measurement"];
  const preset = host.paper();
  const boxes = labelBoxes(preset);
  const display = trackingLabelDisplay(row.tracking, row.cod);
  const recipient = recipientBoxes(context, row.name, preset);
  const destination = destinationBoxes(context, row.city, row.province, preset, display.expandDestination, Boolean(row.weight));
  // Same scaled geometry the PDF/print use (shared HP transform), so a text drop can never be silent.
  const geo = resolveLabelGeometry(preset, 0);
  const sx = geo.transform.scaleX, sy = geo.transform.scaleY, sf = geo.fontScale;
  type Spec = { max: number; min: number; bold: boolean; wrap: boolean; lineHeight: number };
  const check = (text: string, box: { width: number; height: number }, spec: Spec, maxOverride?: number) =>
    !text.trim() || fitTextMm(context, text, box.width * sx, box.height * sy, (maxOverride ?? spec.max) * sf, spec.min * sf, spec.bold, spec.lineHeight, spec.wrap).fits;
  const mmx = geo.unitX, mmy = geo.unitY;
  const cityMax = display.expandDestination ? TEXT_FIT.city.expandedMax : usesArabicScript(row.city) ? TEXT_FIT.city.arabicMax : TEXT_FIT.city.max;
  const checks: Array<[string, boolean]> = [
    ["tracking text", check(row.tracking, { width: trackingTextBox(preset, Boolean(row.weight)).width - 2 * TRACKING_PADDING_MM * mmx, height: boxes.trackingText.height }, TEXT_FIT.tracking)],
    ["order ID", check(row.orderId, { width: boxes.orderId.width, height: boxes.orderId.height - FIELD_VALUE_TOP_MM * mmy }, TEXT_FIT.reference)],
    ["product", check(row.product, boxes.productValue, TEXT_FIT.product)],
    ["weight", check(weightText(row), boxes.weight, TEXT_FIT.weight)],
    ["destination city", check(row.city, destination.city, TEXT_FIT.city, cityMax)],
    ["province", check(row.province, { width: destination.province.width - 2 * PROVINCE_PILL_PADDING_X_MM * mmx, height: destination.province.height - 2 * PROVINCE_PILL_PADDING_Y_MM * mmy }, { ...TEXT_FIT.province, lineHeight: destination.province.height > 3.1 ? 0.95 : 1 })],
    ["receiver name", check(row.name, recipient.name, TEXT_FIT.receiver)],
    ["address", check(row.address, recipient.address, TEXT_FIT.address)],
    ["landmark", check(row.landmark, boxes.landmark, TEXT_FIT.landmark)],
    ["phone", check(normalizePakistaniPhone(row.phone) ?? "", { width: boxes.contact.width - 2 * CONTACT_TEXT_PADDING_MM * mmx, height: boxes.contact.height }, TEXT_FIT.contact)],
    ["To tag", check("To:", { width: boxes.toTag.width - 2 * TO_TAG_PADDING_MM * mmx, height: boxes.toTag.height }, TEXT_FIT.toTag)],
    ["From", check("From:", { width: boxes.footerFrom.width - FOOTER_FROM_PADDING_MM * mmx, height: boxes.footerFrom.height }, TEXT_FIT.footerFrom)],
    ["sender", check(row.senderName, boxes.footerSender, TEXT_FIT.footerSender)],
    ["sender address", check(row.senderAddress, boxes.footerAddress, TEXT_FIT.footerAddress)],
    ["product heading", check(row.product ? host.captions.product : "", boxes.productLabel, TEXT_FIT.productLabel)],
  ];
  if (display.showAmountBox && display.printedAmount !== undefined) {
    const amountBox = vplContentBoxes(preset).amount;
    const widthPx = amountBox.width * sx * 96 / 25.4;
    const heightPx = amountBox.height * sy * 96 / 25.4;
    const fit = fitCommissionExpression(context, String(display.printedAmount), display.commission, widthPx, heightPx, TEXT_FIT.amount.max * sf, TEXT_FIT.amount.min * sf);
    checks.push(["declared amount and commission", fit.fits]);
  }
  return checks.filter(([, fits]) => !fits).map(([field]) => field);
}

/** A blocker is a real data fault of this one record. Text length is never one (EPOST-007C): see layoutWarnings. */
function printBlocker(row: Order): string | undefined {
  if (!row.tracking.trim()) return "Tracking number is required for the Code 128 barcode.";
  const trackingDisplay = trackingLabelDisplay(row.tracking, row.cod);
  if (trackingDisplay.error) return trackingDisplay.error;
  if (!row.name) return "Receiver name is required.";
  if (!normalizePakistaniPhone(row.phone)) return "Correct invalid contact numbers before printing.";
  if (!row.address) return "Delivery address is required.";
  if (!row.senderName.trim()) return "Sender name is required: map a sender column or complete your sender profile.";
  if (!row.senderAddress.trim()) return "Sender address is required: map a sender column or complete your sender profile.";
  if (!row.city || !row.province) return "Destination city and province are required.";
  const blockingWarning = row.warnings.find((warning) =>
    warning.startsWith("Tracking number is missing") ||
    warning.startsWith("Contact number is missing") ||
    warning.startsWith("Contact number is invalid") ||
    warning.startsWith("Delivery address is required") ||
    warning.startsWith("Receiver name is required") ||
    warning.startsWith("Destination city or province") ||
    warning.startsWith("Unsupported tracking prefix") ||
    warning.startsWith("Declared VPL amount") ||
    warning.startsWith("Declared VPP amount") ||
    warning.startsWith("Tracking barcode is too dense") ||
    warning.startsWith("Duplicate tracking number"),
  );
  if (blockingWarning) return blockingWarning;
  return undefined;
}

async function renderBarcode(canvas: HTMLCanvasElement, tracking: string) {
  const jsBarcode = await import("jsbarcode");
  jsBarcode.default(canvas, tracking, {
    format: "CODE128",
    displayValue: false,
    margin: 10,
    marginTop: CODE128_LAYOUT.verticalQuietZonePx,
    marginBottom: CODE128_LAYOUT.verticalQuietZonePx,
    marginLeft: CODE128_LAYOUT.horizontalQuietZonePx,
    marginRight: CODE128_LAYOUT.horizontalQuietZonePx,
    height: CODE128_LAYOUT.heightPx,
    width: CODE128_LAYOUT.moduleWidthPx,
  });
}

/** One barcode footprint for every output path: width ≤ box (never more than 1.5x natural), full box height; only the bar height grows. */
function barcodeFootprintMm(naturalWidthPx: number, box: { width: number; height: number }): { width: number; height: number } {
  return { width: Math.min(box.width, naturalWidthPx / (96 / 25.4) * 1.5), height: box.height };
}

function sizeBarcode(canvas: HTMLCanvasElement, index: number): boolean {
  const preset = host.paper();
  const box = labelBoxes(preset).barcode;
  const slot = Number(canvas.closest<HTMLElement>(".label")?.dataset.slot ?? 0);
  const transform = resolveLabelGeometry(preset, slot).transform;
  const footprint = barcodeFootprintMm(canvas.width, box);
  const moduleMm = footprint.width * transform.scaleX * CODE128_LAYOUT.moduleWidthPx / canvas.width;
  if (moduleMm < CODE128_LAYOUT.minimumModuleMm) {
    const label = canvas.closest<HTMLElement>(".label");
    canvas.style.visibility = "hidden";
    flagLabel(label, index, "Tracking barcode is too dense for the scan-safe width; edit this tracking value.");
    return false;
  }
  canvas.style.visibility = "visible";
  canvas.style.setProperty("--bar-width", `${footprint.width * transform.scaleX}mm`);
  canvas.style.setProperty("--bar-height", `${footprint.height * transform.scaleY}mm`);
  return true;
}

async function renderBarcodeSvg(tracking: string) {
  const jsBarcode = await import("jsbarcode");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  jsBarcode.default(svg, tracking, {
    format: "CODE128",
    displayValue: false,
    margin: 10,
    marginTop: CODE128_LAYOUT.verticalQuietZonePx,
    marginBottom: CODE128_LAYOUT.verticalQuietZonePx,
    marginLeft: CODE128_LAYOUT.horizontalQuietZonePx,
    marginRight: CODE128_LAYOUT.horizontalQuietZonePx,
    height: CODE128_LAYOUT.heightPx,
    width: CODE128_LAYOUT.moduleWidthPx,
    lineColor: "#000000",
    background: "#ffffff",
  });
  const width = Number.parseFloat(svg.getAttribute("width") ?? "0");
  const height = Number.parseFloat(svg.getAttribute("height") ?? "0");
  const bars = [...svg.querySelectorAll("rect")]
    .filter((rect) => !["#fff", "#ffffff", "white"].includes((rect.getAttribute("fill") ?? "").toLowerCase()))
    .map((rect) => {
      // JsBarcode places the quiet-zone margin in a parent <g transform="translate(x, y)">; apply it so the vector bars match the canvas output.
      const group = rect.closest("g[transform]")?.getAttribute("transform") ?? "";
      const shift = /translate\(\s*(-?[\d.]+)(?:[\s,]+(-?[\d.]+))?\s*\)/u.exec(group);
      return { rect, dx: shift ? Number.parseFloat(shift[1] ?? "0") : 0, dy: shift ? Number.parseFloat(shift[2] ?? "0") : 0 };
    })
    .map(({ rect, dx, dy }) => ({
      x: Number.parseFloat(rect.getAttribute("x") ?? "0") + dx,
      y: Number.parseFloat(rect.getAttribute("y") ?? "0") + dy,
      width: Number.parseFloat(rect.getAttribute("width") ?? "0"),
      height: Number.parseFloat(rect.getAttribute("height") ?? "0"),
    }))
    .filter((rect) => rect.width > 0 && rect.height > 0);
  if (!width || !height || !bars.length) throw new Error("BARCODE_VECTOR_GENERATION_FAILED");
  return { width, height, moduleWidth: CODE128_LAYOUT.moduleWidthPx, bars };
}

function measureLabels(root: ParentNode = document, canvasDocument: Document = document) {
  const context = canvasDocument.createElement("canvas").getContext("2d");
  if (!context) return;
  const preset = host.paper();
  root
    .querySelectorAll<HTMLElement>(".label[data-label-index]")
    .forEach((label) => {
      const rowIndex = Number(label.dataset.labelIndex),
        row = host.rows[rowIndex];
      const geometry = resolveLabelGeometry(preset, Number(label.dataset.slot ?? 0));
      const fontScale = geometry.fontScale;
      label.classList.toggle("has-warning", Boolean(row?.warnings.length));
      const setBox = (selector: string, box: { x: number; y: number; width: number; height: number }) => {
        const element = label.querySelector<HTMLElement>(selector);
        if (!element) return;
        const resolved = geometry.map(box);
        element.style.setProperty("--box-x", `${resolved.x}mm`);
        element.style.setProperty("--box-y", `${resolved.y}mm`);
        element.style.setProperty("--box-width", `${resolved.width}mm`);
        element.style.setProperty("--box-height", `${resolved.height}mm`);
      };
      const display = row ? trackingLabelDisplay(row.tracking, row.cod) : trackingLabelDisplay("", "");
      const recipient = recipientBoxes(context, row?.name ?? "", preset);
      setBox(".receiver-name", recipient.name);
      setBox(".address-text", recipient.address);
      const destination = destinationBoxes(context, row?.city ?? "", row?.province ?? "", preset, display.expandDestination, Boolean(row?.weight));
      setBox(".destination", destination.container);
      // Children of the destination, the VPL capsule: label-relative resolved boxes expressed relative to their container.
      const containerBox = geometry.map(destination.container);
      const setChild = (selector: string, container: { x: number; y: number }, resolved: { x: number; y: number; width: number; height: number }) => {
        const element = label.querySelector<HTMLElement>(selector);
        if (!element) return;
        element.style.setProperty("--box-x", `${resolved.x - container.x}mm`);
        element.style.setProperty("--box-y", `${resolved.y - container.y}mm`);
        element.style.setProperty("--box-width", `${resolved.width}mm`);
        element.style.setProperty("--box-height", `${resolved.height}mm`);
      };
      setChild(".city-text", containerBox, geometry.map(destination.city));
      const provinceBox = geometry.map(destination.province);
      setChild(".province-text", containerBox, provinceBox);
      const vplBoxes = vplContentBoxes(preset);
      const vplBox = geometry.boxes.vpl;
      setChild(".vpl-prefix", vplBox, geometry.map(vplBoxes.prefix));
      setChild(".vpl-amount", vplBox, geometry.map(vplBoxes.amount));
      const destinationElement = label.querySelector<HTMLElement>(".destination");
      destinationElement?.classList.toggle("long-province", destination.province.height > 3.1);
      destinationElement?.classList.toggle("short-province", destination.province.height < 3.1);
      destinationElement?.classList.toggle("expanded-destination", display.expandDestination);
      type FitSpec = { max: number; min: number; bold: boolean; wrap: boolean; lineHeight: number };
      /** Fits text into the element's own resolved box (fractional px, never integer client sizes) using the shared TEXT_FIT table. A zoomed sheet
       *  is fitted at paper size and only the result is scaled, so the screen breaks lines exactly as the print window and the PDF do. */
      const fit = (selector: string, text: string, spec: FitSpec, availableWidth?: number, maxOverride?: number) => {
        const element = label.querySelector<HTMLElement>(selector);
        if (!element || !text) return;
        const rect = element.getBoundingClientRect();
        const style = canvasDocument.defaultView?.getComputedStyle(element);
        const padX = style ? parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) : 0;
        const padY = style ? parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) : 0;
        const width = (availableWidth ?? rect.width) - padX;
        const height = rect.height - padY;
        const zoomScale = label.closest(".sheet") ? host.zoom : 1;
        if (!(width > 0 && height > 0)) return; // not laid out (hidden or replaced): keep the drawn text rather than shrink it to nothing
        const paperFit = fitTextPx(context, text, width / zoomScale, height / zoomScale, (maxOverride ?? spec.max) * fontScale, spec.min * fontScale, spec.bold, spec.lineHeight, spec.wrap);
        const result = { ...paperFit, fontSize: paperFit.fontSize * zoomScale };
        element.style.fontFamily = labelFontFamily(text);
        element.style.lineHeight = String(spec.lineHeight);
        element.dir = usesArabicScript(text) ? "rtl" : "ltr";
        element.style.whiteSpace = spec.wrap || result.lines.length > 1 ? "pre-line" : "nowrap";
        element.textContent = result.lines.join("\n");
        element.style.fontSize = String(result.fontSize) + "px";
        // A mark for checks only: the text prints whole and in its normal colour.
        if (result.fits) element.removeAttribute("data-text-overflow");
        else element.setAttribute("data-text-overflow", "true");
        return result;
      };
      const zoomed = label.closest(".sheet") ? host.zoom : 1;
      fit(".tracking-value", row?.tracking || "", TEXT_FIT.tracking);
      fit(".printed-reference", row?.orderId || "", TEXT_FIT.reference);
      fit(".product-value", row?.product ?? "", TEXT_FIT.product);
      fit(".weight-box", row ? weightText(row) : "", TEXT_FIT.weight);
      if (display.showAmountBox) {
        fit(".vpl-prefix", display.prefix, TEXT_FIT.vplPrefix);
        const amount = label.querySelector<HTMLElement>(".vpl-declared");
        const amountLine = label.querySelector<HTMLElement>(".vpl-amount");
        if (amount && amountLine && display.printedAmount !== undefined && amountLine.getBoundingClientRect().width > 0) {
          const commission = amountLine.querySelector<HTMLElement>(".vpl-commission");
          amount.textContent = String(display.printedAmount);
          if (commission) commission.textContent = `+${display.commission}`;
          const lineRect = amountLine.getBoundingClientRect();
          const result = fitCommissionExpression(
            context,
            amount.textContent,
            display.commission,
            lineRect.width / zoomed,
            lineRect.height / zoomed,
            TEXT_FIT.amount.max * fontScale,
            TEXT_FIT.amount.min * fontScale,
          );
          amount.style.fontSize = `${result.fontSize * zoomed}px`;
          if (commission) commission.style.fontSize = `${result.commissionFontSize * zoomed}px`;
        } else if (amount) fit(".vpl-declared", "FIX AMOUNT", { max: 12, min: 7, bold: true, wrap: false, lineHeight: 1 });
      }
      const cityMax = display.expandDestination ? TEXT_FIT.city.expandedMax : usesArabicScript(row?.city || "") ? TEXT_FIT.city.arabicMax : TEXT_FIT.city.max;
      fit(".city-text", row?.city || "", TEXT_FIT.city, undefined, cityMax);
      // Province pill: text fitted inside the box minus the pill padding, then the pill hugs the fitted text, centred in its box.
      const provinceElement = label.querySelector<HTMLElement>(".province-text");
      if (provinceElement && row?.province) {
        const padXmm = PROVINCE_PILL_PADDING_X_MM * geometry.unitX;
        const mmToPx = 96 / 25.4 * zoomed;
        const provinceFit = fit(".province-text", row.province, { ...TEXT_FIT.province, lineHeight: destination.province.height > 3.1 ? 0.95 : 1 }, (provinceBox.width - 2 * padXmm) * mmToPx + 0);
        if (provinceFit) {
          context.fontKerning = "none";
          context.font = `700 ${provinceFit.fontSize}px ${labelFontFamily(row.province)}`;
          const textMm = Math.max(...provinceFit.lines.map((line) => context.measureText(line).width)) / mmToPx;
          const pillWidth = Math.min(provinceBox.width, textMm + 2 * padXmm);
          provinceElement.style.setProperty("--box-width", `${pillWidth}mm`);
          provinceElement.style.setProperty("--box-x", `${provinceBox.x - containerBox.x + (provinceBox.width - pillWidth) / 2}mm`);
        }
      }
      fit(".receiver-name", row?.name || "", TEXT_FIT.receiver);
      fit(".address-text", row?.address || "", TEXT_FIT.address);
      fit(".nearby-label", row?.landmark ? host.captions.nearby : "", TEXT_FIT.nearby);
      fit(".landmark", row?.landmark || "", TEXT_FIT.landmark);
      fit(".contact-number", normalizePakistaniPhone(row?.phone ?? "") ?? "", TEXT_FIT.contact);
      fit(".to-heading", "To:", TEXT_FIT.toTag);
      fit(".product-label", row?.product ? host.captions.product : "", TEXT_FIT.productLabel);
      fit(".footer-from", "From:", TEXT_FIT.footerFrom);
      fit(".footer-sender", row?.senderName || "", TEXT_FIT.footerSender);
      fit(".footer-address", row?.senderAddress || "", TEXT_FIT.footerAddress);
    });
}

function flagLabel(label: HTMLElement | null, index: number, warning: string) {
  if (!host.rows[index].warnings.includes(warning)) host.rows[index].warnings.push(warning);
  if (label) {
    label.classList.add("layout-overflow");
    label.classList.add("has-warning");
    measureLabels(label.ownerDocument, label.ownerDocument);
  }
}

function preparePrintLayout(popup: Window): Promise<void> {
  const fontStyles = popup.document.createElement("style");
  fontStyles.textContent = [...document.styleSheets]
    .flatMap((sheet) => {
      try { return [...sheet.cssRules]; } catch { return []; }
    })
    .filter((rule) => rule instanceof CSSFontFaceRule && rule.cssText.includes("Noto Naskh Arabic"))
    .map((rule) => rule.cssText)
    .join("\n");
  popup.document.head.append(fontStyles);
  const sharedStyles = popup.document.querySelector<HTMLLinkElement>('link[rel="stylesheet"][href="/label.css"]');
  if (!sharedStyles?.sheet) return Promise.reject(new Error("PRINT_STYLESHEET_FAILED"));
  return popup.document.fonts.ready.then(async () => {
    // Web fonts load lazily: measure Urdu text only after the faces are really loaded, exactly like the Preview does, or the province pill is measured in a fallback font.
    if (usesComplexScript(popup.document.body.textContent ?? "")) {
      await Promise.all(["400", "700"].map((weight) => popup.document.fonts.load(`${weight} 12px "Noto Naskh Arabic"`))).catch(() => undefined);
    }
    measureLabels(popup.document, popup.document);
  });
}

function openPrintPopup(items: LabelItem[], position: number) {
  const preset = host.paper();
  const popup = window.open("", "_blank");
  if (!popup) return undefined;
  const pages = pagesForCount(items.length, position);
  const sheets = Array.from({ length: pages }, (_, pageNo) =>
    `<main class="print-sheet ${pageNo < pages - 1 ? "page-break" : ""}">${Array.from({ length: 18 }, (_, slot) => {
      const index = pageNo * 18 + slot - (position - 1);
      return index >= 0 && items[index]
        ? labelMarkup(items[index].row, items[index].index, slot)
        : '<div class="empty-label" aria-hidden="true"></div>';
    }).join("")}</main>`,
  ).join("");
  popup.document.open();
  const screenMargin = preset.id === "CUSTOM" ? "0" : "12mm";
  popup.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>ePost.pk labels</title><link rel="stylesheet" href="/label.css"><style>@page{size:${preset.widthMm}mm ${preset.heightMm}mm;margin:0}*{box-sizing:border-box}html,body{margin:0;width:${preset.widthMm}mm;height:${preset.heightMm}mm;background:#fff}.print-sheet{width:${preset.widthMm}mm;height:${preset.heightMm}mm;padding:${preset.rowStartsMm[0]}mm ${preset.columnStartsMm[0]}mm;display:grid;grid-template-columns:repeat(${preset.columns},${preset.labelWidthMm}mm);grid-template-rows:repeat(${preset.rows},${preset.labelHeightMm}mm);column-gap:${preset.columnGapMm}mm;row-gap:${preset.rowGapMm}mm;overflow:hidden}.page-break{break-after:page}.empty-label{width:${preset.labelWidthMm}mm;height:${preset.labelHeightMm}mm}@media screen{body{width:${preset.widthMm}mm;margin:${screenMargin} auto}}</style></head><body>${sheets}</body></html>`);
  popup.addEventListener("load", async () => {
    await Promise.all(
      [...popup.document.querySelectorAll<HTMLCanvasElement>("canvas[data-barcode]")].map(async (canvas) => {
        const item = items.find(({ index }) => index === Number(canvas.dataset.barcode));
        if (item?.row.tracking) {
          await renderBarcode(canvas, item.row.tracking);
          sizeBarcode(canvas, item.index);
        }
      }),
    );
    try {
      await preparePrintLayout(popup);
      if (items.some(({ row }) => printBlocker(row))) {
        popup.close();
        host.onPrintBlocked("Review the highlighted label fields before printing.");
        return;
      }
      await host.onPrintRequested({ labels: items.length, pages: pagesForCount(items.length, position) });
      popup.focus();
      popup.print();
    } catch {
      popup.close();
      host.onPrintBlocked("The print layout could not be prepared. The batch remains available for correction.");
    }
  }, { once: true });
  popup.document.close();
  return popup;
}

async function makePdf(items: LabelItem[], position: number, onProgress?: (page: number, pages: number) => void | Promise<void>) {
  if (!items.length) throw new Error("NO_LABELS_SELECTED");
  const initialBlocker = items.map(({ row }) => printBlocker(row)).find(Boolean);
  if (initialBlocker) throw new Error(`LABEL_REQUIRES_CORRECTION: ${initialBlocker}`);
  const { PDFDocument, StandardFonts, rgb } = await import("pdf-lib");
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica),
    bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const preset = host.paper();
  const scaleX = layoutUnit(preset).x;
  const scaleY = layoutUnit(preset).y;
  const mm = MM_TO_POINTS,
    pxPerMm = 96 / 25.4,
    pageH = pagePoints(preset).height;
  const boxes = labelBoxes(preset);
  const images = new Map<string, Awaited<ReturnType<typeof pdf.embedPng>>>();
  const measureCanvas = document.createElement("canvas");
  const measure = measureCanvas.getContext("2d");
  if (!measure) throw new Error("TEXT_MEASUREMENT_UNAVAILABLE");
  await document.fonts.ready;
  const totalPages = pagesForCount(items.length, position);
  for (let pageNo = 0; pageNo < totalPages; pageNo += 1) {
    if (onProgress) await onProgress(pageNo, totalPages);
    const pdfPage = addA4Page(pdf, preset);
    for (let slot = 0; slot < 18; slot += 1) {
      const itemIndex = pageNo * 18 + slot - (position - 1),
        item = items[itemIndex];
      if (!item) continue;
      const geometry = labelBox(itemIndex, position, preset),
        xMm = geometry.x,
        yMm = geometry.y;
      const row = item.row;
      const trackingDisplay = trackingLabelDisplay(row.tracking, row.cod);
      const safeTransform = labelContentTransform(preset, geometry.slot);
      const mapContentBox = (box: (typeof boxes)[keyof typeof boxes]) => transformLabelContentBox(box, safeTransform);
      type TextOptions = { valign?: "top" | "center" | "bottom"; padLeft?: number; padRight?: number; fixedFontPx?: number; maxFont?: number; fitted?: { fontSize: number; lines: string[] } };
      type TextSpec = { max: number; min: number; bold: boolean; wrap: boolean; lineHeight: number };
      const mmPerPx = 25.4 / 96;
      // Un-kerned advance sum: the PDF text operator never kerns, while pdf-lib widthOfTextAtSize applies AFM kerning pairs.
      const plainWidth = (face: { widthOfTextAtSize: (text: string, size: number) => number }, value: string, size: number) => Array.from(value).reduce((sum, ch) => sum + face.widthOfTextAtSize(ch, size), 0);
      const fontScale = resolveLabelGeometry(preset, geometry.slot).fontScale;
      /**
       * Draws text inside an already RESOLVED box (same geometry the DOM uses): paddings, fit table, line height and the
       * baseline rule are shared with Preview / Image Print, so nothing is re-shrunk or re-positioned for the PDF.
       */
      const drawResolvedText = async (
        text: string,
        resolved: { x: number; y: number; width: number; height: number },
        spec: TextSpec,
        color = rgb(0, 0, 0),
        align: "left" | "center" | "right" = "left",
        _fieldName = "label text",
        options: TextOptions = {},
      ) => {
        const padLeft = (options.padLeft ?? 0) * safeTransform.scaleX, padRight = (options.padRight ?? 0) * safeTransform.scaleX;
        const safeBox = { x: resolved.x + padLeft, y: resolved.y, width: resolved.width - padLeft - padRight, height: resolved.height };
        const isBold = spec.bold, lineHeight = spec.lineHeight;
        const fit = options.fitted ?? (options.fixedFontPx !== undefined
          ? { fontSize: options.fixedFontPx * fontScale, lines: [text] }
          : fitTextMm(measure, text, safeBox.width, safeBox.height, (options.maxFont ?? spec.max) * fontScale, spec.min * fontScale, isBold, lineHeight, spec.wrap));
        const lineMm = fit.fontSize * mmPerPx * lineHeight;
        const blockMm = fit.lines.length * lineMm;
        const offsetMm = options.valign === "top" ? 0 : options.valign === "bottom" ? safeBox.height - blockMm : (safeBox.height - blockMm) / 2;
        if (usesComplexScript(text)) {
          const key = JSON.stringify([fit.lines, fit.fontSize, lineHeight, safeBox.width, safeBox.height, offsetMm, isBold, align, color]);
          let image = images.get(key);
          if (!image) {
          await document.fonts.load(`${isBold ? "700 " : ""}${fit.fontSize}px "Noto Naskh Arabic"`);
          const scale = 4;
          const widthPx = safeBox.width * pxPerMm;
          const canvas = document.createElement("canvas");
          canvas.width = Math.ceil(widthPx * scale);
          canvas.height = Math.ceil(safeBox.height * pxPerMm * scale);
          const ctx = canvas.getContext("2d");
          if (!ctx) throw new Error("COMPLEX_TEXT_CANVAS_UNAVAILABLE");
          ctx.scale(scale, scale);
          // Honour the requested colour (white province text on the black pill) - it was always black before.
          const channel = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 255);
          const colorRgb = color as unknown as { red?: number; green?: number; blue?: number };
          ctx.fillStyle = typeof colorRgb.red === "number" ? `rgb(${channel(colorRgb.red)},${channel(colorRgb.green ?? 0)},${channel(colorRgb.blue ?? 0)})` : "#000";
          ctx.font = `${isBold ? "700 " : "400 "}${fit.fontSize}px ${labelFontFamily(text)}`;
          const rtl = usesArabicScript(text);
          ctx.direction = rtl ? "rtl" : "ltr";
          // Centred Urdu must be centred on the box middle (right-anchoring it there pushed half of the word out of the image).
          ctx.textAlign = align === "center" ? "center" : rtl ? "right" : align;
          ctx.textBaseline = "top";
          fit.lines.forEach((lineText, lineIndex) => {
            const left = align === "center" ? widthPx / 2 : align === "right" || rtl ? widthPx : 0;
            ctx.fillText(lineText, left, offsetMm * pxPerMm + lineIndex * fit.fontSize * lineHeight + fit.fontSize * (lineHeight - 1) / 2, widthPx);
          });
          images.set(key, image = await pdf.embedPng(canvas.toDataURL("image/png")));
          canvas.width = canvas.height = 0; // release the pixel buffer at once
          }
          pdfPage.drawImage(image, {
            x: (xMm + safeBox.x) * mm,
            y: pageH - (yMm + safeBox.y + safeBox.height) * mm,
            width: safeBox.width * mm,
            height: safeBox.height * mm,
          });
          return;
        }
        const size = fit.fontSize * 0.75;
        fit.lines.forEach((lineText, lineIndex) => {
          // Chrome's line box: baseline = line top + size * (lineHeight / 2 + (ascent - descent) / 2); the block is aligned like the DOM flex box.
          const baselineMm = safeBox.y + offsetMm + chromeBaselinePx(fit.fontSize, lineHeight, lineIndex) * mmPerPx;
          const textWidth = plainWidth(isBold ? bold : font, lineText, size);
          const boxWidth = safeBox.width * mm;
          const left = align === "center" ? (boxWidth - textWidth) / 2 : align === "right" ? boxWidth - textWidth : 0;
          pdfPage.drawText(lineText, {
            x: (xMm + safeBox.x) * mm + left,
            y: pageH - (yMm + baselineMm) * mm,
            size,
            font: isBold ? bold : font,
            color,
          });
        });
      };
      const drawBoxText = (
        text: string,
        box: (typeof boxes)[keyof typeof boxes],
        spec: TextSpec,
        color = rgb(0, 0, 0),
        align: "left" | "center" | "right" = "left",
        fieldName = "label text",
        options: TextOptions = {},
      ) => drawResolvedText(text, mapContentBox(box), spec, color, align, fieldName, options);
      const fillRect = (box: { x: number; y: number; width: number; height: number }, color: ReturnType<typeof rgb>) => {
        const safeBox = mapContentBox(box);
        pdfPage.drawRectangle({ x: (xMm + safeBox.x) * mm, y: pageH - (yMm + safeBox.y + safeBox.height) * mm, width: safeBox.width * mm, height: safeBox.height * mm, color });
      };
      const drawCommissionExpression = (declared: number, commission: number | undefined, box: (typeof boxes)[keyof typeof boxes]) => {
        const safeBox = mapContentBox(box);
        const fit = fitCommissionExpression(
          measure,
          String(declared),
          commission,
          safeBox.width * pxPerMm,
          safeBox.height * pxPerMm,
          TEXT_FIT.amount.max * fontScale,
          TEXT_FIT.amount.min * fontScale,
        );
        const amountSize = fit.fontSize * 0.75;
        const feeSize = fit.commissionFontSize * 0.75;
        const amountText = String(declared);
        const feeText = commission === undefined ? "" : `+${commission}`;
        const amountWidth = plainWidth(bold, amountText, amountSize);
        const feeWidth = plainWidth(font, feeText, feeSize);
        const gap = feeText ? 0.25 * mm : 0;
        const boxWidth = safeBox.width * mm;
        const startX = (xMm + safeBox.x) * mm + (boxWidth - amountWidth - gap - feeWidth) / 2;
        // DOM: one flex line (line-height 1, baseline aligned), centred in the amount box.
        const baselineMm = safeBox.y + (safeBox.height - fit.fontSize * mmPerPx) / 2 + chromeBaselinePx(fit.fontSize, 1, 0) * mmPerPx;
        const baseline = pageH - (yMm + baselineMm) * mm;
        pdfPage.drawText(amountText, { x: startX, y: baseline, size: amountSize, font: bold, color: rgb(0, 0, 0) });
        if (feeText) pdfPage.drawText(feeText, { x: startX + amountWidth + gap, y: baseline, size: feeSize, font, color: rgb(0.333, 0.333, 0.333) });
      };
      // Strokes sit INSIDE their box edge (like a CSS border-box); only the label's own calibrated outline keeps its centred stroke.
      const roundedPath = (width: number, height: number, r: number) => `M ${r} 0 L ${width - r} 0 Q ${width} 0 ${width} ${r} L ${width} ${height - r} Q ${width} ${height} ${width - r} ${height} L ${r} ${height} Q 0 ${height} 0 ${height - r} L 0 ${r} Q 0 0 ${r} 0 Z`;
      const outline = (box: { x: number; y: number; width: number; height: number }, radius: number, stroke: number, color?: ReturnType<typeof rgb>, applySafeArea = true) => {
        const resolved = applySafeArea ? mapContentBox(box) : box;
        const inset = applySafeArea ? stroke / 2 : 0;
        const outlineBox = { x: resolved.x + inset, y: resolved.y + inset, width: resolved.width - 2 * inset, height: resolved.height - 2 * inset };
        pdfPage.drawSvgPath(roundedPath(outlineBox.width * mm, outlineBox.height * mm, Math.max(0, radius - inset) * mm), { x: (xMm + outlineBox.x) * mm, y: pageH - (yMm + outlineBox.y) * mm, borderColor: rgb(0, 0, 0), borderWidth: stroke * mm, ...(color ? { color } : {}) });
      };
      const vplBoxes = vplContentBoxes(preset);
      outline(boxes.outline, 1, 0.2, undefined, false);
      if (trackingDisplay.showAmountBox) outline(boxes.vpl, 1, 0.5);
      if (row.weight) {
        outline(boxes.weight, 0.6, 0.2);
        await drawBoxText(weightText(row), boxes.weight, TEXT_FIT.weight, rgb(0, 0, 0), "center", "weight");
      }
      await drawBoxText(row.tracking, trackingTextBox(preset, Boolean(row.weight)), TEXT_FIT.tracking, rgb(0, 0, 0), "center", "tracking value", { padLeft: TRACKING_PADDING_MM * scaleX, padRight: TRACKING_PADDING_MM * scaleX });
      if (trackingDisplay.showAmountBox) {
        await drawBoxText(trackingDisplay.prefix, vplBoxes.prefix, TEXT_FIT.vplPrefix, rgb(0, 0, 0), "center", `${trackingDisplay.prefix} heading`);
        if (trackingDisplay.printedAmount !== undefined) {
          drawCommissionExpression(trackingDisplay.printedAmount, trackingDisplay.commission, vplBoxes.amount);
        }
      } else if (trackingDisplay.prefix === "UNKNOWN") {
        outline(boxes.vpl, 1, 0.5);
        await drawBoxText("CHECK PREFIX", boxes.vpl, { max: 8, min: 6, bold: true, wrap: false, lineHeight: 1 }, rgb(0, 0, 0), "center", "unsupported tracking prefix");
      }
      fillRect(boxes.trackingDivider, rgb(0, 0, 0));
      const destination = destinationBoxes(measure, row.city, row.province, preset, trackingDisplay.expandDestination, Boolean(row.weight));
      const cityMax = trackingDisplay.expandDestination ? TEXT_FIT.city.expandedMax : usesArabicScript(row.city) ? TEXT_FIT.city.arabicMax : TEXT_FIT.city.max;
      await drawBoxText(row.city, destination.city, TEXT_FIT.city, rgb(0, 0, 0), "center", "destination city", { valign: trackingDisplay.expandDestination ? "center" : "bottom", maxFont: cityMax });
      {
        // Province pill: text fitted inside the box minus the pill padding, then the pill hugs the fitted text, centred in its box (same rule as the DOM).
        const provinceLineHeight = destination.province.height > 3.1 ? 0.95 : 1;
        const provinceSpec = { ...TEXT_FIT.province, lineHeight: provinceLineHeight };
        const resolved = mapContentBox(destination.province);
        const padX = PROVINCE_PILL_PADDING_X_MM * scaleX * safeTransform.scaleX, padY = PROVINCE_PILL_PADDING_Y_MM * scaleY * safeTransform.scaleY;
        const provinceFit = fitTextMm(measure, row.province, resolved.width - 2 * padX, resolved.height - 2 * padY, provinceSpec.max * fontScale, provinceSpec.min * fontScale, true, provinceLineHeight, false);
        {
          // Complex-script (Urdu) province: the base-14 Helvetica cannot encode it (pdf-lib throws) and the text is drawn as an image, so measure it exactly like the DOM does.
          const provinceText = provinceFit.lines.join(" ");
          const asImage = usesComplexScript(provinceText);
          if (asImage) { measure.fontKerning = "none"; measure.font = `700 ${provinceFit.fontSize}px ${labelFontFamily(provinceText)}`; }
          const textMm = Math.max(...provinceFit.lines.map((line) => asImage ? measure.measureText(line).width / pxPerMm : plainWidth(bold, line, provinceFit.fontSize * 0.75) / mm));
          const pillWidth = Math.min(resolved.width, textMm + 2 * padX);
          const pill = { x: resolved.x + (resolved.width - pillWidth) / 2, y: resolved.y, width: pillWidth, height: resolved.height };
          pdfPage.drawSvgPath(roundedPath(pill.width * mm, pill.height * mm, PROVINCE_PILL_RADIUS_MM * scaleX * safeTransform.scaleX * mm), { x: (xMm + pill.x) * mm, y: pageH - (yMm + pill.y) * mm, color: rgb(0, 0, 0) });
          // Draw at the size already fitted above (the DOM does not re-fit inside the hugging pill).
          await drawResolvedText(row.province, { x: pill.x, y: pill.y + padY, width: pill.width, height: pill.height - 2 * padY }, provinceSpec, rgb(1, 1, 1), "center", "province", { valign: "center", fitted: provinceFit });
        }
      }
      outline(boxes.to, 1, 0.3);
      const tagBox = mapContentBox(boxes.toTag);
      const tagWidth = tagBox.width * mm;
      const tagHeight = tagBox.height * mm;
      pdfPage.drawSvgPath(`M 0 0 L ${tagWidth * 0.86} 0 L ${tagWidth} ${tagHeight / 2} L ${tagWidth * 0.86} ${tagHeight} L 0 ${tagHeight} Z`, { x: (xMm + tagBox.x) * mm, y: pageH - (yMm + tagBox.y) * mm, color: rgb(0.03, 0.03, 0.03) });
      await drawBoxText("To:", boxes.toTag, TEXT_FIT.toTag, rgb(1, 1, 1), "left", "To tag", { padLeft: TO_TAG_PADDING_MM * scaleX, padRight: TO_TAG_PADDING_MM * scaleX });
      const recipient = recipientBoxes(measure, row.name, preset);
      await drawBoxText(row.name, recipient.name, TEXT_FIT.receiver, rgb(0, 0, 0), "left", "receiver name");
      await drawBoxText(row.address, recipient.address, TEXT_FIT.address, rgb(0, 0, 0), "left", "address", { valign: "top" });
      await drawBoxText(row.landmark ? host.captions.nearby : "", boxes.nearbyLabel, TEXT_FIT.nearby, rgb(0, 0, 0), "left", "Near by caption");
      await drawBoxText(row.landmark, boxes.landmark, TEXT_FIT.landmark, rgb(0, 0, 0), "left", "Near by value");
      outline(boxes.orderProduct, 0, 0.2);
      fillRect(boxes.contactDivider, rgb(0, 0, 0));
      const headingBox = (box: (typeof boxes)[keyof typeof boxes]) => ({ ...box, y: box.y + FIELD_HEADING_BOX_MM.top * scaleY, height: FIELD_HEADING_BOX_MM.height * scaleY });
      const valueBox = (box: (typeof boxes)[keyof typeof boxes]) => ({ ...box, y: box.y + FIELD_VALUE_TOP_MM * scaleY, height: box.height - FIELD_VALUE_TOP_MM * scaleY });
      const headingColor = rgb(0x4f / 255, 0x55 / 255, 0x4e / 255);
      const headingSpec = { max: FIELD_HEADING_FONT_PX, min: FIELD_HEADING_FONT_PX, bold: true, wrap: false, lineHeight: 1 };
      await drawBoxText(row.orderId ? host.captions.order : "", headingBox(boxes.orderId), headingSpec, headingColor, "left", "Order ID caption", { fixedFontPx: FIELD_HEADING_FONT_PX });
      await drawBoxText(row.orderId, valueBox(boxes.orderId), TEXT_FIT.reference, rgb(0, 0, 0), "left", "order ID");
      {
        // Mobile icon (replaces the "Contact Number" caption): same body, screen and home dot as the DOM SVG.
        const icon = mapContentBox(boxes.contactIcon);
        const sx = icon.width / CONTACT_ICON.viewWidth, sy = icon.height / CONTACT_ICON.viewHeight;
        pdfPage.drawSvgPath(roundedPath(icon.width * mm, icon.height * mm, CONTACT_ICON.radius * sx * mm), { x: (xMm + icon.x) * mm, y: pageH - (yMm + icon.y) * mm, color: rgb(0, 0, 0) });
        const rawIcon = boxes.contactIcon, rx = rawIcon.width / CONTACT_ICON.viewWidth, ry = rawIcon.height / CONTACT_ICON.viewHeight;
        fillRect({ x: rawIcon.x + CONTACT_ICON.screen.x * rx, y: rawIcon.y + CONTACT_ICON.screen.y * ry, width: CONTACT_ICON.screen.width * rx, height: CONTACT_ICON.screen.height * ry }, rgb(1, 1, 1));
        const dotRadius = CONTACT_ICON.dot.r * sx;
        pdfPage.drawCircle({ x: (xMm + icon.x + CONTACT_ICON.dot.cx * sx) * mm, y: pageH - (yMm + icon.y + CONTACT_ICON.dot.cy * sy) * mm, size: dotRadius * mm, color: rgb(1, 1, 1) });
      }
      await drawBoxText(normalizePakistaniPhone(row.phone)!, boxes.contact, TEXT_FIT.contact, rgb(0, 0, 0), "center", "contact number", { padLeft: CONTACT_TEXT_PADDING_MM * scaleX, padRight: CONTACT_TEXT_PADDING_MM * scaleX });
      // Product row: CSS draws a top and a bottom rule only.
      fillRect({ ...boxes.product, height: 0.2 }, rgb(0.2, 0.2, 0.2));
      fillRect({ ...boxes.product, y: boxes.product.y + boxes.product.height - 0.2, height: 0.2 }, rgb(0.2, 0.2, 0.2));
      await drawBoxText(row.product ? host.captions.product : "", boxes.productLabel, TEXT_FIT.productLabel, rgb(0, 0, 0), "left", "Product caption");
      await drawBoxText(row.product, boxes.productValue, TEXT_FIT.product, rgb(0, 0, 0), "left", "product");
      fillRect({ ...boxes.footer, height: 0.2 }, rgb(0, 0, 0));
      await drawBoxText("From:", boxes.footerFrom, TEXT_FIT.footerFrom, rgb(0, 0, 0), "left", "From caption", { padLeft: FOOTER_FROM_PADDING_MM * scaleX });
      await drawBoxText(row.senderName, boxes.footerSender, TEXT_FIT.footerSender, host.colorAccent ? rgb(0.14, 0.38, 0.18) : rgb(0, 0, 0), "left", "sender name");
      fillRect(boxes.footerDivider, rgb(0, 0, 0));
      await drawBoxText(row.senderAddress, boxes.footerAddress, TEXT_FIT.footerAddress, rgb(0, 0, 0), "left", "sender address");

      if (row.tracking) {
        const barcode = await renderBarcodeSvg(row.tracking);
        const footprint = barcodeFootprintMm(barcode.width, boxes.barcode);
        const moduleMm = footprint.width * safeTransform.scaleX * barcode.moduleWidth / barcode.width;
        if (moduleMm < CODE128_LAYOUT.minimumModuleMm) {
          if (!row.warnings.some((warning) => warning.startsWith("Tracking barcode is too dense"))) row.warnings.push("Tracking barcode is too dense for this label; edit or use another layout.");
        } else {
          const target = mapContentBox({ x: boxes.barcode.x + (boxes.barcode.width - footprint.width) / 2, y: boxes.barcode.y, width: footprint.width, height: footprint.height });
          const sx = target.width * mm / barcode.width;
          const sy = target.height * mm / barcode.height;
          const left = (xMm + target.x) * mm;
          const top = pageH - (yMm + target.y) * mm;
          for (const bar of barcode.bars) {
            pdfPage.drawRectangle({ x: left + bar.x * sx, y: top - (bar.y + bar.height) * sy, width: bar.width * sx, height: bar.height * sy, color: rgb(0, 0, 0) });
          }
        }
      }
    }
  }
  const renderingBlocker = items.map(({ row }) => printBlocker(row)).find(Boolean);
  if (renderingBlocker) throw new Error(`PDF_CONTENT_REQUIRES_REVIEW: ${renderingBlocker}`);
  const pdfBytes = await pdf.save();
  return new Blob(
    [
      pdfBytes.buffer.slice(
        pdfBytes.byteOffset,
        pdfBytes.byteOffset + pdfBytes.byteLength,
      ) as ArrayBuffer,
    ],
    { type: "application/pdf" },
  );
}

async function verifyBarcode(canvas: HTMLCanvasElement, expected: string) {
  const {
    BarcodeFormat,
    BinaryBitmap,
    DecodeHintType,
    HTMLCanvasElementLuminanceSource,
    HybridBinarizer,
    MultiFormatReader,
  } = await import("@zxing/library");
  const context = canvas.getContext("2d");
  if (!context) throw new Error("BARCODE_CANVAS_UNAVAILABLE");
  const source = new HTMLCanvasElementLuminanceSource(canvas);
  const reader = new MultiFormatReader();
  reader.setHints(
    new Map([[DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128]]]),
  );
  const decoded = reader
    .decode(new BinaryBitmap(new HybridBinarizer(source)))
    .getText();
  if (decoded !== expected) throw new Error("BARCODE_VALUE_MISMATCH");
}

  return { labelMarkup, printBlocker, layoutWarnings, renderBarcode, sizeBarcode, measureLabels, flagLabel, openPrintPopup, makePdf, verifyBarcode };
}
export type LabelOutput = ReturnType<typeof createLabelOutput>;
