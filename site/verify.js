// One-click e-mail confirmation: the button in the e-mail opens this page, the page confirms the address once, then offers Sign in.
// Loading the page confirms nothing (mail scanners fetch links): only this script's POST does, and only while the page is really shown.
import { $, api, setStatus } from "./api.js";

const note = $("#verifyStatus"), title = $("#verifyTitle"), again = $("#verifyAgain"), retry = $("#verifyRetry");
const initial = location.search;
const token = new URLSearchParams(location.search).get("token") ?? history.state?.verify ?? "";
// Keep the one-time link out of the address bar, screenshots and history; a reload still finds it.
if (location.search) history.replaceState({ verify: token }, "", location.pathname);
const shown = () => new Promise((resolve) => {
  const look = () => { if (document.visibilityState === "visible" && !document.prerendering) { document.removeEventListener("visibilitychange", look); resolve(); } };
  document.addEventListener("visibilitychange", look); document.addEventListener("prerenderingchange", look, { once: true }); look();
});
let running = false;
async function confirmAddress() {
  if (running) return; running = true; retry.hidden = true;
  note.className = "form-status"; note.textContent = "Please wait…";
  await shown();
  let result = await api("auth/verify", "POST", { token });
  if (!result.ok && (result.status === 0 || result.status >= 500)) { await new Promise((r) => setTimeout(r, 1500)); result = await api("auth/verify", "POST", { token }); } // repeating is safe
  running = false;
  if (result.ok) { title.textContent = "Email confirmed"; setStatus(note, result.data.message, true); $("#verifyNext").hidden = false; $("#verifyNext a").focus(); return; }
  title.textContent = "Email not confirmed"; setStatus(note, result.data.error ?? "The request could not be completed.");
  if (result.status === 400) again.hidden = false; else retry.hidden = false;
}
$("button", retry).addEventListener("click", confirmAddress);
const send = $("button", again);
again.addEventListener("submit", async (event) => {
  event.preventDefault(); if (send.disabled || !again.reportValidity()) return;
  send.disabled = true;
  const result = await api("auth/resend", "POST", { email: again.elements.email.value.trim() });
  setStatus($(".form-status", again), result.ok ? result.data.message : result.data.error, result.ok);
  setTimeout(() => { send.disabled = false; }, result.ok ? 30_000 : 1000);
});
send.disabled = false;
const change = new URLSearchParams(location.search).get("change") ?? new URLSearchParams(initial).get("change") ?? history.state?.change ?? "";
if (change) {
  history.replaceState({ change }, "", location.pathname);
  await shown();
  const result = await api("auth/email-change", "POST", { token: change });
  title.textContent = result.ok ? "Email address confirmed" : "Email not confirmed"; setStatus(note, result.ok ? result.data.message : result.data.error, result.ok);
} else if (token) void confirmAddress();
else { title.textContent = "Email not confirmed"; setStatus(note, "This link is incomplete. Open the link from your email again, or request a new one."); again.hidden = false; }
