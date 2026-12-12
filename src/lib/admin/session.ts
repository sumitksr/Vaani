import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { SESSION_COOKIE, sessionTokenValid } from "./auth";

export async function isAdmin(): Promise<boolean> {
  await connection(); // the expiry check reads the clock
  return sessionTokenValid((await cookies()).get(SESSION_COOKIE)?.value);
}

/** Call first in every admin page and server action. The proxy check alone is not enough. */
export async function requireAdmin(): Promise<void> {
  if (!(await isAdmin())) redirect("/admin/login");
}
