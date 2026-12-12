"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { createSessionToken, credentialsMatch, loginConfigured, SESSION_COOKIE, SESSION_SECONDS } from "@/lib/admin/auth";
import { LOGIN_LIMIT, loginBlocked, recordLogin } from "@/lib/admin/login-limit";
import { getDb } from "@/lib/db/client";

export type LoginState = { error?: string; email?: string };

export async function loginAction(_prev: LoginState, form: FormData): Promise<LoginState> {
  const email = String(form.get("email") ?? "").slice(0, 200);
  const password = String(form.get("password") ?? "").slice(0, 200);
  if (!loginConfigured()) return { email, error: "Login isn't set up on this server. Add ADMIN_EMAIL and ADMIN_PASSWORD, then redeploy." };

  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
  let ok = false;
  try {
    const db = await getDb();
    if (await loginBlocked(db, ip)) return { email, error: `Too many wrong attempts. Try again in ${LOGIN_LIMIT.minutes} minutes.` };
    ok = credentialsMatch(email, password);
    await recordLogin(db, ip, ok);
  } catch (e) {
    console.error("[admin login]", e);
    return { email, error: "The database isn't responding. Try again in a minute." };
  }
  if (!ok) return { email, error: "Wrong email or password." };

  (await cookies()).set(SESSION_COOKIE, createSessionToken(), {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/admin", maxAge: SESSION_SECONDS,
  });
  redirect("/admin");
}

export async function logoutAction(): Promise<void> {
  (await cookies()).delete({ name: SESSION_COOKIE, path: "/admin" });
  redirect("/admin/login");
}
