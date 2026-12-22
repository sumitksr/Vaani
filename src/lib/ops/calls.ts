/**
 * Reporting over the audit trail. Everything here is derived from what the
 * backend recorded, so the voice model can't make a call look better than it was.
 */
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { POLICY, type CardAction } from "../control/policy";
import type { DB } from "../db/client";
import { auditEvents, callSessions, handoffs, pendingActions } from "../db/schema";

export type Event = Pick<typeof auditEvents.$inferSelect, "id" | "at" | "kind" | "tool" | "outcome" | "details" | "latencyMs">;
type SessionRow = typeof callSessions.$inferSelect;

/** What the caller wanted, inferred from the tools the call needed (refused attempts count too). */
const INTENT_BY_TOOL: Record<string, string> = {
  get_account_balances: "Account balance",
  get_fixed_deposits: "Fixed deposit",
  get_loan_details: "Loan & EMI",
  get_credit_card: "Credit card",
  get_debit_card: "Debit card status",
  get_recent_transactions: "Transactions",
  get_relationship_summary: "Relationship summary",
  search_bank_info: "Product information",
  get_rates: "Rates & charges",
  transfer_to_human: "Human help",
};

export function intentsOf(events: Event[]): string[] {
  const out = new Set<string>();
  for (const e of events) {
    if (e.kind !== "tool_call" || !e.tool) continue;
    if (e.tool === "prepare_card_action") {
      const action = String((e.details.args as Record<string, unknown> | undefined)?.action ?? "");
      out.add(action === "unblock" || action.startsWith("enable_") ? "Unblock / turn on card" : "Block / turn off card");
    } else if (INTENT_BY_TOOL[e.tool]) out.add(INTENT_BY_TOOL[e.tool]);
  }
  return [...out];
}

/** Points per difficulty. Higher total = harder call. */
export const FRICTION = { failedCheck: 2, clarification: 1, unclearYes: 1, systemError: 3, transfer: 3, frustrated: 3, unresolved: 4 } as const;

const CLARIFY = new Set(["ACCOUNT_AMBIGUOUS", "CARD_AMBIGUOUS", "CARD_NOT_FOUND", "ACCOUNT_NOT_FOUND"]);
const SYSTEM = new Set(["ACTION_FAILED", "SERVICE_UNAVAILABLE"]);

export function frictionOf(outcome: string | null, events: Event[]) {
  const codes = events.filter((e) => e.kind === "tool_call").map((e) => String(e.details.code ?? ""));
  const count = (f: (c: string) => boolean) => codes.filter(f).length;
  const ended = events.filter((e) => e.kind === "session" && e.details.event === "ended").at(-1)?.details ?? {};
  const counts = {
    failedCheck: events.filter((e) => e.kind === "auth" && "failedChecks" in e.details).length,
    // The agent's own count covers speech the backend never sees; don't add the two together.
    clarification: Math.max(count((c) => CLARIFY.has(c)), Number(ended.clarifications ?? 0)),
    unclearYes: count((c) => c === "NO_CLEAR_YES"),
    systemError: count((c) => SYSTEM.has(c)) + events.filter((e) => e.kind === "error" && e.tool).length,
    transfer: events.some((e) => e.kind === "handoff") ? 1 : 0,
    frustrated: ended.mood === "frustrated" ? 1 : 0,
    unresolved: ended.unresolvedNeed || outcome === "failed" || outcome === "abandoned" ? 1 : 0,
  };
  const score = (Object.keys(FRICTION) as (keyof typeof FRICTION)[]).reduce((s, k) => s + FRICTION[k] * counts[k], 0);
  return { score, counts, unresolvedNeed: ended.unresolvedNeed ? String(ended.unresolvedNeed) : null };
}

/** Why this call went to a person, or null if it never did. The latest transfer counts. */
export function transferOf(events: Event[]) {
  const last = events.filter((e) => e.kind === "handoff").at(-1);
  if (!last) return null;
  const callback = events.find((e) => e.kind === "callback" && e.id > last.id);
  return {
    trigger: last.details.trigger ? String(last.details.trigger) : "not_recorded",
    connected: !callback, // as far as the backend knows: the voice platform reports failures only
    callbackDepartment: callback && callback.outcome === "ok" ? String(callback.details.department) : null,
  };
}

export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))];
}

/** With no activity for this long, a call that never reported its end is not live any more. */
const LIVE_MS = 5 * 60_000;

function summarise(s: SessionRow, events: Event[], now: number) {
  const last = events.at(-1)?.at ?? s.startedAt;
  const live = s.status === "active" && now - last.getTime() < LIVE_MS;
  return {
    id: s.id,
    startedAt: s.startedAt,
    seconds: Math.max(0, Math.round(((s.endedAt ?? last).getTime() - s.startedAt.getTime()) / 1000)),
    caller: s.callerNumber ? `••••${s.callerNumber.slice(-4)}` : "hidden",
    channel: s.channel,
    language: s.language,
    authLevel: s.authLevel,
    locked: s.locked,
    state: live ? "live" : (s.outcome ?? "no end recorded"),
    intents: intentsOf(events),
    transfer: transferOf(events),
    ...frictionOf(s.outcome, events),
  };
}
export type CallSummary = ReturnType<typeof summarise>;

const EVENT_COLUMNS = {
  id: auditEvents.id, at: auditEvents.at, kind: auditEvents.kind, tool: auditEvents.tool,
  outcome: auditEvents.outcome, details: auditEvents.details, latencyMs: auditEvents.latencyMs,
};

/** The most recent calls plus the figures at the top of the dashboard. */
export async function loadReport(db: DB, limit = 200, now = Date.now()) {
  const sessions = await db.select().from(callSessions).orderBy(desc(callSessions.startedAt)).limit(limit);
  const rows = sessions.length
    ? await db.select({ ...EVENT_COLUMNS, sessionId: auditEvents.sessionId }).from(auditEvents)
        .where(inArray(auditEvents.sessionId, sessions.map((s) => s.id))).orderBy(asc(auditEvents.id))
    : [];
  const bySession = new Map<string | null, typeof rows>();
  for (const r of rows) bySession.set(r.sessionId, [...(bySession.get(r.sessionId) ?? []), r]);
  const calls = sessions.map((s) => summarise(s, bySession.get(s.id) ?? [], now));

  const journeys = new Map<string, { calls: number; friction: number; transfers: number; unresolved: number }>();
  for (const c of calls) {
    for (const intent of c.intents) {
      const j = journeys.get(intent) ?? { calls: 0, friction: 0, transfers: 0, unresolved: 0 };
      j.calls++;
      j.friction += c.score;
      j.transfers += c.counts.transfer;
      j.unresolved += c.counts.unresolved;
      journeys.set(intent, j);
    }
  }
  const triggers = new Map<string, number>();
  for (const c of calls) if (c.transfer) triggers.set(c.transfer.trigger, (triggers.get(c.transfer.trigger) ?? 0) + 1);
  const waits = rows.filter((r) => r.kind === "tool_call" && r.latencyMs !== null).map((r) => r.latencyMs!);
  return {
    calls,
    totals: {
      calls: calls.length,
      live: calls.filter((c) => c.state === "live").length,
      resolved: calls.filter((c) => c.state === "resolved").length,
      transferred: calls.filter((c) => c.transfer?.connected).length,
      refused: rows.filter((r) => r.kind === "tool_call" && r.outcome === "denied").length,
      p50: percentile(waits, 50),
      p95: percentile(waits, 95),
    },
    journeys: [...journeys].map(([intent, j]) => ({ intent, ...j, average: j.friction / j.calls })).sort((a, b) => b.average - a.average),
    transferReasons: [...triggers].map(([trigger, n]) => ({ trigger, calls: n })).sort((a, b) => b.calls - a.calls),
    unresolved: calls.filter((c) => c.counts.unresolved).map((c) => ({ id: c.id, need: c.transfer?.callbackDepartment ? `Call back: ${c.transfer.callbackDepartment.replaceAll("_", " ")}` : (c.unresolvedNeed ?? `Call ${c.state}`), intents: c.intents })),
  };
}

/** One call with its full timeline, handoffs and app approval requests. */
export async function loadCall(db: DB, id: string, now = Date.now()) {
  const [session] = await db.select().from(callSessions).where(eq(callSessions.id, id)).limit(1);
  if (!session) return null;
  const [events, transfers, approvals] = await Promise.all([
    db.select(EVENT_COLUMNS).from(auditEvents).where(eq(auditEvents.sessionId, id)).orderBy(asc(auditEvents.id)),
    db.select().from(handoffs).where(eq(handoffs.sessionId, id)).orderBy(asc(handoffs.id)),
    db.select({ id: pendingActions.id, summary: pendingActions.summary, expiresAt: pendingActions.expiresAt }).from(pendingActions)
      .where(and(eq(pendingActions.sessionId, id), eq(pendingActions.status, "awaiting_app"))),
  ]);
  return {
    interactionId: session.interactionId,
    call: summarise(session, events, now),
    events,
    transfers,
    approvals: approvals.filter((a) => a.expiresAt.getTime() > now),
  };
}

/** Requests sent to the simulated app, newest first. */
export async function loadApprovals(db: DB, limit = 50, now = Date.now()) {
  const offCall = (Object.keys(POLICY.actions) as CardAction[]).filter((a) => !POLICY.actions[a].onCall);
  const rows = await db
    .select({
      id: pendingActions.id, sessionId: pendingActions.sessionId, summary: pendingActions.summary,
      status: pendingActions.status, createdAt: pendingActions.createdAt, expiresAt: pendingActions.expiresAt,
    })
    .from(pendingActions)
    .where(inArray(pendingActions.action, offCall))
    .orderBy(desc(pendingActions.createdAt))
    .limit(limit);
  return rows.map((r) => ({ ...r, status: r.status === "awaiting_app" && r.expiresAt.getTime() <= now ? "expired" : r.status }));
}
