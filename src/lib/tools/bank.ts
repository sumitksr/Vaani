import { and, desc, eq, gte, ilike, inArray, lte, or, type SQL } from "drizzle-orm";
import type { DB } from "../db/client";
import { creditCards, customers, debitCards, fixedDeposits, loans, savingsAccounts, transactions } from "../db/schema";
import { addDays, daysUntil, formatInr, istDate, last4 } from "../control/format";
import { POLICY } from "../control/policy";
import { ToolError } from "../control/session";
import { minimumBalanceText } from "../kb/rates";

// Read-only queries over the simulated core-banking data. Each returns only
// the fields the question needs, with numbers masked to their last 4 digits.
// Each also says what the bank data does NOT hold, so the agent never fills the gap itself.

const money = (n: number) => ({ amount: n, spoken: formatInr(n) });
const when = (iso: string) => ({ date: iso, daysFromToday: daysUntil(iso), ...(daysUntil(iso) < 0 ? { alreadyPassed: true } : {}) });

export async function firstName(db: DB, cifId: string) {
  const [c] = await db.select({ name: customers.name }).from(customers).where(eq(customers.cifId, cifId));
  return c?.name.split(" ")[0] ?? null;
}

export async function accountBalances(db: DB, cifId: string) {
  const rows = await db.select().from(savingsAccounts).where(eq(savingsAccounts.cifId, cifId)).orderBy(savingsAccounts.slot);
  return {
    accounts: rows.map((a) => ({ type: a.accountType, ending: last4(a.accountNumber), balance: money(a.balance), minimumBalanceRule: minimumBalanceText(a.accountType) })),
    note: "With more than one account, ask which one, or say each separately. Not in the bank data: which account is the salary account, holds or blocked amounts, whether the average balance was kept this month, and charges due. For those, offer a transfer.",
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
      status: daysUntil(f.maturityDate) < 0 ? "maturity date has passed" : "active",
      maturity: when(f.maturityDate),
      estimatedValueAtMaturity: money(estimateMaturityValue(f.balance, f.interestRate, daysUntil(f.maturityDate))),
    })),
    note: "estimatedValueAtMaturity is an estimate before tax, assuming quarterly compounding. Always say it is an estimate. Not in the bank data: FD number, start date, automatic renewal, and premature-closure charges or payout. For those, offer the deposits team.",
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
    note: "Not in the bank data: loan type, foreclosure amount, bounce or late charges, and why an EMI changed or failed. If the due date has already passed, say the date on record and that you can't see whether it was paid; don't call it overdue. For these, offer the loans team.",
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
    note: "outstanding is the full amount now. Not in the bank data: minimum due, last payment received, card transactions, lounge visits left, fees charged, and international settings. Don't guess these; offer the cards team. An unknown card transaction goes to fraud_disputes.",
  };
}

export async function debitCardDetails(db: DB, cifId: string) {
  const [rows, accounts] = await Promise.all([
    db.select().from(debitCards).where(eq(debitCards.cifId, cifId)),
    db.select({ number: savingsAccounts.accountNumber, type: savingsAccounts.accountType }).from(savingsAccounts).where(eq(savingsAccounts.cifId, cifId)),
  ]);
  const linked = (n: string | null) => {
    const a = accounts.find((x) => x.number === n);
    return a ? { linkedAccount: { type: a.type, ending: last4(a.number) } } : {};
  };
  if (!rows.length) return { debitCards: [], note: "The customer has no debit card." };
  return {
    debitCards: rows.map((d) => ({
      ending: d.cardLast4,
      type: d.cardType,
      ...linked(d.linkedAccount),
      status: d.status,
      onlinePayments: d.ecomEnabled ? "on" : "off",
      shopPayments: d.posEnabled ? "on" : "off",
      atmWithdrawals: d.atmEnabled ? "on" : "off",
    })),
    note: "Online, shop and ATM use are the only switches. International, contactless and spending limits are not in the bank data: say so and offer the cards team. linkedAccount is the savings account the card draws from; the data doesn't mark which account is the salary account.",
  };
}

/** What callers call a transaction → words in its description. */
const CATEGORY: Record<string, string[]> = {
  salary: ["salary"], refund: ["refund"], interest: ["interest"], dividend: ["dividend"], upi: ["upi"], atm: ["atm"], emi: ["emi"],
  transfer: ["neft", "imps", "upi"], shopping: ["pos"], bill: ["bill", "recharge"], cheque: ["cheque"], cash_deposit: ["cash deposit"],
};
export const TXN_CATEGORIES = Object.keys(CATEGORY) as [string, ...string[]];

export interface TransactionFilter {
  accountLast4?: string;
  limit?: number;
  type?: "credit" | "debit";
  category?: string;
  days?: number;
  minAmount?: number;
  /** Roughly this amount: callers rarely remember it exactly. */
  amount?: number;
}

export async function recentTransactions(db: DB, cifId: string, f: TransactionFilter = {}, now = new Date()) {
  const accounts = await db.select().from(savingsAccounts).where(eq(savingsAccounts.cifId, cifId)).orderBy(savingsAccounts.slot);
  const list = accounts.map((a) => ({ type: a.accountType, ending: last4(a.accountNumber) }));
  const filtered = !!(f.type || f.category || f.days || f.minAmount || f.amount);
  let chosen = accounts;
  if (f.accountLast4) {
    chosen = accounts.filter((a) => a.accountNumber.endsWith(f.accountLast4!.replace(/\D/g, "").slice(-4)));
    if (!chosen.length) throw new ToolError("ACCOUNT_NOT_FOUND", "No account ends in those digits.", "Ask which account they mean.", { accounts: list });
  } else if (accounts.length > 1 && !filtered) {
    // "My last transaction" needs an account. "Did my salary come?" can be answered across all of them.
    throw new ToolError("ACCOUNT_AMBIGUOUS", "The customer has more than one savings account.", "Ask which account they mean, by type or last 4 digits.", { accounts: list });
  }

  const today = istDate(now);
  const what: (SQL | undefined)[] = [
    inArray(transactions.accountNumber, chosen.map((a) => a.accountNumber)),
    lte(transactions.txnDate, today), // the sample data also has dates later than today
    f.type && eq(transactions.direction, f.type === "credit" ? "CR" : "DR"),
    f.category ? or(...CATEGORY[f.category].map((w) => ilike(transactions.description, `%${w}%`))) : undefined,
    f.minAmount ? gte(transactions.amount, f.minAmount) : undefined,
    ...(f.amount ? [gte(transactions.amount, f.amount * 0.9), lte(transactions.amount, f.amount * 1.1)] : []),
  ].map((c) => c || undefined);
  const newest = (extra?: SQL) => db.select().from(transactions).where(and(...what, extra)).orderBy(desc(transactions.txnDate), desc(transactions.id));

  const rows = await newest(f.days ? gte(transactions.txnDate, addDays(today, -f.days)) : undefined);
  const show = (t: (typeof rows)[number]) => ({
    date: t.txnDate, daysAgo: -daysUntil(t.txnDate, now), description: t.description, type: t.direction === "CR" ? "credit" : "debit", amount: money(t.amount),
    ...(chosen.length > 1 ? { accountEnding: last4(t.accountNumber) } : {}),
  });
  const limit = Math.min(Math.max(1, f.limit ?? 5), POLICY.maxTransactions);
  const older = !rows.length && f.days ? (await newest().limit(1))[0] : undefined;
  return {
    today,
    ...(chosen.length === 1 ? { account: { type: chosen[0].accountType, ending: last4(chosen[0].accountNumber) } } : { accountsSearched: list }),
    ...(filtered ? { matches: rows.length, total: money(Math.round(rows.reduce((n, t) => n + t.amount, 0) * 100) / 100) } : {}),
    transactions: rows.slice(0, limit).map(show),
    ...(older ? { lastOneBeforeThat: show(older) } : {}),
    note: "Savings account transactions only, by date. Not in the bank data: time, shop or person's name, and whether a payment failed, is pending or reached the other person. Say what is recorded and don't guess the rest. If the caller doesn't recognise one, or cash didn't come out of an ATM, offer fraud_disputes.",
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
  const savings = acc.reduce((n, a) => n + a.balance, 0);
  const highest = acc.reduce<(typeof acc)[number] | null>((x, a) => (!x || a.balance > x.balance ? a : x), null);
  const upcoming = [
    ...loan.map((l) => ({ what: "Loan EMI", on: l.emiDueDate, amount: money(l.emiAmount) })),
    ...cc.filter((c) => c.outstanding > 0).map((c) => ({ what: `Credit card ending ${c.cardLast4} payment`, on: c.dueDate, amount: money(c.outstanding) })),
    ...fd.map((f) => ({ what: "FD maturity", on: f.maturityDate, amount: money(f.balance) })),
  ].map((u) => ({ ...u, inDays: daysUntil(u.on) })).filter((u) => u.inDays >= 0 && u.inDays <= 7).sort((a, b) => a.inDays - b.inDays);
  const deposits = acc.reduce((s, a) => s + a.balance, 0) + fd.reduce((s, f) => s + f.balance, 0);
  const borrowings = loan.reduce((s, l) => s + l.balance, 0) + cc.reduce((s, c) => s + c.outstanding, 0);
  return {
    savingsAccounts: acc.length,
    fixedDeposits: fd.length,
    loans: loan.length,
    creditCards: cc.length,
    debitCards: dc.length,
    totalInSavings: money(savings),
    totalInFixedDeposits: money(deposits - savings),
    totalDeposits: money(deposits),
    totalLoanOutstanding: money(loan.reduce((n, l) => n + l.balance, 0)),
    totalCreditCardOutstanding: money(cc.reduce((n, c) => n + c.outstanding, 0)),
    totalBorrowings: money(borrowings),
    ...(highest && acc.length > 1 ? { highestBalanceAccount: { type: highest.accountType, ending: last4(highest.accountNumber), balance: money(highest.balance) } } : {}),
    dueInNext7Days: upcoming,
    blockedCards: [...dc, ...cc].filter((c) => c.status !== "active").map((c) => ({ ending: c.cardLast4, status: c.status })),
    note: "Give a short spoken summary, not the whole list. The bank data doesn't mark accounts as inactive.",
  };
}
