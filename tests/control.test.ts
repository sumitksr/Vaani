import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { DB } from "../src/lib/db/client";
import { auditEvents, debitCards, pendingActions } from "../src/lib/db/schema";
import type { MockCustomer } from "../src/lib/mock/generate";
import { call, find, freshBank, sleep } from "./helpers";

let db: DB;
let customers: MockCustomer[];

beforeAll(async () => {
  ({ db, customers } = await freshBank());
});

/** A verified call for a customer, at level 1 (debit card last 4). */
async function verifiedCall(c: MockCustomer, extra: Record<string, unknown> = {}) {
  const k = call(db, `+91 ${c.mobile}`, extra);
  const r = await k.tool("verify_customer", { factor: "debit_card_last4", value: c.debitCard.cardLast4 });
  expect(r).toMatchObject({ ok: true, authLevel: 1 });
  return k;
}

describe("authentication", () => {
  it("refuses personal data before verification", async () => {
    const c = customers[0];
    const r = await call(db, c.mobile).tool("get_account_balances");
    expect(r).toMatchObject({ ok: false, code: "NOT_VERIFIED" });
  });

  it("verifies with caller ID + debit card last 4 and returns masked balances", async () => {
    const c = customers[0];
    const k = await verifiedCall(c);
    const r = await k.tool("get_account_balances");
    expect(r.ok).toBe(true);
    const json = JSON.stringify(r);
    for (const a of c.accounts) {
      expect(json).not.toContain(a.accountNumber); // never the full number
      expect(json).toContain(a.accountNumber.slice(-4));
    }
    expect(json).not.toContain(c.mobile);
  });

  it("refuses callers whose number is not registered", async () => {
    const r = await call(db, "9999999999").tool("verify_customer", { factor: "debit_card_last4", value: "1234" });
    expect(r).toMatchObject({ ok: false, code: "CALLER_NOT_REGISTERED" });
  });

  it("refuses when caller ID is hidden", async () => {
    const r = await call(db, null).tool("verify_customer", { factor: "debit_card_last4", value: "1234" });
    expect(r).toMatchObject({ ok: false, code: "NO_CALLER_ID" });
  });

  it("does not let a caller use someone else's card digits", async () => {
    const [a, b] = customers;
    const r = await call(db, a.mobile).tool("verify_customer", { factor: "debit_card_last4", value: b.debitCard.cardLast4 });
    expect(r).toMatchObject({ ok: false, code: "CHECK_FAILED" });
  });

  it("locks the call after 3 wrong answers, even if the 4th is right", async () => {
    const c = customers[1];
    const k = call(db, c.mobile);
    const wrong = c.debitCard.cardLast4 === "0000" ? "1111" : "0000";
    await k.tool("verify_customer", { factor: "debit_card_last4", value: wrong });
    await k.tool("verify_customer", { factor: "debit_card_last4", value: wrong });
    const third = await k.tool("verify_customer", { factor: "debit_card_last4", value: wrong });
    expect(third).toMatchObject({ ok: false, code: "SESSION_LOCKED" });
    const right = await k.tool("verify_customer", { factor: "debit_card_last4", value: c.debitCard.cardLast4 });
    expect(right).toMatchObject({ ok: false, code: "SESSION_LOCKED" });
    expect(await k.tool("get_account_balances")).toMatchObject({ ok: false, code: "SESSION_LOCKED" });
  });

  it("never writes the spoken check value to the audit log", async () => {
    const c = customers[2];
    const k = await verifiedCall(c);
    const rows = await db.select().from(auditEvents).where(eq(auditEvents.interactionId, k.interactionId));
    expect(JSON.stringify(rows)).not.toContain(`"${c.debitCard.cardLast4}"`);
  });
});

describe("card actions", () => {
  it("blocks a card temporarily only after prepare → spoken yes → confirm, and reports the stored state", async () => {
    const c = customers[3];
    const k = await verifiedCall(c, { transcript: "agent: Block it?\nuser: haan kar do" });
    const p = await k.tool("prepare_card_action", { action: "temp_block", card_kind: "debit" });
    expect(p).toMatchObject({ ok: true, confirmation: "yes" });
    expect(String(p.readBack)).toContain(c.debitCard.cardLast4);

    // nothing has changed yet
    const [before] = await db.select().from(debitCards).where(eq(debitCards.cardLast4, c.debitCard.cardLast4));
    expect(before.status).toBe("active");

    await sleep(1100);
    const r = await k.tool("confirm_card_action", { action_id: p.actionId });
    expect(r).toMatchObject({ ok: true, done: true, status: "temp_blocked" });
    const [after] = await db.select().from(debitCards).where(eq(debitCards.cardLast4, c.debitCard.cardLast4));
    expect(after.status).toBe("temp_blocked");

    // one-time: a second confirm does nothing
    const again = await k.tool("confirm_card_action", { action_id: p.actionId });
    expect(again).toMatchObject({ ok: false, code: "ACTION_NOT_PENDING" });
  });

  it("refuses a confirm that comes instantly after prepare", async () => {
    const c = customers[4];
    const k = await verifiedCall(c);
    const p = await k.tool("prepare_card_action", { action: "disable_atm", card_kind: "debit" });
    if (!p.ok) return expect(p.code).toBe("ALREADY_DONE"); // card may start with ATM off
    const r = await k.tool("confirm_card_action", { action_id: p.actionId });
    expect(r).toMatchObject({ ok: false, code: "CONFIRMED_TOO_FAST" });
  });

  it("refuses to confirm when the caller's last words were not a yes", async () => {
    const c = customers[5];
    const k = await verifiedCall(c, { transcript: "agent: Shall I block it?\nuser: nahi, ruko" });
    const p = await k.tool("prepare_card_action", { action: "temp_block", card_kind: "debit" });
    await sleep(1100);
    const r = await k.tool("confirm_card_action", { action_id: p.actionId });
    expect(r).toMatchObject({ ok: false, code: "NO_CLEAR_YES" });
  });

  it("refuses an action id from a different call", async () => {
    const [a, b] = [customers[6], customers[7]];
    const ka = await verifiedCall(a);
    const p = await ka.tool("prepare_card_action", { action: "temp_block", card_kind: "debit" });
    const kb = await verifiedCall(b);
    await sleep(1100);
    const r = await kb.tool("confirm_card_action", { action_id: p.actionId });
    expect(r).toMatchObject({ ok: false, code: "UNKNOWN_ACTION" });
  });

  it("refuses an expired action", async () => {
    const c = customers[8];
    const k = await verifiedCall(c);
    const p = await k.tool("prepare_card_action", { action: "temp_block", card_kind: "debit" });
    await db.update(pendingActions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(pendingActions.id, p.actionId as string));
    const r = await k.tool("confirm_card_action", { action_id: p.actionId });
    expect(r).toMatchObject({ ok: false, code: "ACTION_EXPIRED" });
  });

  it("needs a second, different check for a permanent block", async () => {
    const c = customers[9];
    const k = await verifiedCall(c);
    const p1 = await k.tool("prepare_card_action", { action: "perm_block", card_kind: "debit" });
    expect(p1).toMatchObject({ ok: false, code: "EXTRA_CHECK_REQUIRED" });

    const same = await k.tool("verify_customer", { factor: "debit_card_last4", value: c.debitCard.cardLast4 });
    expect(same).toMatchObject({ ok: false, code: "FACTOR_ALREADY_USED" });

    const v2 = await k.tool("verify_customer", { factor: "account_last4", value: c.accounts[0].accountNumber.slice(-4) });
    expect(v2).toMatchObject({ ok: true, authLevel: 2 });
    const p2 = await k.tool("prepare_card_action", { action: "perm_block", card_kind: "debit" });
    expect(p2).toMatchObject({ ok: true, confirmation: "read_back" });
    await sleep(1100);
    expect(await k.tool("confirm_card_action", { action_id: p2.actionId })).toMatchObject({ ok: true, status: "perm_blocked" });
  });

  it("never unblocks or re-enables on a call, even fully verified", async () => {
    const c = customers[10];
    const k = await verifiedCall(c);
    await k.tool("verify_customer", { factor: "account_last4", value: c.accounts[0].accountNumber.slice(-4) });
    for (const action of ["unblock", "enable_ecom", "enable_pos", "enable_atm"]) {
      const r = await k.tool("prepare_card_action", { action, card_kind: "debit" });
      expect(r).toMatchObject({ ok: false, code: "NOT_ALLOWED_ON_CALL" });
    }
  });

  it("turns off online payments on a debit card, and refuses channel controls on credit cards", async () => {
    const c = find(customers, (x) => x.debitCard.ecom && !!x.creditCard);
    const k = await verifiedCall(c, { transcript: "user: yes please" });
    const p = await k.tool("prepare_card_action", { action: "disable_ecom", card_kind: "debit" });
    await sleep(1100);
    expect(await k.tool("confirm_card_action", { action_id: p.actionId })).toMatchObject({ ok: true, ecomEnabled: false });
    expect(await k.tool("prepare_card_action", { action: "disable_ecom", card_kind: "credit" })).toMatchObject({ ok: false, code: "NOT_SUPPORTED" });
  });
});

describe("journeys", () => {
  it("asks which account when the customer has several", async () => {
    const c = find(customers, (x) => x.accounts.length > 1);
    const k = await verifiedCall(c);
    const r = await k.tool("get_recent_transactions");
    expect(r).toMatchObject({ ok: false, code: "ACCOUNT_AMBIGUOUS" });
    const r2 = await k.tool("get_recent_transactions", { account_last4: c.accounts[1].accountNumber.slice(-4) });
    expect(r2.ok).toBe(true);
    expect((r2.transactions as unknown[]).length).toBeLessThanOrEqual(5);
  });

  it("returns loan EMI details", async () => {
    const c = find(customers, (x) => !!x.loan);
    const k = await verifiedCall(c);
    const r = await k.tool("get_loan_details");
    expect(r).toMatchObject({ ok: true, loans: [{ emisLeft: c.loan!.emisLeft }] });
  });

  it("hands over with verified status so the human does not re-verify", async () => {
    const c = customers[11];
    const k = await verifiedCall(c, { language: "Hinglish" });
    const r = await k.tool("transfer_to_human", { department: "fraud_disputes", reason: "unknown charge", summary: "Caller reports a charge they did not make." });
    expect(r).toMatchObject({ ok: true, transferred: true, department: "fraud_disputes" });
    expect(String(r.summaryForAgent)).toMatch(/do not re-verify/);
    expect(String(r.summaryForAgent)).toMatch(/Hinglish/);
  });

  it("rejects bad input instead of guessing", async () => {
    const c = customers[12];
    const k = await verifiedCall(c);
    expect(await k.tool("prepare_card_action", { action: "explode", card_kind: "debit" })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
  });

  it("marks every reply as simulated", async () => {
    const r = await call(db, customers[0].mobile).tool("get_call_status");
    expect(r.simulated).toBe(true);
  });
});
