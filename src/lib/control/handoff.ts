import { and, asc, eq } from "drizzle-orm";
import type { DB } from "../db/client";
import { auditEvents, callSessions, handoffs } from "../db/schema";
import type { Department, TransferTrigger } from "./policy";
import { maskLongNumbers } from "./format";
import { audit, type Session } from "./session";

/**
 * Hands the call to a human team. The summary the agent writes is kept, and
 * the backend adds the facts it owns (verified level, actions done) so the
 * human agent can trust them and does not verify the caller again.
 */
export async function transferToHuman(
  db: DB, session: Session, department: Department, rawReason: string, agentSummary: string,
  opts: { trigger?: TransferTrigger; forwardFailed?: boolean } = {},
) {
  const reason = maskLongNumbers(rawReason);
  // What the backend knows itself comes before what the model reported.
  const trigger = session.locked ? "verification_failed" : (opts.trigger ?? (department === "fraud_disputes" ? "fraud" : undefined));
  const events = await db
    .select({ kind: auditEvents.kind, tool: auditEvents.tool, outcome: auditEvents.outcome, details: auditEvents.details })
    .from(auditEvents)
    .where(and(eq(auditEvents.sessionId, session.id)))
    .orderBy(asc(auditEvents.id));

  // Only a transfer that was already handed over can have failed to connect.
  if (opts.forwardFailed && events.some((e) => e.kind === "handoff")) return requestCallback(db, session, department, reason);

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
  await audit(db, session, { kind: "handoff", outcome: "ok", details: { department, reason, trigger, handoffId: row.id } });

  const transferTo = handoffNumberFor(department, process.env.HANDOFF_NUMBERS);
  return {
    transferred: true,
    department,
    transferTo,
    handoffId: row.id,
    summaryForAgent: summary,
    next_step: transferTo
      ? `Tell the caller you are connecting them to the ${department.replaceAll("_", " ")} team${verified ? " and that they will not need to verify again" : ""}, then forward the call to ${transferTo}. If the forward fails, try once more; if it fails again, call transfer_to_human again with forward_failed = true.`
      : "No human line is configured. Apologise and give the AU customer care number or suggest visiting a branch.",
  };
}

/** Nobody picked up: leave a callback request instead of a dead end. The number is the caller ID, never one the caller says. */
async function requestCallback(db: DB, session: Session, department: Department, reason: string) {
  const callbackRequested = !!session.callerNumber;
  await db.update(callSessions).set({ outcome: "failed" }).where(eq(callSessions.id, session.id));
  await audit(db, session, { kind: "callback", outcome: callbackRequested ? "ok" : "failed", details: { department, reason } });
  return {
    transferred: false,
    callbackRequested,
    department,
    next_step: callbackRequested
      ? `Apologise that nobody from the ${department.replaceAll("_", " ")} team could pick up. Say a callback request is noted for the number they are calling from. Do not promise a time. Mention the branch or the AU 0101 app if it is urgent.`
      : "Apologise that nobody could pick up. Their number is hidden, so no callback can be noted. Offer the branch or the AU 0101 app.",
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
