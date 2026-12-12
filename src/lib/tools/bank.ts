import { and, desc, eq, inArray } from "drizzle-orm";
import type { DB } from "../db/client";
import { creditCards, customers, debitCards, fixedDeposits, loans, savingsAccounts, transactions } from "../db/schema";
import { daysUntil, formatInr, last4 } from "../control/format";
import { POLICY } from "../control/policy";
import { ToolError } from "../control/session";

// Read-only queries over the simulated core-banking data. Each returns only
// the fields the question needs, with numbers masked to their last 4 digits.

const money = (n: number) => ({ amount: n, spoken: formatInr(n) });
const when = (iso: string) => ({ date: iso, daysFromToday: daysUntil(iso) });

export async function firstName(db: DB, cifId: string) {
  const [c] = await db.select({ name: customers.name }).from(customers).where(eq(customers.cifId, cifId));
  return c?.name.split(" ")[0] ?? null;
}

export async function accountBalances(db: DB, cifId: string) {
  const rows = await db.select().from(savingsAccounts).where(eq(savingsAccounts.cifId, cifId)).orderBy(savingsAccounts.slot);
  return {
    accounts: rows.map((a) => ({ type: a.accountType, ending: last4(a.accountNumber), balance: money(a.balance) })),
  };
}

/**
 * Estimated FD value at maturity. The bank data has no start date or payout
 * type, so this assumes today's balance stays invested with quarterly compounding.
 */
export function estimateMaturityValue(balance: number, ratePercent: number, daysLeft: number): number {
  if (daysLeft <= 0) return balance;
  return Math.round(balance * (1 + ratePercent / 400) ** ((daysLeft / 365) * 4) * 100) / 100;
}

/** How soon something must be due to count as a likely reason for the call. */
const SOON = { emiDays: 5, cardBillDays: 5, fdDays: 30 };

/**
 * Why a verified caller may be calling, so the agent can offer it first.
 * Topics and day counts only: amounts are fetched if the caller says yes.
 */
export async function likelyReasons(db: DB, cifId: string, now = new Date()) {
  const [loan, credit, fd, debit] = await Promise.all([
    db.select({ due: loans.emiDueDate }).from(loans).where(eq(loans.cifId, cifId)),
    db.select({ due: creditCards.dueDate, outstanding: creditCards.outstanding, status: creditCards.status }).from(creditCards).where(eq(creditCards.cifId, cifId)),
    db.select({ due: fixedDeposits.maturityDate }).from(fixedDeposits).where(eq(fixedDeposits.cifId, cifId)),
    db.select({ status: debitCards.status }).from(debitCards).where(eq(debitCards.cifId, cifId)),
  ]);
  const within = (iso: string, days: number) => {
    const d = daysUntil(iso, now);
    return d >= 0 && d <= days ? d : null;
  };
  const out: { topic: string; inDays?: number }[] = [];
  const add = (topic: string, d: number | null) => { if (d !== null) out.push({ topic, inDays: d }); };
  if ([...debit, ...credit].some((c) => c.status === "temp_blocked")) out.push({ topic: "card_temporarily_blocked" });
  for (const l of loan) add("emi_due", within(l.due, SOON.emiDays));
  for (const c of credit) if (c.outstanding > 0) add("credit_card_payment_due", within(c.due, SOON.cardBillDays));
  for (const f of fd) add("fd_maturing", within(f.due, SOON.fdDays));
  return out.slice(0, 2);
}

export async function fixedDepositDetails(db: DB, cifId: string) {
  const rows = await db.select().from(fixedDeposits).where(eq(fixedDeposits.cifId, cifId));
  if (!rows.length) return { fixedDeposits: [], note: "The customer has no fixed deposit." };
  return {
    fixedDeposits: rows.map((f) => ({
      balance: money(f.balance),
      interestRatePercent: f.interestRate,
      maturity: when(f.maturityDate),
      estimatedValueAtMaturity: money(estimateMaturityValue(f.balance, f.interestRate, daysUntil(f.maturityDate))),
    })),
    note: "estimatedValueAtMaturity is an estimate before tax, assuming quarterly compounding. Always say it is an estimate.",
  };
}

export async function loanDetails(db: DB, cifId: string) {
  const rows = await db.select().from(loans).where(eq(loans.cifId, cifId));
  if (!rows.length) return { loans: [], note: "The customer has no loan." };
  return {
    loans: rows.map((l) => ({
      outstanding: money(l.balance),
      emi: money(l.emiAmount),
      emisPaid: l.emisPaid,
      emisLeft: l.emisLeft,
      nextEmiDue: when(l.emiDueDate),
    })),
  };
}

export async function creditCardDetails(db: DB, cifId: string) {
  const rows = await db.select().from(creditCards).where(eq(creditCards.cifId, cifId));
  if (!rows.length) return { creditCards: [], note: "The customer has no credit card." };
  return {
    creditCards: rows.map((c) => ({
      ending: c.cardLast4,
      type: c.cardType,
      status: c.status,
      outstanding: money(c.outstanding),
      limit: money(c.creditLimit),
      available: money(Math.max(0, c.creditLimit - c.outstanding)),
      billDate: when(c.billDate),
      paymentDue: when(c.dueDate),
    })),
  };
}

export async function debitCardDetails(db: DB, cifId: string) {
  const rows = await db.select().from(debitCards).where(eq(debitCards.cifId, cifId));
  return {
    debitCards: rows.map((d) => ({
      ending: d.cardLast4,
      type: d.cardType,
      status: d.status,
      onlinePayments: d.ecomEnabled ? "on" : "off",
      shopPayments: d.posEnabled ? "on" : "off",
      atmWithdrawals: d.atmEnabled ? "on" : "off",
    })),
  };
}

export async function recentTransactions(db: DB, cifId: string, accountLast4?: string, limit = 5) {
  const accounts = await db.select().from(savingsAccounts).where(eq(savingsAccounts.cifId, cifId)).orderBy(savingsAccounts.slot);
  let chosen = accounts;
  if (accountLast4) {
    chosen = accounts.filter((a) => a.accountNumber.endsWith(accountLast4.replace(/\D/g, "").slice(-4)));
    if (!chosen.length) throw new ToolError("ACCOUNT_NOT_FOUND", "No account ends in those digits.", "Ask which account they mean.", { accounts: accounts.map((a) => ({ type: a.accountType, ending: last4(a.accountNumber) })) });
  } else if (accounts.length > 1) {
    throw new ToolError("ACCOUNT_AMBIGUOUS", "The customer has more than one savings account.", "Ask which account they mean, by type or last 4 digits.", {
      accounts: accounts.map((a) => ({ type: a.accountType, ending: last4(a.accountNumber) })),
    });
  }
  const n = Math.min(Math.max(1, limit), POLICY.maxTransactions);
  const rows = await db
    .select()
    .from(transactions)
    .where(inArray(transactions.accountNumber, chosen.map((a) => a.accountNumber)))
    .orderBy(desc(transactions.txnDate), desc(transactions.id))
    .limit(n);
  return {
    account: { type: chosen[0].accountType, ending: last4(chosen[0].accountNumber) },
    transactions: rows.map((t) => ({ date: t.txnDate, description: t.description, type: t.direction === "CR" ? "credit" : "debit", amount: money(t.amount) })),
  };
}

export async function relationshipSummary(db: DB, cifId: string) {
  const [acc, fd, loan, cc, dc] = await Promise.all([
    db.select().from(savingsAccounts).where(eq(savingsAccounts.cifId, cifId)),
    db.select().from(fixedDeposits).where(eq(fixedDeposits.cifId, cifId)),
    db.select().from(loans).where(eq(loans.cifId, cifId)),
    db.select().from(creditCards).where(eq(creditCards.cifId, cifId)),
    db.select().from(debitCards).where(and(eq(debitCards.cifId, cifId))),
  ]);
  const deposits = acc.reduce((s, a) => s + a.balance, 0) + fd.reduce((s, f) => s + f.balance, 0);
  const borrowings = loan.reduce((s, l) => s + l.balance, 0) + cc.reduce((s, c) => s + c.outstanding, 0);
  return {
    savingsAccounts: acc.length,
    fixedDeposits: fd.length,
    loans: loan.length,
    creditCards: cc.length,
    debitCards: dc.length,
    totalDeposits: money(deposits),
    totalBorrowings: money(borrowings),
  };
}
