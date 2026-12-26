// Complaints. (1) Quick draft for one article: built in the browser, nothing stored or sent. (2) Signed in: complaint drafts prepared from selected shipments are
// reviewed, approved and tracked here. ePost.pk never submits a complaint and never creates a reference: a complaint becomes "submitted" only when the customer
// types the reference the postal operator gave them.
import * as core from "./ship-core.js";
import { $, api, el } from "./api.js";

const form = document.querySelector("#complaintForm");
const output = document.querySelector("#draftText");
const result = document.querySelector("#draftResult");
const KINDS = core.COMPLAINT_KINDS;
form?.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!form.reportValidity()) return;
  const d = Object.fromEntries(new FormData(form).entries());
  const lines = [
    "Complaint draft (prepared by the customer; review before submitting)",
    `Type: ${KINDS[d.kind] ?? KINDS.other}`,
    `Article number: ${d.article}`,
    d.booked ? `Booking date: ${d.booked}` : "",
    d.office ? `Booking post office: ${d.office}` : "",
    d.previous ? `Earlier complaint reference: ${d.previous}` : "",
    "",
    String(d.details).trim(),
  ].filter((line, index, all) => line !== "" || all[index - 1] !== "");
  output.value = lines.join("\n");
  result.hidden = false;
  output.focus();
});
document.querySelector("#copyDraft")?.addEventListener("click", async () => {
  const status = document.querySelector("#copyStatus");
  try { await navigator.clipboard.writeText(output.value); status.textContent = "Copied. Paste it into the official complaint form."; } catch { output.select(); status.textContent = "Select the text and copy it manually."; }
});

// ---------- managed complaints (signed in) ----------
const me = await api("me");
if (me.ok && me.data.user) {
  $("#cmpManaged").hidden = false;
  const msg = (text, ok = true) => { const n = $("#cmpMsg"); n.className = `form-status ${ok ? "ok" : "err"}`; n.textContent = text; };
  let list = [];
  const when = (t) => new Date(t * 1000).toLocaleString("en-PK", { dateStyle: "medium", timeStyle: "short" });
  const LABEL = { draft: "Draft — not reviewed", approved: "Approved — not yet submitted", submitted: "Submitted (reference recorded)", closed: "Closed" };
  async function load() { const r = await api("complaints"); if (!r.ok) return; list = r.data.complaints; render(r.data.due); }
  document.addEventListener("epost:complaints", load);
  async function call(c, path, method, body, done) { const r = await api(`complaints/${c.id}${path}`, method, body); if (r.ok) { if (done) msg(done); await load(); document.dispatchEvent(new CustomEvent("epost:complaints-changed")); } else msg(r.data.error ?? "Not allowed.", false); }
  function render(due) {
    const dueBox = $("#cmpDue"); dueBox.replaceChildren();
    const today = core.todayPK(), overdue = core.complaintsDue(list, today);
    if (overdue.length) dueBox.append(el("div", { className: "notice" }, el("b", { textContent: `${overdue.length} complaint follow-up(s) due. ` }), "Contact the postal operator about: " + overdue.map((c) => c.reference).join(", ") + "."));
    const box = $("#cmpList"); box.replaceChildren();
    if (!list.length) box.append(el("p", { className: "notice", textContent: "No complaints yet." }));
    for (const c of list) {
      const card = el("div", { className: "card", id: c.id });
      card.append(el("h3", { textContent: `${KINDS[c.kind] ?? "Complaint"} · ${c.articles.length} article(s)` }), el("p", { textContent: LABEL[c.status] + (c.reference ? ` · reference ${c.reference}` : "") }));
      card.append(el("ul", {}, ...c.articles.map((a) => el("li", { textContent: `${a.article} — dispatched ${a.booked}${a.dispatchNo > 1 ? ` (re-forwarded, dispatch ${a.dispatchNo})` : ""}, ${core.daysBetween(a.booked, today)} days ago` }))));
      const text = el("textarea", { rows: 9, value: c.draft, readOnly: c.status !== "draft", style: "width:100%;font:inherit;padding:10px;border:1.5px solid #9aa89f;border-radius:9px" }); text.setAttribute("aria-label", "Complaint draft text");
      const reason = el("input", { value: c.reason, maxLength: 1500, disabled: c.status !== "draft", placeholder: "Reason / what happened" }); reason.setAttribute("aria-label", "Reason");
      const actions = el("div", { className: "cta-row" });
      const btn = (label, fn, cls = "small-btn") => { const b = el("button", { type: "button", className: cls, textContent: label }); b.addEventListener("click", fn); actions.append(b); return b; };
      btn("Copy draft", async () => { try { await navigator.clipboard.writeText(text.value); msg("Copied. Paste it into the official complaint channel."); } catch { text.select(); msg("Select the text and copy it manually.", false); } });
      actions.append(el("a", { className: "small-btn", href: core.OFFICIAL_COMPLAINTS, target: "_blank", rel: "noopener noreferrer", textContent: "Open official complaint page" }));
      if (c.status === "draft") {
        card.append(el("label", { textContent: "Reason" }, reason));
        btn("Rebuild draft from reason", () => call(c, "", "PATCH", { reason: reason.value, kind: c.kind }, "Draft rebuilt."));
        btn("Save my edits", () => call(c, "", "PATCH", { draft: text.value, reason: reason.value }, "Saved."));
        btn("Approve draft", async () => { await api(`complaints/${c.id}`, "PATCH", { draft: text.value, reason: reason.value }); call(c, "/approve", "POST", {}, "Approved. Submit it through the official channel, then record the reference below."); }, "button btn-green");
        btn("Delete draft", () => confirm("Delete this draft?") && call(c, "", "DELETE", undefined, "Deleted."));
      }
      card.append(text);
      if (c.status === "approved") {
        const f = el("form", { className: "form", style: "max-width:none;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));align-items:end" },
          el("label", { textContent: "Reference given by the postal operator *" }, el("input", { name: "reference", required: true, maxLength: 60, autocomplete: "off" })),
          el("label", { textContent: "Date you submitted *" }, el("input", { type: "date", name: "submittedAt", required: true, value: today, max: today })),
          el("label", { textContent: "How you submitted" }, el("select", { name: "channel" }, ...[["official-web", "Official website"], ["phone", "Phone"], ["post-office", "Post office"], ["email", "Email"], ["other", "Other"]].map(([v, t]) => el("option", { value: v, textContent: t })))),
          el("label", { textContent: "Follow up on (optional)" }, el("input", { type: "date", name: "followUp" })),
          el("button", { className: "button btn-green", type: "submit", textContent: "Record submission" }));
        f.addEventListener("submit", (e) => { e.preventDefault(); const d = Object.fromEntries(new FormData(f).entries()); call(c, "/record", "POST", d, "Recorded. A follow-up reminder was set."); });
        card.append(el("p", { className: "hint", textContent: "Only record a submission once you have a reference from the postal operator. Nothing is sent by ePost.pk." }), f);
      }
      if (c.status === "submitted") {
        const follow = el("input", { type: "date", value: c.followUp }); follow.setAttribute("aria-label", "Follow-up date");
        btn("Save follow-up date", () => call(c, "", "PATCH", { followUp: follow.value }, "Follow-up date saved."));
        btn("Close complaint", () => { const note = prompt("Outcome (optional)", "Resolved") ?? ""; call(c, "/close", "POST", { note }, "Closed."); });
        card.append(el("label", { textContent: `Submitted ${c.submittedAt} (${c.channel}) · follow up on ` }, follow));
      }
      card.append(actions, el("details", {}, el("summary", { textContent: "History" }), el("ul", {}, ...c.history.map((h) => el("li", { textContent: `${when(h.at)} — ${h.event}${h.note ? `: ${h.note}` : ""}` })))));
      box.append(card);
    }
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }
  $("#cmpExport").addEventListener("click", () => {
    const csv = core.toCsv(["Complaint ID", "Type", "Status", "Articles", "Reference (from postal operator)", "Submitted on", "Channel", "Follow up on", "Prepared on"], list.map((c) => [c.id, KINDS[c.kind], c.status, c.articles.map((a) => a.article).join("; "), c.reference, c.submittedAt, c.channel, c.followUp, new Date(c.createdAt * 1000).toISOString().slice(0, 10)]));
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" })); const a = el("a", { href: url, download: "epost-complaints.csv" }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  await load();
}
