/// <reference types="@cloudflare/workers-types" />
// Outgoing mail. Production sends through one transactional provider (Resend, free tier) using Worker secrets; nothing else is sent.
// Test modes (command-line vars of a test run only, never in wrangler.jsonc):
//   MAIL_MODE=outbox       store messages in the Directory instead of sending them
//   MAIL_MODE=outbox+send  store AND really send through the provider (staging delivery tests)
import type { Directory } from "./directory";
export type MailEnv = {
  MAIL_MODE?: string; RESEND_API_KEY?: string; MAIL_FROM?: string;
  /** closed (default) | allowlist | open. A Worker secret: an API key alone never opens public registration. */
  REGISTRATION_MODE?: string;
  /** Comma-separated addresses that may register while REGISTRATION_MODE=allowlist (controlled tests). */
  REGISTRATION_ALLOWLIST?: string;
  DIRECTORY: DurableObjectNamespace<Directory>;
};
export type Message = { to: string; subject: string; text: string; html?: string };
export type Rendered = Pick<Message, "subject" | "text" | "html">;

const testOutbox = (env: MailEnv) => env.MAIL_MODE === "outbox" || env.MAIL_MODE === "outbox+send";
export const mailReady = (env: MailEnv) => testOutbox(env) || Boolean(env.RESEND_API_KEY && env.MAIL_FROM);
export type RegistrationMode = "closed" | "allowlist" | "open";
export function registrationMode(env: MailEnv): RegistrationMode {
  const raw = (env.REGISTRATION_MODE ?? (testOutbox(env) ? "open" : "closed")).toLowerCase();
  return raw === "open" || raw === "allowlist" ? raw : "closed";
}
/** May this address register right now? */
export function mayRegister(env: MailEnv, email: string): boolean {
  if (!mailReady(env)) return false;
  const mode = registrationMode(env);
  if (mode === "open") return true;
  if (mode === "allowlist") return (env.REGISTRATION_ALLOWLIST ?? "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean).includes(email.toLowerCase());
  return false;
}

export async function sendMail(env: MailEnv, message: Message): Promise<{ ok: boolean; id?: string }> {
  const sendReally = !testOutbox(env) || env.MAIL_MODE === "outbox+send";
  let id: string | undefined, ok = true;
  if (sendReally) {
    ok = false;
    if (env.RESEND_API_KEY && env.MAIL_FROM) {
      // A provider that cannot be reached is a failed delivery, not a failed request.
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
        body: JSON.stringify({ from: env.MAIL_FROM, to: [message.to], subject: message.subject, text: message.text, html: message.html }),
      }).catch(() => null);
      ok = response?.ok === true;
      if (ok && response) id = ((await response.json().catch(() => ({}))) as { id?: string }).id;
    }
  }
  if (testOutbox(env)) await env.DIRECTORY.get(env.DIRECTORY.idFromName("main")).outboxPut(message.to, message.subject, message.text, id);
  return { ok, id };
}

// ---- branded templates (inline styles, table layout, plain-text twin, no tracking pixels, no remote fonts) ----
const esc = (s: string) => s.replace(/[&<>"']/gu, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const FOOT_TEXT = "\n\n— ePost.pk\nIndependent software for businesses using Pakistan Post. Not affiliated with Pakistan Post. Free early access; nothing is charged.\nIf you did not expect this email you can ignore it.";
function layout(origin: string, heading: string, paragraphs: string[], button?: { label: string; url: string }, small?: string): string {
  const p = paragraphs.map((t) => `<p style="margin:0 0 14px;font:16px/1.55 Arial,Helvetica,sans-serif;color:#22332a">${t}</p>`).join("");
  const b = button ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0"><tr><td style="background:#ffc646;border-radius:10px"><a href="${esc(button.url)}" style="display:inline-block;padding:14px 26px;font:700 16px Arial,Helvetica,sans-serif;color:#062e23;text-decoration:none">${esc(button.label)}</a></td></tr></table><p style="margin:0 0 14px;font:13px/1.5 Arial,Helvetica,sans-serif;color:#48534c">Button not working? Copy this address into your browser:<br><span style="word-break:break-all">${esc(button.url)}</span></p>` : "";
  return `<!doctype html><html lang="en"><body style="margin:0;background:#faf7f1"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#faf7f1"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border:1px solid #d9dcd3;border-radius:14px">
<tr><td style="background:#062e23;border-radius:14px 14px 0 0;padding:18px 28px"><a href="${esc(origin)}/" style="text-decoration:none"><img src="https://epost.pk/assets/brand/epost-logo.png" alt="ePost.pk" width="140" style="display:block;border:0;background:#faf7f1;border-radius:8px;padding:4px 8px"></a></td></tr>
<tr><td style="padding:28px"><h1 style="margin:0 0 16px;font:700 24px Georgia,'Times New Roman',serif;color:#082d23">${esc(heading)}</h1>${p}${b}${small ? `<p style="margin:0;font:13px/1.5 Arial,Helvetica,sans-serif;color:#48534c">${small}</p>` : ""}</td></tr>
<tr><td style="padding:16px 28px 24px;border-top:1px solid #e6e8e1;font:12px/1.5 Arial,Helvetica,sans-serif;color:#6a746d">ePost.pk is independent software for businesses using Pakistan Post and is not affiliated with Pakistan Post. Free early access; nothing is charged. If you did not expect this email you can ignore it.</td></tr>
</table></td></tr></table></body></html>`;
}

export const verifyMail = (origin: string, token: string): Rendered => {
  const url = `${origin}/verify/?token=${token}`;
  return { subject: "Confirm your email address — ePost.pk",
    text: `Welcome to ePost.pk.\n\nConfirm your email address to finish creating your free account (the link works for 48 hours):\n${url}${FOOT_TEXT}`,
    html: layout(origin, "Confirm your email address", ["Welcome to ePost.pk. Confirm your email address to finish creating your free account."], { label: "Confirm my email address", url }, "This link works for 48 hours.") };
};
export const resetMail = (origin: string, token: string): Rendered => {
  const url = `${origin}/reset/?token=${token}`;
  return { subject: "Reset your ePost.pk password",
    text: `Someone asked to reset the password of this ePost.pk account. Use this link within one hour:\n${url}\n\nAll devices will be signed out after the reset. If this was not you, ignore this email: your password stays as it is.${FOOT_TEXT}`,
    html: layout(origin, "Reset your password", ["Someone asked to reset the password of this ePost.pk account. Use the button within one hour.", "All devices will be signed out after the reset. If this was not you, ignore this email: your password stays as it is."], { label: "Choose a new password", url }, "This link works for one hour and only once.") };
};
export const existsMail = (origin: string): Rendered => ({
  subject: "You already have an ePost.pk account",
  text: `Someone tried to register this email address, but an account already exists.\n\nSign in: ${origin}/login/\nForgot your password: ${origin}/forgot/${FOOT_TEXT}`,
  html: layout(origin, "You already have an account", ["Someone tried to register this email address, but an ePost.pk account already exists for it. If that was you, just sign in."], { label: "Sign in", url: `${origin}/login/` }, `Forgot your password? <a href="${esc(origin)}/forgot/" style="color:#12623e">Reset it here</a>.`),
});
export const welcomeMail = (origin: string, name: string): Rendered => {
  const who = name.trim() || "there";
  return { subject: "Welcome to ePost.pk — your free account is ready",
    text: `Hello ${who},\n\nYour email address is confirmed and your free ePost.pk account is ready.\n\nWhat you can do now:\n- Save a sender profile and column mappings, then print labels from your spreadsheet: ${origin}/workspace/labels/\n- Keep your shipment records and spot aging parcels: ${origin}/workspace/tracking/\n- Prepare a complaint draft for the official channel: ${origin}/workspace/complaints/\n- Download a calibration sheet from your dashboard and test one sheet on plain paper before using real label stock\n\nOpen your workspace: ${origin}/workspace/\n\nEverything is free during early access; nothing is charged and we never ask for payment details.${FOOT_TEXT}`,
    html: layout(origin, `Welcome, ${who}`, ["Your email address is confirmed and your free ePost.pk account is ready.", `<b>What you can do now</b><br>• Save a sender profile and column mappings, then <a href="${esc(origin)}/workspace/labels/" style="color:#12623e">print labels</a> from your spreadsheet<br>• Keep a <a href="${esc(origin)}/workspace/tracking/" style="color:#12623e">shipment records</a> and spot aging parcels<br>• Prepare a <a href="${esc(origin)}/workspace/complaints/" style="color:#12623e">complaint draft</a> for the official channel<br>• Download a <a href="${esc(origin)}/workspace/" style="color:#12623e">calibration sheet</a> and test one sheet on plain paper before using real label stock`, "Everything is free during early access. Nothing is charged and we never ask for payment details."], { label: "Open my workspace", url: `${origin}/workspace/` }) };
};
