/**
 * Hidden admin: add, edit and delete people (customers) in the bank database.
 * Used only by the /admin pages, behind the admin login.
 *
 * A "person" is what the voice agent needs to recognise and serve a caller:
 * a customer and one savings account, plus an optional debit card,
 * credit card, loan and fixed deposit.
 */
import { randomInt } from "node:crypto";
import { and, asc, eq, ilike, inArray, ne, or } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "../db/client";
import * as t from "../db/schema";
import { ACCOUNT_TYPES, CREDIT_CARD_TYPES as MOCK_CREDIT_CARD_TYPES, DEBIT_CARD_FOR_ACCOUNT, OFFICIAL_CREDIT_CARD_TYPES, type AccountType } from "../mock/generate";

const CREDIT_CARD_TYPES = [...OFFICIAL_CREDIT_CARD_TYPES, ...MOCK_CREDIT_CARD_TYPES];

// ---------------------------------------------------------------------------
// Form input
// ---------------------------------------------------------------------------

const blank = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : typeof v === "string" ? v.trim() : v);
const req = <T extends z.ZodType>(s: T) => z.preprocess(blank, s);
const checkbox = z.preprocess((v) => v === "on" || v === "true" || v === true, z.boolean());
const four = (label: string) => req(z.string({ error: `${label}: enter 4 digits` }).regex(/^\d{4}$/, `${label}: enter 4 digits`));
const rupees = (label: string) => req(z.coerce.number({ error: `${label}: enter an amount` }).min(0, `${label}: can't be negative`).max(1e11, `${label}: too large`));
const count = (label: string) => req(z.coerce.number({ error: `${label}: enter a number` }).int(`${label}: whole number`).min(0, `${label}: can't be negative`).max(600));
const day = (label: string) => req(z.string({ error: `${label}: pick a date` }).regex(/^\d{4}-\d{2}-\d{2}$/, `${label}: pick a date`));

const base = z.object({
  name: req(z.string({ error: "Name is required" }).min(2, "Name is too short").max(80, "Name is too long")),
  mobile: req(z.string({ error: "Mobile is required" }).transform((v) => v.replace(/\D/g, "").slice(-10))
    .pipe(z.string().regex(/^[6-9]\d{9}$/, "Mobile: enter a 10-digit Indian number"))),
  accountType: req(z.enum(ACCOUNT_TYPES, { error: "Pick an account type" })),
  balance: rupees("Savings balance"),
  hasDebit: checkbox,
  hasCredit: checkbox,
  hasLoan: checkbox,
  hasFd: checkbox,
});

const debit = z.object({
  debitLast4: four("Debit card last 4"),
  debitStatus: req(z.enum(t.CARD_STATUSES).default("active")),
  ecom: checkbox,
  pos: checkbox,
  atm: checkbox,
});

const credit = z.object({
  creditLast4: four("Credit card last 4"),
  creditType: req(z.string({ error: "Pick a credit card type" }).min(1)),
  creditStatus: req(z.enum(t.CARD_STATUSES).default("active")),
  creditLimit: rupees("Credit limit"),
  creditOutstanding: rupees("Credit outstanding"),
  creditBillDate: day("Credit bill date"),
  creditDueDate: day("Credit due date"),
});

const loan = z.object({
  loanBalance: rupees("Loan outstanding"),
  emiAmount: rupees("EMI amount"),
  emisPaid: count("EMIs paid"),
  emisLeft: count("EMIs left"),
  emiDueDate: day("Next EMI date"),
});

const fd = z.object({
  fdBalance: rupees("FD amount"),
  fdRate: req(z.coerce.number({ error: "FD rate: enter a number" }).min(0).max(20, "FD rate: 0–20%")),
  fdMaturity: day("FD maturity date"),
});

const accountLast4 = z.object({ accountLast4: four("Account last 4") });

export type PersonInput = z.infer<typeof base> & {
  debit: z.infer<typeof debit> | null;
  credit: z.infer<typeof credit> | null;
  loan: z.infer<typeof loan> | null;
  fd: z.infer<typeof fd> | null;
};

export type ParseResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

function collect(results: z.ZodSafeParseResult<unknown>[]): string[] {
  return results.flatMap((r) => (r.success ? [] : r.error.issues.map((i) => i.message)));
}

/** Parses a submitted form (plain string values). `withAccountLast4` is for the add form only. */
export function parsePersonForm(raw: Record<string, unknown>, withAccountLast4: boolean): ParseResult<PersonInput & { accountLast4?: string }> {
  const b = base.safeParse(raw);
  const flags = b.success ? b.data : { hasDebit: checkbox.parse(raw.hasDebit), hasCredit: checkbox.parse(raw.hasCredit), hasLoan: checkbox.parse(raw.hasLoan), hasFd: checkbox.parse(raw.hasFd) };
  const parts = {
    acc: withAccountLast4 ? accountLast4.safeParse(raw) : null,
    debit: flags.hasDebit ? debit.safeParse(raw) : null,
    credit: flags.hasCredit ? credit.safeParse(raw) : null,
    loan: flags.hasLoan ? loan.safeParse(raw) : null,
    fd: flags.hasFd ? fd.safeParse(raw) : null,
  };
  const errors = collect([b, ...Object.values(parts).filter((p) => p !== null)]);
  if (errors.length || !b.success) return { ok: false, errors };
  return {
    ok: true,
    value: {
      ...b.data,
      accountLast4: parts.acc?.success ? parts.acc.data.accountLast4 : undefined,
      debit: parts.debit?.success ? parts.debit.data : null,
      credit: parts.credit?.success ? parts.credit.data : null,
      loan: parts.loan?.success ? parts.loan.data : null,
      fd: parts.fd?.success ? parts.fd.data : null,
    },
  };
}

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

export class PersonError extends Error {}

const digits = (n: number) => Array.from({ length: n }, () => randomInt(10)).join("");

async function newCifId(db: DB): Promise<string> {
  for (;;) {
    const id = `CIF${digits(8)}`;
    if (!(await db.select({ c: t.customers.cifId }).from(t.customers).where(eq(t.customers.cifId, id))).length) return id;
  }
}

async function newAccountNumber(db: DB, last4: string): Promise<string> {
  for (;;) {
    const n = `2402${digits(6)}${last4}`;
    const hit = await db.select({ a: t.savingsAccounts.accountNumber }).from(t.savingsAccounts).where(eq(t.savingsAccounts.accountNumber, n));
    if (!hit.length) return n;
  }
}

async function assertMobileFree(db: DB, mobile: string, exceptCif?: string) {
  const where = exceptCif ? and(eq(t.customers.mobile, mobile), ne(t.customers.cifId, exceptCif)) : eq(t.customers.mobile, mobile);
  const [owner] = await db.select().from(t.customers).where(where);
  if (owner) throw new PersonError(`Mobile ${mobile} already belongs to ${owner.name} (${owner.cifId}).`);
}

const debitRow = (d: NonNullable<PersonInput["debit"]>, accountType: AccountType) => ({
  cardLast4: d.debitLast4,
  cardType: DEBIT_CARD_FOR_ACCOUNT[accountType],
  status: d.debitStatus,
  ecomEnabled: d.ecom,
  posEnabled: d.pos,
  atmEnabled: d.atm,
});

const creditRow = (c: NonNullable<PersonInput["credit"]>) => ({
  cardLast4: c.creditLast4, cardType: c.creditType, status: c.creditStatus,
  creditLimit: c.creditLimit, outstanding: c.creditOutstanding, billDate: c.creditBillDate, dueDate: c.creditDueDate,
});

const loanRow = (l: NonNullable<PersonInput["loan"]>) => ({
  balance: l.loanBalance, emiAmount: l.emiAmount, emisPaid: l.emisPaid, emisLeft: l.emisLeft, emiDueDate: l.emiDueDate,
});

const fdRow = (f: NonNullable<PersonInput["fd"]>) => ({ balance: f.fdBalance, interestRate: f.fdRate, maturityDate: f.fdMaturity });

/** Creates the customer and their products. Returns the new CIF id. */
export async function createPerson(db: DB, p: PersonInput & { accountLast4?: string }): Promise<string> {
  if (!p.accountLast4) throw new PersonError("Account last 4 is required.");
  await assertMobileFree(db, p.mobile);
  const cifId = await newCifId(db);
  const accountNumber = await newAccountNumber(db, p.accountLast4);

  // The production driver (neon-http) has no transactions, so undo by hand if a later insert fails.
  await db.insert(t.customers).values({ cifId, name: p.name, mobile: p.mobile });
  try {
    await db.insert(t.savingsAccounts).values({ accountNumber, cifId, slot: 1, accountType: p.accountType, balance: p.balance });
    if (p.debit) await db.insert(t.debitCards).values({ cifId, linkedAccount: accountNumber, ...debitRow(p.debit, p.accountType) });
    if (p.credit) await db.insert(t.creditCards).values({ cifId, ...creditRow(p.credit) });
    if (p.loan) await db.insert(t.loans).values({ cifId, ...loanRow(p.loan) });
    if (p.fd) await db.insert(t.fixedDeposits).values({ cifId, ...fdRow(p.fd) });
  } catch (e) {
    await deletePerson(db, cifId).catch(() => {});
    throw e;
  }
  return cifId;
}

export type PersonSummary = { cifId: string; name: string; mobile: string };

/** Everyone, or those whose name, mobile or CIF contains `q`. */
export async function listPeople(db: DB, q?: string): Promise<PersonSummary[]> {
  const like = q?.trim() ? `%${q.trim()}%` : null;
  return db.select().from(t.customers)
    .where(like ? or(ilike(t.customers.name, like), ilike(t.customers.mobile, like), ilike(t.customers.cifId, like)) : undefined)
    .orderBy(asc(t.customers.name));
}

export async function getPerson(db: DB, cifId: string) {
  const [customer] = await db.select().from(t.customers).where(eq(t.customers.cifId, cifId));
  if (!customer) return null;
  const [accounts, debit, credit, loan, fd] = await Promise.all([
    db.select().from(t.savingsAccounts).where(eq(t.savingsAccounts.cifId, cifId)).orderBy(asc(t.savingsAccounts.slot)),
    db.select().from(t.debitCards).where(eq(t.debitCards.cifId, cifId)).orderBy(asc(t.debitCards.id)),
    db.select().from(t.creditCards).where(eq(t.creditCards.cifId, cifId)).orderBy(asc(t.creditCards.id)),
    db.select().from(t.loans).where(eq(t.loans.cifId, cifId)).orderBy(asc(t.loans.id)),
    db.select().from(t.fixedDeposits).where(eq(t.fixedDeposits.cifId, cifId)).orderBy(asc(t.fixedDeposits.id)),
  ]);
  return { customer, account: accounts[0] ?? null, otherAccounts: accounts.length - 1, debit: debit[0] ?? null, credit: credit[0] ?? null, loan: loan[0] ?? null, fd: fd[0] ?? null };
}

export type Person = NonNullable<Awaited<ReturnType<typeof getPerson>>>;

/**
 * Updates the person's main account, debit card and optional products.
 * Unticking a card, loan or FD removes it. Extra accounts are left alone.
 */
export async function updatePerson(db: DB, cifId: string, p: PersonInput): Promise<void> {
  const current = await getPerson(db, cifId);
  if (!current) throw new PersonError(`${cifId} not found.`);
  await assertMobileFree(db, p.mobile, cifId);

  await db.update(t.customers).set({ name: p.name, mobile: p.mobile }).where(eq(t.customers.cifId, cifId));
  if (current.account) {
    await db.update(t.savingsAccounts).set({ accountType: p.accountType, balance: p.balance })
      .where(eq(t.savingsAccounts.accountNumber, current.account.accountNumber));
  }

  const upsert = async <R,>(wanted: R | null, existingId: number | undefined, table: typeof t.debitCards | typeof t.creditCards | typeof t.loans | typeof t.fixedDeposits) => {
    if (wanted && existingId !== undefined) await db.update(table).set(wanted as never).where(eq(table.id, existingId));
    else if (wanted) await db.insert(table).values({ cifId, ...wanted } as never);
    else if (existingId !== undefined) await db.delete(table).where(eq(table.cifId, cifId));
  };
  await upsert(p.debit ? { ...debitRow(p.debit, p.accountType), linkedAccount: current.account?.accountNumber ?? null } : null, current.debit?.id, t.debitCards);
  await upsert(p.credit ? creditRow(p.credit) : null, current.credit?.id, t.creditCards);
  await upsert(p.loan ? loanRow(p.loan) : null, current.loan?.id, t.loans);
  await upsert(p.fd ? fdRow(p.fd) : null, current.fd?.id, t.fixedDeposits);
}

/** Removes the person and everything they own. Call logs stay, unlinked from the person. */
export async function deletePerson(db: DB, cifId: string): Promise<boolean> {
  const accounts = await db.select({ n: t.savingsAccounts.accountNumber }).from(t.savingsAccounts).where(eq(t.savingsAccounts.cifId, cifId));
  const numbers = accounts.map((a) => a.n);
  await db.update(t.callSessions).set({ cifId: null }).where(eq(t.callSessions.cifId, cifId));
  if (numbers.length) await db.delete(t.transactions).where(inArray(t.transactions.accountNumber, numbers));
  await db.delete(t.debitCards).where(eq(t.debitCards.cifId, cifId));
  await db.delete(t.creditCards).where(eq(t.creditCards.cifId, cifId));
  await db.delete(t.loans).where(eq(t.loans.cifId, cifId));
  await db.delete(t.fixedDeposits).where(eq(t.fixedDeposits.cifId, cifId));
  await db.delete(t.savingsAccounts).where(eq(t.savingsAccounts.cifId, cifId));
  const gone = await db.delete(t.customers).where(eq(t.customers.cifId, cifId)).returning({ c: t.customers.cifId });
  return gone.length > 0;
}

export type FormValues = Record<string, string>;

/** The edit form's starting values. Checkboxes are "on" or "". */
export function personToForm(p: Person): FormValues {
  const on = (b: boolean | undefined) => (b ? "on" : "");
  const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
  return {
    name: p.customer.name,
    mobile: p.customer.mobile,
    accountType: s(p.account?.accountType),
    balance: s(p.account?.balance),
    accountLast4: p.account ? p.account.accountNumber.slice(-4) : "",
    hasDebit: on(!!p.debit),
    debitLast4: s(p.debit?.cardLast4),
    debitStatus: s(p.debit?.status ?? "active"),
    ecom: on(p.debit?.ecomEnabled ?? true),
    pos: on(p.debit?.posEnabled ?? true),
    atm: on(p.debit?.atmEnabled ?? true),
    hasCredit: on(!!p.credit),
    creditLast4: s(p.credit?.cardLast4),
    creditType: s(p.credit?.cardType),
    creditStatus: s(p.credit?.status ?? "active"),
    creditLimit: s(p.credit?.creditLimit),
    creditOutstanding: s(p.credit?.outstanding),
    creditBillDate: s(p.credit?.billDate),
    creditDueDate: s(p.credit?.dueDate),
    hasLoan: on(!!p.loan),
    loanBalance: s(p.loan?.balance),
    emiAmount: s(p.loan?.emiAmount),
    emisPaid: s(p.loan?.emisPaid),
    emisLeft: s(p.loan?.emisLeft),
    emiDueDate: s(p.loan?.emiDueDate),
    hasFd: on(!!p.fd),
    fdBalance: s(p.fd?.balance),
    fdRate: s(p.fd?.interestRate),
    fdMaturity: s(p.fd?.maturityDate),
  };
}

/** Starting values for the add form. */
export const EMPTY_FORM: FormValues = { accountType: "Digital", hasDebit: "on", debitStatus: "active", creditStatus: "active", ecom: "on", pos: "on", atm: "on" };

export { ACCOUNT_TYPES, CREDIT_CARD_TYPES };
