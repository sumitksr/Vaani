import { eq, inArray } from "drizzle-orm";
import type { DB } from "../db/client";
import * as t from "../db/schema";
import type { MockCustomer } from "./generate";
import type { Passage } from "../kb/search";

/** A customer from either source. In the organisers' data some customers have no debit card. */
export type BankCustomer = Omit<MockCustomer, "debitCard"> & { debitCard: MockCustomer["debitCard"] | null };

/** Replaces the product documents used to answer public questions. */
export async function seedKnowledge(db: DB, passages: Passage[]) {
  await db.delete(t.kbChunks);
  for (let i = 0; i < passages.length; i += 100) await db.insert(t.kbChunks).values(passages.slice(i, i + 100));
}

/**
 * Replaces all bank data with the given customers. Call records stay, but no
 * longer point to a customer; open calls must verify again and waiting card
 * actions are cancelled.
 *
 * `mobileOverrides` maps a CIF id to a real phone number you own, so a live
 * call from that phone is recognised as that synthetic customer.
 */
export async function seedBank(db: DB, customers: BankCustomer[], mobileOverrides: Record<string, string> = {}) {
  await db.update(t.pendingActions).set({ status: "cancelled" }).where(inArray(t.pendingActions.status, ["pending", "awaiting_app"]));
  await db.update(t.callSessions).set({ authLevel: 0, factorsPassed: [] }).where(eq(t.callSessions.status, "active"));
  await db.update(t.callSessions).set({ cifId: null });
  await db.delete(t.transactions);
  await db.delete(t.debitCards);
  await db.delete(t.creditCards);
  await db.delete(t.loans);
  await db.delete(t.fixedDeposits);
  await db.delete(t.savingsAccounts);
  await db.delete(t.customers);

  const chunks = <T,>(xs: T[], n = 200) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
  const insertAll = async <T,>(rows: T[], ins: (rows: T[]) => Promise<unknown>) => {
    for (const c of chunks(rows)) if (c.length) await ins(c);
  };

  await insertAll(customers.map((c) => ({ cifId: c.cifId, name: c.name, mobile: mobileOverrides[c.cifId] ?? c.mobile })),
    (rows) => db.insert(t.customers).values(rows));
  await insertAll(customers.flatMap((c) => c.accounts.map((a) => ({ ...a, cifId: c.cifId }))),
    (rows) => db.insert(t.savingsAccounts).values(rows));
  await insertAll(customers.filter((c) => c.fd).map((c) => ({ cifId: c.cifId, ...c.fd! })),
    (rows) => db.insert(t.fixedDeposits).values(rows));
  await insertAll(customers.filter((c) => c.loan).map((c) => ({ cifId: c.cifId, ...c.loan! })),
    (rows) => db.insert(t.loans).values(rows));
  await insertAll(customers.flatMap(({ cifId, debitCard: d }) => (d ? [{
    cifId, cardLast4: d.cardLast4, cardType: d.cardType, linkedAccount: d.linkedAccount, ecomEnabled: d.ecom, posEnabled: d.pos, atmEnabled: d.atm,
  }] : [])), (rows) => db.insert(t.debitCards).values(rows));
  await insertAll(customers.filter((c) => c.creditCard).map((c) => ({ cifId: c.cifId, ...c.creditCard! })),
    (rows) => db.insert(t.creditCards).values(rows));
  await insertAll(customers.flatMap((c) => c.transactions), (rows) => db.insert(t.transactions).values(rows));
}

/** Parses "CIF00017919=9876543210,CIF00025838=9123456789" from an env var. */
export function parseMobileOverrides(raw: string | undefined): Record<string, string> {
  if (!raw) return {};
  return Object.fromEntries(
    raw.split(",").map((p) => p.trim()).filter(Boolean).map((p) => {
      const [cif, mobile] = p.split("=").map((s) => s.trim());
      return [cif, mobile.replace(/\D/g, "").slice(-10)];
    }),
  );
}
