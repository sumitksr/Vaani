import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { decideAppApproval, getAppApproval } from "../src/lib/control/actions";
import { classifyReply } from "../src/lib/control/affirm";
import { maskLongNumbers } from "../src/lib/control/format";
import type { DB } from "../src/lib/db/client";
import { callSessions, creditCards, debitCards, fixedDeposits, loans, pendingActions } from "../src/lib/db/schema";
import type { MockCustomer } from "../src/lib/mock/generate";
import { loadCall, loadReport, percentile } from "../src/lib/ops/calls";
import { estimateMaturityValue, likelyReasons } from "../src/lib/tools/bank";
import { call, find, freshBank, sleep } from "./helpers";

let db: DB;
let customers: MockCustomer[];
beforeAll(async () => {
  ({ db, customers } = await freshBank());
});

async function verified(c: MockCustomer) {
  const k = call(db, c.mobile);
  expect(await k.tool("verify_customer", { factor: "debit_card_last4", value: c.debitCard.cardLast4 })).toMatchObject({ ok: true });
  return k;
}
const sessionOf = async (interactionId: string) => (await db.select().from(callSessions).where(eq(callSessions.interactionId, interactionId)))[0];
const requestsOf = async (interactionId: string) => db.select().from(pendingActions).where(eq(pendingActions.sessionId, (await sessionOf(interactionId)).id));
const debitOf = async (c: MockCustomer) => (await db.select().from(debitCards).where(eq(debitCards.cifId, c.cifId)))[0];
const setDebit = (c: MockCustomer, v: Partial<typeof debitCards.$inferInsert>) => db.update(debitCards).set(v).where(eq(debitCards.cifId, c.cifId));

describe("approval in the simulated app", () => {
  it("sends a request without giving the model its id, and changes nothing until approved", async () => {
    const c = customers[20];
    await setDebit(c, { status: "temp_blocked" });
    const k = await verified(c);
    const r = await k.tool("prepare_card_action", { action: "unblock", card_kind: "debit" });
    expect(r).toMatchObject({ ok: false, code: "NOT_ALLOWED_ON_CALL", appRequest: "sent" });
    await k.tool("prepare_card_action", { action: "unblock", card_kind: "debit" }); // asking twice doesn't create two
    const requests = await requestsOf(k.interactionId);
    expect(requests).toHaveLength(1);
    expect(JSON.stringify(r)).not.toContain(requests[0].id);
    // Even with the id, the call itself can't run it.
    expect(await k.tool("confirm_card_action", { action_id: requests[0].id })).toMatchObject({ ok: false });
    expect((await debitOf(c)).status).toBe("temp_blocked");

    expect(await decideAppApproval(db, requests[0].id, true)).toBe("executed");
    expect((await debitOf(c)).status).toBe("active");
    expect(await decideAppApproval(db, requests[0].id, true)).toBe("unavailable");
  });

  it("turns a channel back on, and leaves it off when declined or expired", async () => {
    const c = customers[21];
    await setDebit(c, { ecomEnabled: false, posEnabled: false, atmEnabled: false });
    const k = await verified(c);
    for (const action of ["enable_ecom", "enable_pos", "enable_atm"]) await k.tool("prepare_card_action", { action, card_kind: "debit" });
    const by = Object.fromEntries((await requestsOf(k.interactionId)).map((r) => [r.action, r.id]));
    expect(await decideAppApproval(db, by.enable_ecom, true)).toBe("executed");
    expect(await decideAppApproval(db, by.enable_pos, false)).toBe("declined");
    await db.update(pendingActions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(pendingActions.id, by.enable_atm));
    expect(await decideAppApproval(db, by.enable_atm, true)).toBe("unavailable");
    expect((await getAppApproval(db, by.enable_atm))?.status).toBe("expired");
    expect(await debitOf(c)).toMatchObject({ ecomEnabled: true, posEnabled: false, atmEnabled: false });
  });

  it("never revives a permanently blocked card, even if blocked after the request", async () => {
    const c = customers[22];
    await setDebit(c, { status: "temp_blocked" });
    const k = await verified(c);
    await k.tool("prepare_card_action", { action: "unblock", card_kind: "debit" });
    const [req] = await requestsOf(k.interactionId);
    await setDebit(c, { status: "perm_blocked" });
    expect(await decideAppApproval(db, req.id, true)).toBe("failed");
    expect((await debitOf(c)).status).toBe("perm_blocked");
    expect(await k.tool("prepare_card_action", { action: "unblock", card_kind: "debit" })).toMatchObject({ appRequest: "not_possible" });
  });

  it("sends nothing for an unverified caller", async () => {
    const k = call(db, customers[23].mobile);
    expect(await k.tool("prepare_card_action", { action: "unblock", card_kind: "debit" })).toMatchObject({ code: "NOT_ALLOWED_ON_CALL", appRequest: "not_sent" });
    expect(await requestsOf(k.interactionId)).toHaveLength(0);
  });

  it("does not open an ordinary on-call action on the approval page", async () => {
    const k = await verified(customers[24]);
    const p = await k.tool("prepare_card_action", { action: "temp_block", card_kind: "debit" });
    expect(await getAppApproval(db, p.actionId as string)).toBeNull();
    expect(await decideAppApproval(db, p.actionId as string, true)).toBe("unavailable");
    expect(await getAppApproval(db, "not-an-id")).toBeNull();
  });
});

describe("answers", () => {
  it("estimates FD value at maturity with quarterly compounding", () => {
    expect(estimateMaturityValue(100000, 8, 365)).toBeCloseTo(108243.22, 2);
    expect(estimateMaturityValue(100000, 8, -3)).toBe(100000);
  });

  it("hints at why a caller may be calling, without amounts", async () => {
    const c = find(customers, (x) => !!x.loan && !!x.creditCard && !!x.fd);
    await setDebit(c, { status: "active" });
    await db.update(loans).set({ emiDueDate: "2026-12-16" }).where(eq(loans.cifId, c.cifId));
    await db.update(creditCards).set({ dueDate: "2026-11-01" }).where(eq(creditCards.cifId, c.cifId));
    await db.update(fixedDeposits).set({ maturityDate: "2028-01-01" }).where(eq(fixedDeposits.cifId, c.cifId));
    expect(await likelyReasons(db, c.cifId, new Date("2026-12-13T06:00:00Z"))).toEqual([{ topic: "emi_due", inDays: 3 }]);
  });

  it.each([
    ["होय, करा", "yes"], ["नको", "no"], ["હા, કરી દો", "yes"], ["ના", "no"], ["ਹਾਂ ਜੀ", "yes"], ["ਨਹੀਂ", "no"],
    ["ஆமாம்", "yes"], ["வேண்டாம்", "no"], ["na", "no"], ["kar do na", "yes"], ["not ok", "no"], ["हाँ, कर दीजिए", "yes"], ["जी नहीं", "no"],
  ])("reads %s as %s", (text, want) => {
    expect(classifyReply(text)).toBe(want);
  });

  it("masks long numbers but keeps amounts and last-4s", () => {
    expect(maskLongNumbers("card 4111 1111 1111 4821, ₹1,50,000, ending 4821")).toBe("card [number ending 4821], ₹1,50,000, ending 4821");
  });
});

describe("reporting", () => {
  it("derives intent, friction and unsolved needs from the audit trail", async () => {
    const c = customers[25];
    const k = call(db, c.mobile, { language: "Hindi" });
    const wrong = c.debitCard.cardLast4 === "0000" ? "1111" : "0000";
    await k.tool("verify_customer", { factor: "debit_card_last4", value: wrong });
    await k.tool("verify_customer", { factor: "debit_card_last4", value: c.debitCard.cardLast4 });
    await k.tool("get_loan_details");
    await k.tool("transfer_to_human", { department: "loans", reason: "foreclosure", summary: "Wants to close the loan, call 9876543210 back." });
    await k.tool("end_call", { unresolved_need: "loan foreclosure", mood: "frustrated", clarifications: "2" });

    const { id } = await sessionOf(k.interactionId);
    const one = (await loadCall(db, id))!;
    expect(one.call).toMatchObject({ intents: ["Loan & EMI", "Human help"], state: "transferred", unresolvedNeed: "loan foreclosure", score: 2 + 2 + 3 + 3 + 4 });
    expect(one.call.caller).toBe(`••••${c.mobile.slice(-4)}`);
    expect(JSON.stringify(one)).not.toContain("9876543210");
    expect(JSON.stringify(one)).not.toContain(c.mobile);

    const report = await loadReport(db);
    expect(report.unresolved.map((u) => u.need)).toContain("loan foreclosure");
    expect(report.journeys.find((j) => j.intent === "Loan & EMI")?.transfers).toBe(1);
  });

  it("reports why a call went to a person", async () => {
    const k = call(db, customers[27].mobile);
    expect(await k.tool("transfer_to_human", { department: "loans", reason: "asked for a person", summary: "Wants the loans team.", trigger: "caller_asked" })).toMatchObject({ transferred: true });
    const one = (await loadCall(db, (await sessionOf(k.interactionId)).id))!;
    expect(one.call.transfer).toEqual({ trigger: "caller_asked", connected: true, callbackDepartment: null });
    expect((await loadReport(db)).transferReasons.find((t) => t.trigger === "caller_asked")?.calls).toBe(1);
  });

  it("notes a callback when nobody picks up, and stops counting it as transferred", async () => {
    const k = call(db, customers[28].mobile);
    const args = { department: "cards", reason: "card issue", summary: "Needs help with a card." };
    await k.tool("transfer_to_human", args);
    const before = (await loadReport(db)).totals.transferred;
    const r = await k.tool("transfer_to_human", { ...args, forward_failed: "true" });
    expect(r).toMatchObject({ ok: true, transferred: false, callbackRequested: true });
    expect(JSON.stringify(r)).not.toContain(customers[28].mobile);
    await k.tool("end_call", { outcome: "transferred" });
    const { id } = await sessionOf(k.interactionId);
    expect((await loadCall(db, id))!.call.state).toBe("failed");
    const report = await loadReport(db);
    expect(report.totals.transferred).toBe(before - 1);
    expect(report.unresolved.find((u) => u.id === id)?.need).toBe("Call back: cards");
  });

  it("promises no callback to a hidden number", async () => {
    const k = call(db, null);
    const args = { department: "general", reason: "asked", summary: "Wants a person." };
    await k.tool("transfer_to_human", args);
    expect(await k.tool("transfer_to_human", { ...args, forward_failed: true })).toMatchObject({ transferred: false, callbackRequested: false });
  });

  it("never lets a wrong extra stop a transfer", async () => {
    const k = call(db, customers[29].mobile);
    // forward_failed before any transfer is a model mistake: transfer normally.
    expect(await k.tool("transfer_to_human", { department: "general", reason: "asked", summary: "Wants a person.", trigger: "because", forward_failed: true })).toMatchObject({ ok: true, transferred: true });
  });

  it("still closes the call when the reporting extras are nonsense", async () => {
    const k = await verified(customers[26]);
    expect(await k.tool("end_call", { outcome: "resolved", mood: "purple", clarifications: "lots", unresolved_need: "" })).toMatchObject({ ok: true, ended: true });
  });

  it("computes percentiles", () => {
    expect(percentile([], 95)).toBeNull();
    expect(percentile([5, 1, 3, 2, 4], 50)).toBe(3);
    expect(percentile([1, 2, 3, 4, 100], 95)).toBe(100);
  });
});

describe("asking to unblock before being verified", () => {
  it("tells the agent to verify, then sends the request on the same call", async () => {
    const c = customers[40];
    const blocker = call(db, c.mobile);
    await blocker.tool("verify_customer", { factor: "debit_card_last4", value: c.debitCard.cardLast4 });
    const p = await blocker.tool("prepare_card_action", { action: "temp_block", card_kind: "debit" });
    await sleep(1100);
    expect(await blocker.tool("confirm_card_action", { action_id: p.actionId })).toMatchObject({ ok: true });

    const k = call(db, c.mobile);
    const first = await k.tool("prepare_card_action", { action: "unblock", card_kind: "debit" });
    expect(first).toMatchObject({ appRequest: "not_sent" });
    expect(first.next_step).toContain("verify_customer");
    await k.tool("verify_customer", { factor: "debit_card_last4", value: c.debitCard.cardLast4 });
    expect(await k.tool("prepare_card_action", { action: "unblock", card_kind: "debit" })).toMatchObject({ appRequest: "sent" });
  });
});
