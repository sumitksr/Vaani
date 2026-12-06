/** Walks one Hinglish lost-card call against the local database and prints each reply. */
import { getDb } from "../src/lib/db/client";
import { generateMockCustomers } from "../src/lib/mock/generate";
import { runTool, type ToolName } from "../src/lib/tools/registry";

async function main() {
  const db = await getDb();
  const c = generateMockCustomers()[20];
  const base = { interaction_id: `smoke-${Date.now()}`, caller_number: `+91${c.mobile}`, language: "Hinglish" };
  const step = async (name: ToolName, args: Record<string, unknown> = {}) => {
    const r = await runTool(db, name, { ...base, ...args });
    console.log(`\n> ${name} ${JSON.stringify(args)}\n${JSON.stringify(r, null, 1)}`);
    return r;
  };
  await step("get_account_balances");
  await step("verify_customer", { factor: "debit_card_last4", value: c.debitCard.cardLast4 });
  await step("get_account_balances");
  const p = await step("prepare_card_action", { action: "temp_block", card_kind: "debit" });
  await new Promise((r) => setTimeout(r, 1200));
  await step("confirm_card_action", { action_id: p.actionId, transcript: "agent: Block kar doon?\nuser: haan" });
  await step("prepare_card_action", { action: "unblock", card_kind: "debit" });
  await step("end_call", { outcome: "resolved" });
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
