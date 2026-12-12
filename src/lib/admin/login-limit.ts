/** Slows down password guessing. Failures are kept in the audit log, so the limit holds across server instances. */
import { createHash } from "node:crypto";
import { and, count, eq, gt, sql } from "drizzle-orm";
import { audit } from "../control/session";
import type { DB } from "../db/client";
import { auditEvents } from "../db/schema";

export const LOGIN_LIMIT = { attempts: 8, minutes: 15 };

/** The address is stored only as a short hash. */
const sourceOf = (ip: string) => createHash("sha256").update(`login:${ip}`).digest("hex").slice(0, 16);

export async function loginBlocked(db: DB, ip: string, now = Date.now()): Promise<boolean> {
  const [row] = await db.select({ n: count() }).from(auditEvents).where(and(
    eq(auditEvents.kind, "admin_login"),
    eq(auditEvents.outcome, "denied"),
    gt(auditEvents.at, new Date(now - LOGIN_LIMIT.minutes * 60_000)),
    sql`${auditEvents.details}->>'source' = ${sourceOf(ip)}`,
  ));
  return row.n >= LOGIN_LIMIT.attempts;
}

export async function recordLogin(db: DB, ip: string, ok: boolean): Promise<void> {
  await audit(db, null, { kind: "admin_login", outcome: ok ? "ok" : "denied", details: { source: sourceOf(ip) } });
}
