import { and, eq, gt } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "../db/client";
import { callSessions, creditCards, debitCards, pendingActions, type CardStatus } from "../db/schema";
import { classifyReply, lastCallerUtterance } from "./affirm";
import { POLICY, type CardAction } from "./policy";
import { audit, requireAuth, ToolError, type CallContext, type Session } from "./session";

type CardKind = "debit" | "credit";

interface CardRow {
  id: number;
  cardLast4: string;
  cardType: string;
  status: CardStatus;
  ecomEnabled?: boolean;
  posEnabled?: boolean;
  atmEnabled?: boolean;
}

const CHANNEL: Record<string, "ecomEnabled" | "posEnabled" | "atmEnabled"> = {
  disable_ecom: "ecomEnabled",
  disable_pos: "posEnabled",
  disable_atm: "atmEnabled",
  enable_ecom: "ecomEnabled",
  enable_pos: "posEnabled",
  enable_atm: "atmEnabled",
};
const isEnable = (a: CardAction) => a.startsWith("enable_");
const CHANNEL_LABEL = { ecomEnabled: "online (e-commerce) payments", posEnabled: "shop (POS) payments", atmEnabled: "ATM withdrawals" };

async function cardsOf(db: DB, cifId: string, kind: CardKind): Promise<CardRow[]> {
  return kind === "debit"
    ? db.select().from(debitCards).where(eq(debitCards.cifId, cifId))
    : db.select().from(creditCards).where(eq(creditCards.cifId, cifId));
}

/** Picks the card the caller means, or asks the agent to clarify. Never guesses between cards. */
async function resolveCard(db: DB, cifId: string, kind: CardKind, cardLast4?: string): Promise<CardRow> {
  const cards = await cardsOf(db, cifId, kind);
  if (cards.length === 0) throw new ToolError("NO_SUCH_CARD", `The customer has no ${kind} card.`, "Tell the caller and ask which card they mean.");
  if (cardLast4) {
    const match = cards.find((c) => c.cardLast4 === cardLast4.replace(/\D/g, "").slice(-4));
    if (!match) {
      throw new ToolError("CARD_NOT_FOUND", `No ${kind} card ends in those digits.`, "Ask the caller to check the last 4 digits.", {
        cards: cards.map((c) => ({ ending: c.cardLast4, type: c.cardType })),
      });
    }
    return match;
  }
  if (cards.length > 1) {
    throw new ToolError("CARD_AMBIGUOUS", `The customer has more than one ${kind} card.`, "Ask which card they mean, by its last 4 digits.", {
      cards: cards.map((c) => ({ ending: c.cardLast4, type: c.cardType })),
    });
  }
  return cards[0];
}

function describe(action: CardAction, kind: CardKind, card: CardRow): string {
  const name = `${kind} card ending ${card.cardLast4} (${card.cardType})`;
  switch (action) {
    case "temp_block":
      return `Temporarily block the ${name}. It can be unblocked later only from the AU mobile app or at a branch.`;
    case "perm_block":
      return `Permanently block the ${name}. This cannot be undone. A replacement card will be issued (simulated).`;
    case "unblock":
      return `Unblock the ${name}.`;
    default: {
      const channel = CHANNEL[action];
      if (isEnable(action)) return `Turn on ${CHANNEL_LABEL[channel]} on the ${name}.`;
      return `Turn off ${CHANNEL_LABEL[channel]} on the ${name}. Turning it back on needs the AU mobile app or a branch visit.`;
    }
  }
}

/** Step 1: checks policy and identity, then returns a one-time action id and the text to read back. */
export async function prepareCardAction(db: DB, session: Session, action: CardAction, kind: CardKind, cardLast4?: string) {
  const rule = POLICY.actions[action];
  if (!rule.onCall) {
    await audit(db, session, { kind: "denied", outcome: "denied", details: { action, reason: "off_call_only" } });
    const app = await requestAppApproval(db, session, action, kind, cardLast4);
    throw new ToolError("NOT_ALLOWED_ON_CALL", POLICY.offCallAlternative, app.nextStep, { appRequest: app.state });
  }
  if (rule.debitOnly && kind !== "debit") {
    throw new ToolError("NOT_SUPPORTED", "Channel controls (online, POS, ATM) are available for debit cards only.", "Tell the caller, or offer a temporary block instead.");
  }

  const cifId = requireAuth(session, rule.authLevel);
  const card = await resolveCard(db, cifId, kind, cardLast4);

  if (card.status === "perm_blocked") throw new ToolError("ALREADY_DONE", "This card is already permanently blocked.", "Tell the caller; offer help with a replacement card.");
  if (action === "temp_block" && card.status === "temp_blocked") throw new ToolError("ALREADY_DONE", "This card is already temporarily blocked.", "Tell the caller. Offer a permanent block if the card is lost for good.");
  if (CHANNEL[action] && card[CHANNEL[action]] === false) throw new ToolError("ALREADY_DONE", `${CHANNEL_LABEL[CHANNEL[action]]} are already turned off on this card.`, "Tell the caller.");

  const summary = describe(action, kind, card);
  const [pending] = await db
    .insert(pendingActions)
    .values({
      sessionId: session.id,
      action,
      cardKind: kind,
      cardId: card.id,
      summary,
      expiresAt: new Date(Date.now() + POLICY.pendingActionTtlSeconds * 1000),
    })
    .returning();
  await audit(db, session, { kind: "action_prepared", outcome: "ok", details: { actionId: pending.id, action, card: `${kind}:${card.cardLast4}` } });

  return {
    actionId: pending.id,
    readBack: summary,
    confirmation: rule.confirmation,
    expiresInSeconds: POLICY.pendingActionTtlSeconds,
    instructions:
      rule.confirmation === "read_back"
        ? "Read the summary back word for word in the caller's language, warn that it cannot be undone, and ask for a clear yes. Only then call confirm_card_action."
        : "Read the summary in the caller's language and ask for a clear yes. Only then call confirm_card_action.",
  };
}

/**
 * Risk-raising changes never run on a call. For a verified caller we send an
 * approval request to the simulated mobile app instead. Its id opens the
 * approval page, so it is never returned to the voice model.
 */
async function requestAppApproval(db: DB, session: Session, action: CardAction, kind: CardKind, cardLast4?: string): Promise<{ state: string; nextStep: string }> {
  if (session.locked || session.status !== "active" || session.authLevel < POLICY.dataAuthLevel || !session.cifId) {
    return { state: "not_sent", nextStep: session.locked || session.status !== "active"
      ? "Say it can be done in the AU mobile app or at a branch, and offer a transfer to the cards team."
      : "You can send an approval request to their AU app, but the caller must be verified first. Ask for the last 4 digits of their debit card, call verify_customer, then call this tool again. Do not just tell them to use the app." };
  }
  if (CHANNEL[action] && kind !== "debit") {
    return { state: "not_sent", nextStep: "Say these controls are available for debit cards only." };
  }
  const card = await resolveCard(db, session.cifId, kind, cardLast4);
  if (card.status === "perm_blocked") {
    return { state: "not_possible", nextStep: "Say this card is permanently blocked and can't be restored. Offer a transfer to the cards team about a new card." };
  }
  const alreadyOn = action === "unblock" ? card.status === "active" : card[CHANNEL[action]] === true;
  if (alreadyOn) return { state: "not_needed", nextStep: "Say it is already active, so nothing needs to change." };

  const sent = { state: "sent", nextStep: "Say an approval request is now in their AU mobile app (simulated) and lasts 15 minutes. Nothing has changed yet. Do not say it is done." };
  const same = and(
    eq(pendingActions.sessionId, session.id), eq(pendingActions.action, action), eq(pendingActions.cardKind, kind),
    eq(pendingActions.cardId, card.id), eq(pendingActions.status, "awaiting_app"), gt(pendingActions.expiresAt, new Date()),
  );
  if ((await db.select({ id: pendingActions.id }).from(pendingActions).where(same).limit(1)).length) return sent;

  await db.insert(pendingActions).values({
    sessionId: session.id, action, cardKind: kind, cardId: card.id, status: "awaiting_app",
    summary: describe(action, kind, card),
    expiresAt: new Date(Date.now() + POLICY.appApprovalTtlSeconds * 1000),
  });
  await audit(db, session, { kind: "app_approval", outcome: "ok", details: { event: "requested", action, card: `${kind}:${card.cardLast4}` } });
  return sent;
}

/** An approval request, for the simulated app page. Null for anything that isn't one. */
export async function getAppApproval(db: DB, id: string) {
  if (!z.uuid().safeParse(id).success) return null;
  const [row] = await db.select().from(pendingActions).where(eq(pendingActions.id, id)).limit(1);
  if (!row || POLICY.actions[row.action as CardAction]?.onCall !== false) return null;
  const expired = row.status === "awaiting_app" && row.expiresAt.getTime() <= Date.now();
  return { summary: row.summary, status: expired ? "expired" : row.status, expiresAt: row.expiresAt };
}

/** The customer's decision in the simulated app. Works once, and only before the request expires. */
export async function decideAppApproval(db: DB, id: string, approve: boolean): Promise<"executed" | "declined" | "failed" | "unavailable"> {
  const current = await getAppApproval(db, id);
  if (current?.status !== "awaiting_app") return "unavailable";
  const [claimed] = await db
    .update(pendingActions)
    .set(approve ? { status: "executed", executedAt: new Date() } : { status: "declined" })
    .where(and(eq(pendingActions.id, id), eq(pendingActions.status, "awaiting_app"), gt(pendingActions.expiresAt, new Date())))
    .returning();
  if (!claimed) return "unavailable";
  const [session] = await db.select().from(callSessions).where(eq(callSessions.id, claimed.sessionId)).limit(1);
  const base = { action: claimed.action };
  if (!approve) {
    await audit(db, session, { kind: "app_approval", outcome: "denied", details: { ...base, event: "declined" } });
    return "declined";
  }
  try {
    const outcome = await applyAction(db, claimed.action as CardAction, claimed.cardKind as CardKind, claimed.cardId);
    await db.update(pendingActions).set({ result: outcome }).where(eq(pendingActions.id, id));
    await audit(db, session, { kind: "app_approval", outcome: "ok", details: { ...base, event: "approved", ...outcome } });
    return "executed";
  } catch (e) {
    await db.update(pendingActions).set({ status: "failed", result: { error: String(e) } }).where(eq(pendingActions.id, id));
    await audit(db, session, { kind: "app_approval", outcome: "failed", details: { ...base, event: "failed", error: String(e) } });
    return "failed";
  }
}

/** Step 2: runs the prepared action once, if the caller said yes. Reports the result read back from the system. */
export async function confirmCardAction(db: DB, session: Session, ctx: CallContext, actionId: string) {
  const [pending] = await db.select().from(pendingActions).where(eq(pendingActions.id, actionId)).limit(1);
  if (!pending || pending.sessionId !== session.id) {
    await audit(db, session, { kind: "denied", outcome: "denied", details: { actionId, reason: "unknown_action" } });
    throw new ToolError("UNKNOWN_ACTION", "There is no such pending action on this call.", "Prepare the action again with prepare_card_action.");
  }
  if (pending.status !== "pending") throw new ToolError("ACTION_NOT_PENDING", `This action was already ${pending.status}.`, "Tell the caller the current state; do not repeat it.");
  if (pending.expiresAt.getTime() < Date.now()) throw new ToolError("ACTION_EXPIRED", "The confirmation window has expired.", "Prepare the action again and re-confirm with the caller.");
  if (Date.now() - pending.createdAt.getTime() < POLICY.minSecondsBeforeConfirm * 1000) {
    throw new ToolError("CONFIRMED_TOO_FAST", "Confirmation arrived before the caller could have heard the summary.", "Read the summary to the caller and wait for their answer.");
  }

  const rule = POLICY.actions[pending.action as CardAction];
  if (!rule.onCall) throw new ToolError("NOT_ALLOWED_ON_CALL", POLICY.offCallAlternative);
  requireAuth(session, rule.authLevel); // re-check: the session may have been locked since

  // Independent evidence of the yes, when the platform sends the transcript.
  const lastLine = lastCallerUtterance(ctx.transcript);
  const evidence = lastLine === null ? "unavailable" : classifyReply(lastLine);
  if (evidence === "no" || evidence === "unclear") {
    await audit(db, session, { kind: "denied", outcome: "denied", details: { actionId, reason: "no_spoken_yes", evidence, lastLine } });
    throw new ToolError("NO_CLEAR_YES", "The caller's last reply was not a clear yes.", "Ask again for a clear yes or no. If they said no, cancel the action.");
  }

  // Claim the action atomically: only one confirm can ever win.
  const [claimed] = await db
    .update(pendingActions)
    .set({ status: "executed", executedAt: new Date() })
    .where(and(eq(pendingActions.id, actionId), eq(pendingActions.status, "pending"), gt(pendingActions.expiresAt, new Date())))
    .returning();
  if (!claimed) throw new ToolError("ACTION_NOT_PENDING", "This action is no longer pending.", "Tell the caller the current state; do not repeat it.");

  try {
    const outcome = await applyAction(db, claimed.action as CardAction, claimed.cardKind as CardKind, claimed.cardId);
    await db.update(pendingActions).set({ result: outcome }).where(eq(pendingActions.id, actionId));
    await audit(db, session, { kind: "action_executed", outcome: "ok", details: { actionId, action: claimed.action, evidence, ...outcome } });
    return { done: true, ...outcome, reference: `SIM-${actionId.slice(0, 8).toUpperCase()}` };
  } catch (e) {
    await db.update(pendingActions).set({ status: "failed", result: { error: String(e) } }).where(eq(pendingActions.id, actionId));
    await audit(db, session, { kind: "error", outcome: "failed", details: { actionId, error: String(e) } });
    throw new ToolError("ACTION_FAILED", "The bank system could not complete this action.", "Tell the caller it did NOT go through and offer a transfer to the cards team.");
  }
}

/** Writes the change, then reads the card back so the reply reflects the real stored state. */
async function applyAction(db: DB, action: CardAction, kind: CardKind, cardId: number) {
  const table = kind === "debit" ? debitCards : creditCards;
  if (action === "temp_block" || action === "perm_block") {
    const status: CardStatus = action === "temp_block" ? "temp_blocked" : "perm_blocked";
    await db.update(table).set({ status }).where(eq(table.id, cardId));
  } else if (action === "unblock") {
    // Only a temporary block can be lifted, even if the card changed after the request was made.
    await db.update(table).set({ status: "active" }).where(and(eq(table.id, cardId), eq(table.status, "temp_blocked")));
  } else {
    const channel = CHANNEL[action];
    await db.update(debitCards).set({ [channel]: isEnable(action) }).where(eq(debitCards.id, cardId));
  }
  const [card] = (await db.select().from(table).where(eq(table.id, cardId))) as CardRow[];
  const wantedStatus: Partial<Record<CardAction, CardStatus>> = { temp_block: "temp_blocked", perm_block: "perm_blocked", unblock: "active" };
  const expected = wantedStatus[action] ? card.status === wantedStatus[action] : card[CHANNEL[action]] === isEnable(action);
  if (!expected) throw new Error("state not updated");
  return {
    card: `${kind} card ending ${card.cardLast4}`,
    status: card.status,
    ...(kind === "debit" ? { ecomEnabled: card.ecomEnabled, posEnabled: card.posEnabled, atmEnabled: card.atmEnabled } : {}),
  };
}

export async function cancelCardAction(db: DB, session: Session, actionId: string) {
  const [row] = await db
    .update(pendingActions)
    .set({ status: "cancelled" })
    .where(and(eq(pendingActions.id, actionId), eq(pendingActions.sessionId, session.id), eq(pendingActions.status, "pending")))
    .returning();
  if (!row) throw new ToolError("ACTION_NOT_PENDING", "No pending action to cancel.");
  await audit(db, session, { kind: "action_cancelled", outcome: "ok", details: { actionId } });
  return { cancelled: true };
}
