import { beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { looksMisheard, readDigits } from "../src/lib/control/digits";
import type { DB } from "../src/lib/db/client";
import { auditEvents } from "../src/lib/db/schema";
import type { MockCustomer } from "../src/lib/mock/generate";
import { call, find, freshBank } from "./helpers";

let db: DB;
let customers: MockCustomer[];
beforeAll(async () => {
  ({ db, customers } = await freshBank());
});

describe("spoken digits", () => {
  it.each([
    ["4861", "4861"], ["48 61", "4861"], ["card do 4861", "4861"], ["४८६१", "4861"], ["૪૮૬૧", "4861"], ["੪੮੬੧", "4861"], ["௪௮௬௧", "4861"],
    ["four eight six one", "4861"], ["Chaar aath chhe ek", "4861"], ["चार आठ छह एक", "4861"], ["चार आठ छः एक", "4861"],
    ["double four six one", "4461"], ["zero zero one seven", "0017"], ["4 aath 6 ek", "4861"], ["nahi pata", ""],
  ])("reads %s", (heard, want) => expect(readDigits(heard)).toBe(want));

  it("spots a likely mishearing", () => {
    expect(looksMisheard("4871", "4861")).toBe(true);
    expect(looksMisheard("8461", "4861")).toBe(true);
    expect(looksMisheard("1234", "4861")).toBe(false);
    expect(looksMisheard("4861", "4861")).toBe(false);
  });
});

describe("identity check on a bad line", () => {
  const withCards = () => find(customers, (c) => !!c.creditCard && c.creditCard.cardLast4 !== c.debitCard.cardLast4);
  const failures = async (interactionId: string) =>
    (await db.select().from(auditEvents).where(eq(auditEvents.interactionId, interactionId))).filter((e) => e.kind === "auth" && e.outcome === "denied");

  it("does not count unclear digits as wrong answers", async () => {
    const c = withCards();
    const k = call(db, c.mobile);
    for (const value of ["48", "48611", "pata nahi"]) {
      expect(await k.tool("verify_customer", { factor: "debit_card_last4", value })).toMatchObject({ ok: false, code: "INVALID_INPUT" });
    }
    expect(await failures(k.interactionId)).toHaveLength(0);
    expect(await k.tool("verify_customer", { factor: "debit_card_last4", value: [...c.debitCard.cardLast4].join(" ") })).toMatchObject({ verified: true });
  });

  it("still refuses digits of another card, and records why without telling the agent", async () => {
    const c = withCards();
    const k = call(db, c.mobile);
    const r = await k.tool("verify_customer", { factor: "debit_card_last4", value: c.creditCard!.cardLast4 });
    expect(r).toMatchObject({ ok: false, code: "CHECK_FAILED", attemptsLeft: 2 });
    expect(JSON.stringify(r)).not.toContain("another_number");
    const [f] = await failures(k.interactionId);
    expect(f.details.likelyCause).toBe("another_number");
    expect(JSON.stringify(f.details)).not.toContain(c.creditCard!.cardLast4);
  });
});
