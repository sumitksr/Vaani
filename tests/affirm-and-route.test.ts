import { beforeAll, describe, expect, it } from "vitest";
import { POST } from "../src/app/api/tools/[tool]/route";
import { classifyReply, lastCallerUtterance } from "../src/lib/control/affirm";
import { setDbForTests } from "../src/lib/db/client";
import { freshBank } from "./helpers";

describe("spoken yes / no", () => {
  it.each([
    ["haan", "yes"],
    ["haan ji kar do", "yes"],
    ["kar do na", "yes"],
    ["yes please", "yes"],
    ["bilkul", "yes"],
    ["हाँ कर दो", "yes"],
    ["nahi", "no"],
    ["abhi nahi", "no"],
    ["no wait", "no"],
    ["ruko", "no"],
    ["what is my balance", "unclear"],
  ])("%s → %s", (text, expected) => {
    expect(classifyReply(text)).toBe(expected);
  });

  it("finds the caller's last line in a labelled transcript", () => {
    expect(lastCallerUtterance("user: block my card\nagent: Confirm?\nuser: haan")).toBe("haan");
    expect(lastCallerUtterance("no labels here")).toBeNull();
  });
});

describe("HTTP endpoint", () => {
  beforeAll(async () => {
    process.env.TOOL_API_KEY = "test-key-123";
    setDbForTests((await freshBank()).db);
  });

  const req = (tool: string, body: unknown, key?: string) =>
    POST(
      new Request(`http://x/api/tools/${tool}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ tool }) },
    );

  it("rejects calls without the API key", async () => {
    expect((await req("get_call_status", { interaction_id: "a" })).status).toBe(401);
    expect((await req("get_call_status", { interaction_id: "a" }, "wrong-key-123")).status).toBe(401);
  });

  it("answers with the right key", async () => {
    const res = await req("get_call_status", { interaction_id: "b", caller_number: "9100104729" }, "test-key-123");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, simulated: true, verified: false });
  });

  it("404s unknown tools", async () => {
    expect((await req("drop_tables", { interaction_id: "c" }, "test-key-123")).status).toBe(404);
  });
});
