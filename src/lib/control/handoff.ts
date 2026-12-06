import { and, asc, eq } from "drizzle-orm";
import type { DB } from "../db/client";
import { auditEvents, callSessions, handoffs } from "../db/schema";
import type { Department } from "./policy";
import { audit, type Session } from "./session";

/**
 * Hands the call to a human team. The summary the agent writes is kept, and
 * the backend adds the facts it owns (verified level, actions done) so the
 * human agent can trust them and does not verify the caller again.
 */
export async function transferToHuman(db: DB, session: Session, department: Department, reason: string, agentSummary: string) {
  const events = await db
    .select({ kind: auditEvents.kind, tool: auditEvents.tool, outcome: auditEvents.outcome, details: auditEvents.details })
    .from(auditEvents)
    .where(and(eq(auditEvents.sessionId, session.id)))
    .orderBy(asc(auditEvents.id));

  const actionsDone = events.filter((e) => e.kind === "action_executed").map((e) => `${e.details.action} on ${e.details.card}`);
  const toolsUsed = [...new Set(events.filter((e) => e.kind === "tool_call" && e.tool).map((e) => e.tool as string))];
  const verified = session.authLevel >= 1;

  const summary = [
    agentSummary.trim(),
    `Verified: ${verified ? `yes (level ${session.authLevel}, ${session.factorsPassed.join(" + ")}), do not re-verify` : "no"}.`,
    session.language ? `Language: ${session.language}.` : null,
    actionsDone.length ? `Already done on this call: ${actionsDone.join("; ")}.` : null,
    toolsUsed.length ? `Looked up: ${toolsUsed.join(", ")}.` : null,
  ].filter(Boolean).join(" ");

  const [row] = await db.insert(handoffs).values({ sessionId: session.id, department, reason, summary, verified }).returning();
  await db.update(callSessions).set({ outcome: "transferred" }).where(eq(callSessions.id, session.id));
  await audit(db, session, { kind: "handoff", outcome: "ok", details: { department, reason, handoffId: row.id } });

  const numbers = parseNumbers(process.env.HANDOFF_NUMBERS);
  return {
    transferred: true,
    department,
    transferTo: numbers[department] ?? numbers.general ?? null,
    handoffId: row.id,
    summaryForAgent: summary,
  };
}

/** HANDOFF_NUMBERS="cards=+9180...,general=+9180..." */
function parseNumbers(raw: string | undefined): Record<string, string> {
  if (!raw) return {};
  return Object.fromEntries(raw.split(",").map((p) => p.split("=").map((s) => s.trim())).filter((p) => p.length === 2));
}
