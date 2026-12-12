/**
 * Admin login. One account, set by ADMIN_EMAIL and ADMIN_PASSWORD on the server.
 * The session is a signed expiry time in a cookie, so nothing is stored in the database.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "vaani_admin";
export const SESSION_SECONDS = 8 * 60 * 60;

const sha256 = (s: string) => createHash("sha256").update(s).digest();
const sameText = (a: string, b: string) => timingSafeEqual(sha256(a), sha256(b));
const normaliseEmail = (s: string) => s.trim().toLowerCase();

export function loginConfigured(): boolean {
  return !!(process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD && process.env.TOOL_API_KEY);
}

export function credentialsMatch(email: string, password: string): boolean {
  if (!loginConfigured()) return false;
  // Compare both every time, so the timing doesn't reveal which one was wrong.
  const emailOk = sameText(normaliseEmail(email), normaliseEmail(process.env.ADMIN_EMAIL!));
  const passwordOk = sameText(password, process.env.ADMIN_PASSWORD!);
  return emailOk && passwordOk;
}

/**
 * The random TOOL_API_KEY is part of the signing key, so a cookie can't be used to
 * guess the password offline. Changing the email or password signs everyone out.
 */
function sign(expires: string): Buffer {
  const { TOOL_API_KEY, ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
  return createHmac("sha256", TOOL_API_KEY!).update(JSON.stringify(["admin-session", ADMIN_EMAIL, ADMIN_PASSWORD, expires])).digest();
}

export function createSessionToken(now = Date.now()): string {
  const expires = String(now + SESSION_SECONDS * 1000);
  return `${expires}.${sign(expires).toString("hex")}`;
}

export function sessionTokenValid(token: string | null | undefined, now = Date.now()): boolean {
  if (!token || !loginConfigured()) return false;
  const m = /^(\d{1,15})\.([0-9a-f]{64})$/.exec(token);
  if (!m) return false;
  return timingSafeEqual(Buffer.from(m[2], "hex"), sign(m[1])) && Number(m[1]) > now;
}
