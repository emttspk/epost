// Password hashing: scrypt (N=2^15, r=8, p=1, 32-byte key, 16-byte random salt). Parameters are stored with each hash so they can be raised later.
// Runs inside the Directory Durable Object (generous CPU limit), never in the request path of a plain Worker.
import { scryptAsync } from "@noble/hashes/scrypt";
import { timingSafeEqual } from "./util";

export const SCRYPT = { N: 32768, r: 8, p: 1, dkLen: 32 } as const;
const toHex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string) => Uint8Array.from(hex.match(/../gu) ?? [], (h) => parseInt(h, 16));
const COMMON = new Set(["password", "password1", "password12", "password123", "1234567890", "12345678910", "qwertyuiop", "qwerty12345", "iloveyou12", "admin12345", "letmein1234", "welcome123", "pakistan123", "1111111111", "0000000000"]);

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await scryptAsync(new TextEncoder().encode(password.normalize("NFKC")), salt, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${toHex(salt)}$${toHex(key)}`;
}
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [kind, n, r, p, salt, hash] = stored.split("$");
  if (kind !== "scrypt" || !salt || !hash) return false;
  const key = await scryptAsync(new TextEncoder().encode(password.normalize("NFKC")), fromHex(salt), { N: Number(n), r: Number(r), p: Number(p), dkLen: hash.length / 2 });
  return timingSafeEqual(toHex(key), hash);
}
/** Returns an error message, or "" when the password is acceptable. */
export function passwordProblem(password: string, email = ""): string {
  if (password.length < 10) return "Use at least 10 characters.";
  if (password.length > 128) return "Use at most 128 characters.";
  if (COMMON.has(password.toLowerCase()) || /^(.)\1+$/u.test(password)) return "That password is too common. Choose a less predictable one.";
  if (email && password.toLowerCase().includes(email.split("@")[0].toLowerCase()) && email.split("@")[0].length > 3) return "The password must not contain your email name.";
  return "";
}
