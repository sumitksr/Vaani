import { randomUUID } from "node:crypto";
import { createPgliteDb, type DB } from "../src/lib/db/client";
import { generateMockCustomers, type MockCustomer } from "../src/lib/mock/generate";
import { seedBank } from "../src/lib/mock/seed";
import { runTool, type ToolName } from "../src/lib/tools/registry";

export async function freshBank() {
  const db = await createPgliteDb(); // in-memory
  const customers = generateMockCustomers();
  await seedBank(db, customers);
  return { db, customers };
}

/** One simulated phone call: every tool call shares an interaction id and caller number. */
export function call(db: DB, callerNumber: string | null, extra: Record<string, unknown> = {}) {
  const interactionId = `test-${randomUUID()}`;
  return {
    interactionId,
    tool: (name: ToolName, args: Record<string, unknown> = {}) =>
      runTool(db, name, { interaction_id: interactionId, caller_number: callerNumber, ...extra, ...args }),
  };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const find = (cs: MockCustomer[], pred: (c: MockCustomer) => boolean) => {
  const c = cs.find(pred);
  if (!c) throw new Error("no mock customer matches");
  return c;
};
