import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { DB } from "../src/lib/db/client";
import * as t from "../src/lib/db/schema";
import {
  adminKeyMatches, createPerson, deletePerson, getPerson, listPeople, parsePersonForm, PersonError, updatePerson,
} from "../src/lib/admin/people";
import { call, freshBank } from "./helpers";

const form = (over: Record<string, string> = {}) => ({
  name: "Test Person", mobile: "+91 98765 00001", accountType: "Digital", balance: "25000.50",
  accountLast4: "4321", debitLast4: "1111", ecom: "on", pos: "on", atm: "on",
  ...over,
});

const parsed = (raw: Record<string, string>, add = true) => {
  const r = parsePersonForm(raw, add);
  if (!r.ok) throw new Error(r.errors.join("; "));
  return r.value;
};

describe("admin key", () => {
  it("matches only the configured key", () => {
    expect(adminKeyMatches("s3cret-key", "s3cret-key")).toBe(true);
    expect(adminKeyMatches("s3cret-kez", "s3cret-key")).toBe(false);
    expect(adminKeyMatches("s3cret", "s3cret-key")).toBe(false);
    expect(adminKeyMatches("s3cret-key-longer", "s3cret-key")).toBe(false);
  });
  it("refuses everything when ADMIN_KEY is not set", () => {
    expect(adminKeyMatches("anything", undefined)).toBe(false);
    expect(adminKeyMatches("", "")).toBe(false);
  });
});

describe("parsePersonForm", () => {
  it("normalises the mobile and reads checkboxes", () => {
    const p = parsed(form());
    expect(p.mobile).toBe("9876500001");
    expect(p).toMatchObject({ ecom: true, pos: true, atm: true, debitStatus: "active", credit: null, loan: null, fd: null });
  });
  it("lists every problem at once", () => {
    const r = parsePersonForm(form({ name: "", mobile: "12345", debitLast4: "12", hasLoan: "on" }), true);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors).toContain("Name is required");
      expect(r.errors).toContain("Mobile: enter a 10-digit Indian number");
      expect(r.errors).toContain("Debit card last 4: enter 4 digits");
      expect(r.errors.some((e) => e.startsWith("Loan outstanding"))).toBe(true);
    }
  });
  it("needs account last 4 only on the add form", () => {
    expect(parsePersonForm(form({ accountLast4: "" }), true).ok).toBe(false);
    expect(parsePersonForm(form({ accountLast4: "" }), false).ok).toBe(true);
  });
});

describe("people in the database", () => {
  let db: DB;
  beforeAll(async () => ({ db } = await freshBank()));

  it("adds a person the voice agent can verify and serve", async () => {
    const cif = await createPerson(db, parsed(form({
      hasCredit: "on", creditLast4: "2222", creditType: "AU LIT", creditLimit: "100000", creditOutstanding: "5000",
      creditBillDate: "2026-12-01", creditDueDate: "2026-12-21",
    })));
    expect(cif).toMatch(/^CIF\d{8}$/);

    const c = call(db, "9876500001");
    expect(await c.tool("verify_customer", { factor: "account_last4", value: "4321" })).toMatchObject({ ok: true, verified: true });
    const bal = await c.tool("get_account_balances");
    expect(JSON.stringify(bal)).toContain("25,000.5");
    expect(await c.tool("get_credit_card")).toMatchObject({ ok: true });
  });

  it("refuses a mobile that already belongs to someone", async () => {
    await expect(createPerson(db, parsed(form({ name: "Copy" })))).rejects.toBeInstanceOf(PersonError);
  });

  it("finds people by name, mobile or CIF", async () => {
    expect((await listPeople(db, "test person")).map((p) => p.mobile)).toEqual(["9876500001"]);
    expect(await listPeople(db, "98765000")).toHaveLength(1);
    expect((await listPeople(db)).length).toBeGreaterThan(100);
  });

  it("edits fields, resets a blocked card and removes unticked products", async () => {
    const [{ cifId }] = await listPeople(db, "9876500001");
    await db.update(t.debitCards).set({ status: "temp_blocked", ecomEnabled: false }).where(eq(t.debitCards.cifId, cifId));

    await updatePerson(db, cifId, parsed(form({
      name: "Renamed", balance: "99", debitStatus: "active",
      hasLoan: "on", loanBalance: "50000", emiAmount: "5000", emisPaid: "2", emisLeft: "10", emiDueDate: "2026-12-20",
    }), false));

    const p = (await getPerson(db, cifId))!;
    expect(p.customer.name).toBe("Renamed");
    expect(p.account?.balance).toBe(99);
    expect(p.debit).toMatchObject({ status: "active", ecomEnabled: true });
    expect(p.credit).toBeNull();
    expect(p.loan).toMatchObject({ emiAmount: 5000, emisLeft: 10 });
  });

  it("deletes a person, keeping call logs but unlinked", async () => {
    const [{ cifId }] = await listPeople(db, "9876500001");
    const c = call(db, "9876500001");
    await c.tool("verify_customer", { factor: "debit_card_last4", value: "1111" });

    expect(await deletePerson(db, cifId)).toBe(true);
    expect(await getPerson(db, cifId)).toBeNull();
    const [session] = await db.select().from(t.callSessions).where(eq(t.callSessions.interactionId, c.interactionId));
    expect(session.cifId).toBeNull();
    expect(await deletePerson(db, cifId)).toBe(false);
  });

  it("deletes a mock customer with several accounts and transactions", async () => {
    const [cust] = await db.select().from(t.customers).limit(1);
    expect(await deletePerson(db, cust.cifId)).toBe(true);
  });
});
