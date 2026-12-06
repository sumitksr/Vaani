import { beforeAll, describe, expect, it } from "vitest";
import { POST } from "../src/app/api/tools/[tool]/route";
import { setDbForTests } from "../src/lib/db/client";
import { flattenInput } from "../src/lib/tools/input";
import { freshBank } from "./helpers";

describe("flattenInput", () => {
  it("keeps a flat body", () => {
    expect(flattenInput({ interaction_id: "a", value: "1234" })).toEqual({ interaction_id: "a", value: "1234" });
  });
  it("unwraps arguments / parameters objects, including JSON strings", () => {
    expect(flattenInput({ arguments: { interaction_id: "a" } })).toEqual({ interaction_id: "a" });
    expect(flattenInput({ parameters: '{"interaction_id":"b"}' })).toEqual({ interaction_id: "b" });
  });
  it("merges query parameters under the body", () => {
    expect(flattenInput({ value: "1" }, { interaction_id: "q", value: "0" })).toEqual({ interaction_id: "q", value: "1" });
  });
});

describe("tool endpoint input formats", () => {
  beforeAll(async () => {
    process.env.TOOL_API_KEY = "test-key-123";
    setDbForTests((await freshBank()).db);
  });

  const send = (body: string, contentType: string, query = "") =>
    POST(
      new Request(`http://x/api/tools/verify_customer${query}`, {
        method: "POST",
        headers: { "content-type": contentType, authorization: "Bearer test-key-123" },
        body,
      }),
      { params: Promise.resolve({ tool: "verify_customer" }) },
    ).then((r) => r.json());

  it("accepts numbers for digits and wrapped arguments", async () => {
    // Suresh Khan: mobile 9100104729, debit card ending 5263
    const r = await send(JSON.stringify({ arguments: { interaction_id: 101, caller_number: 9100104729, factor: "debit_card_last4", value: 5263 } }), "application/json");
    expect(r).toMatchObject({ ok: true, verified: true });
  });

  it("accepts a form-encoded body", async () => {
    const r = await send("interaction_id=form-1&caller_number=9100104729&factor=debit_card_last4&value=5263", "application/x-www-form-urlencoded");
    expect(r).toMatchObject({ ok: true, verified: true });
  });

  it("names the fields it received when interaction_id is missing", async () => {
    const r = await send(JSON.stringify({ call: { id: "x" }, value: "5263" }), "application/json");
    expect(r).toMatchObject({ ok: false, code: "BAD_CONTEXT", received: { body_fields: ["call", "value"] } });
    expect(JSON.stringify(r)).not.toContain("5263");
  });
});

describe("agent_text", () => {
  it("summarises success and refusals in one field", async () => {
    const { db } = await freshBank();
    const { runTool } = await import("../src/lib/tools/registry");
    const denied = await runTool(db, "get_account_balances", { interaction_id: "t-1", caller_number: "9100104729" });
    expect(denied.agent_text).toMatch(/^NOT DONE .*NOT_VERIFIED.*next_step/);
    const ok = await runTool(db, "verify_customer", { interaction_id: "t-1", caller_number: "9100104729", factor: "debit_card_last4", value: "5263" });
    expect(ok.agent_text).toMatch(/^SUCCESS .*"firstName":"Suresh"/);
  });
});

describe("field values wrapped in objects", () => {
  it("uses the inner value of {value: ...}", () => {
    expect(flattenInput({ interaction_id: { value: "abc" }, value: { value: 5263 } })).toEqual({ interaction_id: "abc", value: 5263 });
  });
});
