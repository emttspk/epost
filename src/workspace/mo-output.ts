/** Money Orders preview, print and PDF. Loaded only when the activation gate is open, so a gated build ships neither the form nor this code. The form renderer (src/mo) is the protected printing protocol and is used unchanged. */
import "@fontsource/noto-naskh-arabic/arabic-400.css";
import "@fontsource/noto-naskh-arabic/arabic-700.css";
import "./mo-output.css";
import { $, el } from "../../site/api.js";
import { logActivity } from "../../site/sync.js";
import type { MoCandidate } from "../mo/adapter";
import { formatSenderCnic } from "../mo/cnic";
import { imposeMoCandidates, type MoImposition } from "../mo/imposition";
import { isExpectedMoPrintTarget } from "../mo/print-target";
import { renderMoPreviewDocuments, validateMoBatchLayout } from "../mo/renderer";
import { moLayoutInUse } from "./mo-layout";

const PART = 500; // forms per file: each page is a 300 dpi image, so very large files are split
export function mountMoOutput(root: HTMLElement): (candidates: readonly MoCandidate[]) => void {
  const layout = moLayoutInUse(window.localStorage); let all: readonly MoCandidate[] = [], sheets: MoImposition | undefined, page = 0, abort: AbortController | undefined;
  const cnic = el("input", { id: "moCnic", autocomplete: "off", inputMode: "numeric", maxLength: 20, placeholder: "Optional · not stored" }) as HTMLInputElement;
  const sides = el("select", { id: "moSides" }, el("option", { value: "paired", textContent: "Front and back" }), el("option", { value: "front-only", textContent: "Front only" }), el("option", { value: "back-only", textContent: "Back only" })) as HTMLSelectElement;
  const part = el("select", { id: "moPart" }) as HTMLSelectElement, partLabel = el("label", { hidden: true }, "Part", part) as HTMLElement;
  const status = el("p", { className: "form-status", id: "moStatus", role: "status" }) as HTMLElement, info = el("span", { role: "status", id: "moSheetInfo" }) as HTMLElement;
  const say = (text: string, bad = false) => { status.textContent = text; status.className = `form-status ${bad ? "err" : "ok"}`; };
  const frame = (face: string) => { const f = el("iframe", { title: `Money order ${face}`, id: `moSheet-${face}`, tabIndex: -1 }) as HTMLIFrameElement; f.setAttribute("sandbox", "allow-same-origin"); return el("figure", { className: "ws-mo-face" }, el("figcaption", { textContent: face === "front" ? "Front" : "Back" }), el("div", {}, f)); };
  const front = frame("front") as HTMLElement, back = frame("back") as HTMLElement;
  const prev = el("button", { type: "button", className: "small-btn", textContent: "Previous", onclick: () => { page -= 1; draw(); } }), next = el("button", { type: "button", className: "small-btn", textContent: "Next", onclick: () => { page += 1; draw(); } });
  const print = el("button", { type: "button", className: "ws-btn primary", id: "moPrint", textContent: "Print" }) as HTMLButtonElement, pdf = el("button", { type: "button", className: "ws-btn", id: "moPdf", textContent: "Download PDF" }) as HTMLButtonElement, stop = el("button", { type: "button", className: "small-btn", textContent: "Cancel", hidden: true, onclick: () => abort?.abort() }) as HTMLButtonElement;
  root.replaceChildren(el("div", { className: "ws-fields" }, el("label", {}, "Sender CNIC", cnic), el("label", {}, "Sides", sides), partLabel), el("div", { className: "ws-actions" }, print, pdf, stop), status, el("div", { className: "ws-pager" }, prev, info, next), el("div", { className: "ws-mo-faces" }, front, back));

  const inPart = () => { const n = Number(part.value) || 0; return all.slice(n * PART, (n + 1) * PART); };
  function draw(): void {
    const count = sheets?.sheets.length ?? 0; page = Math.min(Math.max(0, page), Math.max(0, count - 1));
    prev.disabled = page === 0; next.disabled = page >= count - 1; print.disabled = pdf.disabled = !count || Boolean(abort);
    info.textContent = count ? `Sheet ${page + 1} of ${count}` : "No eligible records";
    front.hidden = back.hidden = !count; if (!count) return;
    const documents = renderMoPreviewDocuments(sheets!.sheets[page], cnic.value, "none", new Map(), layout);
    for (const [face, holder] of [["front", front], ["back", back]] as const) {
      const f = $<HTMLIFrameElement>("iframe", holder), scale = Math.min(1, holder.clientWidth / 1123) || 0.4;
      f.style.transform = `scale(${scale})`; f.parentElement!.style.height = `${Math.ceil(794 * scale)}px`; f.srcdoc = documents[face];
    }
  }
  const recount = () => { sheets = all.length ? imposeMoCandidates(inPart()) : undefined; draw(); };
  async function make(): Promise<Blob> {
    const list = inPart(), started = new AbortController(); abort = started; stop.hidden = false; print.disabled = pdf.disabled = true;
    try {
      say("Checking every form…");
      const report = await validateMoBatchLayout(list, cnic.value, "none", new Map(), layout, ["front", "back"], started.signal, (done, total) => say(`Checking every form… ${done} of ${total}`));
      if (report.diagnostics.length) throw new Error(`${report.diagnostics.length} field(s) do not fit on the form. Shorten the names or addresses, then try again.`);
      // The page's own document draws the text of the PDF, so the form's Urdu faces must be loaded here as well, not only inside the form frame.
      await Promise.all(["400", "700"].map((weight) => document.fonts.load(`${weight} 12px "Noto Naskh Arabic"`, "ابپ")));
      const { createMoPdfBlob } = await import("../mo/pdf");
      return await createMoPdfBlob(list, cnic.value, { signal: started.signal, layout, sideMode: sides.value as "paired" | "front-only" | "back-only", onProgress: ({ completedPages, totalPages }) => say(`Preparing… page ${completedPages} of ${totalPages}`) });
    } finally { abort = undefined; stop.hidden = true; draw(); }
  }
  const failed = (error: unknown) => { const code = error instanceof Error ? error.message : ""; say(/CANCEL|abort/iu.test(code) || (error as Error)?.name === "AbortError" ? "Cancelled. No file was produced." : code.startsWith("MO_LAYOUT_SOURCE_MISSING") ? "A required value is missing. Choose a sender and correct the listed records." : /^[A-Z_:0-9-]+$/u.test(code) || !code ? "The forms could not be prepared." : code, true); };
  pdf.addEventListener("click", async () => {
    try { const n = inPart().length, url = URL.createObjectURL(await make()), link = el("a", { href: url, download: `epost-money-orders-${n}.pdf` }); document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 30_000); say(`PDF created: ${n} money order(s).`); void logActivity("money_orders_pdf", n); } catch (error) { failed(error); }
  });
  print.addEventListener("click", async () => {
    const popup = window.open("about:blank", "_blank"); if (!popup) return say("Allow pop-ups for this site to print.", true);
    try {
      const n = inPart().length, url = URL.createObjectURL(await make()); popup.location.href = url;
      for (let i = 0; ; i += 1) { // print only once the window really shows this PDF
        if (popup.closed || i > 300) { popup.close(); throw new Error("The print window did not open the forms."); }
        await new Promise((resolve) => setTimeout(resolve, 100));
        if (isExpectedMoPrintTarget(popup.location.href, url, popup.document.contentType)) break;
      }
      popup.focus(); popup.print(); setTimeout(() => URL.revokeObjectURL(url), 30 * 60_000); say("Print window opened. Use Actual size / 100%."); void logActivity("money_orders_printed", n);
    } catch (error) { popup.close(); failed(error); }
  });
  cnic.addEventListener("change", () => { const result = formatSenderCnic(cnic.value); cnic.setAttribute("aria-invalid", String(result.status === "invalid")); if (result.status === "invalid") { say("Enter exactly 13 digits, or clear the field.", true); print.disabled = pdf.disabled = true; return; } say(""); draw(); });
  part.addEventListener("change", () => { page = 0; recount(); }); window.addEventListener("resize", () => draw());
  return (candidates) => {
    all = candidates; page = 0; const parts = Math.max(1, Math.ceil(all.length / PART)); partLabel.hidden = parts < 2;
    part.replaceChildren(...Array.from({ length: parts }, (_, i) => el("option", { value: String(i), textContent: `Part ${i + 1} of ${parts}` }))); recount();
  };
}
