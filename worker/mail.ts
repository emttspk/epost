/// <reference types="@cloudflare/workers-types" />
// Outgoing mail. Production sends through one transactional provider (Resend, free tier) using a Worker secret; nothing else is sent.
// MAIL_MODE=outbox (local tests only; set on the command line, never in wrangler.jsonc) stores messages in the Directory instead of sending them.
import type { Directory } from "./directory";
export type MailEnv = { MAIL_MODE?: string; RESEND_API_KEY?: string; MAIL_FROM?: string; DIRECTORY: DurableObjectNamespace<Directory> };
export type Message = { to: string; subject: string; text: string };

export const mailReady = (env: MailEnv) => env.MAIL_MODE === "outbox" || Boolean(env.RESEND_API_KEY && env.MAIL_FROM);

export async function sendMail(env: MailEnv, message: Message): Promise<boolean> {
  if (env.MAIL_MODE === "outbox") { await env.DIRECTORY.get(env.DIRECTORY.idFromName("main")).outboxPut(message.to, message.subject, message.text); return true; }
  if (!env.RESEND_API_KEY || !env.MAIL_FROM) return false;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ from: env.MAIL_FROM, to: [message.to], subject: message.subject, text: message.text }),
  });
  return response.ok;
}

const FOOT = "\n\n— ePost.pk\nIndependent software, not affiliated with Pakistan Post. If you did not expect this email you can ignore it.";
export const verifyMail = (origin: string, token: string): Pick<Message, "subject" | "text"> => ({ subject: "Confirm your ePost.pk email address", text: `Welcome to ePost.pk.\n\nConfirm your email address to finish creating your free account (the link works for 48 hours):\n${origin}/verify/?token=${token}${FOOT}` });
export const resetMail = (origin: string, token: string): Pick<Message, "subject" | "text"> => ({ subject: "Reset your ePost.pk password", text: `Someone asked to reset the password of this ePost.pk account. Use this link within one hour:\n${origin}/reset/?token=${token}\n\nAll devices will be signed out after the reset.${FOOT}` });
export const existsMail = (origin: string): Pick<Message, "subject" | "text"> => ({ subject: "You already have an ePost.pk account", text: `Someone tried to register this email address, but an account already exists.\n\nSign in: ${origin}/login/\nForgot your password: ${origin}/forgot/${FOOT}` });
