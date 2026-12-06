import { eq } from "drizzle-orm";
import type { DB } from "../db/client";
import { auditEvents, callSessions } from "../db/schema";
import { normalizeMobile } from "./format";

/** Call context that the voice platform fills in itself (not the model). */
export interface CallContext {
  interactionId: string;
  callerNumber?: string | null;
  channel?: "phone" | "web";
  language?: string | null;
  transcript?: string | null;
}

export type Session = typeof callSessions.$inferSelect;

/**
 * A refusal or failure that the agent should explain to the caller.
 * `nextStep` tells the agent what to do instead.
 */
export class ToolError extends Error {
  constructor(
    public code: string,
    message: string,
    public nextStep?: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

/** Finds the session for this call, or opens one. The caller number is fixed at the first request. */
export async function ensureSession(db: DB, ctx: CallContext): Promise<Session> {
  const existing = await db.select().from(callSessions).where(eq(callSessions.interactionId, ctx.interactionId)).limit(1);
  if (existing[0]) {
    if (ctx.language && ctx.language !== existing[0].language) {
      const [updated] = await db.update(callSessions).set({ language: ctx.language }).where(eq(callSessions.id, existing[0].id)).returning();
      return updated;
    }
    return existing[0];
  }
  const [created] = await db
    .insert(callSessions)
    .values({
      interactionId: ctx.interactionId,
      callerNumber: normalizeMobile(ctx.callerNumber),
      channel: ctx.channel ?? "phone",
      language: ctx.language ?? null,
    })
    .onConflictDoNothing()
    .returning();
  if (created) {
    await audit(db, created, { kind: "session", outcome: "ok", details: { event: "started", channel: created.channel, callerIdPresent: !!created.callerNumber } });
    return created;
  }
  // Lost a race with a parallel request for the same call.
  const [row] = await db.select().from(callSessions).where(eq(callSessions.interactionId, ctx.interactionId)).limit(1);
  return row;
}

/** Throws unless the session is verified to at least `level`. Returns the verified CIF. */
export function requireAuth(session: Session, level: number): string {
  if (session.status !== "active") throw new ToolError("SESSION_ENDED", "This call session has already ended.");
  if (session.locked) {
    throw new ToolError("SESSION_LOCKED", "Too many failed identity checks on this call.", "Do not ask more identity questions. Offer to transfer the caller to a human agent.");
  }
  if (session.authLevel < level || !session.cifId) {
    throw new ToolError(
      level >= 2 ? "EXTRA_CHECK_REQUIRED" : "NOT_VERIFIED",
      level >= 2 ? "This request needs one more identity check." : "The caller is not verified yet.",
      level >= 2
        ? "Ask for a different check than before (for example the last 4 digits of a savings account), then call verify_customer."
        : "Ask for the last 4 digits of their debit card (or account), then call verify_customer.",
    );
  }
  return session.cifId;
}

export async function audit(
  db: DB,
  session: Pick<Session, "id" | "interactionId"> | null,
  e: { kind: string; outcome: string; tool?: string; details?: Record<string, unknown>; latencyMs?: number; interactionId?: string },
) {
  await db.insert(auditEvents).values({
    sessionId: session?.id ?? null,
    interactionId: session?.interactionId ?? e.interactionId ?? null,
    kind: e.kind,
    tool: e.tool ?? null,
    outcome: e.outcome,
    details: e.details ?? {},
    latencyMs: e.latencyMs ?? null,
  });
}
