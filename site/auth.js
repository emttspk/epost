// Registration, sign-in and password recovery forms. Passwords go only to /api/auth/* over HTTPS and are never stored in the browser.
import { $, api, safeNext, setStatus } from "./api.js";

const form = $("form[data-auth]");
if (form) {
  const kind = form.dataset.auth;
  const status = $(".form-status", form);
  const button = $("button[type=submit]", form);
  const query = new URLSearchParams(location.search);
  let incomplete = false, busy = false, sentTo = "", refresh = () => {};
  const nameCaption = () => (form.elements.type.value === "business" ? "Business name" : "Full name");
  /** Takes the place of the whole form. The wording is the same whether or not the address was known. */
  const submitted = (data, mailSent) => {
    sentTo = data.email; form.elements.password.value = ""; form.elements.confirm.value = ""; refresh();
    $("#regEmail").textContent = data.email; $("#regNameLabel").textContent = nameCaption(); $("#regName").textContent = data.name;
    $("#regMail").hidden = mailSent !== false; $("#regStatus").textContent = ""; status.textContent = "";
    $("#regForm").hidden = true; $("#regDone").hidden = false; $("#regTitle").focus(); scrollTo(0, 0);
  };

  if (kind === "register") {
    // Not awaited: the submit handler below must be attached immediately, before the page can be used.
    api("config").then((config) => {
      if (config.ok && config.data.registration === false) {
        $("#regClosed").hidden = false;
        for (const control of form.querySelectorAll("input,select,button")) control.disabled = true;
      }
    });
    // The hints always describe what is in the fields now; empty fields show no verdict.
    const pw = $("[name=password]", form), confirm = $("[name=confirm]", form), mail = $("[name=email]", form), typeSelect = $("[name=type]", form);
    const hint = (id, text, good) => { const node = $(id); node.textContent = text; node.className = `hint${text ? (good ? " good" : " bad") : ""}`; };
    const problem = () => { const local = mail.value.trim().split("@")[0].toLowerCase(); return pw.value.length < 10 ? `${10 - pw.value.length} more character${pw.value.length === 9 ? "" : "s"} needed.` : /^(.)\1+$/u.test(pw.value) ? "Choose a less predictable password." : local.length > 3 && pw.value.toLowerCase().includes(local) ? "The password must not contain your email name." : ""; };
    refresh = () => {
      const business = typeSelect.value === "business"; $("#bizFields").hidden = !business; for (const input of $("#bizFields").querySelectorAll("input")) input.disabled = !business;
      $("#nameLabel").firstChild.textContent = nameCaption(); $("[name=name]", form).autocomplete = typeSelect.value === "business" ? "organization" : "name";
      const wrong = pw.value ? problem() : "", same = confirm.value === pw.value;
      pw.setCustomValidity(wrong); confirm.setCustomValidity(same ? "" : "Passwords do not match.");
      hint("#pwHint", pw.value ? wrong || "Password accepted." : "", !wrong); hint("#pwMatch", confirm.value ? (same ? "Passwords match." : "Passwords do not match.") : "", same);
    };
    for (const node of [pw, confirm, mail]) node.addEventListener("input", refresh);
    typeSelect.addEventListener("change", refresh);
    addEventListener("pageshow", refresh); refresh(); // the browser may restore the account type after Back
    $("#regResend").addEventListener("click", async () => {
      const again = $("#regResend"), note = $("#regStatus"); again.disabled = true; note.className = "form-status"; note.textContent = "Please wait…";
      const result = await api("auth/resend", "POST", { email: sentTo });
      setStatus(note, result.ok ? result.data.message : result.data.error, result.ok);
      setTimeout(() => { again.disabled = false; }, result.ok ? 30_000 : 1000);
    });
    $("#regChange").addEventListener("click", () => { $("#regDone").hidden = true; $("#regForm").hidden = false; status.textContent = ""; mail.focus(); mail.select(); });
  }
  if (kind === "reset") {
    const token = query.get("token") ?? "";
    form.elements.token.value = token;
    if (!token) { setStatus(status, "This link is incomplete. Open the link from your email again."); incomplete = true; }
  }
  if (kind === "login" && query.get("registered")) setStatus(status, "Check your email to confirm your address, then sign in.", true);
  if (kind === "login" && query.get("verified")) setStatus(status, "Your email address is confirmed. Sign in to open your workspace.", true);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy || !form.reportValidity()) return;
    const data = Object.fromEntries([...new FormData(form).entries()].map(([k, v]) => [k, typeof v === "string" ? v : ""]));
    for (const key of ["email", "name", "token"]) if (data[key] !== undefined) data[key] = data[key].trim();
    if (form.elements.terms) data.terms = form.elements.terms.checked;
    delete data.confirm;
    busy = button.disabled = true;
    status.className = "form-status"; status.textContent = "Please wait…";
    const endpoint = { register: "auth/register", login: "auth/login", forgot: "auth/forgot", reset: "auth/reset" }[kind];
    const result = await api(endpoint, "POST", data);
    busy = button.disabled = false;
    if (!result.ok) {
      setStatus(status, result.data.error ?? "The request could not be completed.");
      if (kind === "login" && /verify your email/i.test(result.data.error ?? "")) $("#resendBox").hidden = false;
      return;
    }
    if (kind === "login") { location.assign(safeNext(query.get("next"))); return; }
    if (kind === "register") return submitted(data, result.data.mail);
    setStatus(status, result.data.message, true);
    if (kind === "reset") setTimeout(() => location.assign("/login/"), 1500);
  });
  if (!incomplete) button.disabled = false; // the page is served with the button disabled until this handler exists (no native submit with a password)
  $("#resendBtn")?.addEventListener("click", async () => {
    const email = form.elements.email.value.trim();
    if (!email) { setStatus(status, "Enter your email address first."); return; }
    const result = await api("auth/resend", "POST", { email });
    setStatus(status, result.ok ? result.data.message : result.data.error, result.ok);
  });
}
