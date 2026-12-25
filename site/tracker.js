// Customer-entered shipment notebook. Records stay in this browser (localStorage); nothing is sent anywhere.
const KEY = "epost-shipment-notebook-v1";
const OFFICIAL = "https://ep.gov.pk/track.asp";
const form = document.querySelector("#trackForm");
const body = document.querySelector("#trackRows");
const threshold = document.querySelector("#agingDays");
const empty = document.querySelector("#trackEmpty");
const load = () => { try { const v = JSON.parse(localStorage.getItem(KEY) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };
const save = (rows) => localStorage.setItem(KEY, JSON.stringify(rows));
const days = (date) => Math.max(0, Math.floor((Date.now() - new Date(`${date}T00:00:00`).getTime()) / 86400000));
const text = (value) => document.createTextNode(String(value));
const cell = (child) => { const td = document.createElement("td"); td.append(child); return td; };
const STATUS = { unverified: "Not checked yet", transit: "In transit", delivered: "Delivered", returned: "Returned" };

function render() {
  const rows = load();
  const limit = Number(threshold.value) || 15;
  body.replaceChildren();
  empty.hidden = rows.length > 0;
  for (const row of rows) {
    const tr = document.createElement("tr");
    const age = days(row.booked);
    const aging = row.status !== "delivered" && row.status !== "returned" && age >= limit;
    const actions = document.createElement("div");
    actions.className = "row-actions";
    const copy = document.createElement("button");
    copy.type = "button"; copy.className = "small-btn"; copy.textContent = "Copy & open official tracking";
    copy.addEventListener("click", async () => { try { await navigator.clipboard.writeText(row.article); } catch {} window.open(OFFICIAL, "_blank", "noopener,noreferrer"); });
    const remove = document.createElement("button");
    remove.type = "button"; remove.className = "small-btn"; remove.textContent = "Remove";
    remove.addEventListener("click", () => { save(load().filter((item) => item.id !== row.id)); render(); });
    actions.append(copy, remove);
    const flag = document.createElement("span");
    if (aging) { flag.className = "flag"; flag.textContent = `Review: ${age} days`; } else flag.textContent = `${age} days`;
    const amount = row.amount ? `Rs. ${Number(row.amount).toLocaleString("en-PK")}` : "—";
    tr.append(cell(text(row.article)), cell(text(row.booked)), cell(flag), cell(text(STATUS[row.status] ?? STATUS.unverified)), cell(text(amount)), cell(actions));
    body.append(tr);
  }
}
form?.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!form.reportValidity()) return;
  const data = Object.fromEntries(new FormData(form).entries());
  const rows = load();
  rows.push({ id: crypto.randomUUID(), article: String(data.article).trim(), booked: String(data.booked), amount: String(data.amount || ""), status: String(data.status) });
  save(rows);
  form.reset();
  render();
});
threshold?.addEventListener("change", render);
document.querySelector("#trackExport")?.addEventListener("click", () => {
  const rows = load();
  const safe = (v) => `"${/^[=+\-@]/.test(String(v)) ? "'" : ""}${String(v).replaceAll('"', '""')}"`;
  const csv = ["Article,Booked,Status,Amount PKR", ...rows.map((r) => [r.article, r.booked, STATUS[r.status], r.amount].map(safe).join(","))].join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: "epost-shipment-notebook.csv" });
  document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
});
document.querySelector("#trackClear")?.addEventListener("click", () => { if (confirm("Remove all shipment records from this browser?")) { localStorage.removeItem(KEY); render(); } });
render();
