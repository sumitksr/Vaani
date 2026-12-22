import { beforeAll, describe, expect, it } from "vitest";
import { customerFile, hasMaterials, knowledgeFiles, readCustomers, readPassages } from "../scripts/materials";
import { istDate } from "../src/lib/control/format";
import type { DB } from "../src/lib/db/client";
import { createPgliteDb } from "../src/lib/db/client";
import { auditEvents, callSessions, pendingActions, transactions } from "../src/lib/db/schema";
import { FD_ROWS, fdRowFor, getRates, minimumBalanceText, yearlySavingsInterest } from "../src/lib/kb/rates";
import { buildIndex, searchIndex, type Passage } from "../src/lib/kb/search";
import type { MockCustomer } from "../src/lib/mock/generate";
import { seedBank, seedKnowledge, type BankCustomer } from "../src/lib/mock/seed";
import { recentTransactions } from "../src/lib/tools/bank";
import { runTool } from "../src/lib/tools/registry";
import { call, find, freshBank } from "./helpers";

type Rate = { ratePercent: number; tenure: string };

describe("rate sheet", () => {
  it("has no gaps or overlaps between FD tenures", () => {
    for (let m = 0; m < 60; m++) for (const d of [1, 15, 16, 30]) if (m || d >= 7) expect(FD_ROWS.filter((r) => r === fdRowFor([m, d])), `${m}m ${d}d`).toHaveLength(1);
    expect(fdRowFor([0, 6])).toBeNull();
    expect(fdRowFor([121, 0])).toBeNull();
  });

  it.each([[{ tenure_months: 12 }, 6.35], [{ tenure_days: 365 }, 6.35], [{ tenure_days: 366 }, 7.1], [{ tenure_months: 36 }, 7.25], [{ tenure_months: 60 }, 6.75], [{ tenure_days: 45 }, 3.5], [{ tenure_days: 180 }, 5.25]])("%j earns %s%%", (t, rate) => {
    expect((getRates({ topic: "fixed_deposit", ...t }).match as Rate).ratePercent).toBe(rate);
  });

  it("gives seniors their rate and points out the better rate one day later", () => {
    const r = getRates({ topic: "fixed_deposit", tenure_months: 12, senior_citizen: true });
    expect(r).toMatchObject({ match: { ratePercent: 6.85 }, betterOption: { ratePercent: 7.6 }, bestRate: { ratePercent: 7.75 } });
    expect(getRates({ topic: "fixed_deposit", tenure_months: 36 }).betterOption).toBeUndefined();
  });

  it("applies each savings rate only to its own slab", () => {
    expect(yearlySavingsInterest(100_000)).toBe(2500);
    expect(yearlySavingsInterest(500_000)).toBe(7500 + 5500);
    expect(yearlySavingsInterest(2_000_000)).toBe(7500 + 5500 + 17_500 + 65_000);
  });

  it("never mixes up similar names, and refuses names that aren't listed", () => {
    expect(getRates({ topic: "credit_card", item: "Zenith+" }).annualFees).toEqual({ "Zenith Plus": "₹4,999 a year" });
    expect(getRates({ topic: "credit_card", item: "AU Zenith credit card" }).annualFees).toEqual({ Zenith: "₹7,999 a year" });
    expect(Object.keys(getRates({ topic: "loan", item: "personal loan" }).loans as object)).toEqual(["Personal loan"]);
    expect(() => getRates({ topic: "credit_card", item: "Laksya" })).toThrow(/not a credit card/);
    expect(() => getRates({ topic: "fixed_deposit", amount: 4e7 })).toThrow(/below ₹3 crore/);
  });

  it("states the minimum balance per account type", () => {
    expect(minimumBalanceText("Digital")).toBe("No minimum balance");
    expect(minimumBalanceText("Value")).toBe("Average monthly balance of ₹10,000 at urban branches or ₹5,000 at core branches");
  });
});

const P = (product: string, text: string): Passage => ({ source: "test", product, section: "", text });
const sample = [
  P("AU Home Loan", "Application: submit the form at a branch. Purchase, construction or renovation of a house."),
  P("AU Gold Loan", "Documents required: identity proof, address proof and PAN card. Pledge gold jewellery."),
  P("AU Swadesh Savings Account", "Cashback on online spending and recharges. Airport lounge access."),
  P("AU Digital Savings Account", "Zero balance account opened through Video KYC."),
];

describe("document search", () => {
  const ix = buildIndex(sample);
  it("answers a question about a named product only from that product", () => {
    expect(searchIndex(ix, "gold loan documents").map((p) => p.product)).toEqual(["AU Gold Loan"]);
    expect(searchIndex(ix, "home loan documents").every((p) => p.product === "AU Home Loan")).toBe(true);
  });
  it("understands callers' words", () => {
    expect(searchIndex(ix, "sona loan ke liye kagaz")[0].product).toBe("AU Gold Loan");
    expect(searchIndex(ix, "online shopping cashback")[0].product).toBe("AU Swadesh Savings Account");
  });
  it("finds nothing rather than something unrelated", () => {
    for (const q of ["bitcoin price", "weather today", "", "???"]) expect(searchIndex(ix, q)).toEqual([]);
  });
});

describe("public tools on a call", () => {
  let db: DB;
  beforeAll(async () => ({ db } = await freshBank()));

  it("work without verification, and say so when the documents are missing", async () => {
    const k = call(db, null);
    expect(await k.tool("get_rates", { topic: "fixed_deposit", tenure_months: "12", senior_citizen: "true", amount: "₹2,00,000", item: "" })).toMatchObject({ ok: true, match: { ratePercent: 6.85 }, amount: "₹2,00,000" });
    expect(await k.tool("search_bank_info", { query: "gold loan documents" })).toMatchObject({ ok: false, code: "KNOWLEDGE_NOT_LOADED" });
    await seedKnowledge(db, sample);
    expect(await k.tool("search_bank_info", { query: "gold loan documents" })).toMatchObject({ ok: true, passages: [{ product: "AU Gold Loan" }] });
    expect(await k.tool("search_bank_info", { query: "bitcoin price" })).toMatchObject({ ok: false, code: "NOT_IN_DOCUMENTS" });
    expect(await k.tool("get_account_balances")).toMatchObject({ ok: false, code: "NOT_VERIFIED" });
  });

  it("answer without a call id (Sarvam's test runner), while account tools still refuse", async () => {
    expect(await runTool(db, "get_rates", { interaction_id: null, caller_number: null, topic: "loan", item: "gold loan" })).toMatchObject({ ok: true, loans: { "Gold loan": {} } });
    expect(await runTool(db, "search_bank_info", { query: "bitcoin price" })).toMatchObject({ ok: false, code: "NOT_IN_DOCUMENTS", next_step: expect.any(String) });
    expect(await runTool(db, "get_rates", { topic: "nothing" })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    expect(await runTool(db, "get_account_balances", { interaction_id: null })).toMatchObject({ ok: false, code: "BAD_CONTEXT" });
  });
});

describe("reseeding", () => {
  it("keeps call records, but no call stays verified", async () => {
    const { db, customers } = await freshBank();
    const c = customers[0];
    const k = call(db, c.mobile);
    await k.tool("verify_customer", { factor: "debit_card_last4", value: c.debitCard.cardLast4 });
    await k.tool("prepare_card_action", { action: "temp_block", card_kind: "debit" });
    await seedBank(db, customers);
    expect(await db.select().from(callSessions)).toMatchObject([{ cifId: null, authLevel: 0 }]);
    expect((await db.select().from(auditEvents)).length).toBeGreaterThan(0);
    expect(await db.select().from(pendingActions)).toMatchObject([{ status: "cancelled" }]);
    expect(await k.tool("get_account_balances")).toMatchObject({ ok: false, code: "NOT_VERIFIED" });
  });
});

describe("transaction questions", () => {
  let db: DB;
  let c: MockCustomer;
  const now = new Date("2026-12-13T06:00:00Z");
  beforeAll(async () => {
    const bank = await freshBank();
    db = bank.db;
    c = find(bank.customers, (x) => x.accounts.length === 2);
    await db.delete(transactions);
    const [a, b] = c.accounts.map((x) => x.accountNumber);
    const row = (accountNumber: string, txnDate: string, description: string, direction: "CR" | "DR", amount: number) => ({ accountNumber, txnDate, description, direction, amount });
    await db.insert(transactions).values([
      row(a, "2026-12-20", "UPI Transfer", "DR", 100), row(a, "2026-12-12", "UPI Transfer", "DR", 799), row(b, "2026-12-08", "UPI Transfer", "DR", 5200),
      row(b, "2026-11-01", "Salary Credit", "CR", 40000), row(a, "2026-12-13", "Refund Credit", "CR", 250),
    ]);
  });

  it("never shows transactions dated after today", async () => {
    const r = await recentTransactions(db, c.cifId, { accountLast4: c.accounts[0].accountNumber.slice(-4) }, now);
    expect(r.transactions.map((t) => t.date)).toEqual(["2026-12-13", "2026-12-12"]);
  });
  it("adds up UPI spending across accounts", async () => {
    expect(await recentTransactions(db, c.cifId, { category: "upi", type: "debit", days: 7 }, now)).toMatchObject({ matches: 2, total: { amount: 5999 } });
  });
  it("finds an amount the caller half remembers", async () => {
    expect((await recentTransactions(db, c.cifId, { amount: 800 }, now)).transactions).toMatchObject([{ amount: { amount: 799 }, daysAgo: 1 }]);
  });
  it("says when the last salary came if none came this month", async () => {
    expect(await recentTransactions(db, c.cifId, { category: "salary", days: 13 }, now)).toMatchObject({ matches: 0, transactions: [], lastOneBeforeThat: { date: "2026-11-01" } });
  });
  it("uses the date in India", () => {
    expect(istDate(new Date("2026-12-12T20:00:00Z"))).toBe("2026-12-13");
  });
});

// Only where the organisers' files exist; they are not in this repo.
describe("debit card", () => {
  it("says which of the customer's accounts it is linked to, by last 4 digits only", async () => {
    const { db, customers } = await freshBank();
    const c = find(customers, (x) => x.accounts.length > 1);
    const account = c.accounts.find((a) => a.accountNumber === c.debitCard.linkedAccount)!;
    const k = call(db, c.mobile);
    expect(await k.tool("get_debit_card")).toMatchObject({ ok: false, code: "NOT_VERIFIED" });
    await k.tool("verify_customer", { factor: "debit_card_last4", value: c.debitCard.cardLast4 });
    const r = await k.tool("get_debit_card");
    expect(r).toMatchObject({ ok: true, debitCards: [{ linkedAccount: { type: account.accountType, ending: account.accountNumber.slice(-4) } }] });
    expect(JSON.stringify(r)).not.toContain(account.accountNumber);
  });
});

describe.skipIf(!hasMaterials())("organisers' files", () => {
  let customers: BankCustomer[];
  let db: DB;
  beforeAll(async () => {
    customers = readCustomers(customerFile()!);
    db = await createPgliteDb();
    await seedBank(db, customers);
    await seedKnowledge(db, readPassages(knowledgeFiles()));
  });

  it("imports every row", () => {
    const n = (f: (c: BankCustomer) => unknown) => customers.filter(f).length;
    expect([customers.length, customers.flatMap((c) => c.accounts).length, customers.flatMap((c) => c.transactions).length]).toEqual([100, 177, 1742]);
    expect([n((c) => c.debitCard), n((c) => c.creditCard), n((c) => c.fd), n((c) => c.loan)]).toEqual([79, 82, 67, 52]);
  });

  it("serves a customer who has no debit card", async () => {
    const c = customers.find((x) => !x.debitCard && x.creditCard)!;
    const k = call(db, c.mobile);
    expect(await k.tool("verify_customer", { factor: "credit_card_last4", value: c.creditCard!.cardLast4 })).toMatchObject({ ok: true });
    expect(await k.tool("get_debit_card")).toMatchObject({ ok: true, debitCards: [] });
    expect(await k.tool("get_relationship_summary")).toMatchObject({ ok: true, debitCards: 0 });
    expect(await k.tool("prepare_card_action", { action: "temp_block", card_kind: "debit" })).toMatchObject({ ok: false, code: "NO_SUCH_CARD" });
  });

  it.each([
    ["personal loan eligibility", "AU Personal Loan", "21 years"],
    ["gold loan documents", "AU Gold Loan", "PAN Card"],
    ["farmer savings account cashback", "AU Kisan Savings Account", "2% cashback"],
    ["kids account debit card age", "AU Kids Savings Account", "10 years"],
    ["minimum recurring deposit instalment", "AU Term Deposits", "Rs 100"],
    ["open 3-in-1 account", "AU 3-in-1 Account", "Investments"],
    ["online shopping cashback card", "AU Swadesh Savings Account", "5% cashback"],
    ["personal loan prepayment charges", "AU Personal Loan", "5% of outstanding balance"],
  ])("finds the answer to: %s", async (query, product, fact) => {
    const r = await call(db, null).tool("search_bank_info", { query });
    const own = (r.passages as Passage[]).filter((p) => p.product === product);
    expect(own.map((p) => p.text).join(" ")).toContain(fact);
  });

  it("keeps headline rates out of the passages", () => {
    expect(readPassages(knowledgeFiles()).some((p) => /up to (6\.75|7\.40|7\.90)%/i.test(p.text))).toBe(false);
  });
});
