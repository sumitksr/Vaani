import { and, asc, eq } from "drizzle-orm";
import type { DB } from "../db/client";
import { auditEvents, callSessions, handoffs } from "../db/schema";
import type { Department } from "./policy";
import { maskLongNumbers } from "./format";
import { audit, type Session } from "./session";

/**
 * Hands the call to a human team. The summary the agent writes is kept, and
 * the backend adds the facts it owns (verified level, actions done) so the
 * human agent can trust them and does not verify the caller again.
 */
export async function transferToHuman(db: DB, session: Session, department: Department, rawReason: string, agentSummary: string) {
  const reason = maskLongNumbers(rawReason);
  const events = await db
    .select({ kind: auditEvents.kind, tool: auditEvents.tool, outcome: auditEvents.outcome, details: auditEvents.details })
    .from(auditEvents)
    .where(and(eq(auditEvents.sessionId, session.id)))
    .orderBy(asc(auditEvents.id));

  const actionsDone = events.filter((e) => e.kind === "action_executed").map((e) => `${e.details.action} on ${e.details.card}`);
  const toolsUsed = [...new Set(events.filter((e) => e.kind === "tool_call" && e.tool && e.tool !== "transfer_to_human").map((e) => e.tool as string))];
  const verified = session.authLevel >= 1;

  const summary = [
    maskLongNumbers(agentSummary.trim()),
    `Verified: ${verified ? `yes (level ${session.authLevel}, ${session.factorsPassed.join(" + ")}), do not re-verify` : "no"}.`,
    session.language ? `Language: ${session.language}.` : null,
    actionsDone.length ? `Already done on this call: ${actionsDone.join("; ")}.` : null,
    toolsUsed.length ? `Looked up: ${toolsUsed.join(", ")}.` : null,
  ].filter(Boolean).join(" ");

  const [row] = await db.insert(handoffs).values({ sessionId: session.id, department, reason, summary, verified }).returning();
  await db.update(callSessions).set({ outcome: "transferred" }).where(eq(callSessions.id, session.id));
  await audit(db, session, { kind: "handoff", outcome: "ok", details: { department, reason, handoffId: row.id } });

  const transferTo = handoffNumberFor(department, process.env.HANDOFF_NUMBERS);
  return {
    transferred: true,
    department,
    transferTo,
    handoffId: row.id,
    summaryForAgent: summary,
    next_step: transferTo
      ? `Tell the caller you are connecting them to the ${department.replace("_", " ")} team${verified ? " and that they will not need to verify again" : ""}, then forward the call to ${transferTo}. If the forward fails, try once more; if it fails again, apologise once and offer the branch or the AU 0101 app.`
      : "No human line is configured. Apologise and give the AU customer care number or suggest visiting a branch.",
  };
}

/**
 * HANDOFF_NUMBERS holds where calls are forwarded:
 *   "+919876543210"                              → every department
 *   "general=+91...,fraud_disputes=+91..."       → per department, general as fallback
 */
export function handoffNumberFor(department: string, raw: string | undefined): string | null {
  if (!raw?.trim()) return null;
  const numbers: Record<string, string> = {};
  for (const part of raw.split(",")) {
    const [k, v] = part.includes("=") ? part.split("=").map((x) => x.trim()) : ["general", part.trim()];
    if (k && v) numbers[k] = toE164(v);
  }
  return numbers[department] ?? numbers.general ?? null;
}

/** 10-digit Indian mobile → +91XXXXXXXXXX; anything else is kept as given. */
function toE164(n: string): string {
  const digits = n.replace(/[^\d+]/g, "");
  if (/^\d{10}$/.test(digits)) return `+91${digits}`;
  if (/^91\d{10}$/.test(digits)) return `+${digits}`;
  return digits;
}
