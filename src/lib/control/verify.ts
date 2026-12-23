import { and, eq, sql } from "drizzle-orm";
import type { DB } from "../db/client";
import { callSessions, creditCards, customers, debitCards, savingsAccounts } from "../db/schema";
import { looksMisheard } from "./digits";
import { POLICY, type KnowledgeFactor } from "./policy";
import { audit, ToolError, type Session } from "./session";

/**
 * Simulated authentication. Level 1 = the call comes from a registered mobile
 * and the caller answers one knowledge check. Level 2 = a second, different check.
 * The caller never states who they are: identity comes only from the caller ID.
 */
export async function verifyCustomer(db: DB, session: Session, factor: KnowledgeFactor, rawValue: string) {
  if (session.status !== "active") throw new ToolError("SESSION_ENDED", "This call session has already ended.");
  if (session.locked) {
    throw new ToolError("SESSION_LOCKED", "Too many failed identity checks on this call.", "Offer to transfer the caller to a human agent.");
  }
  if (!session.callerNumber) {
    throw new ToolError("NO_CALLER_ID", "The caller's number is hidden, so they can't be verified on this call.", "Ask them to call from their registered mobile number, or offer a transfer to a human agent.");
  }

  const [customer] = await db.select().from(customers).where(eq(customers.mobile, session.callerNumber)).limit(1);
  if (!customer) {
    await audit(db, session, { kind: "auth", outcome: "denied", details: { reason: "caller_not_registered" } });
    throw new ToolError("CALLER_NOT_REGISTERED", "This number is not registered with the bank.", "Ask them to call from their registered mobile number. You can still answer general product questions.");
  }

  const passed = new Set(session.factorsPassed);
  if (passed.has(factor)) {
    throw new ToolError("FACTOR_ALREADY_USED", "That check has already been passed on this call.", "If more verification is needed, ask for a different check.");
  }

  const value = rawValue.replace(/\D/g, "");
  const known = await numbersOf(db, customer.cifId);
  const ok = value.length === 4 && known[factor].includes(value);

  if (!ok) {
    // Increment in SQL so two quick wrong answers can't both read the old count.
    const [row] = await db
      .update(callSessions)
      .set({ failedChecks: sql`${callSessions.failedChecks} + 1` })
      .where(eq(callSessions.id, session.id))
      .returning({ failedChecks: callSessions.failedChecks });
    const failed = row.failedChecks;
    const locked = failed >= POLICY.maxFailedChecks;
    if (locked) await db.update(callSessions).set({ locked: true }).where(eq(callSessions.id, session.id));
    await audit(db, session, { kind: "auth", outcome: "denied", details: { factor, failedChecks: failed, locked, likelyCause: causeOf(known, factor, value) } });
    if (locked) {
      throw new ToolError("SESSION_LOCKED", "Identity check failed too many times.", "Do not ask again. Offer to transfer the caller to a human agent.");
    }
    throw new ToolError("CHECK_FAILED", "That didn't match our records.", "Say back the 4 digits you heard and ask if they are right. If not, ask for them one digit at a time. If they were right, ask for the last 4 digits of another card or account of theirs.", { attemptsLeft: POLICY.maxFailedChecks - failed });
  }

  passed.add(factor);
  const authLevel = Math.min(2, passed.size);
  const [updated] = await db
    .update(callSessions)
    .set({ cifId: customer.cifId, authLevel, factorsPassed: [...passed] })
    .where(and(eq(callSessions.id, session.id), eq(callSessions.locked, false)))
    .returning();
  await audit(db, session, { kind: "auth", outcome: "ok", details: { factor, authLevel } });
  return { session: updated, customer };
}

type Known = Record<KnowledgeFactor, string[]>;

/** The last 4 digits of everything the customer holds, by kind. */
async function numbersOf(db: DB, cifId: string): Promise<Known> {
  const [debit, credit, accounts] = await Promise.all([
    db.select({ v: debitCards.cardLast4 }).from(debitCards).where(eq(debitCards.cifId, cifId)),
    db.select({ v: creditCards.cardLast4 }).from(creditCards).where(eq(creditCards.cifId, cifId)),
    db.select({ v: savingsAccounts.accountNumber }).from(savingsAccounts).where(eq(savingsAccounts.cifId, cifId)),
  ]);
  return {
    debit_card_last4: debit.map((r) => r.v),
    credit_card_last4: credit.map((r) => r.v),
    account_last4: accounts.map((r) => r.v.slice(-4)),
  };
}

/** Why a check probably failed. For the audit log only: the caller and the voice model are never told. */
function causeOf(known: Known, factor: KnowledgeFactor, value: string): "another_number" | "misheard" | "no_match" {
  if (Object.values(known).flat().includes(value)) return "another_number";
  return known[factor].some((real) => looksMisheard(value, real)) ? "misheard" : "no_match";
}
