// Registration, sign-in, e-mail confirmation, and password recovery forms. Passwords go only to /api/auth/* over HTTPS and are never stored in the browser.
import { $, api, safeNext, setStatus } from "./api.js";

const form = $("form[data-auth]");
if (form) {
  const kind = form.dataset.auth;
  const status = $(".form-status", form);
  const button = $("button[type=submit]", form);
  const query = new URLSearchParams(location.search);
  let autoSubmit = false, incomplete = false;

  if (kind === "register") {
    // Not awaited: the submit handler below must be attached immediately, before the page can be used.
    api("config").then((config) => {
      if (config.ok && config.data.registration === false) {
        $("#regClosed").hidden = false;
        for (const control of form.querySelectorAll("input,select,button")) control.disabled = true;
      }
    });
    const pw = $("[name=password]", form), confirm = $("[name=confirm]", form), meter = $("#pwHint");
    pw.addEventListener("input", () => { meter.textContent = pw.value.length >= 10 ? "Length OK." : `${Math.max(0, 10 - pw.value.length)} more characters needed.`; });
    const typeSelect = $("[name=type]", form), nameLabel = $("#nameLabel");
    typeSelect.addEventListener("change", () => { nameLabel.firstChild.textContent = typeSelect.value === "business" ? "Business name" : "Your name"; });
    confirm.addEventListener("input", () => confirm.setCustomValidity(confirm.value === pw.value ? "" : "Passwords do not match."));
    pw.addEventListener("input", () => confirm.setCustomValidity(confirm.value === pw.value ? "" : "Passwords do not match."));
  }
  if (kind === "reset" || kind === "verify") {
    const token = query.get("token") ?? "";
    form.elements.token.value = token;
    if (!token) { setStatus(status, "This link is incomplete. Open the link from your email again."); incomplete = true; }
    if (kind === "verify" && token) { button.hidden = true; autoSubmit = true; }
  }
  if (kind === "login" && query.get("registered")) setStatus(status, "Check your email to confirm your address, then sign in.", true);
  if (kind === "login" && query.get("verified")) setStatus(status, "Your email address is confirmed. Sign in to open your workspace.", true);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const data = Object.fromEntries([...new FormData(form).entries()].map(([k, v]) => [k, typeof v === "string" ? v : ""]));
    for (const key of ["email", "name", "token"]) if (data[key] !== undefined) data[key] = data[key].trim();
    if (form.elements.terms) data.terms = form.elements.terms.checked;
    delete data.confirm;
    button.disabled = true;
    status.className = "form-status"; status.textContent = "Please wait…";
    const endpoint = { register: "auth/register", login: "auth/login", forgot: "auth/forgot", reset: "auth/reset", verify: "auth/verify", resend: "auth/resend" }[kind];
    const result = await api(endpoint, "POST", data);
    button.disabled = false;
    if (!result.ok) {
      setStatus(status, result.data.error ?? "The request could not be completed.");
      if (kind === "login" && /verify your email/i.test(result.data.error ?? "")) $("#resendBox").hidden = false;
      return;
    }
    if (kind === "login") { location.assign(safeNext(query.get("next"))); return; }
    setStatus(status, result.data.message, true);
    if (kind === "register") form.reset();
    if (kind === "reset") setTimeout(() => location.assign("/login/"), 1500);
    // EPOST-006A: after confirmation the customer signs in once and lands on the workspace dashboard.
    if (kind === "verify") { $("#verifyNext").hidden = false; $("#verifyNext a").focus(); }
  });
  if (!incomplete) button.disabled = false; // the page is served with the button disabled until this handler exists (no native submit with a password)
  if (autoSubmit) form.requestSubmit(); // after the handler exists
  $("#resendBtn")?.addEventListener("click", async () => {
    const email = form.elements.email.value.trim();
    if (!email) { setStatus(status, "Enter your email address first."); return; }
    const result = await api("auth/resend", "POST", { email });
    setStatus(status, result.ok ? result.data.message : result.data.error, result.ok);
  });
}
