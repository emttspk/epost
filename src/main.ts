import {
  type AuditEvent,
  type ImportMapping,
  type Order,
} from "./types";
import "@fontsource/noto-naskh-arabic/arabic-400.css";
import "@fontsource/noto-naskh-arabic/arabic-700.css";
import {
  PAPER_PRESETS,
  type PaperPresetId,
  getPaperPreset,
  detectMapping,
  findAmbiguousMappings,
  normalizeRows,
  pagesForCount,
  safeCsvCell,
  TEMPLATE_VERSION,
} from "./engine";
import "./style.css";
import "../public/label.css";
import { HP_P2055_PRINT_ALLOWANCE_MM, HP_P2055_SAFE_EDGE_MM } from "./layout";
import { createLabelOutput, esc } from "./label-output";
import { parseWorkbook, type SheetReader } from "./import-file";
import { reviseOrder } from "./order-edit";
import { isAccountSynced, logActivity } from "../site/sync.js";
import { DEFAULT_CAPTIONS, LAST_MAPPING_STORAGE_KEY, defaultBinding, emptyProfile, loadTemplates, localProfileStore, mergeTemplate, profileContainsCnic, resolveSender, saveTemplate, type LabelCaptions, type ProfileState, type SenderBinding, type SenderProfile } from "./sender";
import { renderMappingView, renderProfilesView } from "./sender-views";
import "./mo/view.css";
import "./mo/editor.css";
import { projectMoRecords } from "./mo/adapter";
import { formatSenderCnic } from "./mo/cnic";
import { renderMoPrintView, type MoPdfViewState } from "./mo/view";
import { MO_RENDERER_DIAGNOSTIC_VERSION, findMoLayoutDiagnostics, moLayoutRevision, validateMoBatchLayout, type MoBackPreviewRotation, type MoBatchLayoutValidation, type MoLayoutDiagnostic } from "./mo/renderer";
import { emptyMoSessionMapping, hasMoSessionMapping, moSessionMappingError, type MoSessionMapping, type MoSessionMappingKey } from "./mo/mapping";
import { correctMoPartyPositions, hasLegacyMoPartyPositions, MO_LAYOUT_SOURCES, defaultMoLayout, loadMoLayout, newMoLayoutField, removeMoLayoutField, resetMoLayout, resolveMoLayoutSource, saveMoLayout, updateMoLayoutField as updateLayoutFieldConfig, validateMoLayout, type MoDataSource, type MoLayout, type MoLayoutAlignment, type MoLayoutFace, type MoLayoutField } from "./mo/layout";
import { proposeMoLayoutRepair, type MoLayoutRepairPlan } from "./mo/layout-repair";
import { isExpectedMoPrintTarget } from "./mo/print-target";

// The Money Order artwork is drawn with the Urdu fonts of this page: load them up front, as the workspace module does (src/workspace/mo-output.ts),
// instead of relying on a label check to have measured Urdu text first (EPOST-007C).
void Promise.all(["400", "700"].map((weight) => document.fonts.load(`${weight} 12px "Noto Naskh Arabic"`, "ابپ")));

const app = document.querySelector<HTMLDivElement>("#app")!;
const monitoringUrl =
  import.meta.env.VITE_MONITOR_URL?.replace(/\/$/, "") ?? "";
// Money Orders stay hidden in public builds until the form-use and layout gates pass (docs/LAUNCH_CONFIGURATION.md). Dev server and tests have it on.
const moEnabled = import.meta.env.DEV || import.meta.env.VITE_ENABLE_MONEY_ORDERS === "true";
const adminUrl = import.meta.env.VITE_ADMIN_URL?.trim() ?? "";
const sampleHeaders = [
  "Order ID", "Name", "Cell #", "Address", "Facebook Name", "Tracking Number", "COD", "Product", "City", "Province", "Nearby Landmark", "Sender Name", "Sender Address",
];
const sampleRows = [
  ["SAMPLE-001", "Amina Sample", "03001234567", "House 14, Model Town", "", "VPL000001", "1250", "Sample Item A", "Lahore", "Punjab", "Clock Tower", "Demo Sender", "Demo Street, Lahore"],
  ["SAMPLE-002", "Zara Example", "03001234568", "Street 8, Satellite Town", "", "VPL000002", "800", "Sample Item B", "Multan", "Punjab", "Near Public Library", "Demo Sender", "Demo Street, Lahore"],
  ["SAMPLE-003", "M. Sample", "03001234569", "Village Noor Pur, Post Office Noor Pur", "", "VPL000003", "1800", "Sample Item C x 4", "Okara", "Punjab", "Main bazaar", "Demo Sender", "Demo Street, Lahore"],
];
let headers: string[] = [];
let rawRows: unknown[][] = [];
let workbookDate1904 = false;
let rows: Order[] = [];
let mapping: ImportMapping = detectMapping([]);
let duplicateHeaders: string[] = [];
let sheetNames: string[] = [];
let sheetIndex = 0;
let importedFile: File | undefined;
let binding: SenderBinding = defaultBinding(mapping);
let captions: LabelCaptions = { ...DEFAULT_CAPTIONS };
const profileStore = localProfileStore(window.localStorage);
let profileState: ProfileState = profileStore.load();
let profileDraft: SenderProfile | undefined;
const activeProfile = () => profileState.profiles.find(({ id }) => id === profileState.activeId);
let batchId = crypto.randomUUID();
let view = "upload";
let selected = new Set<number>();
let page = 0;
let zoom = 1;
let startPosition = 1;
let countLimit = -1;
let paperPresetId: PaperPresetId = "A4";
let hpP2055SafeArea = true;
let activeLabel = -1;
let importedFileName = "";
let printRequested = false;
let colorAccent = false;
let statusMessage = "Workbook data stays in this browser tab.";
let moSenderCnicInput = "";
let moSheetIndex = 0;
let moBackRotation: MoBackPreviewRotation = "none";
let moPdfState: MoPdfViewState = Object.freeze({ exporting: false });
let moPdfAbort: AbortController | undefined;
let moSessionMappings = new Map<number, MoSessionMapping>();
let moPendingMappings = new Map<number, MoSessionMapping>();
function initialMoLayout(): MoLayout {
  try { return loadMoLayout(window.localStorage); } catch { return defaultMoLayout(); }
}
let moLayout = initialMoLayout();
let moLayoutEditMode = true;
let moLayoutSampleSourceIndex: number | undefined;
let moSelectedLayoutFieldId: string | undefined;
let moLayoutStatus = "Layout definitions are local-only; record values are never saved.";
let moLayoutError = "";
type MoLayoutBatchState = Readonly<{ signature: string; status: "pending" | "checking" | "valid" | "blocked" | "error"; report?: MoBatchLayoutValidation; error?: string }>;
type MoLayoutRepairPreview = Readonly<{ plan: MoLayoutRepairPlan; validation: "pending" | "checking" | "valid" | "blocked" | "error"; report?: MoBatchLayoutValidation; error?: string }>;
let moLayoutBatchState: MoLayoutBatchState | undefined;
let moLayoutBatchAbort: AbortController | undefined;
let moLayoutBatchTimer: number | undefined;
let moLayoutBatchGeneration = 0;
let moLayoutRepairPreview: MoLayoutRepairPreview | undefined;
let moLayoutRepairAbort: AbortController | undefined;
let moPrintSideMode: "paired" | "front-only" | "back-only" = "paired";
let moCleanPreview = false;
let moCleanPreviewFace: "front" | "back" = "front";
let moPendingLayoutSource: MoDataSource | undefined;
let moEditorZoom = 1;
let moEditorResizeObserver: ResizeObserver | undefined;
let moEditorWindowResizeBound = false;
let moMappingHandlersBound = false;
let moLayoutPointer: Readonly<{ id: string; face: MoLayoutFace; slot: number; mode: "move" | "resize"; startX: number; startY: number; grabXmm: number; grabYmm: number; field: MoLayoutField }> | undefined;
let moLastSourceDragAt = 0;
let moPrintWindow: Window | null = null;
const MO_PRINT_BLOB_URL_FALLBACK_MS = 30 * 60 * 1000;

async function logEvent(
  eventType: AuditEvent["eventType"],
  counts: AuditEvent["counts"] = {},
  errorCode?: string,
) {
  // Customer activity for the signed-in dashboard (counts only; no row content). A no-op for signed-out visitors.
  if (eventType === "PDF_GENERATED") void logActivity("labels_pdf", Number(counts.labels ?? 0));
  if (eventType === "PRINT_CONFIRMED") void logActivity("labels_printed", Number(counts.labels ?? 0));
  if (!monitoringUrl) return false;
  try {
    const response = await fetch(`${monitoringUrl}/api/events`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        eventType,
        batchId,
        templateVersion: TEMPLATE_VERSION,
        counts,
        ...(errorCode ? { errorCode } : {}),
      }),
    });
    if (!response.ok) throw new Error(`MONITORING_HTTP_${response.status}`);
    return true;
  } catch {
    statusMessage =
      "Monitoring unavailable. Label work is safe and was not lost.";
    render();
    return false;
  }
}

function currentOrders(): Array<{ row: Order; index: number }> {
  const ids = [...selected];
  const chosen = ids
    .map((index) => ({ row: rows[index], index }))
    .filter((item) => item.row);
  return countLimit >= 0 ? chosen.slice(0, countLimit) : chosen;
}

function currentPaperPreset() {
  const preset = getPaperPreset(paperPresetId);
  // LP-088: the uniform safe-frame layout is the CUSTOM sheet's printer-safe mode; with the option off the scaled A4 layout is used unchanged.
  return preset.safeFrame && !hpP2055SafeArea ? { ...preset, safeFrame: false } : preset;
}

function nav() {
  // EPOST-006A: the label engine runs inside the unified workspace shell (sidebar, logo and account menu come from the shell), so this bar only carries the module steps.
  return `<header class="topbar module-steps">${adminUrl ? `<a class="admin-return" id="backToAdmin" href="${esc(adminUrl)}" rel="noopener noreferrer">← Back to Admin</a>` : ""}<nav aria-label="Labels steps">${[
    ["upload", "Import"],
    ["review", "Review"],
    ["preview", "Sheet preview"],
    ["print", "Print & export"],
    ...(moEnabled ? [["mo", "Money Orders"]] : []),
    ["profiles", "Sender profiles"],
    ...(monitoringUrl ? [["admin", "Monitoring"]] : []),
  ]
    .map(
      ([id, label]) =>
        `<button data-view="${id}" class="nav-item ${view === id ? "active" : ""}" ${id !== "admin" && id !== "profiles" && rows.length === 0 && id !== "upload" ? "disabled" : ""}>${label}</button>`,
    )
    .join(
      "",
    )}</nav>${monitoringUrl ? '<span class="connection"><i></i>Audit service configured</span>' : ""}</header>`;
}

/** EPOST-006B: accurate storage wording. Spreadsheet rows never leave the browser; sender profiles and saved mappings follow the account when signed in. */
function profileStorageNote(synced = isAccountSynced()): string {
  return synced
    ? "Spreadsheet rows are read in this browser and are not uploaded. Your sender profiles and saved column mappings are stored in your ePost.pk account, so they are available when you sign in on another device. In Settings you can download your data or delete your account with everything in it."
    : "Spreadsheet rows are read in this browser and are not uploaded. Without an account, sender profiles and saved column mappings stay in this browser only; sign in to keep them in your account.";
}

function renderUpload() {
  return `<section class="intro"><div><p class="kicker">SHIPPING OPERATIONS / ${new Date().toLocaleDateString()}</p><h1>Labels that land<br><em>exactly where they should.</em></h1><p class="lede">Import a dispatch workbook, verify every detail, then print calibrated A4 sheets.</p></div><div class="intro-stamp">A4<br><b>18</b><br>PER SHEET</div></section>
    <section class="upload-grid"><article class="upload-card"><div class="card-number">01 / IMPORT</div><h2>Choose a workbook</h2><p>Excel or CSV. Your file is read locally in this browser.</p><label class="dropzone" for="workbook"><span class="upload-icon">↑</span><strong>Drop a file or browse</strong><small>.xlsx · .csv · up to 25 MB</small><input id="workbook" type="file" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"></label><div class="button-row"><button class="button secondary" id="template">Download template</button><button class="button ghost" id="sample">Load sample records</button></div></article>
    <article class="note-card"><div class="card-number">02 / PRIVATE BY DESIGN</div><h2>Your dispatch data stays yours.</h2><p>${profileStorageNote()}</p><div class="privacy-rule"><span>FILES LOCAL</span><div></div><span>${isAccountSynced() ? "PROFILES IN YOUR ACCOUNT" : "PROFILES IN THIS BROWSER"}</span></div>${monitoringUrl ? '<p class="micro">Print request and staff-confirmed print completion are recorded separately. Neither is proof of a physical print.</p>' : ""}</article></section>
    <p class="status-line" role="status">${esc(statusMessage)}</p>`;
}

function renderMapping() {
  const first = rawRows.length ? buildRows(rawRows.slice(0, 1))[0] : undefined;
  return renderMappingView({
    esc, fileName: importedFileName, rowCount: rawRows.length, sheets: sheetNames, sheetIndex, headers, duplicates: duplicateHeaders,
    ambiguous: findAmbiguousMappings(headers), mapping, binding, captions, profiles: profileState, templates: loadTemplates(localStorage),
    example: first, status: statusMessage,
    exampleSender: resolveSender(normalizeRows(headers, rawRows.slice(0, 1), mapping, isCsvImport(), workbookDate1904)[0] ?? { senderName: "", senderAddress: "" }, mapping, binding, activeProfile()),
  });
}

function isCsvImport() {
  return importedFileName.toLowerCase().endsWith(".csv");
}

function buildRows(source: unknown[][]): Order[] {
  return normalizeRows(headers, source, mapping, isCsvImport(), workbookDate1904, { binding, profile: activeProfile() });
}

function renderProfiles() {
  profileDraft ??= activeProfile() ?? emptyProfile(crypto.randomUUID());
  return renderProfilesView(esc, profileState, profileDraft, statusMessage, rawRows.length > 0);
}

/** Built labels carry the sender they were created with, so any profile change discards them (no cross-profile leakage). */
function discardBuiltRows() {
  rows = [];
  selected.clear();
  activeLabel = -1;
  page = 0;
  countLimit = -1;
}

function bindSenderScreens() {
  document.querySelectorAll<HTMLSelectElement>("[data-binding]").forEach((select) => select.addEventListener("change", () => {
    binding = { ...binding, [select.dataset.binding!]: select.value };
    render();
  }));
  document.querySelectorAll<HTMLInputElement>("[data-address-part],[data-address-custom]").forEach((input) => input.addEventListener("change", () => {
    const checked = (attribute: string) => [...document.querySelectorAll<HTMLInputElement>(`[${attribute}]:checked`)].map((item) => item.getAttribute(attribute)!);
    binding = { ...binding, addressParts: checked("data-address-part") as SenderBinding["addressParts"], addressCustom: checked("data-address-custom") };
    render();
  }));
  document.querySelector<HTMLInputElement>("#profileFallback")?.addEventListener("change", (event) => {
    binding = { ...binding, profileFallback: (event.target as HTMLInputElement).checked };
    render();
  });
  document.querySelectorAll<HTMLInputElement>("[data-caption]").forEach((input) => input.addEventListener("change", () => {
    captions = { ...captions, [input.dataset.caption!]: input.value.trim() };
    render();
  }));
  document.querySelector<HTMLSelectElement>("#activeProfile")?.addEventListener("change", (event) => {
    profileState = { ...profileState, activeId: (event.target as HTMLSelectElement).value };
    profileStore.save(profileState);
    profileDraft = undefined;
    discardBuiltRows();
    render();
  });
  document.querySelector<HTMLSelectElement>("#templateSelect")?.addEventListener("change", (event) => {
    const template = loadTemplates(localStorage).find(({ name }) => name === (event.target as HTMLSelectElement).value);
    if (!template) return;
    mapping = mergeTemplate(detectMapping(headers, duplicateHeaders), template.mapping, headers);
    binding = { ...template.binding };
    captions = { ...template.captions };
    statusMessage = `Template “${template.name}” applied. Check the sources before continuing.`;
    render();
  });
  document.querySelector<HTMLSelectElement>("#sheetSelect")?.addEventListener("change", async (event) => {
    if (!importedFile) return;
    try {
      await parseFile(importedFile, Number((event.target as HTMLSelectElement).value));
    } catch (error) {
      statusMessage = error instanceof Error ? error.message : "IMPORT_FAILED";
      render();
    }
  });
  document.querySelector("#profileBack")?.addEventListener("click", () => {
    view = "mapping";
    render();
  });
  document.querySelector<HTMLSelectElement>("#profilePick")?.addEventListener("change", (event) => {
    const id = (event.target as HTMLSelectElement).value;
    const profile = profileState.profiles.find((item) => item.id === id);
    if (!profile) return;
    profileState = { ...profileState, activeId: id };
    profileStore.save(profileState);
    profileDraft = profile;
    discardBuiltRows();
    render();
  });
  document.querySelector("#profileNew")?.addEventListener("click", () => {
    profileDraft = emptyProfile(crypto.randomUUID(), `Sender profile ${profileState.profiles.length + 1}`);
    render();
  });
  document.querySelector("#profileDelete")?.addEventListener("click", () => {
    const profiles = profileState.profiles.filter(({ id }) => id !== profileDraft?.id);
    profileState = { profiles, activeId: profiles[0]?.id ?? "" };
    profileStore.save(profileState);
    profileDraft = undefined;
    discardBuiltRows();
    statusMessage = "Sender profile deleted.";
    render();
  });
  document.querySelector<HTMLFormElement>("#profileForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = new FormData(event.target as HTMLFormElement);
    const text = (key: string) => String(data.get(key) ?? "").trim();
    const next: SenderProfile = {
      ...emptyProfile(profileDraft!.id, text("title") || "Sender profile"),
      businessName: text("businessName"), senderName: text("senderName"), address: text("address"), city: text("city"), district: text("district"),
      province: text("province"), postalCode: text("postalCode"), telephone: text("telephone"), email: text("email"),
      custom: text("custom").split(/\r?\n/u).flatMap((line) => {
        const at = line.indexOf(":");
        const label = line.slice(0, at).trim(), value = line.slice(at + 1).trim();
        return at > 0 && label && value ? [{ label, value }] : [];
      }),
    };
    profileDraft = next;
    if (profileContainsCnic(next)) {
      statusMessage = "Remove the CNIC: it is never stored in a sender profile.";
      render();
      return;
    }
    const exists = profileState.profiles.some(({ id }) => id === next.id);
    profileState = { activeId: next.id, profiles: exists ? profileState.profiles.map((item) => (item.id === next.id ? next : item)) : [...profileState.profiles, next] };
    profileStore.save(profileState);
    discardBuiltRows();
    statusMessage = isAccountSynced() ? "Sender profile saved to your account." : "Sender profile saved in this browser.";
    render();
  });
}

function renderReview() {
  const q = (
    document.querySelector<HTMLInputElement>("#rowSearch")?.value ?? ""
  ).toLowerCase();
  const filtered = rows
    .map((row, index) => ({ row, index }))
    .filter(({ row }) =>
      [
        row.orderId,
        row.name,
        row.phone,
        row.tracking,
        row.product,
        row.city,
      ].some((field) => field.toLowerCase().includes(q)),
    );
  return `<section class="section-heading"><div><p class="kicker">DISPATCH / DATA REVIEW</p><h1>Review every parcel.</h1><p>${rows.length} imported · ${rows.filter((row) => row.warnings.length).length} flagged · ${rows.length - selected.size} available to select</p></div><button class="button secondary" id="newBatch">Start another batch</button></section><div class="toolbar"><label class="search">⌕ <input id="rowSearch" type="search" placeholder="Search name, city, product…" value="${esc(q)}"></label><button class="button ghost" id="selectAll">${selected.size === rows.length ? "Clear selection" : "Select all"}</button><span class="selection-count">${selected.size} selected</span></div><div class="table-wrap"><table><thead><tr><th></th><th>ORDER / NAME</th><th>CITY</th><th>TRACKING</th><th>PRODUCT</th><th>DECLARED VALUE</th><th>VALIDATION</th></tr></thead><tbody>${filtered.map(({ row, index }) => `<tr><td><input type="checkbox" data-select="${index}" ${selected.has(index) ? "checked" : ""} aria-label="Select row ${index + 1}"></td><td><button class="row-edit" data-edit="${index}"><b>${esc(row.orderId || "No Order ID")}</b><span>${esc(row.name || "Unnamed receiver")}</span></button></td><td>${esc([row.city, row.province].filter(Boolean).join(", ") || "—")}</td><td>${esc(row.tracking || "—")}</td><td>${esc(row.product || "—")}</td><td>${esc(row.cod || "—")}</td><td>${row.warnings.length ? `<span class="warning-badge" title="${esc(row.warnings.join("; "))}">${row.warnings.length} check${row.warnings.length > 1 ? "s" : ""}</span>` : '<span class="ok-badge">Ready</span>'}</td></tr>`).join("") || '<tr><td colspan="7" class="empty-row">No matching orders.</td></tr>'}</tbody></table></div><div class="button-row end"><button class="button primary" data-view="preview">Open A4 preview <span>→</span></button></div><p class="status-line" role="status">${esc(statusMessage)}</p>`;
}

const { labelMarkup, printBlocker, renderBarcode, sizeBarcode, measureLabels, flagLabel, openPrintPopup, makePdf, verifyBarcode } = createLabelOutput({
  get rows() { return rows; },
  get captions() { return captions; },
  get zoom() { return zoom; },
  get colorAccent() { return colorAccent; },
  paper: currentPaperPreset,
  async onPrintRequested(counts) {
    await logEvent("LABELS_GENERATED", counts);
    await logEvent(printRequested ? "REPRINT_REQUESTED" : "PRINT_REQUESTED", counts);
    printRequested = true;
  },
  onPrintBlocked(message) { statusMessage = message; render(); },
});

/** Sheet slot (0-17) a label occupies, so the single-label preview shows the exact geometry that prints. */
function individualPreviewSlot(index: number): number {
  const position = currentOrders().findIndex((entry) => entry.index === index);
  return position < 0 ? 0 : (position + startPosition - 1) % 18;
}

function renderPreview() {
  const preset = currentPaperPreset();
  const chosen = currentOrders();
  const pages = Math.max(1, pagesForCount(chosen.length, startPosition));
  const currentPage = Math.min(page, pages - 1);
  page = currentPage;
  const pageItems = Array.from({ length: preset.rows * preset.columns }, (_, slot) => {
    const orderIndex = currentPage * 18 + slot - (startPosition - 1);
    return orderIndex >= 0 && chosen[orderIndex]
      ? labelMarkup(chosen[orderIndex].row, chosen[orderIndex].index, slot)
      : '<div class="empty-label" aria-hidden="true"></div>';
  });
  const row = activeLabel >= 0 ? rows[activeLabel] : undefined;
  const rowBlocker = row ? printBlocker(row) : undefined;
  const paperStyle = `--zoom:${zoom};--page-width:${preset.widthMm}mm;--page-height:${preset.heightMm}mm;--label-width:${preset.labelWidthMm}mm;--label-height:${preset.labelHeightMm}mm;--page-padding-x:${preset.columnStartsMm[0]}mm;--page-padding-y:${preset.rowStartsMm[0]}mm;--grid-gap-x:${preset.columnGapMm}mm;--grid-gap-y:${preset.rowGapMm}mm`;
  return `<section class="section-heading"><div><p class="kicker">LAYOUT / ${esc(preset.label)}</p><h1>Sheet preview.</h1><p>${preset.labelWidthMm} × ${preset.labelHeightMm} mm labels · 3 columns × 6 rows · ${preset.columnGapMm} / ${preset.rowGapMm} mm gutters</p></div><div class="preview-controls"><button class="button secondary" id="zoomOut" aria-label="Zoom out">−</button><span>${Math.round(zoom * 100)}%</span><button class="button secondary" id="zoomIn" aria-label="Zoom in">+</button></div></section><div class="preview-layout"><div class="sheet-scroller"><div class="sheet" style="${paperStyle}">${pageItems.join("")}</div></div><aside class="preview-aside"><span class="kicker">BATCH SHEET</span><strong>${chosen.length} <small>labels</small></strong><div class="page-nav"><button id="prevPage" ${currentPage <= 0 ? "disabled" : ""}>←</button><span>Page ${currentPage + 1} / ${pages}</span><button id="nextPage" ${currentPage >= pages - 1 ? "disabled" : ""}>→</button></div><label>Start at position<select id="startPosition">${Array.from({ length: 18 }, (_, i) => `<option value="${i + 1}" ${startPosition === i + 1 ? "selected" : ""}>Label ${i + 1}</option>`).join("")}</select></label>${row ? `<div class="individual-preview"><span class="kicker">INDIVIDUAL LABEL · ROW ${row.rowNumber}</span>${labelMarkup(row, activeLabel, individualPreviewSlot(activeLabel))}</div>${rowBlocker ? `<p class="mapping-warning" role="alert">Selected label cannot print: ${esc(rowBlocker)} Review this complete field before printing.</p>` : ""}` : '<p class="micro">Click an order below or in Review to inspect its label.</p>'}<button class="button primary full" data-view="print">Continue to print <span>→</span></button></aside></div><div class="preview-selection">${chosen
    .slice(currentPage * 18, currentPage * 18 + 18)
    .map(
      ({ row, index }) =>
        `<button data-focus-label="${index}" class="preview-chip ${activeLabel === index ? "active" : ""}"><span>${String(index + 1).padStart(2, "0")}</span>${esc(row.name || "Unnamed")}</button>`,
    )
    .join(
      "",
    )}</div><p class="status-line" role="status">${esc(statusMessage)}</p>`.replace("monochrome", "1 mm gutters · black-and-white, green optional");
}

function renderPrint() {
  const preset = currentPaperPreset();
  const selectedOrders = currentOrders();
  const excluded = selectedOrders.filter(({ row }) => printBlocker(row));
  const chosen = selectedOrders.filter(({ row }) => !printBlocker(row));
  const pages = pagesForCount(chosen.length, startPosition);
  const blockedItem = selectedOrders.length > 0 && chosen.length === 0 ? excluded[0] : undefined;
  const blockedReason = blockedItem ? printBlocker(blockedItem.row) : undefined;
  const blocked = Boolean(blockedItem);
  const countValue = countLimit > 0 ? Math.min(countLimit, chosen.length) : chosen.length;
  return `<section class="section-heading"><div><p class="kicker">OUTPUT / ACTUAL SIZE</p><h1>Ready for the printer.</h1><p>${chosen.length} labels · ${pages} ${esc(preset.label)} page${pages === 1 ? "" : "s"} · unused slots stay blank</p></div><div class="output-badge">100%<small>PHYSICAL SCALE</small></div></section>
    <section class="print-panel"><div class="print-summary"><h2>Print setup</h2><p>Use ${esc(preset.label)} portrait and Actual size / 100% in the printer dialog. Turn off browser headers and footers.</p>${preset.id === "CUSTOM" ? `<p class="mapping-warning" role="alert">HP LaserJet P2055dn: select or define 190.5 × 254 mm custom portrait paper in both browser and driver. Disable Fit/Shrink and duplex; use Tray 1/manual feed when supported. The optional shared HP profile reserves a ${HP_P2055_PRINT_ALLOWANCE_MM} mm practical gap beyond the measured 4.233 mm hardware edge (content edge ${HP_P2055_SAFE_EDGE_MM} mm); label cells and PDF MediaBox remain unchanged. Verify one calibration sheet before using pre-cut stock.</p><label class="confirm-print"><input id="hpP2055SafeArea" type="checkbox" ${hpP2055SafeArea ? "checked" : ""}> HP LaserJet P2055dn safe-area content inset for Image Print and PDF</label>` : ""}${preset.marginWarning ? `<p class="mapping-warning" role="alert">${esc(preset.marginWarning)}</p>` : ""}
    <label>Paper preset<select id="paperPreset">${Object.values(PAPER_PRESETS).map((option) => `<option value="${option.id}" ${paperPresetId === option.id ? "selected" : ""}>${esc(option.label)}</option>`).join("")}</select></label>
    ${excluded.length ? `<p class="mapping-warning" role="alert">${excluded.length} selected label${excluded.length === 1 ? "" : "s"} will be excluded from output until corrected or deselected.</p>` : ""}${blocked ? `<p class="mapping-warning" role="alert">Label ${blockedItem!.index + 1}: ${esc(blockedReason ?? "Resolve this record in Review before printing.")}</p>` : ""}
    <label>Start at position<select id="printStart">${Array.from({ length: 18 }, (_, i) => `<option value="${i + 1}" ${startPosition === i + 1 ? "selected" : ""}>Label ${i + 1}</option>`).join("")}</select></label>
    <label>Number of labels<input id="countLimit" type="number" min="0" max="${chosen.length}" value="${countValue}" aria-describedby="countHelp"></label><small id="countHelp">Set to ${chosen.length} to print the full valid selection.</small>
    <label class="confirm-print"><input id="colorAccent" type="checkbox" ${colorAccent ? "checked" : ""}> Use the green accent (color printer)</label>
    <div class="print-actions"><button class="button primary" id="printNow" ${blocked ? "disabled" : ""}>Print ${chosen.length} labels</button><button class="button secondary" id="savePdf" ${blocked ? "disabled" : ""}>Download PDF</button><button class="button ghost" id="printOne" ${activeLabel < 0 || !rows[activeLabel] || printBlocker(rows[activeLabel]) ? "disabled" : ""}>Print individual</button></div>
    <label class="confirm-print"><input id="confirmPrinted" type="checkbox"> I confirm the print job completed on the printer.</label></div>
    <div class="print-notice"><b>Print requests are not print proof.</b><p>Browser print is logged as a request. Only the separate confirmation above records staff-confirmed completion; neither signal comes from printer telemetry.</p><p>Check one test sheet with a ruler before using pre-cut stock. Physical dimensions depend on printer and driver.</p></div></section><p class="status-line" role="status">${esc(statusMessage)}</p>`;
}

function renderAdmin() {
  return `<section class="section-heading"><div><p class="kicker">RESTRICTED / SUPER ADMIN</p><h1>Operational activity.</h1><p>Reports are provided by the separately authenticated monitoring Worker. This page does not grant access by itself.</p></div><button class="button secondary" id="refreshAdmin">Refresh report</button></section><div id="adminReports" class="admin-reports"><div class="report-card">Loading protected report…</div></div><p class="status-line" role="status">${esc(statusMessage)}</p>`;
}

function currentMoLayoutSignature(layout: MoLayout, projection = currentMoProjection()): string {
  const formattedCnic = formatSenderCnic(moSenderCnicInput);
  const cnic = formattedCnic.status === "valid" ? formattedCnic.formatted : "";
  return JSON.stringify({
    fields: layout.fields,
    indexes: projection.candidates.map((candidate) => candidate.sourceIndex),
    values: projection.candidates.map((candidate) => layout.fields.map((field) => resolveMoLayoutSource(candidate, field.source, cnic, moSessionMappings.get(candidate.sourceIndex) ?? emptyMoSessionMapping())?.value ?? "")),
    sideMode: moPrintSideMode,
    backRotation: moBackRotation,
  });
}

function renderMo() {
  const projection = currentMoProjection();
  const layout = moLayoutRepairPreview?.plan.layout ?? moLayout;
  if (moLayoutRepairPreview) moLayoutError = "Repair proposal preview only; Apply Repair to change the saved layout.";
  else if (!projection.candidates.length) moLayoutError = "No eligible selected VPL/VPP records.";
  else if (layout.fields.length) {
    const signature = currentMoLayoutSignature(layout, projection);
    const state = moLayoutBatchState?.signature === signature ? moLayoutBatchState : undefined;
    if (hasLegacyMoPartyPositions(layout)) moLayoutError = "Saved Sender/Receiver positions are legacy; run Repair Layout before output.";
    else if (!state || state.status === "pending" || state.status === "checking") moLayoutError = "Validating mapped fields across all selected records.";
    else if (state.status === "valid") moLayoutError = "";
    else moLayoutError = state.status === "error" ? "Full-batch layout validation failed; output remains blocked." : "Mapped layout fields require attention.";
  } else moLayoutError = "";
  const sample = projection.candidates.find((candidate) => candidate.sourceIndex === moLayoutSampleSourceIndex) ?? projection.candidates[0];
  if (sample && moLayoutSampleSourceIndex === undefined) moLayoutSampleSourceIndex = sample.sourceIndex;
  return renderMoPrintView(projection, moSenderCnicInput, moSheetIndex, moBackRotation, moPdfState, moSessionMappings, moPendingMappings, layout, moLayoutEditMode, moLayoutSampleSourceIndex, moSelectedLayoutFieldId, moLayoutStatus, moPrintSideMode, moLayoutError);
}

function currentMoProjection() {
  const selectedIndexes = new Set(currentOrders().map(({ index }) => index));
  return projectMoRecords(rows, { selectedSourceIndexes: selectedIndexes, requiredFields: [] });
}

function replaceMoLayout(layout: MoLayout, status = "Unsaved MO layout changes."): void {
  try {
    moLayout = validateMoLayout(layout);
    moLayoutStatus = status;
    moLayoutError = "";
  } catch (error) {
    moLayoutError = error instanceof Error ? error.message : "MO_LAYOUT_INVALID";
    moLayoutStatus = "Layout change rejected; positions remain unchanged.";
  }
  render();
}

function persistMoLayout(): void {
  try {
    saveMoLayout(moLayout, window.localStorage);
    moLayoutStatus = "Layout saved locally (positions/binding IDs only; no record values).";
    moLayoutError = "";
  } catch {
    moLayoutError = "MO_LAYOUT_SAVE_FAILED: browser storage unavailable.";
    moLayoutStatus = "Layout remains in this tab only.";
  }
  render();
}

function correctLegacyMoPartyPositions(): void {
  try {
    if (!hasLegacyMoPartyPositions(moLayout)) return;
    const correctedLayout = correctMoPartyPositions(moLayout);
    // Persist first: a storage failure must leave the in-memory layout legacy-gated too.
    saveMoLayout(correctedLayout, window.localStorage);
    moLayout = correctedLayout;
    moLayoutStatus = "Legacy positions corrected and saved. Receiver fields now target the upper block; Sender fields, including the pinned session-only CNIC, target the lower block.";
    moLayoutError = "";
  } catch (error) {
    moLayoutError = error instanceof Error ? error.message : "MO_LAYOUT_PARTY_CORRECTION_FAILED";
    moLayoutStatus = "Party-position correction was not saved; layout fields remain unchanged.";
  }
  render();
}

function reloadMoLayout(): void {
  try {
    moLayout = loadMoLayout(window.localStorage);
    moLayoutStatus = "Saved layout reloaded (definitions only).";
    moLayoutError = "";
    moSelectedLayoutFieldId = undefined;
  } catch {
    moLayoutError = "MO_LAYOUT_LOAD_FAILED";
  }
  render();
}

function resetMoLayoutSession(): void {
  try {
    moLayout = resetMoLayout(window.localStorage);
    moLayoutStatus = "Layout reset to the reusable blank Money Orders default.";
    moLayoutError = "";
    moSelectedLayoutFieldId = undefined;
    moPendingLayoutSource = undefined;
    moCleanPreview = false;
  } catch {
    moLayout = defaultMoLayout();
    moLayoutStatus = "Layout reset in this tab only; browser storage unavailable.";
    moLayoutError = "MO_LAYOUT_STORAGE_UNAVAILABLE";
  }
  render();
}

function saveMoLayoutFieldChange(fieldId: string, patch: Partial<Omit<MoLayoutField, "id">>): void {
  try {
    moLayout = updateLayoutFieldConfig(moLayout, fieldId, patch);
    moLayoutStatus = "Unsaved layout changes (record values are not stored).";
    moLayoutError = "";
  } catch (error) {
    moLayoutError = error instanceof Error ? error.message : "MO_LAYOUT_INVALID";
  }
  render();
}

function applyLayoutProperty(fieldId: string, key: string, value: string | boolean): void {
  const field = moLayout.fields.find((item) => item.id === fieldId);
  if (!field) return;
  if (field.source === "senderCnic" && ["face", "xMm", "yMm", "widthMm", "heightMm"].includes(key)) {
    moLayoutError = "Sender CNIC position and field bounds follow the semantic Sender identity line.";
    moLayoutStatus = "Sender CNIC position is protected.";
    render();
    return;
  }
  const numeric = typeof value === "string" ? Number(value) : NaN;
  if (key === "source" && typeof value === "string") saveMoLayoutFieldChange(fieldId, { source: value as MoDataSource });
  else if (key === "xMm" && Number.isFinite(numeric)) saveMoLayoutFieldChange(fieldId, { xMm: numeric });
  else if (key === "yMm" && Number.isFinite(numeric)) saveMoLayoutFieldChange(fieldId, { yMm: numeric });
  else if (key === "widthMm" && Number.isFinite(numeric)) saveMoLayoutFieldChange(fieldId, { widthMm: numeric });
  else if (key === "heightMm" && Number.isFinite(numeric)) saveMoLayoutFieldChange(fieldId, { heightMm: numeric });
  else if (key === "fontSizePt" && Number.isFinite(numeric)) saveMoLayoutFieldChange(fieldId, { fontSizePt: numeric });
  else if (key === "bold" && typeof value === "boolean") saveMoLayoutFieldChange(fieldId, { bold: value });
  else if (key === "alignment" && (value === "left" || value === "center" || value === "right")) saveMoLayoutFieldChange(fieldId, { alignment: value as MoLayoutAlignment });
  else if (key === "wrap" && typeof value === "boolean") saveMoLayoutFieldChange(fieldId, { wrap: value });
}

function sampleSheetIndex(projection = currentMoProjection(), sourceIndex = moLayoutSampleSourceIndex): number {
  const ordinal = projection.candidates.findIndex((candidate) => candidate.sourceIndex === sourceIndex);
  if (ordinal < 0) return 0;
  const split = Math.ceil(projection.candidates.length / 2);
  return ordinal < split ? ordinal : ordinal - split;
}

function updateMoEditorViewport(): void {
  const surface = document.querySelector<HTMLElement>(".mo-clean-preview:not([hidden]) .mo-clean-preview-stage-wrap")
    ?? document.querySelector<HTMLElement>(".mo-layout-editor:not([hidden]) .mo-layout-surfaces");
  const availableWidth = surface?.clientWidth || Math.max(320, window.innerWidth - 32);
  const fit = Math.min(1, availableWidth / 1123);
  const scale = Math.max(0.25, Math.min(2, fit * moEditorZoom));
  for (const stage of Array.from(document.querySelectorAll<HTMLElement>(".mo-editor-stage,.mo-final-preview-stage"))) {
    stage.style.width = `${1123 * scale}px`;
    stage.style.height = `${794 * scale}px`;
    stage.style.setProperty("--mo-editor-scale", String(scale));
    for (const child of Array.from(stage.querySelectorAll<HTMLElement>(":scope > iframe,:scope > .mo-editor-overlay"))) {
      child.style.width = "1123px";
      child.style.height = "794px";
      child.style.transform = `scale(${scale})`;
      child.style.transformOrigin = "top left";
    }
    for (const handle of Array.from(stage.querySelectorAll<HTMLElement>(".mo-editor-field [data-mo-resize-handle]"))) {
      const screenHandle = 16 / scale;
      handle.style.width = `${screenHandle}px`;
      handle.style.height = `${screenHandle}px`;
      handle.style.right = `${-screenHandle / 2}px`;
      handle.style.bottom = `${-screenHandle / 2}px`;
    }
    for (const field of Array.from(stage.querySelectorAll<HTMLElement>(".mo-editor-field"))) {
      field.style.borderWidth = `${(field.classList.contains("selected") ? 2 : 1) / scale}px`;
      if (field.classList.contains("selected")) {
        field.style.outlineWidth = `${2 / scale}px`;
        field.style.outlineOffset = `${1 / scale}px`;
      }
    }
    for (const label of Array.from(stage.querySelectorAll<HTMLElement>(".mo-editor-field .mo-editor-binding"))) {
      label.style.fontSize = `${10 / scale}px`;
      label.style.top = `${-15 / scale}px`;
      label.style.maxWidth = `${240 / scale}px`;
    }
  }
  const zoomOutput = document.querySelector<HTMLOutputElement>("#moZoomLevel");
  if (zoomOutput) zoomOutput.value = `${Math.round(scale * 100)}%`;
}

function observeMoEditorViewport(): void {
  moEditorResizeObserver?.disconnect();
  moEditorResizeObserver = undefined;
  const surface = document.querySelector<HTMLElement>(".mo-clean-preview:not([hidden]) .mo-clean-preview-stage-wrap")
    ?? document.querySelector<HTMLElement>(".mo-layout-editor:not([hidden]) .mo-layout-surfaces");
  if (surface && "ResizeObserver" in window) {
    moEditorResizeObserver = new ResizeObserver(updateMoEditorViewport);
    moEditorResizeObserver.observe(surface);
  }
  if (!moEditorWindowResizeBound) {
    window.addEventListener("resize", updateMoEditorViewport, { passive: true });
    moEditorWindowResizeBound = true;
  }
  updateMoEditorViewport();
}

function bindMoEditorUi(): void {
  const editor = document.querySelector<HTMLElement>(".mo-layout-editor");
  if (!editor) {
    moEditorResizeObserver?.disconnect();
    moEditorResizeObserver = undefined;
    return;
  }
  editor.id = "moLayoutEditor";
  for (const box of Array.from(editor.querySelectorAll<HTMLElement>('.mo-editor-field[data-mo-layout-source="senderCnic"]'))) {
    box.querySelector("[data-mo-resize-handle]")?.remove();
    box.setAttribute("aria-label", `Optional Sender CNIC, semantic Sender anchor, ${box.dataset.moLayoutSlot === "0" ? "left" : "right"} form`);
    const value = box.querySelector<HTMLElement>(".mo-editor-value");
    if (value?.textContent === "NO SAMPLE VALUE") value.textContent = "";
    box.classList.remove("missing-value");
    box.classList.add("has-value");
  }
  const selectedProperties = editor.querySelector<HTMLElement>(".mo-layout-properties[data-mo-selected-layout-field]");
  const selectedLayoutField = selectedProperties?.dataset.moSelectedLayoutField
    ? moLayout.fields.find((field) => field.id === selectedProperties.dataset.moSelectedLayoutField)
    : undefined;
  if (selectedProperties && selectedLayoutField?.source === "senderCnic") {
    for (const input of Array.from(selectedProperties.querySelectorAll<HTMLInputElement | HTMLSelectElement>("#moLayoutSource,#moLayoutX,#moLayoutY,#moLayoutWidth,#moLayoutHeight,#moLayoutWrap"))) {
      const label = input.closest("label");
      if (label) label.hidden = true;
      input.disabled = true;
    }
    if (!selectedProperties.querySelector("#moSenderCnicAnchorHelp")) {
      const help = document.createElement("p");
      help.id = "moSenderCnicAnchorHelp";
      help.setAttribute("role", "note");
      help.textContent = "Position and bounds follow the semantic Sender identity line and move with Sender during swaps or legacy-layout correction. Adjust font and alignment only.";
      selectedProperties.insertBefore(help, selectedProperties.querySelector("#moLayoutFontSize")?.closest("label") ?? null);
    }
  }
  const frontFrame = editor.querySelector<HTMLIFrameElement>("#moLayoutFrontPreview");
  if (frontFrame) {
    const syncSenderCnicAnchors = () => window.requestAnimationFrame(() => {
      const doc = frontFrame.contentDocument;
      const overlay = editor.querySelector<HTMLElement>('[data-mo-editor-overlay="front"]');
      if (!doc || !overlay) return;
      const frameRect = frontFrame.getBoundingClientRect();
      const overlayRect = overlay.getBoundingClientRect();
      if (!frameRect.width || !frameRect.height || !frontFrame.clientWidth || !frontFrame.clientHeight) return;
      for (const slot of ["left", "right"] as const) {
        const box = overlay.querySelector<HTMLElement>(`.mo-editor-field[data-mo-layout-source="senderCnic"][data-mo-layout-slot="${slot === "left" ? 0 : 1}"]`);
        const line = doc.querySelector<HTMLElement>(`.mo-half[data-mo-slot="${slot}"] [data-mo-party-block="sender"] [data-mo-sender-cnic-anchor]`);
        if (!box || !line) continue;
        const anchor = line.getBoundingClientRect();
        const savedWidthMm = Number(box.dataset.moLayoutWidthMm) || 42;
        const savedHeightMm = Number(box.dataset.moLayoutHeightMm) || 5;
        const width = Math.min(savedWidthMm * (96 / 25.4), Math.max(0, anchor.width - 4));
        const height = Math.min(savedHeightMm * (96 / 25.4), anchor.height);
        box.style.left = `${frameRect.left - overlayRect.left + anchor.left + 2}px`;
        box.style.top = `${frameRect.top - overlayRect.top + anchor.bottom - height}px`;
        box.style.width = `${width}px`;
        box.style.height = `${height}px`;
        box.dataset.moSemanticAnchorReady = "true";
        box.title = "Optional Sender CNIC · anchored to the Sender identity line.";
      }
    });
    frontFrame.addEventListener("load", syncSenderCnicAnchors);
    if (frontFrame.contentDocument?.readyState === "complete") syncSenderCnicAnchors();
  }
  if (hasLegacyMoPartyPositions(moLayout) && !editor.querySelector("#moCorrectLegacyPartyPositions")) {
    const warning = document.createElement("div");
    warning.className = "mo-party-position-warning";
    warning.setAttribute("role", "alert");
    warning.innerHTML = "<strong>Saved legacy party positions detected.</strong> Correct only Sender/Receiver fields still placed in their old front blocks; bindings, sizes, alignment and other customized fields are preserved. PDF and print stay disabled until corrected.";
    const correction = document.createElement("button");
    correction.type = "button";
    correction.id = "moCorrectLegacyPartyPositions";
    correction.textContent = "Correct Sender/Receiver Positions";
    correction.addEventListener("click", correctLegacyMoPartyPositions);
    warning.append(correction);
    editor.querySelector(".mo-layout-workbench")?.before(warning);
  }
  const instructions = editor.querySelector<HTMLElement>("header>div>p");
  if (instructions) instructions.textContent = "Drag a source onto either A5 half, or select it and click a form position. Move/resize ordinary fields; Sender CNIC follows the semantic Sender identity line. Edit mode intentionally repeats its selected sample on both halves; Preview Final MO and output use the paired records. Coordinates remain millimetres regardless of screen zoom.";

  editor.querySelectorAll<HTMLButtonElement>(".mo-source-chip[data-mo-layout-source]").forEach((chip) => {
    chip.setAttribute("aria-pressed", String(moPendingLayoutSource === chip.dataset.moLayoutSource));
    chip.addEventListener("click", (event) => {
      if (performance.now() - moLastSourceDragAt < 500) return;
      event.preventDefault();
      event.stopPropagation();
      const source = chip.dataset.moLayoutSource as MoDataSource | undefined;
      if (!source || !moLayoutEditMode) return;
      moPendingLayoutSource = moPendingLayoutSource === source ? undefined : source;
      moLayoutStatus = moPendingLayoutSource ? `Selected ${MO_LAYOUT_SOURCES.find((item) => item.id === source)?.label ?? source}; click a front or back form position.` : "Field placement cancelled.";
      render();
    });
  });
  editor.querySelectorAll<HTMLElement>("[data-mo-editor-overlay]").forEach((overlay) => {
    if (moPendingLayoutSource) overlay.dataset.moPendingSource = moPendingLayoutSource;
    else delete overlay.dataset.moPendingSource;
    overlay.addEventListener("click", (event) => {
      const target = event.target as HTMLElement;
      if (!moLayoutEditMode || !moPendingLayoutSource || target.closest(".mo-editor-field")) return;
      const rect = overlay.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const xAcross = Math.max(0, Math.min(297, (event.clientX - rect.left) * 297 / rect.width));
      const yMm = Math.max(0, Math.min(210, (event.clientY - rect.top) * 210 / rect.height));
      addMoLayoutSource(moPendingLayoutSource, overlay.dataset.moEditorOverlay as MoLayoutFace, xAcross, yMm, xAcross >= 148.5 ? 1 : 0);
    });
  });

  const actions = editor.querySelector<HTMLElement>(".mo-layout-actions");
  if (actions && !actions.querySelector("#moRepairLayout")) {
    const repair = document.createElement("button");
    repair.type = "button";
    repair.id = "moRepairLayout";
    repair.textContent = "Repair Layout";
    repair.disabled = !moLayout.fields.length || Boolean(moPdfAbort);
    repair.title = moLayout.fields.length ? "Preview safe MO-only positions and validate every selected record before applying." : "Add explicit mapped fields before repairing a layout.";
    repair.addEventListener("click", startMoLayoutRepairPreview);
    const reset = actions.querySelector("#moLayoutReset");
    (reset?.parentElement ?? actions).insertBefore(repair, reset?.nextSibling ?? null);
  }
  if (actions && moLayout.fields.length && !actions.querySelector("#moPreviewFinal")) {
    const previewButton = document.createElement("button");
    previewButton.type = "button";
    previewButton.id = "moPreviewFinal";
    previewButton.className = "mo-preview-final-button";
    previewButton.textContent = "Preview Final MO";
    previewButton.addEventListener("click", () => {
      moPendingLayoutSource = undefined;
      moCleanPreview = true;
      render();
    });
    const reset = actions.querySelector("#moLayoutReset");
    (reset?.parentElement ?? actions).insertBefore(previewButton, reset?.nextSibling ?? null);
  }
  if (actions && !actions.querySelector("#moEditorZoomControls")) {
    const zoom = document.createElement("div");
    zoom.id = "moEditorZoomControls";
    zoom.className = "mo-editor-zoom-controls";
    zoom.setAttribute("aria-label", "MO editor zoom");
    zoom.innerHTML = `<button type="button" id="moFitToWidth">Fit to Width</button><button type="button" id="moZoomOut" aria-label="Zoom out">−</button><output id="moZoomLevel">100%</output><button type="button" id="moZoomIn" aria-label="Zoom in">+</button><button type="button" id="moZoomReset">Reset Zoom</button>`;
    actions.append(zoom);
    zoom.querySelector("#moFitToWidth")?.addEventListener("click", () => { moEditorZoom = 1; updateMoEditorViewport(); });
    zoom.querySelector("#moZoomReset")?.addEventListener("click", () => { moEditorZoom = 1; updateMoEditorViewport(); });
    zoom.querySelector("#moZoomIn")?.addEventListener("click", () => { moEditorZoom = Math.min(2, moEditorZoom + 0.1); updateMoEditorViewport(); });
    zoom.querySelector("#moZoomOut")?.addEventListener("click", () => { moEditorZoom = Math.max(0.4, moEditorZoom - 0.1); updateMoEditorViewport(); });
  }

  const fontInput = editor.querySelector<HTMLInputElement>("#moLayoutFontSize");
  const properties = editor.querySelector<HTMLElement>(".mo-layout-properties[data-mo-selected-layout-field]");
  if (fontInput && properties && !properties.querySelector("#moLayoutFontIncrease")) {
    const selectedId = properties.dataset.moSelectedLayoutField;
    const selected = moLayout.fields.find((field) => field.id === selectedId);
    const label = fontInput.closest("label");
    if (selected && label) {
      const controls = document.createElement("div");
      controls.className = "mo-font-adjust";
      const decrease = document.createElement("button");
      decrease.type = "button";
      decrease.id = "moLayoutFontDecrease";
      decrease.setAttribute("aria-label", "Decrease font size");
      decrease.textContent = "−";
      const increase = document.createElement("button");
      increase.type = "button";
      increase.id = "moLayoutFontIncrease";
      increase.setAttribute("aria-label", "Increase font size");
      increase.textContent = "+";
      controls.append(decrease, fontInput, increase);
      label.append(controls);
      const bold = document.createElement("button");
      bold.type = "button";
      bold.id = "moLayoutBold";
      bold.className = "mo-bold-toggle";
      bold.setAttribute("aria-pressed", String(selected.bold));
      bold.textContent = selected.bold ? "Bold: On" : "Bold: Off";
      label.insertAdjacentElement("afterend", bold);
      decrease.addEventListener("click", () => applyLayoutProperty(selected.id, "fontSizePt", String(Math.max(4, selected.fontSizePt - 0.5))));
      increase.addEventListener("click", () => applyLayoutProperty(selected.id, "fontSizePt", String(Math.min(48, selected.fontSizePt + 0.5))));
      bold.addEventListener("click", () => applyLayoutProperty(selected.id, "bold", !selected.bold));
    }
  }
  if (moCleanPreview && moLayout.fields.length) renderMoCleanPreview(editor);
  else document.querySelector(".mo-clean-preview")?.remove();
  observeMoEditorViewport();
}

function cancelMoLayoutRepairPreview(): void {
  moLayoutRepairAbort?.abort();
  moLayoutRepairAbort = undefined;
  moLayoutRepairPreview = undefined;
  moCleanPreview = false;
  moLayoutEditMode = true;
  moLayoutStatus = "Repair preview cancelled; the saved layout is unchanged.";
  render();
}

function startMoLayoutRepairPreview(): void {
  if (!moLayout.fields.length || moPdfAbort) return;
  let plan: MoLayoutRepairPlan;
  try {
    plan = proposeMoLayoutRepair(moLayout);
  } catch (error) {
    moLayoutError = error instanceof Error ? error.message : "MO_LAYOUT_REPAIR_PROPOSAL_FAILED";
    moLayoutStatus = "No repair proposal was applied; the saved layout remains unchanged.";
    render();
    return;
  }
  moLayoutRepairAbort?.abort();
  const preview: MoLayoutRepairPreview = Object.freeze({ plan, validation: "pending" });
  moLayoutRepairPreview = preview;
  moPendingLayoutSource = undefined;
  moSelectedLayoutFieldId = undefined;
  moLayoutEditMode = false;
  moCleanPreview = true;
  moCleanPreviewFace = "front";
  moLayoutStatus = `Previewing ${plan.changes.length} proposed safe layout changes; nothing is saved until Apply Repair.`;
  moLayoutError = "Repair proposal preview only; saved layout and output remain unchanged.";
  render();

  const controller = new AbortController();
  moLayoutRepairAbort = controller;
  const projection = currentMoProjection();
  const cnic = formatSenderCnic(moSenderCnicInput);
  const senderCnic = cnic.status === "valid" ? cnic.formatted : "";
  const faces = moPrintSideMode === "front-only" ? ["front"] as const : moPrintSideMode === "back-only" ? ["back"] as const : ["front", "back"] as const;
  void validateMoBatchLayout(projection.candidates, senderCnic, moBackRotation, moSessionMappings, plan.layout, faces, controller.signal, (checked, total) => {
    const status = document.querySelector<HTMLElement>("#moRepairBatchStatus");
    if (status && moLayoutRepairPreview?.plan === plan) status.textContent = `Validating all ${projection.candidates.length} selected records (${checked}/${total} front/back face documents)…`;
  }).then((report) => {
    if (controller.signal.aborted || moLayoutRepairPreview?.plan !== plan) return;
    moLayoutRepairPreview = Object.freeze({ plan, validation: report.diagnostics.length ? "blocked" : "valid", report });
    moLayoutStatus = `Proposal checked against all ${report.checkedRecords} selected records (${report.sheetCount} sheets; ${report.checkedFaceDocuments} rendered face documents; ${Math.round(report.validationDurationMs)} ms; static artwork ${report.staticArtworkGeometryMeasurements} measured/${report.staticArtworkGeometryCacheHits} reused).`;
    render();
  }).catch((error) => {
    if (controller.signal.aborted || moLayoutRepairPreview?.plan !== plan) return;
    const message = error instanceof Error ? error.message : "MO_LAYOUT_BATCH_VALIDATION_FAILED";
    moLayoutRepairPreview = Object.freeze({ plan, validation: "error", error: message });
    moLayoutStatus = "The proposed layout could not be fully validated; no changes were saved.";
    render();
  });
}

function applyMoLayoutRepair(): void {
  const preview = moLayoutRepairPreview;
  if (!preview || !preview.plan.changes.length || preview.validation === "pending" || preview.validation === "checking" || preview.validation === "error") return;
  try {
    saveMoLayout(preview.plan.layout, window.localStorage);
    moLayout = preview.plan.layout;
    moLayoutRepairAbort?.abort();
    moLayoutRepairAbort = undefined;
    moLayoutRepairPreview = undefined;
    moLayoutBatchAbort?.abort();
    moLayoutBatchAbort = undefined;
    if (moLayoutBatchTimer !== undefined) window.clearTimeout(moLayoutBatchTimer);
    moLayoutBatchTimer = undefined;
    moLayoutBatchState = undefined;
    moLayoutBatchGeneration += 1;
    moCleanPreview = false;
    moLayoutEditMode = true;
    moLayoutStatus = `Applied ${preview.plan.changes.length} approved MO layout changes; validating the full selected batch.`;
    moLayoutError = "Validating mapped fields across all selected records.";
    render();
  } catch {
    moLayoutStatus = "Repair could not be saved; the previous saved and in-memory layout remains unchanged.";
    moLayoutError = "MO_LAYOUT_REPAIR_SAVE_FAILED";
    render();
  }
}

function renderMoCleanPreview(editor: HTMLElement): void {
  document.querySelector(".mo-clean-preview")?.remove();
  const parent = editor.parentElement;
  if (!parent) return;
  const repairPreview = moLayoutRepairPreview;
  const sourceFrames = {
    front: editor.querySelector<HTMLIFrameElement>("#moLayoutFrontPreview"),
    back: editor.querySelector<HTMLIFrameElement>("#moLayoutBackPreview"),
  };
  const preview = document.createElement("section");
  preview.className = "mo-clean-preview";
  preview.id = "moFinalMoPreview";
  const header = document.createElement("header");
  const heading = document.createElement("div");
  heading.innerHTML = repairPreview
    ? "<h2>Repair Layout · Proposed Preview</h2><p>This is a temporary proposal. The saved layout and MO PDF/print output stay unchanged until Apply Repair is explicitly selected.</p>"
    : "<h2>Preview Final MO</h2><p>Clean A4 landscape preview of the same saved layout, selected records, original artwork and millimetre coordinates used by PDF/print.</p>";
  const returnButton = document.createElement("button");
  returnButton.type = "button";
  returnButton.id = repairPreview ? "moCancelRepairPreview" : "moReturnToLayout";
  returnButton.textContent = repairPreview ? "Cancel Repair Preview" : "Return to Layout Editor";
  returnButton.addEventListener("click", () => { if (repairPreview) cancelMoLayoutRepairPreview(); else { moCleanPreview = false; render(); } });
  header.append(heading, returnButton);

  let repairSummary: HTMLElement | undefined;
  if (repairPreview) {
    repairSummary = document.createElement("section");
    repairSummary.className = "mo-repair-summary";
    repairSummary.id = "moRepairSummary";
    const unresolvedCount = repairPreview.plan.unresolved.length;
    const validation = repairPreview.validation === "pending" || repairPreview.validation === "checking"
      ? `Checking all ${currentMoProjection().candidates.length} selected records across front/back HTML sections…`
      : repairPreview.validation === "error"
        ? `Full-batch validation failed; output remains blocked. ${repairPreview.error ?? ""}`
        : repairPreview.report?.diagnostics.length
          ? `${repairPreview.report.diagnostics.length} blocking diagnostics remain after the proposed repairs; you can apply safe changes, then adjust listed fields directly. ${unresolvedCount ? `${unresolvedCount} ambiguous/Intimation placements were preserved.` : ""}`
          : `PASS · ${repairPreview.report?.checkedRecords ?? 0} selected records checked across ${repairPreview.report?.sheetCount ?? 0} sheets and ${repairPreview.report?.checkedFaceDocuments ?? 0} rendered front/back face documents (${Math.round(repairPreview.report?.validationDurationMs ?? 0)} ms; static artwork ${repairPreview.report?.staticArtworkGeometryMeasurements ?? 0} measured/${repairPreview.report?.staticArtworkGeometryCacheHits ?? 0} reused).${unresolvedCount ? ` ${unresolvedCount} ambiguous/Intimation fields were preserved for direct adjustment.` : ""}`;
    const changeItems = repairPreview.plan.changes.map((change) => {
      const label = MO_LAYOUT_SOURCES.find((source) => source.id === change.source)?.label ?? change.source;
      const bold = repairPreview.plan.layout.fields.find((field) => field.id === change.fieldId)?.bold ? "Bold retained" : "Regular retained";
      const before = `x${change.before.xMm.toFixed(1)} y${change.before.yMm.toFixed(1)} · ${change.before.widthMm.toFixed(1)}×${change.before.heightMm.toFixed(1)} mm · ${change.before.fontSizePt.toFixed(1)} pt · ${change.before.wrap ? "wrap" : "no wrap"}`;
      const after = `x${change.after.xMm.toFixed(1)} y${change.after.yMm.toFixed(1)} · ${change.after.widthMm.toFixed(1)}×${change.after.heightMm.toFixed(1)} mm · ${change.after.fontSizePt.toFixed(1)} pt · ${change.after.wrap ? "wrap" : "no wrap"}`;
      return `<li data-mo-repair-field="${esc(change.fieldId)}"><b>${esc(label)}</b>: ${esc(before)} → ${esc(after)} · ${esc(bold)}</li>`;
    }).join("");
    const unresolvedItems = repairPreview.plan.unresolved.map((issue) => {
      const label = MO_LAYOUT_SOURCES.find((source) => source.id === issue.source)?.label ?? issue.source;
      return `<li data-mo-repair-unresolved="${esc(issue.fieldId)}"><b>${esc(label)}</b>: ${esc(issue.message)} <button type="button" data-mo-repair-select="${esc(issue.fieldId)}">Select ${esc(label)} in editor</button></li>`;
    }).join("");
    const blockingItems = (repairPreview.report?.diagnostics ?? []).map((issue) => {
      const label = issue.source ? MO_LAYOUT_SOURCES.find((source) => source.id === issue.source)?.label ?? issue.source : "Mapped field";
      const select = issue.fieldId ? `<button type="button" data-mo-repair-select="${esc(issue.fieldId)}">Select ${esc(label)} in editor</button>` : "";
      return `<li>${esc(issue.message)} ${select}</li>`;
    }).join("");
    repairSummary.innerHTML = `<p id="moRepairBatchStatus" role="status">${esc(validation)}</p><h3>Proposed mapped-field changes (${repairPreview.plan.changes.length})</h3>${changeItems ? `<ul>${changeItems}</ul>` : "<p>No safe automatic changes proposed.</p>"}${blockingItems ? `<h3>Blocking issues (${repairPreview.report?.diagnostics.length ?? 0})</h3><ul>${blockingItems}</ul>` : ""}${unresolvedItems ? `<h3>Preserved for direct adjustment (${repairPreview.plan.unresolved.length})</h3><ul>${unresolvedItems}</ul>` : ""}`;
  }

  const toolbar = document.createElement("div");
  toolbar.className = "mo-clean-preview-toolbar";
  const faceLabel = document.createElement("label");
  faceLabel.textContent = "Face";
  const faceSelect = document.createElement("select");
  faceSelect.id = "moCleanPreviewFace";
  faceSelect.innerHTML = `<option value="front" ${moCleanPreviewFace === "front" ? "selected" : ""}>Front · Section 1</option><option value="back" ${moCleanPreviewFace === "back" ? "selected" : ""}>Back · Section 2</option>`;
  faceLabel.append(faceSelect);
  faceSelect.addEventListener("change", () => {
    moCleanPreviewFace = faceSelect.value === "back" ? "back" : "front";
    const frame = preview.querySelector<HTMLIFrameElement>("#moFinalPreview");
    if (frame) {
      frame.srcdoc = sourceFrames[moCleanPreviewFace]?.srcdoc ?? "";
      frame.title = `Money Orders final ${moCleanPreviewFace} sheet preview`;
    }
  });
  toolbar.append(faceLabel);
  const sampleLabel = editor.querySelector<HTMLLabelElement>("#moLayoutSampleRecord")?.closest("label");
  const faceModeLabel = editor.querySelector<HTMLSelectElement>("#moPrintSideMode")?.closest("label");
  const rotationLabel = editor.querySelector<HTMLSelectElement>("#moLayoutBackRotation")?.closest("label");
  const zoomControls = editor.querySelector<HTMLElement>("#moEditorZoomControls");
  const cnicControls = document.querySelector<HTMLElement>(".mo-controls");
  const sheetNav = document.querySelector<HTMLElement>(".mo-sheet-nav");
  if (sampleLabel) toolbar.append(sampleLabel);
  if (!repairPreview && faceModeLabel) toolbar.append(faceModeLabel);
  if (!repairPreview && rotationLabel) toolbar.append(rotationLabel);
  if (zoomControls) toolbar.append(zoomControls);
  if (!repairPreview && cnicControls) toolbar.append(cnicControls);
  if (sheetNav) toolbar.append(sheetNav);
  if (repairPreview) {
    const cnicNote = document.createElement("p");
    cnicNote.className = "mo-repair-cnic-note";
    cnicNote.textContent = "Sender CNIC is not part of this layout repair preview; enter or clear the optional session-only value after applying.";
    toolbar.append(cnicNote);
  }

  const stageWrap = document.createElement("div");
  stageWrap.className = "mo-clean-preview-stage-wrap";
  const stage = document.createElement("div");
  stage.className = "mo-final-preview-stage";
  stage.id = "moFinalPreviewStage";
  const frame = document.createElement("iframe");
  frame.id = "moFinalPreview";
  frame.title = `Money Orders final ${moCleanPreviewFace} sheet preview`;
  frame.setAttribute("sandbox", "allow-same-origin");
  frame.setAttribute("referrerpolicy", "no-referrer");
  frame.srcdoc = sourceFrames[moCleanPreviewFace]?.srcdoc ?? "";
  stage.append(frame);
  stageWrap.append(stage);

  const cleanWarning = document.createElement("p");
  cleanWarning.className = "mo-clean-preview-warning";
  const warningText = editor.querySelector<HTMLElement>(".mo-mapping-fit-error")?.textContent?.trim() ?? "";
  cleanWarning.textContent = warningText;
  cleanWarning.hidden = repairPreview !== undefined || !warningText;

  const actions = document.createElement("div");
  actions.className = "mo-clean-preview-actions";
  const layoutActions = editor.querySelector<HTMLElement>(".mo-layout-actions");
  const visibleButtons = ["#moLayoutSave", "#moLayoutReload", "#moRepairLayout", "#downloadMoPdf", "#downloadMoLayoutPdf", "#printMoBatch", "#cancelMoPdf"];
  if (repairPreview) {
    const apply = document.createElement("button");
    apply.type = "button";
    apply.id = "moApplyLayoutRepair";
    const blockedCount = repairPreview.report?.diagnostics.length ?? 0;
    const remainingCount = blockedCount + repairPreview.plan.unresolved.length;
    apply.textContent = remainingCount ? `Apply safe changes (${remainingCount} issues remain)` : `Apply Repair (${repairPreview.plan.changes.length} changes)`;
    apply.disabled = repairPreview.validation === "pending" || repairPreview.validation === "checking" || repairPreview.validation === "error" || repairPreview.plan.changes.length === 0;
    apply.addEventListener("click", applyMoLayoutRepair);
    actions.append(apply);
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.id = "moCancelLayoutRepair";
    cancel.textContent = "Cancel without changing saved layout";
    cancel.addEventListener("click", cancelMoLayoutRepairPreview);
    actions.append(cancel);
  } else {
    for (const selector of visibleButtons) {
      const button = editor.querySelector<HTMLButtonElement>(selector) ?? document.querySelector<HTMLButtonElement>(selector);
      if (button) actions.append(button);
    }
  }
  const status = document.querySelector<HTMLElement>("#moPdfStatus");
  if (status) actions.append(status);
  void layoutActions;

  preview.append(header, ...(repairSummary ? [repairSummary] : []), toolbar, cleanWarning, stageWrap, actions);
  preview.querySelectorAll<HTMLButtonElement>("[data-mo-repair-select]").forEach((button) => button.addEventListener("click", () => {
    const fieldId = button.dataset.moRepairSelect;
    const field = moLayoutRepairPreview?.plan.layout.fields.find((candidate) => candidate.id === fieldId);
    moLayoutRepairPreview = undefined;
    moCleanPreview = false;
    if (field) {
      moSelectedLayoutFieldId = field.id;
      moLayoutEditMode = true;
      moLayoutStatus = `Selected ${MO_LAYOUT_SOURCES.find((source) => source.id === field.source)?.label ?? field.source} for direct adjustment. The proposed repair was not applied.`;
    }
    render();
  }));
  editor.insertAdjacentElement("afterend", preview);
  const hiddenSelectors = [".mo-heading", ".mo-warning", ".mo-summary", ".mo-required-fields", ".mo-manual-overrides", ".mo-mapping-review", ".mo-exclusions", ".mo-sheet-nav", ".mo-controls", ".mo-export-controls", "#moMappingFitError"];
  for (const selector of hiddenSelectors) {
    const element = document.querySelector<HTMLElement>(selector);
    if (element && !preview.contains(element)) element.hidden = true;
  }
  editor.hidden = true;
}

function updateMoLayoutField(fieldId: string, patch: Partial<Omit<MoLayoutField, "id">>): void {
  try {
    moLayout = updateLayoutFieldConfig(moLayout, fieldId, patch);
    moSelectedLayoutFieldId = fieldId;
    moLayoutStatus = "Unsaved layout changes (field values are not stored).";
    moLayoutError = "";
  } catch (error) {
    moLayoutError = error instanceof Error ? error.message : "MO_LAYOUT_INVALID";
  }
  render();
}

function addMoLayoutSource(source: MoDataSource, face: MoLayoutFace, sheetXmm: number, yMm: number, slot: 0 | 1): void {
  let xMm = Math.max(0, Math.min(148.5, sheetXmm - slot * 148.5));
  let topMm = Math.max(0, Math.min(210, yMm));
  if (source === "senderCnic") {
    const anchor = findSenderCnicLayoutPosition(face, slot === 0 ? "left" : "right");
    if (!anchor) {
      moLayoutError = "Sender CNIC is pinned to its section-1 sender identity line; drop it on the front face only.";
      moLayoutStatus = "Field was not added.";
      render();
      return;
    }
    xMm = anchor.xMm;
    topMm = anchor.yMm;
    face = "front";
  }
  const field = newMoLayoutField(crypto.randomUUID(), source, face, xMm, topMm);
  xMm = field.xMm;
  topMm = field.yMm;
  const existing = moLayout.fields.find((current) => current.source === source && current.face === face && Math.abs(current.xMm - xMm) < 2 && Math.abs(current.yMm - topMm) < 2);
  if (existing) {
    moSelectedLayoutFieldId = existing.id;
    moPendingLayoutSource = undefined;
    moLayoutStatus = "That source is already placed here; the existing field is selected.";
    moLayoutError = "";
    render();
    return;
  }
  const bounded = validateMoLayout({ ...moLayout, fields: [...moLayout.fields, field] });
  moLayout = bounded;
  moSelectedLayoutFieldId = field.id;
  moLayoutStatus = "Unsaved layout changes (positions/source IDs only).";
  moLayoutError = "";
  moPendingLayoutSource = undefined;
  render();
}

function handleMoLayoutDrop(overlay: HTMLElement, event: DragEvent): void {
  event.preventDefault();
  if (!moLayoutEditMode || !event.dataTransfer) return;
  const rect = overlay.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const xAcross = Math.max(0, Math.min(297, (event.clientX - rect.left) * 297 / rect.width));
  const yMm = Math.max(0, Math.min(210, (event.clientY - rect.top) * 210 / rect.height));
  const slot = (xAcross >= 148.5 ? 1 : 0) as 0 | 1;
  const existingId = event.dataTransfer.getData("application/x-mo-layout-field");
  const source = event.dataTransfer.getData("application/x-mo-layout-source") as MoDataSource;
  const face = overlay.dataset.moEditorOverlay as MoLayoutFace;
  if (existingId) {
    const current = moLayout.fields.find((field) => field.id === existingId);
    if (!current) return;
    if (current.source === "senderCnic") {
      const anchor = findSenderCnicLayoutPosition(face, slot === 0 ? "left" : "right");
      if (!anchor) {
        moLayoutError = "Sender CNIC is pinned to the section-1 sender identity line; it cannot move to a receiver/back field.";
        render();
        return;
      }
      moSelectedLayoutFieldId = existingId;
      moLayoutStatus = "Sender CNIC remains anchored to the semantic Sender identity line.";
      moLayoutError = "";
      render();
      return;
    }
    const xMm = Math.max(0, Math.min(148.5 - current.widthMm, xAcross - slot * 148.5));
    const newY = Math.max(0, Math.min(210 - current.heightMm, yMm));
    updateMoLayoutField(existingId, { face, xMm, yMm: newY });
    return;
  }
  if (!MO_LAYOUT_SOURCES.some((item) => item.id === source)) return;
  addMoLayoutSource(source, face, xAcross, yMm, slot);
}

function updateMoLayoutPointer(event: PointerEvent): void {
  const pointer = moLayoutPointer;
  if (!pointer) return;
  if (pointer.field.source === "senderCnic") return;
  const overlay = document.querySelector<HTMLElement>(`[data-mo-editor-overlay="${pointer.face}"]`);
  if (!overlay) return;
  const rect = overlay.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const deltaX = (event.clientX - pointer.startX) * 297 / rect.width;
  const deltaY = (event.clientY - pointer.startY) * 210 / rect.height;
  let patch: Partial<Omit<MoLayoutField, "id">>;
  if (pointer.mode === "move") {
    const absoluteX = (event.clientX - rect.left) * 297 / rect.width;
    const slot = absoluteX >= 148.5 ? 1 : 0;
    const absoluteY = (event.clientY - rect.top) * 210 / rect.height;
    patch = {
      xMm: Math.max(0, Math.min(148.5 - pointer.field.widthMm, absoluteX - slot * 148.5 - pointer.grabXmm)),
      yMm: Math.max(0, Math.min(210 - pointer.field.heightMm, absoluteY - pointer.grabYmm)),
    };
  } else {
    patch = {
      widthMm: Math.max(4, Math.min(148.5 - pointer.field.xMm, pointer.field.widthMm + deltaX)),
      heightMm: Math.max(3, Math.min(210 - pointer.field.yMm, pointer.field.heightMm + deltaY)),
    };
  }
  try {
    moLayout = updateLayoutFieldConfig(moLayout, pointer.id, patch);
    moLayoutStatus = "Unsaved layout changes (positions/bindings only).";
    moLayoutError = "";
  } catch (error) {
    moLayoutError = error instanceof Error ? error.message : "MO_LAYOUT_INVALID";
    return;
  }
  const updated = moLayout.fields.find((field) => field.id === pointer.id);
  if (!updated) return;
  const pxPerMm = 96 / 25.4;
  for (const box of Array.from(document.querySelectorAll<HTMLElement>(`.mo-editor-field[data-mo-layout-id="${pointer.id}"]`))) {
    const slot = Number(box.dataset.moLayoutSlot) || 0;
    box.style.left = `${(slot * 148.5 + updated.xMm) * pxPerMm}px`;
    box.style.top = `${updated.yMm * pxPerMm}px`;
    box.style.width = `${updated.widthMm * pxPerMm}px`;
    box.style.height = `${updated.heightMm * pxPerMm}px`;
  }
}

function findSenderCnicLayoutPosition(face: "front" | "back", slot: "left" | "right"): Readonly<{ xMm: number; yMm: number }> | undefined {
  if (face !== "front") return undefined;
  const doc = document.querySelector<HTMLIFrameElement>("#moLayoutFrontPreview")?.contentDocument;
  const half = doc?.querySelector<HTMLElement>(`.mo-half[data-mo-slot="${slot}"]`);
  const line = half?.querySelector<HTMLElement>('[data-mo-party-block="sender"] [data-mo-sender-cnic-anchor]');
  if (!half || !line) return undefined;
  const halfRect = half.getBoundingClientRect();
  const lineRect = line.getBoundingClientRect();
  const mmPerPx = 148.5 / halfRect.width;
  return Object.freeze({ xMm: Math.max(0, (lineRect.left - halfRect.left + 2) * mmPerPx), yMm: Math.max(0, (lineRect.top - halfRect.top) * (210 / halfRect.height)) });
}

function updatePendingMoMapping(event: Event): void {
  const input = event.target;
  if (!(input instanceof HTMLInputElement) || !input.matches("[data-mo-map-index][data-mo-map-key]")) return;
  const sourceIndex = Number(input.dataset.moMapIndex);
  const key = input.dataset.moMapKey as MoSessionMappingKey;
  if (!Number.isInteger(sourceIndex) || !key) return;
  const current = moPendingMappings.get(sourceIndex) ?? moSessionMappings.get(sourceIndex) ?? emptyMoSessionMapping();
  moPendingMappings.set(sourceIndex, Object.freeze({ ...current, [key]: input.value }));
  const status = document.querySelector<HTMLElement>("#moPdfStatus");
  if (status) status.textContent = "Unconfirmed MO-session edit; press Confirm to apply to this draft only.";
}

function confirmMoSessionChoices(): void {
  moSessionMappings = new Map(moPendingMappings);
  moPendingMappings = new Map(moSessionMappings);
  const selected = Array.from(moSessionMappings, ([index, mapping]) => ({ index, mapping }))
    .filter(({ mapping }) => hasMoSessionMapping(mapping));
  const partyChoices = selected.flatMap(({ index, mapping }) => [
    mapping.senderSource === "blank" ? "" : `${index}:sender=${mapping.senderSource}`,
    mapping.receiverSource === "blank" ? "" : `${index}:receiver=${mapping.receiverSource}`,
  ]).filter(Boolean);
  moPdfState = Object.freeze({
    exporting: false,
    message: `Confirmed ${selected.length} MO-session row choices. ${partyChoices.join(", ")}. Not postal-verified.`,
  });
  render();
}

function bindMoMappingHandlers(): void {
  if (moMappingHandlersBound) return;
  app.addEventListener("input", updatePendingMoMapping);
  app.addEventListener("change", updatePendingMoMapping);
  app.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const choice = target.closest<HTMLButtonElement>("[data-mo-map-choice-key][data-mo-map-choice-index][data-mo-map-choice-value]");
    if (choice) {
      event.preventDefault();
      const sourceIndex = Number(choice.dataset.moMapChoiceIndex);
      const key = choice.dataset.moMapChoiceKey as MoSessionMappingKey;
      const value = choice.dataset.moMapChoiceValue;
      if (!Number.isInteger(sourceIndex) || !key || value === undefined) return;
      const current = moPendingMappings.get(sourceIndex) ?? moSessionMappings.get(sourceIndex) ?? emptyMoSessionMapping();
      const confirmed = Object.freeze({ ...current, [key]: value });
      moPendingMappings.set(sourceIndex, confirmed);
      moSessionMappings.set(sourceIndex, confirmed);
      moPdfState = Object.freeze({ exporting: false, message: `Confirmed ${key} source for row ${sourceIndex + 1}; user-confirmed only, not postal-verified.` });
      render();
      return;
    }
    if (target.closest("#confirmMoMappings")) {
      event.preventDefault();
      confirmMoSessionChoices();
    }
  });
  moMappingHandlersBound = true;
}

async function downloadMoPdf(draftMode = false) {
  if (moPdfAbort || view !== "mo") return;
  const projection = currentMoProjection();
  if (!projection.candidates.length || formatSenderCnic(moSenderCnicInput).status === "invalid") return;
  if (draftMode && !projection.candidates.some((candidate) => hasMoSessionMapping(moSessionMappings.get(candidate.sourceIndex) ?? emptyMoSessionMapping()))) return;
  if (draftMode) {
    const invalidMapping = projection.candidates.map((candidate) => moSessionMappingError(moSessionMappings.get(candidate.sourceIndex) ?? emptyMoSessionMapping())).find(Boolean);
    if (invalidMapping) {
      moPdfState = Object.freeze({ exporting: false, error: invalidMapping });
      render();
      return;
    }
  }
  const controller = new AbortController();
  moPdfAbort = controller;
  moPdfState = Object.freeze({ exporting: true, message: draftMode ? "Preparing user-confirmed draft PDF…" : "Preparing blank manual-completion PDF…" });
  render();
  try {
    const { createMoPdfBlob } = await import("./mo/pdf");
    const blob = await createMoPdfBlob(projection.candidates, moSenderCnicInput, {
      signal: controller.signal,
      backRotation: moBackRotation,
      mappings: draftMode ? moSessionMappings : undefined,
      draftMode,
      onProgress: ({ completedPages, totalPages }) => {
        moPdfState = Object.freeze({ exporting: true, progress: Object.freeze({ completedPages, totalPages }) });
        const status = document.querySelector<HTMLElement>("#moPdfStatus");
        if (status) status.textContent = `Preparing blank forms: ${completedPages}/${totalPages} pages`;
      },
    });
    if (controller.signal.aborted) throw new DOMException("MO PDF export cancelled", "AbortError");
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `mo51-${draftMode ? "user-confirmed-draft" : "manual-completion"}-${projection.candidates.length}-forms.pdf`;
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    moPdfState = Object.freeze({ exporting: false, message: `Downloaded ${Math.ceil(projection.candidates.length / 2) * 2}-page ${draftMode ? "user-confirmed DRAFT" : "blank manual-completion"} packet.` });
  } catch (error) {
    const cancelled = error instanceof DOMException && error.name === "AbortError";
    if (moPdfAbort === controller) {
      const detail = error instanceof Error ? error.message.slice(0, 120) : "UNKNOWN_LOCAL_ERROR";
      moPdfState = Object.freeze({
        exporting: false,
        error: cancelled ? "Export cancelled. No PDF was produced." : `MO PDF export failed (${detail}). No file was downloaded.`,
      });
    }
  } finally {
    if (moPdfAbort === controller) {
      moPdfAbort = undefined;
      render();
    }
  }
}

async function runMoLayoutOutput(printAfterBuild: boolean): Promise<void> {
  if (moPdfAbort || view !== "mo") return;
  const projection = currentMoProjection();
  if (!projection.candidates.length) {
    moLayoutError = "No eligible selected VPL/VPP records.";
    render();
    return;
  }
  if (!moLayout.fields.length) {
    moLayoutError = "Drag at least one source field onto the money-order artwork before batch output.";
    render();
    return;
  }
  if (formatSenderCnic(moSenderCnicInput).status === "invalid") {
    moLayoutError = "Sender CNIC is invalid; correct or clear it before output.";
    render();
    return;
  }
  const missing = projection.candidates.flatMap((candidate) => moLayout.fields
    .filter((field) => field.source !== "senderCnic" && !resolveMoLayoutSource(candidate, field.source, moSenderCnicInput, moSessionMappings.get(candidate.sourceIndex) ?? emptyMoSessionMapping()))
    .map((field) => `source row ${candidate.sourceIndex + 1}: ${MO_LAYOUT_SOURCES.find((source) => source.id === field.source)?.label ?? "mapped field"}`));
  if (missing.length || moLayoutError) {
    moLayoutError = missing.length ? `Missing selected layout values: ${missing.join(", ")}` : moLayoutError;
    render();
    return;
  }

  const popup = printAfterBuild ? window.open("about:blank", "_blank") : null;
  if (printAfterBuild && !popup) {
    moLayoutError = "MO_PRINT_POPUP_BLOCKED: allow a local print tab, then retry.";
    render();
    return;
  }
  moPrintWindow = popup;
  const controller = new AbortController();
  moPdfAbort = controller;
  moPdfState = Object.freeze({ exporting: true, message: printAfterBuild ? "Preparing batch for the system print dialog…" : "Preparing mapped batch PDF…" });
  render();
  let url: string | undefined;
  const phaseTimes = new Map<string, { durationMs: number; count: number }>();
  const validationDurationMs = moLayoutBatchState?.report?.validationDurationMs ?? 0;
  const phaseSummary = (): string => {
    const phases = [...phaseTimes.entries()].map(([phase, measurement]) => `${phase} ${Math.round(measurement.durationMs)}ms/${measurement.count}`);
    return `validation ${Math.round(validationDurationMs)}ms${phases.length ? `; ${phases.join("; ")}` : ""}`;
  };
  try {
    const { createMoPdfBlob } = await import("./mo/pdf");
    const blob = await createMoPdfBlob(projection.candidates, moSenderCnicInput, {
      signal: controller.signal,
      backRotation: moBackRotation,
      mappings: moSessionMappings,
      layout: moLayout,
      sideMode: moPrintSideMode,
      onTiming: (phase, durationMs) => {
        const current = phaseTimes.get(phase) ?? { durationMs: 0, count: 0 };
        phaseTimes.set(phase, { durationMs: current.durationMs + durationMs, count: current.count + 1 });
      },
      onProgress: ({ completedPages, totalPages }) => {
        moPdfState = Object.freeze({ exporting: true, progress: Object.freeze({ completedPages, totalPages }) });
        const status = document.querySelector<HTMLElement>("#moPdfStatus");
        if (status) status.textContent = `Rendering mapped batch: ${completedPages}/${totalPages} pages`;
      },
    });
    if (controller.signal.aborted) throw new DOMException("MO layout output cancelled", "AbortError");
    if (blob.type !== "application/pdf") throw new Error("MO_OUTPUT_NOT_APPLICATION_PDF");
    const pageCount = Math.ceil(projection.candidates.length / 2) * (moPrintSideMode === "paired" ? 2 : 1);
    await logEvent("PDF_GENERATED", { rows: projection.candidates.length, pages: pageCount });
    if (controller.signal.aborted) throw new DOMException("MO layout output cancelled", "AbortError");
    url = URL.createObjectURL(blob);
    if (printAfterBuild && popup) {
      const printUrl = url;
      let targetTimer: number | undefined;
      let verificationTimer: number | undefined;
      let revokeFallbackTimer: number | undefined;
      let settled = false;
      const clearVerificationTimers = (): void => {
        if (targetTimer !== undefined) window.clearTimeout(targetTimer);
        if (verificationTimer !== undefined) window.clearInterval(verificationTimer);
        if (revokeFallbackTimer !== undefined) window.clearTimeout(revokeFallbackTimer);
      };
      const failClosed = (reason: string): void => {
        if (settled) return;
        settled = true;
        clearVerificationTimers();
        if (!popup.closed) popup.close();
        URL.revokeObjectURL(printUrl);
        moPrintWindow = null;
        moPdfState = Object.freeze({ exporting: false, error: `MO_PRINT_TARGET_REJECTED: ${reason}. No print was requested.` });
        render();
      };
      const verifyPopupTarget = (): void => {
        if (settled) return;
        if (popup.closed) {
          failClosed("the generated PDF popup closed before verification");
          return;
        }
        let actualUrl = "";
        let contentType = "";
        try {
          actualUrl = popup.location.href;
          contentType = popup.document.contentType;
        } catch {
          // Cross-origin or browser-internal pages are never valid print targets.
          failClosed("the print target is not an accessible same-origin PDF document");
          return;
        }
        if (actualUrl === "about:blank") return;
        if (actualUrl !== printUrl) {
          failClosed("popup did not resolve to the exact generated PDF blob");
          return;
        }
        if (!isExpectedMoPrintTarget(actualUrl, printUrl, contentType)) return;
        settled = true;
        clearVerificationTimers();
        // Chrome may replace the about:blank target with its PDF viewer; do not revoke on that target's pagehide.
        revokeFallbackTimer = window.setTimeout(() => {
          URL.revokeObjectURL(printUrl);
          if (moPrintWindow === popup) moPrintWindow = null;
        }, MO_PRINT_BLOB_URL_FALLBACK_MS);
        moPdfState = Object.freeze({ exporting: false, message: `Verified MO PDF opened; browser print dialog requested. Duplex calibration remains pending. ${phaseSummary()}.` });
        render();
        try {
          popup.focus();
          popup.print();
        } catch {
          URL.revokeObjectURL(printUrl);
          moPrintWindow = null;
          moPdfState = Object.freeze({ exporting: false, error: "MO_PRINT_TARGET_REJECTED: the verified PDF could not be opened for printing. No print was requested." });
          if (!popup.closed) popup.close();
          render();
        }
      };
      verificationTimer = window.setInterval(verifyPopupTarget, 100);
      targetTimer = window.setTimeout(() => failClosed("the generated PDF did not load in the print target"), 30000);
      popup.location.href = printUrl;
      moPdfState = Object.freeze({ exporting: false, message: "Waiting for the generated MO PDF target to verify before printing…" });
    } else {
      const link = document.createElement("a");
      link.href = url;
      link.download = `mo51-layout-batch-${projection.candidates.length}-forms.pdf`;
      link.hidden = true;
      document.body.append(link);
      const browserDownloadStartedAt = performance.now();
      link.click();
      link.remove();
      window.setTimeout(() => { if (url) URL.revokeObjectURL(url); }, 1000);
      const browserDownloadTriggerMs = Math.round(performance.now() - browserDownloadStartedAt);
      moPdfState = Object.freeze({ exporting: false, message: `Downloaded ${pageCount}-page mapped layout PDF. Browser download trigger ${browserDownloadTriggerMs}ms; ${phaseSummary()}.` });
    }
    moLayoutError = "";
  } catch (error) {
    if (url) URL.revokeObjectURL(url);
    if (popup && !popup.closed) popup.close();
    moPrintWindow = null;
    const cancelled = error instanceof DOMException && error.name === "AbortError";
    moPdfState = Object.freeze({ exporting: false, error: cancelled ? "Output cancelled; no PDF was produced." : `MO layout output failed (${error instanceof Error ? error.message.slice(0, 120) : "local error"}); no file was emitted.` });
  } finally {
    if (moPdfAbort === controller) {
      moPdfAbort = undefined;
      if (!printAfterBuild || moPdfState.error) moPrintWindow = null;
      render();
    }
  }
}

function render() {
  if (view === "mo" && !moEnabled) view = "upload";
  const body =
    view === "upload"
      ? renderUpload()
      : view === "mapping"
        ? renderMapping()
        : view === "review"
          ? renderReview()
          : view === "preview"
            ? renderPreview()
            : view === "print"
              ? renderPrint()
              : view === "mo"
                ? renderMo()
                : view === "profiles"
                  ? renderProfiles()
                  : renderAdmin();
  app.innerHTML = `${nav()}<main class="main">${body}</main><p class="module-foot">Files are read in your browser and are not uploaded · Template ${TEMPLATE_VERSION}</p>`;
  if (view === "print" && countLimit === 0) {
    const countInput = document.querySelector<HTMLInputElement>("#countLimit");
    if (countInput) countInput.value = "0";
  }
  if (view === "print" && countLimit < 0) {
    const countInput = document.querySelector<HTMLInputElement>("#countLimit");
    if (countInput) countInput.value = String(currentOrders().length);
  }
  if (view === "preview") drawBarcodes();
  bind();
  if (view === "admin") void loadAdmin();
}

function drawBarcodes() {
  document
    .querySelectorAll<HTMLCanvasElement>("canvas[data-barcode]")
    .forEach(async (canvas) => {
      const index = Number(canvas.dataset.barcode),
        tracking = rows[index]?.tracking;
      if (!tracking) return;
      try {
        await renderBarcode(canvas, tracking);
        if (!sizeBarcode(canvas, index)) return;
        void verifyBarcode(canvas, tracking).then(() => {
          canvas.dataset.verified = "true";
        }).catch(() => {
          canvas.dataset.verified = "false";
          flagLabel(canvas.closest<HTMLElement>(".label"), index, "Generated barcode could not be decoded; verify this tracking value before printing.");
        });
      } catch {
        flagLabel(canvas.closest<HTMLElement>(".label"), index, "Barcode generation failed.");
      }
    });
  requestAnimationFrame(() => measureLabels());
}


let importGeneration = 0;

/** Clears every batch-specific value. Saved layouts, mapping presets and printer settings are untouched. */
function resetBatchState(): void {
  moPdfAbort?.abort();
  moPdfAbort = undefined;
  moPrintWindow?.close();
  moPrintWindow = null;
  moLayoutBatchAbort?.abort();
  moLayoutBatchAbort = undefined;
  if (moLayoutBatchTimer !== undefined) window.clearTimeout(moLayoutBatchTimer);
  moLayoutBatchTimer = undefined;
  moLayoutBatchGeneration += 1;
  moLayoutBatchState = undefined;
  moLayoutRepairAbort?.abort();
  moLayoutRepairAbort = undefined;
  moLayoutRepairPreview = undefined;
  rows = [];
  rawRows = [];
  headers = [];
  duplicateHeaders = [];
  sheetNames = [];
  sheetIndex = 0;
  importedFile = undefined;
  selected.clear();
  page = 0;
  activeLabel = -1;
  countLimit = -1;
  printRequested = false;
  moSenderCnicInput = "";
  moSheetIndex = 0;
  moBackRotation = "none";
  moLayoutSampleSourceIndex = undefined;
  moSelectedLayoutFieldId = undefined;
  moPendingLayoutSource = undefined;
  moCleanPreview = false;
  moCleanPreviewFace = "front";
  moEditorZoom = 1;
  moPdfState = Object.freeze({ exporting: false });
  moSessionMappings = new Map();
  moPendingMappings = new Map();
}

async function parseFile(file: File, requestedSheet = 0) {
  const generation = ++importGeneration;
  const { default: readXlsxFile } = await import("read-excel-file/browser");
  const parsed = await parseWorkbook(file, requestedSheet, readXlsxFile as unknown as SheetReader);
  const nextRows = parsed.rows, nextHeaders = parsed.headers, nextDate1904 = parsed.date1904, nextSheets = parsed.sheets;
  // A newer selection superseded this slower parse: never overwrite the newer batch.
  if (generation !== importGeneration) return;
  let nextMapping = detectMapping(nextHeaders, parsed.duplicates);
  let nextBinding: SenderBinding | undefined;
  let nextCaptions: LabelCaptions = { ...DEFAULT_CAPTIONS };
  const saved = localStorage.getItem(LAST_MAPPING_STORAGE_KEY);
  if (saved)
    try {
      const preset = JSON.parse(saved) as { mapping: ImportMapping; binding: SenderBinding; captions: LabelCaptions };
      nextMapping = mergeTemplate(nextMapping, preset.mapping, nextHeaders);
      nextBinding = { ...defaultBinding(nextMapping), ...preset.binding };
      nextCaptions = { ...DEFAULT_CAPTIONS, ...preset.captions };
    } catch {
      localStorage.removeItem(LAST_MAPPING_STORAGE_KEY);
    }
  // Commit: the file is valid, so atomically replace the previous batch.
  resetBatchState();
  importedFileName = file.name;
  importedFile = file;
  duplicateHeaders = parsed.duplicates;
  sheetNames = nextSheets;
  sheetIndex = requestedSheet;
  binding = nextBinding ?? defaultBinding(nextMapping);
  captions = nextCaptions;
  batchId = crypto.randomUUID();
  workbookDate1904 = nextDate1904;
  headers = nextHeaders;
  rawRows = nextRows;
  mapping = nextMapping;
  statusMessage = "Workbook data stays in this browser tab.";
  await logEvent("FILE_PROCESSED", { rows: rawRows.length });
  if (generation !== importGeneration) return;
  view = "mapping";
  render();
}

function validateMoPreviewFit(): void {
  if (moLayoutRepairPreview) return;
  const frames = Array.from(document.querySelectorAll<HTMLIFrameElement>("#moFrontPreview,#moBackPreview,#moLayoutFrontPreview,#moLayoutBackPreview"));
  void Promise.all(frames.map((frame) => frame.contentDocument?.fonts?.ready ?? Promise.resolve())).then(() => {
    const visible = frames.flatMap((frame) => frame.contentDocument ? findMoLayoutDiagnostics(frame.contentDocument) : []);
    const projection = currentMoProjection();
    if (moLayout.fields.length) scheduleMoLayoutBatchValidation(projection, moLayout, visible);
    else updateMoLayoutDiagnosticUi(visible, false);
  });
}

/** Operator-triggered, sanitized export: geometry, formatting, numeric ink edges and artwork coordinates only. */
function exportMoLayoutDiagnostics(issues: readonly MoLayoutDiagnostic[], report?: MoBatchLayoutValidation): void {
  const payload = {
    kind: "epost-money-orders-layout-diagnostics",
    rendererVersion: MO_RENDERER_DIAGNOSTIC_VERSION,
    layoutRevision: moLayoutRevision(moLayout),
    privacy: "numeric geometry only; no names, addresses, phones, tracking, CNIC or cell values",
    layout: moLayout.fields.map(({ id, source, face, xMm, yMm, widthMm, heightMm, fontSizePt, bold, alignment, wrap }) => ({ id, source, face, xMm, yMm, widthMm, heightMm, fontSizePt, bold, alignment, wrap })),
    checkedRecords: report?.checkedRecords,
    sheetCount: report?.sheetCount,
    diagnostics: issues.slice(0, 500).map(({ code, message, fieldId, relatedFieldId, source, affectedRecords }) => ({ code, message, fieldId, relatedFieldId, source, affectedRecords })),
    inkReports: report?.inkReports ?? [],
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `mo-layout-diagnostics-${payload.layoutRevision}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function uniqueMoLayoutDiagnostics(issues: readonly MoLayoutDiagnostic[]): MoLayoutDiagnostic[] {
  return issues.filter((issue, index, all) => all.findIndex((other) => other.code === issue.code && other.message === issue.message && other.fieldId === issue.fieldId && other.relatedFieldId === issue.relatedFieldId) === index);
}

function scheduleMoLayoutBatchValidation(projection: ReturnType<typeof currentMoProjection>, layout: MoLayout, visible: readonly MoLayoutDiagnostic[]): void {
  const signature = currentMoLayoutSignature(layout, projection);
  const state = moLayoutBatchState;
  if (state?.signature === signature && state.status === "valid") {
    updateMoLayoutDiagnosticUi(state.report?.diagnostics ?? visible, false, state.report);
    return;
  }
  if (state?.signature === signature && (state.status === "pending" || state.status === "checking")) {
    updateMoLayoutDiagnosticUi(visible, true);
    return;
  }
  if (state?.signature === signature && (state.status === "blocked" || state.status === "error")) {
    updateMoLayoutDiagnosticUi(state.report?.diagnostics ?? visible, false, state.report, state.error);
    return;
  }

  moLayoutBatchAbort?.abort();
  moLayoutBatchAbort = undefined;
  if (moLayoutBatchTimer !== undefined) window.clearTimeout(moLayoutBatchTimer);
  const generation = ++moLayoutBatchGeneration;
  moLayoutBatchState = Object.freeze({ signature, status: "pending" });
  updateMoLayoutDiagnosticUi(visible, true);
  const capturedLayout = layout;
  const capturedProjection = projection;
  moLayoutBatchTimer = window.setTimeout(() => {
    moLayoutBatchTimer = undefined;
    if (generation !== moLayoutBatchGeneration) return;
    const controller = new AbortController();
    moLayoutBatchAbort = controller;
    moLayoutBatchState = Object.freeze({ signature, status: "checking" });
    updateMoLayoutDiagnosticUi(visible, true);
    const cnic = formatSenderCnic(moSenderCnicInput);
    const senderCnic = cnic.status === "valid" ? cnic.formatted : "";
    const faces = moPrintSideMode === "front-only" ? ["front"] as const : moPrintSideMode === "back-only" ? ["back"] as const : ["front", "back"] as const;
    void validateMoBatchLayout(capturedProjection.candidates, senderCnic, moBackRotation, moSessionMappings, capturedLayout, faces, controller.signal, (checked, total) => {
      const progress = document.querySelector<HTMLElement>("#moMappingFitError p");
      if (progress && moLayoutBatchState?.signature === signature && moLayoutBatchGeneration === generation) progress.textContent = `Checking ${capturedProjection.candidates.length} records (${checked}/${total} rendered faces). Output remains blocked.`;
    }).then((report) => {
      if (controller.signal.aborted || generation !== moLayoutBatchGeneration || currentMoLayoutSignature(moLayout) !== signature) return;
      const status = report.diagnostics.length ? "blocked" : "valid";
      moLayoutBatchState = Object.freeze({ signature, status, report });
      updateMoLayoutDiagnosticUi(report.diagnostics, false, report);
    }).catch((error) => {
      if (controller.signal.aborted || generation !== moLayoutBatchGeneration) return;
      const message = error instanceof Error ? error.message : "MO_LAYOUT_BATCH_VALIDATION_FAILED";
      moLayoutBatchState = Object.freeze({ signature, status: "error", error: message });
      updateMoLayoutDiagnosticUi(visible, false, undefined, message);
    });
  }, 250);
}

function updateMoLayoutDiagnosticUi(issues: readonly MoLayoutDiagnostic[], pending: boolean, report?: MoBatchLayoutValidation, validationError?: string): void {
  const allIssues = [...issues];
  if (!currentMoProjection().candidates.length) allIssues.push({ code: "missing", message: "No eligible selected VPL/VPP records." });
  if (hasLegacyMoPartyPositions(moLayout)) allIssues.push({ code: "legacy", message: "Saved Sender/Receiver fields remain in legacy blocks; apply a correction before output." });
  if (validationError) allIssues.push({ code: "legacy", message: `Full-batch validation failed; output remains blocked (${validationError}).` });
  const unique = uniqueMoLayoutDiagnostics(allIssues);
  const cnicInvalid = Boolean(document.querySelector("#moSenderCnic[aria-invalid='true']"));
  moLayoutError = pending ? "Validating mapped fields across all selected records." : unique.length ? "Mapped layout fields require attention." : cnicInvalid ? "Correct or clear the optional Sender CNIC before output." : "";
  const editorAlert = document.querySelector<HTMLElement>(".mo-layout-editor > .mo-mapping-fit-error");
  if (editorAlert && !moLayoutRepairPreview) { editorAlert.textContent = moLayoutError; editorAlert.hidden = !moLayoutError; }
  const cleanWarning = document.querySelector<HTMLElement>(".mo-clean-preview-warning");
  if (cleanWarning && !moLayoutRepairPreview) { cleanWarning.textContent = moLayoutError; cleanWarning.hidden = !moLayoutError; }
  const oldStatus = document.querySelector<HTMLElement>("#moMappingFitError");
  if (oldStatus) {
    const status = document.createElement("div");
    status.id = "moMappingFitError";
    status.className = "mo-mapping-fit-error";
    status.setAttribute("role", pending ? "status" : unique.length || cnicInvalid ? "alert" : "status");
    const summary = document.createElement("p");
    if (pending) summary.textContent = `Checking ${currentMoProjection().candidates.length} selected records across every printed face. Download and print stay disabled until this check finishes.`;
    else if (unique.length) summary.textContent = "Mapped layout fields require attention. Review the affected source rows and select a field to repair it.";
    else if (cnicInvalid) summary.textContent = moLayoutError;
    else if (report) summary.textContent = `PASS · ${report.checkedRecords} eligible records checked on ${report.sheetCount} sheets (${report.checkedFaceDocuments} rendered face documents; ${Math.round(report.validationDurationMs)} ms; static artwork ${report.staticArtworkGeometryMeasurements} measured/${report.staticArtworkGeometryCacheHits} reused).`;
    if (summary.textContent) status.append(summary);
    if (pending && moLayoutBatchAbort) {
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.id = "cancelMoLayoutValidation";
      cancel.textContent = "Cancel full-batch validation";
      cancel.addEventListener("click", () => {
        const signature = currentMoLayoutSignature(moLayout);
        moLayoutBatchAbort?.abort();
        moLayoutBatchAbort = undefined;
        if (moLayoutBatchTimer !== undefined) window.clearTimeout(moLayoutBatchTimer);
        moLayoutBatchTimer = undefined;
        moLayoutBatchState = Object.freeze({ signature, status: "error", error: "MO_LAYOUT_BATCH_VALIDATION_CANCELLED" });
        updateMoLayoutDiagnosticUi(issues, false, undefined, "MO_LAYOUT_BATCH_VALIDATION_CANCELLED");
      });
      status.append(cancel);
    } else if (validationError === "MO_LAYOUT_BATCH_VALIDATION_CANCELLED") {
      const retry = document.createElement("button");
      retry.type = "button";
      retry.id = "retryMoLayoutValidation";
      retry.textContent = "Run full-batch validation again";
      retry.addEventListener("click", () => {
        moLayoutBatchState = undefined;
        moLayoutError = "";
        render();
      });
      status.append(retry);
    }
    if (unique.length && !pending) {
      const exportButton = document.createElement("button");
      exportButton.type = "button";
      exportButton.id = "exportMoLayoutDiagnostics";
      exportButton.textContent = "Export numeric layout diagnostics (no customer text)";
      exportButton.addEventListener("click", () => exportMoLayoutDiagnostics(unique, report));
      status.append(exportButton);
    }
    if (unique.length) {
      const list = document.createElement("ul");
      for (const issue of unique) {
        const item = document.createElement("li");
        const message = document.createElement("span");
        message.textContent = issue.message;
        item.append(message);
        const fieldIds = [...new Set([issue.fieldId, issue.relatedFieldId].filter((id): id is string => Boolean(id)))];
        for (const fieldId of fieldIds) {
          const field = moLayout.fields.find((candidate) => candidate.id === fieldId);
          if (!field) continue;
          const label = MO_LAYOUT_SOURCES.find((source) => source.id === field.source)?.label ?? "mapped field";
          const select = document.createElement("button");
          select.type = "button";
          select.textContent = `Select ${label} (${field.face})`;
          select.addEventListener("click", () => {
            moSelectedLayoutFieldId = field.id;
            moLayoutEditMode = true;
            moCleanPreview = false;
            moLayoutStatus = `Selected ${label} for direct layout adjustment.`;
            render();
          });
          item.append(select);
        }
        list.append(item);
      }
      status.append(list);
    }
    oldStatus.replaceWith(status);
  }
  const blocked = pending || unique.length > 0 || cnicInvalid || Boolean(validationError);
  const draftButton = document.querySelector<HTMLButtonElement>("#downloadMoDraftPdf");
  if (draftButton) draftButton.disabled = blocked;
  const layoutDownload = document.querySelector<HTMLButtonElement>("#downloadMoLayoutPdf");
  if (layoutDownload) layoutDownload.disabled = blocked;
  const layoutPrint = document.querySelector<HTMLButtonElement>("#printMoBatch");
  if (layoutPrint) layoutPrint.disabled = blocked;
  const statusLine = document.querySelector<HTMLElement>(".mo-layout-status");
  if (statusLine && !pending && !unique.length && !validationError && report) statusLine.textContent = `Validated all ${report.checkedRecords} selected records across ${report.sheetCount} sheets.`;
}

function templateCsv() {
  const header = [
    "Sr. no",
    "Order ID",
    "Name",
    "consigneeEmail",
    "Cell #",
    "Address",
    "Facebook Name",
    "Tracking Number",
    "COD",
    "Product",
    "City",
    "Province",
    "Nearby Landmark",
    "Sender Name",
    "Sender Address",
  ];
  const csv = [
    header,
    [
      "1",
      "",
      "Sample Customer",
      "",
       "03001234567",
      "Street and house number",
      "",
      "TRACK123456",
      "1250",
      "Sample item",
      "Lahore",
      "Punjab",
      "Near landmark",
      "Your sender name",
      "Your sender address",
    ],
  ]
    .map((line) => line.map((cell) => safeCsvCell(cell)).join(","))
    .join("\r\n");
  download(
    new Blob([csv], { type: "text/csv;charset=utf-8" }),
    "epost-label-template.csv",
  );
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob),
    link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  window.setTimeout(() => link.remove(), 30_000);
}

async function loadAdmin() {
  const root = document.querySelector<HTMLDivElement>("#adminReports");
  if (!root) return;
  if (!monitoringUrl) {
    root.innerHTML =
      '<div class="report-card error-card">Monitoring service is not configured for this local run.</div>';
    return;
  }
  try {
    const response = await fetch(`${monitoringUrl}/api/reports/summary`, {
      credentials: "include",
      cache: "no-store",
    });
    if (!response.ok)
      throw new Error(
        response.status === 403
          ? "Only Super Admin can view monitoring reports."
          : `Report unavailable (${response.status}).`,
      );
    const report = (await response.json()) as {
      today: number;
      week: number;
      month: number;
      printRequests: number;
      printConfirmed: number;
      reprints: number;
      errors: number;
      auditIntegrity: string;
      recent?: Array<Record<string, unknown>>;
      staff?: Array<Record<string, unknown>>;
    };
    root.innerHTML = `<div class="report-kpis">${[
      ["Today", report.today],
      ["This week", report.week],
      ["This month", report.month],
      ["Print requests (month)", report.printRequests],
      ["Staff confirmed (month)", report.printConfirmed],
      ["Reprints (month)", report.reprints],
      ["Warnings / errors (month)", report.errors],
    ]
      .map(
        ([label, count]) =>
          `<article class="report-card"><small>${label}</small><strong>${count}</strong></article>`,
      )
      .join(
        "",
      )}</div><p class="integrity ${report.auditIntegrity === "VERIFIED" ? "verified" : "integrity-error"}">Audit chain: ${esc(report.auditIntegrity)}</p><div class="report-columns"><article class="report-card"><h2>Recent batch activity</h2><div class="activity-list">${(report.recent ?? []).map((event: Record<string, unknown>) => `<div><span>${esc(event.eventType)} · ${esc(event.batchId)}</span><b>${esc(event.actor)}</b><time>${esc(new Date(String(event.createdAt)).toLocaleString())}</time><small>${esc(JSON.stringify(event.counts))}${event.errorCode ? ` · ${esc(event.errorCode)}` : ""}</small></div>`).join("") || "No recent activity."}</div></article><article class="report-card"><h2>Staff usage</h2><div class="activity-list">${(report.staff ?? []).map((actor: Record<string, unknown>) => `<div><span>${esc(actor.actor)}</span><b>${actor.labels} labels</b><small>${actor.batches} batches · ${actor.printRequests} print requests</small></div>`).join("") || "No activity yet."}</div></article></div><button class="button secondary" id="exportAudit">Export aggregate audit CSV</button>`;
    document.querySelector("#exportAudit")?.addEventListener("click", () => {
      void fetch(`${monitoringUrl}/api/reports/audit.csv`, {
        credentials: "include",
        cache: "no-store",
      })
        .then(async (response) => {
          if (!response.ok) throw new Error("AUDIT_EXPORT_UNAVAILABLE");
          download(await response.blob(), "epost-audit-summary.csv");
        })
        .catch(() => {
          statusMessage = "Audit export could not be downloaded.";
        });
    });
  } catch (error) {
    root.innerHTML = `<div class="report-card error-card">${esc(error instanceof Error ? error.message : "Protected report unavailable")}</div>`;
  }
}

function bind() {
  bindMoMappingHandlers();
  document.querySelectorAll<HTMLElement>("[data-view]").forEach((node) =>
    node.addEventListener("click", (event) => {
      event.preventDefault();
      const target = (node as HTMLElement).dataset.view!;
      if (target === "preview" && !rows.length) return;
      if (target === "print" && !rows.length) return;
      if (target === "mo" && !rows.length) return;
      if (view === "mo" && target !== "mo") {
        moPdfAbort?.abort();
        moPdfAbort = undefined;
        moSenderCnicInput = "";
        moPdfState = Object.freeze({ exporting: false });
        moSessionMappings = new Map();
        moPendingMappings = new Map();
        moCleanPreview = false;
        moPendingLayoutSource = undefined;
        moEditorResizeObserver?.disconnect();
        moEditorResizeObserver = undefined;
      }
      if (target === "mo" && view !== "mo") {
        moSenderCnicInput = "";
        moSheetIndex = 0;
        moLayoutSampleSourceIndex = undefined;
        moBackRotation = "none";
        moPdfState = Object.freeze({ exporting: false });
        moSessionMappings = new Map();
        moPendingMappings = new Map();
        moCleanPreview = false;
        moCleanPreviewFace = "front";
        moPendingLayoutSource = undefined;
        moEditorZoom = 1;
      }
      view = target;
      render();
    }),
  );
  document.querySelector<HTMLInputElement>("#moSenderCnic")?.addEventListener("input", (event) => {
    moSenderCnicInput = (event.target as HTMLInputElement).value;
    const result = formatSenderCnic(moSenderCnicInput);
    const input = event.target as HTMLInputElement;
    input.setAttribute("aria-invalid", String(result.status === "invalid"));
    const error = document.querySelector<HTMLElement>("#moCnicError");
    if (error) error.textContent = result.status === "invalid" ? "Enter exactly 13 digits, optionally grouped 5-7-1, or clear the field." : "";
    if (result.status === "invalid") document.querySelector(".mo-face-list")?.remove();
  });
  document.querySelector<HTMLInputElement>("#moSenderCnic")?.addEventListener("change", () => render());
  document.querySelector("#moPrevSheet")?.addEventListener("click", () => {
    moSheetIndex = Math.max(0, moSheetIndex - 1);
    render();
  });
  document.querySelector("#moNextSheet")?.addEventListener("click", () => {
    const selectedIndexes = new Set(currentOrders().map(({ index }) => index));
    const projection = projectMoRecords(rows, { selectedSourceIndexes: selectedIndexes, requiredFields: [] });
    moSheetIndex = Math.min(Math.ceil(projection.candidates.length / 2) - 1, moSheetIndex + 1);
    render();
  });
  document.querySelector<HTMLSelectElement>("#moSheetSelect")?.addEventListener("change", (event) => {
    moSheetIndex = Number((event.target as HTMLSelectElement).value);
    render();
  });
  document.querySelector<HTMLSelectElement>("#moBackRotation")?.addEventListener("change", (event) => {
    moBackRotation = (event.target as HTMLSelectElement).value as MoBackPreviewRotation;
    render();
  });
  document.querySelector("#moLayoutSave")?.addEventListener("click", persistMoLayout);
  document.querySelector("#moLayoutReload")?.addEventListener("click", reloadMoLayout);
  document.querySelector("#moLayoutReset")?.addEventListener("click", resetMoLayoutSession);
  document.querySelector<HTMLSelectElement>("#moLayoutEditMode")?.addEventListener("change", (event) => {
    moLayoutEditMode = (event.target as HTMLSelectElement).value === "edit";
    render();
  });
  document.querySelector<HTMLSelectElement>("#moLayoutSampleRecord")?.addEventListener("change", (event) => {
    moLayoutSampleSourceIndex = Number((event.target as HTMLSelectElement).value);
    moSheetIndex = sampleSheetIndex(currentMoProjection(), moLayoutSampleSourceIndex);
    moSelectedLayoutFieldId = undefined;
    render();
  });
  document.querySelector<HTMLSelectElement>("#moLayoutBackRotation")?.addEventListener("change", (event) => {
    moBackRotation = (event.target as HTMLSelectElement).value as MoBackPreviewRotation;
    render();
  });
  document.querySelector<HTMLSelectElement>("#moPrintSideMode")?.addEventListener("change", (event) => {
    moPrintSideMode = (event.target as HTMLSelectElement).value as typeof moPrintSideMode;
    render();
  });
  const selectedLayoutField = document.querySelector<HTMLElement>("[data-mo-selected-layout-field]")?.dataset.moSelectedLayoutField;
  document.querySelector<HTMLSelectElement>("#moLayoutSource")?.addEventListener("change", (event) => applyLayoutProperty(selectedLayoutField ?? "", "source", (event.target as HTMLSelectElement).value));
  document.querySelectorAll<HTMLInputElement>("#moLayoutX,#moLayoutY,#moLayoutWidth,#moLayoutHeight,#moLayoutFontSize").forEach((input) => {
    input.addEventListener("change", () => applyLayoutProperty(selectedLayoutField ?? "", input.id === "moLayoutX" ? "xMm" : input.id === "moLayoutY" ? "yMm" : input.id === "moLayoutWidth" ? "widthMm" : input.id === "moLayoutHeight" ? "heightMm" : "fontSizePt", input.value));
  });
  document.querySelector<HTMLSelectElement>("#moLayoutAlignment")?.addEventListener("change", (event) => applyLayoutProperty(selectedLayoutField ?? "", "alignment", (event.target as HTMLSelectElement).value));
  document.querySelector<HTMLInputElement>("#moLayoutWrap")?.addEventListener("change", (event) => applyLayoutProperty(selectedLayoutField ?? "", "wrap", (event.target as HTMLInputElement).checked));
  document.querySelector("#moLayoutRemoveField")?.addEventListener("click", () => {
    if (!selectedLayoutField) return;
    replaceMoLayout(removeMoLayoutField(moLayout, selectedLayoutField));
    moSelectedLayoutFieldId = undefined;
  });
  document.querySelectorAll<HTMLElement>("[data-mo-layout-source]").forEach((chip) => chip.addEventListener("dragstart", (event) => {
    const transfer = (event as DragEvent).dataTransfer;
    if (!transfer) return;
    if (chip.classList.contains("mo-source-chip")) moLastSourceDragAt = performance.now();
    transfer.effectAllowed = "copy";
    transfer.setData("application/x-mo-layout-source", chip.dataset.moLayoutSource ?? "");
  }));
  document.querySelectorAll<HTMLElement>("[data-mo-editor-overlay]").forEach((overlay) => {
    overlay.addEventListener("dragover", (event) => {
      if (moLayoutEditMode) event.preventDefault();
    });
    overlay.addEventListener("drop", (event) => handleMoLayoutDrop(overlay, event as DragEvent));
  });
  document.querySelectorAll<HTMLElement>(".mo-editor-field[data-mo-layout-id]").forEach((fieldBox) => {
    fieldBox.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if ((event.target as HTMLElement).closest("[data-mo-resize-handle]")) return;
      moPendingLayoutSource = undefined;
      moSelectedLayoutFieldId = fieldBox.dataset.moLayoutId;
      render();
    });
    fieldBox.addEventListener("pointerdown", (event) => {
      if (!moLayoutEditMode || event.button !== 0) return;
      const id = fieldBox.dataset.moLayoutId;
      const field = moLayout.fields.find((item) => item.id === id);
      if (!id || !field) return;
      if (field.source === "senderCnic") return;
      const handle = Boolean((event.target as HTMLElement).closest("[data-mo-resize-handle]"));
      const overlay = document.querySelector<HTMLElement>(`[data-mo-editor-overlay="${field.face}"]`);
      const rect = overlay?.getBoundingClientRect();
      if (!rect?.width || !rect.height) return;
      event.preventDefault();
      event.stopPropagation();
      moPendingLayoutSource = undefined;
      moSelectedLayoutFieldId = id;
      const slot = Number(fieldBox.dataset.moLayoutSlot) || 0;
      const pointerXmm = (event.clientX - rect.left) * 297 / rect.width - slot * 148.5;
      const pointerYmm = (event.clientY - rect.top) * 210 / rect.height;
      fieldBox.setPointerCapture(event.pointerId);
      moLayoutPointer = Object.freeze({ id, face: field.face, slot, mode: handle ? "resize" : "move", startX: event.clientX, startY: event.clientY, grabXmm: pointerXmm - field.xMm, grabYmm: pointerYmm - field.yMm, field });
    });
    fieldBox.addEventListener("pointermove", (event) => {
      if (moLayoutPointer?.id === fieldBox.dataset.moLayoutId) updateMoLayoutPointer(event);
    });
    const finishPointer = () => {
      if (!moLayoutPointer || moLayoutPointer.id !== fieldBox.dataset.moLayoutId) return;
      moLayoutPointer = undefined;
      render();
    };
    fieldBox.addEventListener("pointerup", finishPointer);
    fieldBox.addEventListener("pointercancel", finishPointer);
  });
  document.querySelector("#downloadMoPdf")?.addEventListener("click", () => void downloadMoPdf());
  document.querySelector("#downloadMoLayoutPdf")?.addEventListener("click", () => void runMoLayoutOutput(false));
  document.querySelector("#printMoBatch")?.addEventListener("click", () => void runMoLayoutOutput(true));
  document.querySelector("#cancelMoPdf")?.addEventListener("click", () => {
    moPdfAbort?.abort();
    moPrintWindow?.close();
    moPrintWindow = null;
    const status = document.querySelector<HTMLElement>("#moPdfStatus");
    if (status) status.textContent = "Cancelling export…";
  });
  document.querySelector("#downloadMoDraftPdf")?.addEventListener("click", () => void downloadMoPdf(true));
  for (const frame of Array.from(document.querySelectorAll<HTMLIFrameElement>("#moFrontPreview,#moBackPreview,#moLayoutFrontPreview,#moLayoutBackPreview"))) {
    frame.addEventListener("load", validateMoPreviewFit);
  }
  document
    .querySelector<HTMLInputElement>("#workbook")
    ?.addEventListener("click", (event) => {
      (event.target as HTMLInputElement).value = "";
    });
  document
    .querySelector<HTMLInputElement>("#workbook")
    ?.addEventListener("change", async (event) => {
      const input = event.target as HTMLInputElement;
      const file = input.files?.[0];
      input.value = "";
      if (!file) return;
      try {
        await parseFile(file);
      } catch (error) {
        statusMessage =
          error instanceof Error ? error.message : "IMPORT_FAILED";
      await logEvent("APP_ERROR", {}, /^[A-Z0-9_]{1,64}$/.test(statusMessage) ? statusMessage : "IMPORT_FAILED");
        render();
      }
    });
  document.querySelector("#template")?.addEventListener("click", templateCsv);
  document.querySelector("#sample")?.addEventListener("click", async () => {
    importGeneration += 1;
    resetBatchState();
    headers = sampleHeaders;
    rawRows = sampleRows;
    importedFileName = "synthetic-sample.csv";
    batchId = crypto.randomUUID();
    mapping = detectMapping(headers);
    binding = defaultBinding(mapping);
    captions = { ...DEFAULT_CAPTIONS };
    view = "mapping";
    statusMessage = "Synthetic sample data only.";
    await logEvent("FILE_PROCESSED", { rows: rawRows.length });
    render();
  });
  document.querySelectorAll("[data-map]").forEach((node) => {
    const select = node as HTMLSelectElement;
    select.addEventListener("change", () => {
      const key = select.dataset.map as keyof ImportMapping;
      mapping[key] = select.value;
      // Picking a sender column is an explicit choice to print from the upload.
      if (key === "senderName" && select.value) binding = { ...binding, nameSource: "UPLOAD_COLUMN" };
      if (key === "senderAddress" && select.value) binding = { ...binding, addressSource: "UPLOAD_COLUMN" };
      render();
    });
  });
  document
    .querySelector("#applyMapping")
    ?.addEventListener("click", async () => {
      if (!rawRows.length) {
        statusMessage = "This worksheet has no data rows.";
        render();
        return;
      }
      if (document.querySelector<HTMLInputElement>("#savePreset")?.checked)
        localStorage.setItem(LAST_MAPPING_STORAGE_KEY, JSON.stringify({ mapping, binding, captions }));
      const name = document.querySelector<HTMLInputElement>("#templateName")?.value.trim();
      if (name) saveTemplate(localStorage, { name, mapping, binding, captions });
      rows = buildRows(rawRows);
      selected.clear();
      rows.forEach((_, i) => selected.add(i));
      view = "review";
      page = 0;
      activeLabel = rows.findIndex((row) => row.tracking);
      const failed = rows.filter((row) => printBlocker(row)).length;
      await logEvent("LABELS_GENERATED", {
        labels: rows.length - failed,
        warnings: rows.filter((row) => row.warnings.length).length,
        failed,
      });
      render();
    });
  document
    .querySelector<HTMLInputElement>("#rowSearch")
    ?.addEventListener("input", (event) => {
      const cursor = (event.target as HTMLInputElement).selectionStart;
      render();
      const input = document.querySelector<HTMLInputElement>("#rowSearch");
      input?.focus();
      input?.setSelectionRange(cursor, cursor);
    });
  document
    .querySelectorAll<HTMLInputElement>("[data-select]")
    .forEach((input) =>
      input.addEventListener("change", () => {
        const index = Number(input.dataset.select);
        input.checked ? selected.add(index) : selected.delete(index);
        render();
      }),
    );
  document.querySelector("#selectAll")?.addEventListener("click", () => {
    if (selected.size === rows.length) selected.clear();
    else rows.forEach((_, i) => selected.add(i));
    render();
  });
  document
    .querySelectorAll<HTMLButtonElement>("[data-edit]")
    .forEach((button) =>
      button.addEventListener("click", () =>
        editOrder(Number(button.dataset.edit)),
      ),
    );
  document.querySelector("#newBatch")?.addEventListener("click", () => {
    importGeneration += 1;
    resetBatchState();
    view = "upload";
    statusMessage = "Workbook data stays in this browser tab.";
    render();
  });
  document.querySelector("#zoomOut")?.addEventListener("click", () => {
    zoom = Math.max(0.5, zoom - 0.1);
    render();
  });
  document.querySelector("#zoomIn")?.addEventListener("click", () => {
    zoom = Math.min(1.5, zoom + 0.1);
    render();
  });
  document.querySelector("#prevPage")?.addEventListener("click", () => {
    page = Math.max(0, page - 1);
    render();
  });
  document.querySelector("#nextPage")?.addEventListener("click", () => {
    page += 1;
    render();
  });
  document
    .querySelector("#startPosition")
    ?.addEventListener("change", (event) => {
      startPosition = Number((event.target as HTMLSelectElement).value);
      page = 0;
      render();
    });
  document
    .querySelectorAll<HTMLButtonElement>("[data-focus-label]")
    .forEach((button) =>
      button.addEventListener("click", () => {
        activeLabel = Number(button.dataset.focusLabel);
        render();
      }),
    );
  document.querySelector("#printStart")?.addEventListener("change", (event) => {
    startPosition = Number((event.target as HTMLSelectElement).value);
    render();
  });
  document.querySelector("#paperPreset")?.addEventListener("change", (event) => {
    paperPresetId = (event.target as HTMLSelectElement).value as PaperPresetId;
    page = 0;
    render();
  });
  document.querySelector("#hpP2055SafeArea")?.addEventListener("change", (event) => {
    hpP2055SafeArea = (event.target as HTMLInputElement).checked;
    render();
  });
  document.querySelector("#countLimit")?.addEventListener("change", (event) => {
    countLimit = Number((event.target as HTMLInputElement).value);
    render();
  });
  document.querySelector("#colorAccent")?.addEventListener("change", (event) => {
    colorAccent = (event.target as HTMLInputElement).checked;
    render();
  });
  document.querySelector("#printNow")?.addEventListener("click", async () => {
    const selectedItems = currentOrders();
    const items = selectedItems.filter(({ row }) => !printBlocker(row));
    if (!items.length) {
      statusMessage = selectedItems.length
        ? "No selected labels are currently printable; correct or exclude the flagged rows."
        : "Select at least one label before printing.";
      render();
      return;
    }
    const popup = openPrintPopup(items, startPosition);
    if (!popup) {
      statusMessage = "Allow pop-ups to print.";
      render();
      return;
    }
  });
  document.querySelector("#savePdf")?.addEventListener("click", async () => {
    try {
      const selectedItems = currentOrders();
      const items = selectedItems.filter(({ row }) => !printBlocker(row));
      if (!items.length) {
        statusMessage = selectedItems.length
          ? "No selected labels are currently printable; correct or exclude the flagged rows."
          : "Select at least one label before exporting.";
        render();
        return;
      }
      const blob = await makePdf(items, startPosition);
      download(blob, `epost-labels-${batchId.slice(0, 8)}.pdf`);
      await logEvent("PDF_GENERATED", {
        labels: items.length,
        pages: pagesForCount(items.length, startPosition),
      });
    } catch (error) {
      statusMessage = error instanceof Error ? error.message : "PDF generation failed. The editable batch remains available.";
      await logEvent("APP_ERROR", {}, "PDF_GENERATION_FAILED");
      render();
    }
  });
  document.querySelector("#printOne")?.addEventListener("click", async () => {
    if (activeLabel < 0) return;
    const order = rows[activeLabel];
    if (printBlocker(order)) {
      statusMessage = "Resolve the flagged required field, barcode, or layout issue before printing.";
      render();
      return;
    }
    const popup = openPrintPopup([{ row: order, index: activeLabel }], startPosition);
    if (!popup) {
      statusMessage = "Allow pop-ups to print.";
      render();
      return;
    }
  });
  document
    .querySelector("#confirmPrinted")
    ?.addEventListener("change", async (event) => {
      if ((event.target as HTMLInputElement).checked) {
        await logEvent("PRINT_CONFIRMED", { labels: currentOrders().length });
        statusMessage =
          "Staff-confirmed print completion recorded. This is not printer telemetry.";
        render();
      }
    });
  document
    .querySelector("#refreshAdmin")
    ?.addEventListener("click", () => void loadAdmin());
  bindSenderScreens();
  bindMoEditorUi();
}

function editOrder(index: number) {
  const order = rows[index];
  const fields: Array<[keyof Order, string]> = [
    ["serial", "Sr. no"],
    ["orderId", "Order ID"],
    ["orderDate", "Month Stamp (DD-MM-YY)"],
    ["name", "Receiver name"],
    ["email", "Email"],
    ["phone", "Contact number (text)"],
    ["address", "Full address"],
    ["facebookName", "Facebook Name"],
    ["tracking", "Tracking number"],
    ["product", "Product"],
    ["cod", "Declared amount (VPL/VPP only)"],
    ["city", "City"],
    ["province", "Province"],
    ["landmark", "Near by"],
    ["senderName", "Sender name"],
    ["senderAddress", "Sender address"],
  ];
  const form = document.createElement("form");
  form.className = "edit-form";
  form.innerHTML = `<dialog open><h2>Edit label details</h2><p>Edits stay local and are not sent to monitoring.</p>${order.sourceAddress !== order.address ? `<p class="source-note">The original imported address is retained for correction; only the print copy is normalized.</p><button class="button secondary" type="button" id="restoreSourceAddress">Restore imported source address</button>` : ""}${fields.map(([key, label]) => key === "address" ? `<label>${esc(label)}<textarea name="address" rows="3">${esc(order.address)}</textarea></label>` : `<label>${esc(label)}<input name="${key}" value="${esc(order[key])}" ${key === "phone" ? 'inputmode="tel"' : ""}></label>`).join("")}<div class="button-row"><button class="button secondary" type="button" data-cancel>Cancel</button><button class="button primary">Save changes</button></div></dialog>`;
  app.append(form);
  form
    .querySelector("[data-cancel]")
    ?.addEventListener("click", () => form.remove());
  form.querySelector("#restoreSourceAddress")?.addEventListener("click", () => {
    const address = form.querySelector<HTMLTextAreaElement | HTMLInputElement>('[name="address"]');
    if (address) address.value = order.sourceAddress;
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = new FormData(form);
    reviseOrder(rows, index, Object.fromEntries(fields.map(([key]) => [key, String(data.get(key) ?? "")])));
    form.remove();
    render();
  });
}

render();

declare global {
  interface ImportMetaEnv {
    readonly VITE_MONITOR_URL?: string;
    readonly VITE_ADMIN_URL?: string;
    readonly VITE_ENABLE_MONEY_ORDERS?: string;
  }
  interface ImportMeta {
    readonly env: ImportMetaEnv;
  }
}
