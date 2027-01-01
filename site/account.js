// Account settings: business profile, password change, data export and account deletion.
import { $, api, el, setStatus } from "./api.js";

const REGISTERED = ["address", "city", "province", "postalCode", "phone", "whatsapp"];
/** A registered business sees its details and asks for changes; anyone else may register one. The name is fixed once registered. */
async function businessSection(user) {
  const r = await api("me/business");
  if (!r.ok) return;
  const form = $("#bizForm"), { business, requests } = r.data, button = $("button[type=submit]", form);
  const show = (record) => {
    form.elements.name.value = record?.name ?? ($("#profileForm").elements.businessName.value || (user.type === "business" ? user.name : ""));
    for (const key of REGISTERED) if (record) form.elements[key].value = record[key] ?? "";
    form.elements.name.readOnly = Boolean(record);
    $("#bizSummary").textContent = record ? "Request profile change" : user.type === "business" ? "Complete your business registration" : "Register as a business";
    button.textContent = record ? "Request profile change" : "Register business";
    if (record) for (const key of ["name", "businessName", "phone", "city", "province"]) { const field = $("#profileForm").elements[key]; field.value = key === "name" || key === "businessName" ? record.name : record[key]; field.readOnly = true; }
  };
  let current = business; show(current);
  if (!current && user.type === "business") $("#bizDetails").open = true;
  $("#bizRequests").replaceChildren(...requests.slice(0, 5).map((c) => el("li", { textContent: `${new Date(c.createdAt * 1000).toLocaleDateString("en-PK")} · ${Object.entries(c.proposed).map(([k, v]) => `${k}: ${v}`).join(", ")} · ${c.status === "pending" ? "waiting for approval" : c.status}${c.reason ? ` — ${c.reason}` : ""}` })));
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const status = $(".form-status", form), values = Object.fromEntries(["name", ...REGISTERED].map((k) => [k, form.elements[k].value.trim()]));
    const sent = await api(current ? "me/changes" : "me/business", "POST", values);
    setStatus(status, sent.ok ? (current ? sent.data.message : "Your business is registered.") : sent.data.error, sent.ok);
    if (sent.ok && !current) { current = sent.data.business; show(current); }
  });
  button.disabled = false;
}

const me = await api("me");
if (!me.ok || !me.data.user) location.replace("/login/?next=/workspace/settings/");
else {
  const user = me.data.user;
  const profileForm = $("#profileForm"), business = (await api("data/business")).data.value ?? {};
  profileForm.elements.name.value = user.name; profileForm.elements.type.value = user.type;
  for (const key of ["businessName", "contactName", "phone", "city", "province", "website"]) profileForm.elements[key].value = business[key] ?? "";
  profileForm.elements.type.disabled = true; // fixed at registration; "Registered business" below is how an account becomes one
  businessSection(user);
  $("#acctEmail").textContent = user.email;
  profileForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const status = $(".form-status", profileForm);
    const a = await api("me", "PATCH", { name: profileForm.elements.name.value.trim() });
    const b = await api("data/business", "PUT", { value: Object.fromEntries(["businessName", "contactName", "phone", "city", "province", "website"].map((k) => [k, profileForm.elements[k].value.trim()])) });
    setStatus(status, a.ok && b.ok ? "Profile saved." : (b.data.error ?? a.data.error ?? "Could not save."), a.ok && b.ok);
  });
  const emailForm = $("#emailForm");
  emailForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const r = await api("me/changes", "POST", { email: emailForm.elements.email.value.trim() });
    setStatus($(".form-status", emailForm), r.ok ? r.data.message : r.data.error, r.ok);
  });
  $("button[type=submit]", emailForm).disabled = false;
  const pwForm = $("#pwForm");
  pwForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const status = $(".form-status", pwForm);
    if (pwForm.elements.next_password.value !== pwForm.elements.again.value) return setStatus(status, "The new passwords do not match.");
    const r = await api("me/password", "POST", { current: pwForm.elements.current.value, next: pwForm.elements.next_password.value });
    setStatus(status, r.ok ? r.data.message : r.data.error, r.ok);
    if (r.ok) pwForm.reset();
  });
  $("button[type=submit]", pwForm).disabled = false; // served disabled until the handler exists
  $("#exportBtn").addEventListener("click", async () => {
    const r = await api("me/export");
    if (!r.ok) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(r.data, null, 2)], { type: "application/json" }));
    const link = Object.assign(document.createElement("a"), { href: url, download: "epost-my-data.json" });
    document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  const delForm = $("#deleteForm");
  delForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const status = $(".form-status", delForm);
    if (!delForm.elements.sure.checked) return setStatus(status, "Please tick the box to confirm.");
    const r = await api("me/delete", "POST", { password: delForm.elements.password.value });
    if (!r.ok) return setStatus(status, r.data.error);
    for (const k of ["epost-sync-owner", "epost-sender-profiles-v1", "epost-label-templates-v1", "epost-label-mapping-v2", "epost-shipment-notebook-v1"]) localStorage.removeItem(k);
    location.assign("/?deleted=1");
  });
  $("button[type=submit]", delForm).disabled = false;
}

// Account activity (moved from the dashboard by EPOST-DASHBOARD-001): read only when the customer opens it.
const ACTIVITY = { labels_printed: "Labels printed", labels_pdf: "Label PDF created", profile_saved: "Sender profiles saved", mapping_saved: "Column mapping saved", shipment_added: "Shipment added", shipment_removed: "Shipment removed", business_saved: "Business profile saved", shipments_imported: "Shipments imported", shipments_exported: "Shipments exported", money_orders_printed: "Money orders printed", money_orders_pdf: "Money order PDF created", payments_recorded: "Payments recorded from a file" };
const activityBox = document.querySelector("#activityBox");
const showActivity = async () => {
  if (!activityBox.open) return;
  const r = await fetch("/api/dashboard", { credentials: "same-origin" });
  if (!r.ok) return;
  const d = (await r.json()).dashboard, item = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
  const stat = (id, value, caption) => document.querySelector(id).replaceChildren(item("b", value), item("span", caption));
  stat("#sLabels", String(d.labels.printedTotal), d.hasData.labels ? `labels prepared (${d.labels.printedLast30Days} in 30 days)` : "No label batches yet");
  stat("#sProfiles", String(d.senderProfiles), d.senderProfiles ? "sender profile(s) saved" : "No sender profile yet");
  stat("#sTotal", String(d.savedMappings), d.savedMappings ? "saved column mapping(s)" : "No saved column mapping yet");
  document.querySelector("#recent").replaceChildren(...(d.recent.length ? d.recent.map((x) => item("li", `${new Date(x.at * 1000).toLocaleString("en-PK", { dateStyle: "medium", timeStyle: "short" })} · ${ACTIVITY[x.type] ?? x.type}${x.count ? ` (${x.count})` : ""}`)) : [item("li", "No activity yet. Actions you take will appear here.")]));
};
activityBox?.addEventListener("toggle", showActivity);
if (activityBox?.open) showActivity(); // opened before this script was listening

// Clear my records (administrators, own account). The Worker decides who may; this only shows the form to them.
const clearForm = document.querySelector("#clearForm");
clearForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const status = $(".form-status", clearForm);
  if (!clearForm.elements.sure.checked) return setStatus(status, "Please tick the box to confirm.");
  const r = await api("me/clear-records", "POST", { password: clearForm.elements.password.value });
  if (!r.ok) return setStatus(status, r.data.error);
  // this browser's copy of imported batches goes too; the sender profiles stay
  localStorage.removeItem("epost-shipment-notebook-v1");
  await new Promise((done) => { const x = indexedDB.deleteDatabase("epost-workspace"); x.onsuccess = x.onerror = x.onblocked = () => done(); });
  clearForm.reset(); setStatus(status, r.data.message, true);
});
if (clearForm) api("me").then((me) => {
  if (me.data?.user?.role !== "admin") return;
  $("button[type=submit]", clearForm).disabled = false; $("#clearBox").hidden = false;
});
