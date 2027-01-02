/** Money Order previews, printing and PDF for the three forms. A build with the form artwork (owner decision 2027-01-01) draws the whole form; a build
 *  without it prints the values only, onto official stock (EPOST-MO-004). */
import "./mo-output.css";
import artworkSource from "virtual:mo-artwork";
import nastaliq400 from "@fontsource/noto-nastaliq-urdu/files/noto-nastaliq-urdu-arabic-400-normal.woff2?url";
import nastaliq700 from "@fontsource/noto-nastaliq-urdu/files/noto-nastaliq-urdu-arabic-700-normal.woff2?url";
import naskh400 from "@fontsource/noto-naskh-arabic/files/noto-naskh-arabic-arabic-400-normal.woff2?url";
import naskh700 from "@fontsource/noto-naskh-arabic/files/noto-naskh-arabic-arabic-700-normal.woff2?url";
import { $, el } from "../../site/api.js";
import { logActivity } from "../../site/sync.js";
import { mobForm, shipmentForms, type MoFormData } from "../mo-forms/data";
import { moPdf } from "../mo-forms/pdf";
import { artworkPages, hasValues, layoutMoValues, previewDocument, printDocument, type Face } from "../mo-forms/render";
import type { FormPlan } from "../mo-forms/split";
import type { SenderProfile } from "../sender";
import type { BatchRow } from "./batch";
import { formatSenderCnic } from "../mo-forms/cnic";
import { count } from "./batch-bar";
import { askCnic, saveCnic, savedCnics, TRANSFER_KEY } from "./mo-cnic";
import { popup } from "./popup";
import { claimUsage } from "./usage";

const PART = 100; // shipments per print job: every page carries its whole form
// A build with the forms fetches them for the signed-in customer. If that fails, nothing prints: plain values must never replace a whole form unasked.
const artworkHtml = artworkSource && "url" in artworkSource ? await fetch(artworkSource.url, { credentials: "same-origin" }).then((r) => r.json()).catch(() => null) as Exclude<typeof artworkSource, { url: string }> : artworkSource;
const unavailable = Boolean(artworkSource) && !artworkHtml?.vp, UNAVAILABLE = "The money order forms could not be loaded. Reload the page, then try again.";
const overprint = !artworkHtml?.vp, NONE = ["", ""] as const, PLAIN_PAGES = { vp: NONE, cod: NONE, mob: NONE };
const artwork = artworkHtml?.vp ? { vp: artworkPages(artworkHtml.vp), cod: artworkPages(artworkHtml.cod), mob: artworkPages(artworkHtml.mob) } : PLAIN_PAGES;
const ROWS = 50; // records per page of the list
export const CALIBRATION_WARNING = overprint
  ? "Check the first sheet: print one on plain paper at Actual size (100%), hold it against the official form and confirm every line matches before using real forms. Physical printing is not yet verified."
  : "Check the first sheet: print one at Actual size (100%), on both sides, flipped on the long edge, and confirm your post office accepts it before printing a batch. Physical printing is not yet verified.";
// The same faces in this document, where the PDF measures and draws Urdu.
for (const [weight, url] of [["400", naskh400], ["700", naskh700]] as const) document.fonts.add(new FontFace("MoValueUrdu", `url(${url})`, { weight }));
const face = (family: string, weight: number, url: string) => `@font-face{font-family:'${family}';font-weight:${weight};src:url(${new URL(url, location.href).href}) format('woff2')}`;
const fontCss = () => [face("Noto Nastaliq Urdu", 400, nastaliq400), face("Noto Nastaliq Urdu", 700, nastaliq700), face("MoValueUrdu", 400, naskh400), face("MoValueUrdu", 700, naskh700)].join("");
const rs = (n: number) => `Rs. ${count(n)}`;
const FORM_NAME = { vp: "Value-payable money order", cod: "Urgent money order (COD)", mob: "Money transfer (M.O.B)" };

/** A success stays on the page; an error opens the popup. */
const sayIn = (status: HTMLElement) => (text: string, bad = false) => { status.textContent = bad ? "" : text; status.className = "form-status ok"; if (bad) popup("Please check", [text]); };
const SHOWN = 10; // left-out records named in the popup
function reportLeftOut(left: readonly string[]): void {
  if (left.length) popup(`${count(left.length)} selected record${left.length === 1 ? " is" : "s are"} not included`, [...left.slice(0, SHOWN), ...(left.length > SHOWN ? [`And ${count(left.length - SHOWN)} more.`] : []), "Correct them in the records list, then print or download again."]);
}

/** Draws the values once the frame's own fonts are ready. */
async function lay(doc: Document): Promise<boolean> {
  await Promise.all(["400", "700"].flatMap((w) => [doc.fonts.load(`${w} 12px "MoValueUrdu"`, "ابپ"), doc.fonts.load(`${w} 12px "Noto Nastaliq Urdu"`, "ابپ")]));
  return layoutMoValues(doc).every((field) => field.fits);
}

function previewBox(): { root: HTMLElement; show: (forms: readonly MoFormData[]) => void } {
  const list = el("div") as HTMLElement;
  return { root: el("div", { className: "ws-mo-preview" }, list) as HTMLElement, show: (forms) => {
    list.replaceChildren(...forms.map((data, i) => el("div", { className: "ws-mo-faces" }, ...(["front", "back"] as const).filter((side) => !overprint || hasValues(data, side)).map((side: Face) => {
      const frame = el("iframe", { title: `${FORM_NAME[data.form]} ${i + 1} ${side}`, tabIndex: -1 }) as HTMLIFrameElement; frame.setAttribute("sandbox", "allow-same-origin");
      const holder = el("div", {}, frame) as HTMLElement;
      frame.addEventListener("load", () => {
        const doc = frame.contentDocument; if (!doc?.querySelector(".mo-half")) return;
        const scale = Math.min(1, holder.clientWidth / 562) || 0.6; frame.style.transform = `scale(${scale})`; holder.style.height = `${Math.ceil(794 * scale)}px`;
        void lay(doc).then((fits) => { if (!fits) popup("Please check", ["Some text is too long for its line on the form. Shorten the name or address."]); });
      });
      // Values only: a dashed edge shows where the official 148 x 210 mm form lies. It is not printed.
      frame.srcdoc = previewDocument([data], artwork, side, fontCss() + (overprint ? ".mo-half{outline:1px dashed #999;outline-offset:-1px}" : ""));
      return el("figure", { className: "ws-mo-face" }, el("figcaption", { textContent: `${side === "front" ? "Front" : "Back"}${forms.length > 1 ? ` · form ${i + 1} of ${forms.length}` : ""}` }), holder);
    }))));
  } };
}

type Say = (text: string, bad?: boolean) => void;
const PDF_FORMS = 1000; // a larger job is saved as several files, so the browser is not overloaded
/** What makes a form the same form again: everything printed on it except the print date. A CNIC is never included. */
const UNCOUNTED = /^(declDate|intDate|sender3|payee3|remitter3|backPayeeCnic)$/u;
const usageOf = (forms: readonly MoFormData[]) => forms.map((f) => JSON.stringify([f.form, Object.entries(f.values).filter(([id]) => !UNCOUNTED.test(id))]));
const formsOf = (sheets: readonly (readonly (MoFormData | null)[])[]) => sheets.flat().filter((data): data is MoFormData => Boolean(data));
/** Opens the print window. It is opened first so that the browser allows it. */
async function print(sheets: readonly (readonly (MoFormData | null)[])[], forms: number, say: Say, plain = overprint): Promise<boolean | void> {
  if (unavailable) return say(UNAVAILABLE, true);
  const view = window.open("about:blank", "_blank"); if (!view) return say("Allow pop-ups for this site to print.", true);
  if (!(await claimUsage("money", usageOf(formsOf(sheets))))) { view.close(); return; }
  view.document.open(); view.document.write(printDocument(sheets, plain ? PLAIN_PAGES : artwork, fontCss(), plain)); view.document.close();
  if (!(await lay(view.document))) { view.close(); return say("Some text is too long for its line on a form. Shorten the name or address, then try again.", true); }
  view.focus(); view.print();
  say(`Print window opened. Use Actual size (100%). ${!plain || sheets.some((halves) => halves.some((data) => data?.form === "mob")) ? "Print on both sides, flipped on the long edge." : "Print one side."}`); void logActivity("money_orders_printed", forms); return true;
}
/** Direct download: no print dialog and no "Save as PDF". */
async function download(sheets: readonly (readonly (MoFormData | null)[])[], forms: number, name: string, say: Say, plain = overprint): Promise<boolean> {
  if (unavailable) { say(UNAVAILABLE, true); return false; }
  if (!(await claimUsage("money", usageOf(formsOf(sheets))))) return false;
  try {
    const perFile = Math.max(1, Math.floor(PDF_FORMS / (sheets[0]?.length || 1))), files = Math.ceil(sheets.length / perFile);
    for (let file = 0; file < files; file += 1) {
      const blob = await moPdf(sheets.slice(file * perFile, (file + 1) * perFile), (done, total) => say(`Preparing PDF… ${files > 1 ? `file ${file + 1} of ${files}, ` : ""}sheet ${count(done + 1)} of ${count(total)}`), plain ? undefined : artworkHtml?.pdf);
      const url = URL.createObjectURL(blob), link = el("a", { href: url, download: files > 1 ? name.replace(/\.pdf$/u, `-${file + 1}-of-${files}.pdf`) : name });
      document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 30_000);
    }
    say(`PDF created: ${count(forms)} form${forms === 1 ? "" : "s"}${files > 1 ? ` in ${files} files` : ""}. ${plain ? "It holds the values only, for official stock; print it" : "It holds the complete form; print it on both sides, flipped on the long edge,"} at Actual size (100%).`); void logActivity("money_orders_pdf", forms); return true;
  } catch { say("The PDF could not be created. Your batch is unchanged.", true); return false; }
}
/** Two forms to an A4 sheet, cut-and-stack order: the left halves run first, then the right halves. */
const twoUp = (forms: readonly MoFormData[]) => { const n = Math.ceil(forms.length / 2); return Array.from({ length: n }, (_, i) => [forms[i], forms[i + n] ?? null]); };

export type Prepared = Readonly<{ row: BatchRow; index: number; plan: FormPlan; forms: readonly MoFormData[]; state: "ready" | "manual-review" | "blocked"; notes: readonly string[] }>;

export function mountMoOutput(root: HTMLElement, correct: (index: number) => void): (rows: readonly BatchRow[], selected: readonly number[], seller: SenderProfile | undefined, left: readonly string[]) => void {
  const cnic = (id: string) => el("input", { id, autocomplete: "off", inputMode: "numeric", maxLength: 15, placeholder: "Optional · not stored" }) as HTMLInputElement;
  const sellerCnic = cnic("moSellerCnic"), buyerCnic = cnic("moBuyerCnic");
  sellerCnic.placeholder = "Required · saved in your account";
  let cnicOf: string | undefined; // the sender profile whose number is in the field
  const status = el("p", { className: "form-status", id: "moStatus", role: "status" }) as HTMLElement;
  const say = sayIn(status);
  const body = el("tbody") as HTMLTableSectionElement, preview = previewBox();
  const part = el("select", { id: "moPart" }) as HTMLSelectElement, partLabel = el("label", { hidden: true }, "Part", part) as HTMLElement;
  const bulk = el("button", { type: "button", className: "ws-btn primary", id: "moPrint", textContent: "Print all ready" }) as HTMLButtonElement;
  const bulkPdf = el("button", { type: "button", className: "ws-btn", id: "moPdf", textContent: "Download PDF: all ready" }) as HTMLButtonElement;
  const layout = el("select", { id: "moLayout" }, el("option", { value: "2", textContent: "2 forms per A4 sheet" }), el("option", { value: "1", textContent: "1 form per page (148.5 × 210 mm)" })) as HTMLSelectElement;
  const sheetsOf = (forms: readonly MoFormData[]) => (layout.value === "1" ? forms.map((f) => [f]) : twoUp(forms));
  const stock = el("input", { type: "checkbox", id: "moStock" }) as HTMLInputElement;
  const stockLabel = el("label", { className: "ws-check", hidden: overprint }, stock, el("span", { textContent: "Front side only, on official pre-printed forms (your details only; nothing is printed on the reverse)" })) as HTMLElement;
  const plain = () => overprint || stock.checked;
  let listPage = 0, leftOut: readonly string[] = [];
  const pager = el("div", { className: "ws-pager", hidden: true }) as HTMLElement;
  let input: { rows: readonly BatchRow[]; selected: readonly number[]; seller: SenderProfile | undefined } = { rows: [], selected: [], seller: undefined }, list: Prepared[] = [], shown = -1;

  const prepare = (index: number, buyer = ""): Prepared => {
    const row = input.rows[index], { plan, forms } = shipmentForms(row, input.seller, { sellerCnic: sellerCnic.value, buyerCnic: buyer }, new Date());
    const blocked = [...new Set([...forms.flatMap((f) => f.blocked), ...(plan.status === "blocked" ? plan.reasons : [])])];
    const notes = [...blocked, ...(plan.status === "manual-review" ? plan.reasons : []), ...new Set(forms.flatMap((f) => f.review)), ...(plan.note ? [plan.note] : [])];
    return { row, index, plan, forms, state: blocked.length ? "blocked" : plan.status, notes };
  };
  const ready = () => list.filter((item) => item.state === "ready");
  const notIncluded = () => [...leftOut, ...list.filter((item) => item.state !== "ready").map((item) => `${item.row.tracking}: ${item.notes.join(" ")}`)];
  const open = (index: number) => {
    shown = index; const item = prepare(index, buyerCnic.value); detail.hidden = false; $("h3", detail).textContent = `${item.row.tracking} · ${FORM_NAME[item.forms[0].form]}`;
    $("#moDetailNote", detail).textContent = `${item.state === "manual-review" ? "ILLUSTRATIVE, NOT APPROVED FOR USE. " : ""}${item.notes.join(" ")}`;
    one.hidden = onePdf.hidden = item.state !== "ready"; preview.show(item.state === "blocked" ? [] : item.forms);
  };
  const one = el("button", { type: "button", className: "ws-btn", id: "moOne", textContent: "Print this record" }) as HTMLButtonElement;
  const onePdf = el("button", { type: "button", className: "ws-btn", id: "moOnePdf", textContent: "Download PDF" }) as HTMLButtonElement;
  /** Keeps a complete number for the sender in use. */
  const keepCnic = () => { const id = input.seller?.id; if (id) void saveCnic(id, sellerCnic.value); };
  /** Nothing is printed or downloaded without the Seller CNIC: a missing or unfinished one is asked for first. */
  const withCnic = (run: () => void) => {
    const number = formatSenderCnic(sellerCnic.value);
    if (number.status === "valid") { keepCnic(); run(); return; }
    askCnic("Seller", sellerCnic.value, (value) => { sellerCnic.value = value; keepCnic(); rebuild(); run(); });
  };
  one.addEventListener("click", () => withCnic(() => { const item = prepare(shown, buyerCnic.value); if (item.state === "ready") void print(item.forms.map((f) => [f]), item.forms.length, say, plain()); }));
  onePdf.addEventListener("click", () => withCnic(() => { const item = prepare(shown, buyerCnic.value); if (item.state === "ready") void download(item.forms.map((f) => [f]), item.forms.length, `epost-money-order-${item.row.tracking}.pdf`, say, plain()); }));
  const detail = el("div", { className: "ws-mo-detail", hidden: true }, el("h3"), el("p", { className: "ws-note", id: "moDetailNote" }), el("div", { className: "ws-fields" }, el("label", {}, "Buyer CNIC (this record)", buyerCnic)), el("div", { className: "ws-actions" }, one, onePdf), preview.root) as HTMLElement;
  bulk.addEventListener("click", () => withCnic(() => { const start = (Number(part.value) || 0) * PART, forms = ready().slice(start, start + PART).flatMap((item) => item.forms); if (forms.length) void print(sheetsOf(forms), forms.length, say, plain()).then((done) => { if (done) reportLeftOut(notIncluded()); }); }));
  bulkPdf.addEventListener("click", () => withCnic(() => void (async () => {
    const forms = ready().flatMap((item) => item.forms); if (!forms.length) return;
    bulk.disabled = bulkPdf.disabled = true;
    try { if (await download(sheetsOf(forms), forms.length, "epost-money-orders.pdf", say, plain())) reportLeftOut(notIncluded()); } finally { bulk.disabled = bulkPdf.disabled = false; }
  })()));

  const draw = () => {
    const pages = Math.max(1, Math.ceil(list.length / ROWS)); listPage = Math.min(listPage, pages - 1);
    const turn = (label: string, by: number) => el("button", { type: "button", className: "small-btn", textContent: label, disabled: by < 0 ? listPage === 0 : listPage === pages - 1, onclick: () => { listPage += by; draw(); } });
    pager.hidden = pages < 2; pager.replaceChildren(turn("Previous forms", -1), el("span", { textContent: `Page ${count(listPage + 1)} of ${count(pages)}` }), turn("Next forms", 1));
    body.replaceChildren(...list.slice(listPage * ROWS, (listPage + 1) * ROWS).map((item) => {
      const strike = item.forms[0]?.strike, kind = strike ? (strike === "parcel" ? "Letter" : "Parcel") : "—";
      const action = item.state === "blocked"
        ? el("button", { type: "button", className: "small-btn", textContent: "Correct", onclick: () => correct(item.index) })
        : el("button", { type: "button", className: "small-btn", textContent: "Preview", onclick: () => { buyerCnic.value = ""; open(item.index); } });
      action.setAttribute("aria-label", `${action.textContent} ${item.row.tracking}`);
      return el("tr", {}, el("td", {}, el("b", { textContent: item.row.tracking })), el("td", { textContent: kind }), ...[item.plan.gross, item.plan.commission, item.plan.net].map((n) => el("td", { className: "num", textContent: rs(n) })),
        el("td", { className: "num", textContent: String(item.plan.portions.length || "—") }),
        el("td", {}, el("span", { className: `ws-pill ${item.state === "ready" ? "received" : item.state === "blocked" ? "returned" : "pending"}`, textContent: item.state === "ready" ? "Ready" : item.state === "blocked" ? "Needs correction" : "Manual review" }), item.notes.length ? el("div", { className: "hint", textContent: item.notes.join(" ") }) : ""),
        el("td", {}, action));
    }));
    const n = ready().length, parts = Math.max(1, Math.ceil(n / PART)); bulk.disabled = bulkPdf.disabled = !n; partLabel.hidden = parts < 2;
    part.replaceChildren(...Array.from({ length: parts }, (_, i) => el("option", { value: String(i), textContent: `Part ${i + 1} of ${parts}` })));
  };
  let built = "";
  const rebuild = () => { built = sellerCnic.value; list = input.selected.map((index) => prepare(index)); draw(); if (shown >= 0 && input.selected.includes(shown)) open(shown); else { detail.hidden = true; shown = -1; } };

  root.replaceChildren(
    el("p", { className: "ws-note", id: "moMode", textContent: overprint ? "Only your details are printed: use official money order forms. The form itself is not drawn or supplied." : "The complete form is printed with your details, on plain A4." }),
    el("p", { className: "notice", id: "moCalibration", textContent: CALIBRATION_WARNING }),
    el("div", { className: "ws-fields" }, el("label", {}, "Seller CNIC", sellerCnic), el("label", {}, "Paper", layout), partLabel), stockLabel, el("div", { className: "ws-actions" }, bulk, bulkPdf), status,
    el("div", { className: "ws-table", tabIndex: 0 }, el("table", { id: "moForms" }, el("thead", {}, el("tr", {}, ...["Article", "Type", "Gross", "Commission", "Net remittance", "Forms", "Status", ""].map((textContent) => el("th", { scope: "col", textContent })))), body)), pager, detail);
  // Rebuild as soon as the number is complete. A rebuild on leaving the field would replace the button being clicked and lose that click.
  sellerCnic.addEventListener("input", () => { if (/^$|^\d{13}$|^\d{5}-\d{7}-\d$/u.test(sellerCnic.value)) rebuild(); }); sellerCnic.addEventListener("change", () => { keepCnic(); if (sellerCnic.value !== built) rebuild(); }); buyerCnic.addEventListener("change", () => { if (shown >= 0) open(shown); });
  /** Fills the saved number of the sender in use; a number typed for the same sender is left as it is. */
  const fill = () => void savedCnics().then((all) => {
    const id = input.seller?.id ?? "", stored = all[id] ?? "";
    if (id === cnicOf && (sellerCnic.value || !stored)) return;
    cnicOf = id; if (sellerCnic.value !== stored) { sellerCnic.value = stored; rebuild(); }
  });
  return (rows, selected, seller, left) => { input = { rows, selected, seller }; leftOut = left; rebuild(); fill(); };
}

/** Independent money transfer on M.O.B: its own entry, no shipment, no article number. Nothing typed here is stored, except the money sender's CNIC. */
export function mountMoTransfer(root: HTMLElement): void {
  const field = (name: string, label: string, max = 160, required = true) => el("label", {}, required ? `${label} *` : label, el("input", { name, maxLength: max, dir: "auto", autocomplete: "off" }));
  const party = (who: string, legend: string) => el("fieldset", { className: "ws-fields" }, el("legend", { textContent: legend }), field(`${who}.name`, "Name"), field(`${who}.address`, "Address", 300), field(`${who}.phone`, "Telephone", 20), field(`${who}.cnic`, "CNIC", 15, false), field(`${who}.postcode`, "Postcode", 5, false));
  const status = el("p", { className: "form-status", id: "mobStatus", role: "status" }) as HTMLElement, preview = previewBox();
  const say = sayIn(status);
  const printButton = el("button", { type: "button", className: "ws-btn", id: "mobPrint", textContent: "Print", hidden: true }) as HTMLButtonElement;
  const pdfButton = el("button", { type: "button", className: "ws-btn", id: "mobPdf", textContent: "Download PDF", hidden: true }) as HTMLButtonElement;
  const form = el("form", { id: "mobForm", method: "post" }, party("remitter", "Money sender"), party("payee", "Money receiver"), el("div", { className: "ws-fields" }, field("amount", "Amount (Rs.)", 7), field("message", "Message", 80, false)),
    el("div", { className: "ws-actions" }, el("button", { type: "submit", className: "ws-btn primary", textContent: "Preview" }), printButton, pdfButton), status) as HTMLFormElement;
  let data: MoFormData | undefined;
  const senderCnic = form.elements.namedItem("remitter.cnic") as HTMLInputElement;
  senderCnic.placeholder = "Required · saved in your account";
  void savedCnics().then((all) => { if (!senderCnic.value) senderCnic.value = all[TRANSFER_KEY] ?? ""; });
  form.addEventListener("input", () => { data = undefined; printButton.hidden = pdfButton.hidden = true; });
  form.addEventListener("submit", (event) => {
    event.preventDefault(); const f = new FormData(form), get = (name: string) => String(f.get(name) ?? "");
    const who = (p: string) => ({ name: get(`${p}.name`), address: get(`${p}.address`), phone: get(`${p}.phone`), cnic: get(`${p}.cnic`), postcode: get(`${p}.postcode`) });
    const made = mobForm({ remitter: who("remitter"), payee: who("payee"), amount: get("amount"), message: get("message") }, new Date());
    if (made.blocked.length) { preview.show([]); data = undefined; printButton.hidden = pdfButton.hidden = true; return say(made.blocked.join(" "), true); }
    data = made; printButton.hidden = pdfButton.hidden = false; say(`Money order commission is paid by the sender at the counter, in addition to ${rs(made.net)}.`); preview.show([made]);
  });
  /** The money sender's CNIC is required: when it is missing it is asked for, and the form is made again with it. */
  const withSenderCnic = (run: (made: MoFormData) => void) => {
    if (!data) return;
    if (data.values.remitter3) { void saveCnic(TRANSFER_KEY, senderCnic.value); run(data); return; }
    askCnic("Sender", senderCnic.value, (value) => { senderCnic.value = value; void saveCnic(TRANSFER_KEY, value); form.requestSubmit(); if (data) run(data); });
  };
  printButton.addEventListener("click", () => withSenderCnic((made) => void print([[made]], 1, say)));
  pdfButton.addEventListener("click", () => withSenderCnic((made) => void download([[made]], 1, "epost-money-transfer.pdf", say)));
  root.replaceChildren(el("p", { className: "ws-note", textContent: CALIBRATION_WARNING }), form, preview.root); root.hidden = false;
}
