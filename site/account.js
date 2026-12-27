// Account settings: business profile, password change, data export and account deletion.
import { $, api, setStatus } from "./api.js";

const me = await api("me");
if (!me.ok || !me.data.user) location.replace("/login/?next=/workspace/settings/");
else {
  const user = me.data.user;
  const profileForm = $("#profileForm"), business = (await api("data/business")).data.value ?? {};
  profileForm.elements.name.value = user.name; profileForm.elements.type.value = user.type;
  for (const key of ["businessName", "contactName", "phone", "city", "province", "website"]) profileForm.elements[key].value = business[key] ?? "";
  $("#acctEmail").textContent = user.email;
  profileForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const status = $(".form-status", profileForm);
    const a = await api("me", "PATCH", { name: profileForm.elements.name.value.trim(), type: profileForm.elements.type.value });
    const b = await api("data/business", "PUT", { value: Object.fromEntries(["businessName", "contactName", "phone", "city", "province", "website"].map((k) => [k, profileForm.elements[k].value.trim()])) });
    setStatus(status, a.ok && b.ok ? "Profile saved." : (b.data.error ?? a.data.error ?? "Could not save."), a.ok && b.ok);
  });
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
