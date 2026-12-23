import { z } from "zod";
import type { DB } from "../db/client";
import { cancelCardAction, confirmCardAction, prepareCardAction } from "../control/actions";
import { transferToHuman } from "../control/handoff";
import { CARD_ACTIONS, KNOWLEDGE_FACTORS, POLICY } from "../control/policy";
import { audit, ensureSession, requireAuth, ToolError, type CallContext, type Session } from "../control/session";
import { verifyCustomer } from "../control/verify";
import { callSessions } from "../db/schema";
import { eq } from "drizzle-orm";
import { getRates, RATE_TOPICS } from "../kb/rates";
import { searchBankInfo } from "../kb/search";
import * as bank from "./bank";
import { readDigits } from "../control/digits";
import { maskLongNumbers } from "../control/format";

/**
 * Every tool the voice agent can call. The request body is flat JSON:
 * call context the platform fills in (interaction_id, caller_number, ...)
 * plus the tool's own arguments, which the model fills in.
 */

/** Platforms send numbers as numbers and unset fields as "": normalise both. */
const blankToUndefined = (v: unknown) => (v === "" || v === null ? undefined : v);
const asText = (v: unknown) => (typeof v === "number" ? String(v) : blankToUndefined(v));
const text = <S extends z.ZodType>(s: S) => z.preprocess(asText, s);

const contextSchema = z.object({
  interaction_id: text(z.string().min(1)),
  caller_number: text(z.string().optional()),
  channel: z.preprocess(blankToUndefined, z.enum(["phone", "web"]).optional()),
  language: text(z.string().optional()),
  transcript: text(z.string().optional()),
});

interface ToolDef<S extends z.ZodType> {
  description: string;
  args: S;
  run: (db: DB, session: Session, ctx: CallContext, args: z.infer<S>) => Promise<Record<string, unknown>>;
}
const tool = <S extends z.ZodType>(d: ToolDef<S>) => d;
/** Shape check for the registry; arguments are checked per tool by `tool()`. */
type AnyTool = { description: string; args: z.ZodType; run: (...a: never[]) => Promise<Record<string, unknown>> };

// "0068" may arrive as the number 68: pad it back to 4 digits. Spoken digits may arrive as words.
// Anything that is not 4 digits is refused here, before the identity check, so it never costs an attempt.
const last4Arg = z.preprocess(
  (v) => (typeof v === "number" ? String(v).padStart(4, "0") : typeof v === "string" ? readDigits(v) : v),
  z.string().regex(/^\d{4}$/, "exactly 4 digits are needed. Ask the caller to say them one at a time; this did not count as a wrong answer"),
);
/** A bad optional value must not block an answer, so it is dropped. "₹2,00,000" and "200000" both work. */
const optionalNumber = (max: number) =>
  z.preprocess((v) => (typeof v === "string" ? (v.replace(/[^\d.]/g, "") ? Number(v.replace(/[^\d.]/g, "")) : undefined) : blankToUndefined(v)), z.number().positive().max(max).optional()).catch(undefined);
const withData = (fn: (db: DB, cifId: string) => Promise<Record<string, unknown>>) =>
  tool({
    description: "",
    args: z.object({}),
    run: async (db, session) => fn(db, requireAuth(session, POLICY.dataAuthLevel)),
  });

export const TOOLS = {
  get_call_status: tool({
    description: "Whether the caller is verified, the verification level, and whether the session is locked. Call it if unsure what is allowed.",
    args: z.object({}),
    run: async (_db, s) => ({ verified: s.authLevel >= 1, authLevel: s.authLevel, locked: s.locked, callerIdPresent: !!s.callerNumber }),
  }),

  verify_customer: tool({
    description: "Check the caller's identity with one knowledge factor (last 4 digits of their debit card, credit card or a savings account). Identity comes from the caller ID; never ask for name, PIN, OTP, CVV or password.",
    args: z.object({ factor: z.enum(KNOWLEDGE_FACTORS), value: last4Arg }),
    run: async (db, s, _ctx, a) => {
      const { session, customer } = await verifyCustomer(db, s, a.factor, a.value);
      const reply = { verified: true, authLevel: session.authLevel, firstName: customer.name.split(" ")[0] };
      if (session.authLevel > 1) return reply;
      // A nice-to-have: never let it break verification.
      const mayBeCallingAbout = await bank.likelyReasons(db, customer.cifId).catch(() => []);
      if (!mayBeCallingAbout.length) return reply;
      return { ...reply, mayBeCallingAbout, hint: "If the caller has not said what they need, ask once whether it is about the first topic. If they already told you, ignore this." };
    },
  }),

  get_account_balances: { ...withData(bank.accountBalances), description: "Savings account balances (type, last 4 digits, balance) and the minimum balance rule for each account type." },
  get_fixed_deposits: { ...withData(bank.fixedDepositDetails), description: "Fixed deposit balance, interest rate, maturity date and estimated value at maturity." },
  get_loan_details: { ...withData(bank.loanDetails), description: "Loan outstanding, EMI amount, EMIs paid and left, next EMI due date." },
  get_credit_card: { ...withData(bank.creditCardDetails), description: "Credit card outstanding, limit, available limit, bill date and payment due date." },
  get_debit_card: { ...withData(bank.debitCardDetails), description: "Debit card status and whether online, shop (POS) and ATM use are on or off." },
  get_relationship_summary: { ...withData(bank.relationshipSummary), description: "Overview of all products the customer holds: totals in savings, FDs, loans and cards, the account with the highest balance, and anything due in the next 7 days." },

  search_bank_info: tool({
    description: "Search AU Bank's product documents: accounts, deposits, loans, insurance, mutual funds, 3-in-1 account. Features, eligibility, documents, how to apply. Public: no verification needed. Never answer product questions from memory.",
    args: z.object({ query: text(z.string().min(2).max(300)).describe("The question in a few ENGLISH keywords, including the product name, whatever language the caller speaks. Example: 'home loan documents required'.") }),
    run: async (db, _s, _ctx, a) => searchBankInfo(db, a.query),
  }),

  get_rates: tool({
    description: "Exact interest rates, fees, charges and minimum balance from the bank's rate sheet. Public: no verification needed. Always use this for any rate or fee; never say one from memory.",
    args: z.object({
      topic: z.enum(RATE_TOPICS),
      item: text(z.string().max(80).optional()).describe("Product name in English, such as 'personal loan', 'Zenith Plus' or 'Royale'. Leave empty for all."),
      tenure_months: optionalNumber(1000).describe("Deposit length in months. One year = 12."),
      tenure_days: optionalNumber(40_000).describe("Deposit length in days, if the caller said days."),
      amount: optionalNumber(1e12).describe("Amount in rupees. 2 lakh = 200000."),
      senior_citizen: z.preprocess((v) => (v === "true" || v === true ? true : v === "false" || v === false ? false : undefined), z.boolean().optional()).describe("true if the caller says they are 60 or older."),
    }),
    run: async (_db, _s, _ctx, a) => getRates(a),
  }),

  get_recent_transactions: tool({
    description: "Savings account transactions up to today, newest first. Filters answer questions like 'was my salary credited', 'UPI spend this week', 'debits above 5000', 'a 799 debit'. Without a filter, pass account_last4 if the customer has more than one account.",
    args: z.object({
      account_last4: z.preprocess(blankToUndefined, last4Arg.optional()),
      limit: z.preprocess((v) => (v === "" ? undefined : typeof v === "string" ? Number(v) : v), z.number().int().min(1).max(5).optional()),
      type: z.preprocess(blankToUndefined, z.enum(["credit", "debit"]).optional()).catch(undefined),
      category: z.preprocess(blankToUndefined, z.enum(bank.TXN_CATEGORIES).optional()).catch(undefined),
      days: optionalNumber(400).describe("Only the last N days. This week = 7."),
      min_amount: optionalNumber(1e12).describe("Only amounts of at least this many rupees."),
      amount: optionalNumber(1e12).describe("The amount the caller remembers; finds amounts close to it."),
    }),
    run: async (db, s, _ctx, a) => bank.recentTransactions(db, requireAuth(s, POLICY.dataAuthLevel), {
      accountLast4: a.account_last4, limit: a.limit, type: a.type, category: a.category, days: a.days, minAmount: a.min_amount, amount: a.amount,
    }),
  }),

  prepare_card_action: tool({
    description:
      "Step 1 of any card change. Actions: temp_block, perm_block, disable_ecom, disable_pos, disable_atm (and unblock / enable_*, which never run on a call: a verified caller gets an approval request in their app instead). Returns an action_id and a summary to read back. Nothing changes until confirm_card_action.",
    args: z.object({ action: z.enum(CARD_ACTIONS), card_kind: z.enum(["debit", "credit"]), card_last4: z.preprocess(blankToUndefined, last4Arg.optional()) }),
    run: async (db, s, _ctx, a) => prepareCardAction(db, s, a.action, a.card_kind, a.card_last4),
  }),

  confirm_card_action: tool({
    description: "Step 2: run a prepared card action after the caller clearly said yes to the read-back. Report the result only from this tool's reply.",
    args: z.object({ action_id: z.string().uuid() }),
    run: async (db, s, ctx, a) => confirmCardAction(db, s, ctx, a.action_id),
  }),

  cancel_card_action: tool({
    description: "Cancel a prepared card action if the caller says no or changes their mind.",
    args: z.object({ action_id: z.string().uuid() }),
    run: async (db, s, _ctx, a) => cancelCardAction(db, s, a.action_id),
  }),

  transfer_to_human: tool({
    description: "Transfer to a human team with a short summary. Use for unsupported, sensitive or complex requests, fraud or disputes, repeated misunderstanding, frustration, or when the caller asks for a person. If forwarding the call fails twice, call it again with forward_failed = true to note a callback.",
    args: z.object({
      department: z.enum(POLICY.departments),
      reason: z.string().min(2).max(200),
      summary: z.string().min(5).max(600),
      // Extras: a bad value is dropped, so it can never stop a transfer.
      trigger: z.preprocess(blankToUndefined, z.enum(POLICY.transferTriggers).optional()).catch(undefined).describe("Why the call needs a person."),
      forward_failed: z.preprocess((v) => v === true || v === "true", z.boolean()).describe("true only if the call was already transferred and forwarding failed twice."),
    }),
    run: async (db, s, _ctx, a) => transferToHuman(db, s, a.department, a.reason, a.summary, { trigger: a.trigger, forwardFailed: a.forward_failed }),
  }),

  end_call: tool({
    description: "Record how the call ended. Also pass unresolved_need (a few words, no names or numbers) if something could not be solved, mood, and clarifications (how many times you had to ask again).",
    args: z.object({
      outcome: z.preprocess(blankToUndefined, z.enum(["resolved", "transferred", "abandoned", "failed"]).optional()),
      // Reporting extras: a bad value is dropped, so it can never stop a call from being closed.
      unresolved_need: text(z.string().max(300).optional()).catch(undefined),
      mood: z.preprocess(blankToUndefined, z.enum(["calm", "confused", "frustrated"]).optional()).catch(undefined),
      clarifications: z.preprocess((v) => (blankToUndefined(v) === undefined ? undefined : Number(v)), z.number().int().min(0).max(50).optional()).catch(undefined),
    }),
    run: async (db, s, _ctx, a) => {
      await db
        .update(callSessions)
        .set({ status: "ended", endedAt: new Date(), outcome: s.outcome ?? a.outcome ?? "resolved" })
        .where(eq(callSessions.id, s.id));
      await audit(db, s, { kind: "session", outcome: "ok", details: {
        event: "ended", outcome: s.outcome ?? a.outcome ?? "resolved",
        ...(a.unresolved_need ? { unresolvedNeed: maskLongNumbers(a.unresolved_need) } : {}),
        ...(a.mood ? { mood: a.mood } : {}),
        ...(a.clarifications !== undefined ? { clarifications: a.clarifications } : {}),
      } });
      return { ended: true };
    },
  }),
} satisfies Record<string, AnyTool>;

export type ToolName = keyof typeof TOOLS;
export const isToolName = (n: string): n is ToolName => Object.hasOwn(TOOLS, n);

/** Fields never written to the audit log as given. */
const REDACT = new Set(["value", "transcript"]);

export interface ToolResponse {
  ok: boolean;
  simulated: true;
  [k: string]: unknown;
}

/** Validates, runs and audits one tool call. Never throws: errors become replies the agent can speak. */
export async function runTool(db: DB, name: ToolName, body: unknown): Promise<ToolResponse> {
  return withAgentText(await runToolInner(db, name, body));
}

/**
 * Adds `agent_text`: the whole reply as one line, so the voice platform can
 * pass every outcome (success or refusal) to the agent with a single field.
 */
export function withAgentText(r: ToolResponse): ToolResponse {
  const { simulated: _s, ok, ...rest } = r;
  void _s;
  return { ...r, agent_text: `${ok ? "SUCCESS" : "NOT DONE"} (simulated bank) ${JSON.stringify(rest)}` };
}

/** Tools that need no caller and touch no customer data. */
const PUBLIC_TOOLS = new Set<ToolName>(["search_bank_info", "get_rates"]);

async function runToolInner(db: DB, name: ToolName, body: unknown): Promise<ToolResponse> {
  const started = Date.now();
  const parsedCtx = contextSchema.safeParse(body);
  if (!parsedCtx.success) {
    // Public tools only return the bank's published information, so they also work where the
    // platform sends no call id (Sarvam's test runner). Nothing is stored or audited for them.
    if (PUBLIC_TOOLS.has(name)) {
      const args = (TOOLS[name] as unknown as ToolDef<z.ZodType>).args.safeParse(body);
      if (!args.success) return { ok: false, simulated: true, code: "INVALID_INPUT", message: args.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
      try {
        return { ok: true, simulated: true, ...(await (TOOLS[name] as unknown as ToolDef<z.ZodType>).run(db, null as never, null as never, args.data)) };
      } catch (e) {
        if (e instanceof ToolError) return { ok: false, simulated: true, code: e.code, message: e.message, ...(e.nextStep ? { next_step: e.nextStep } : {}), ...e.extra };
        throw e;
      }
    }
    return { ok: false, simulated: true, code: "BAD_CONTEXT", message: "interaction_id is required." };
  }
  const c = parsedCtx.data;
  const ctx: CallContext = { interactionId: c.interaction_id, callerNumber: c.caller_number, channel: c.channel, language: c.language, transcript: c.transcript };
  const session = await ensureSession(db, ctx);
  const def = TOOLS[name] as unknown as ToolDef<z.ZodType>;

  const raw = body as Record<string, unknown>;
  const logged = Object.fromEntries(Object.entries(raw).filter(([k]) => !(k in contextSchema.shape) || k === "language").map(([k, v]) => [k, REDACT.has(k) ? "[redacted]" : typeof v === "string" ? maskLongNumbers(v) : v]));

  const args = def.args.safeParse(raw);
  if (!args.success) {
    await audit(db, session, { kind: "tool_call", tool: name, outcome: "error", details: { args: logged, error: "invalid_args" }, latencyMs: Date.now() - started });
    return { ok: false, simulated: true, code: "INVALID_INPUT", message: args.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
  }

  try {
    const data = await def.run(db, session, ctx, args.data);
    await audit(db, session, { kind: "tool_call", tool: name, outcome: "ok", details: { args: logged }, latencyMs: Date.now() - started });
    return { ok: true, simulated: true, ...data };
  } catch (e) {
    if (e instanceof ToolError) {
      await audit(db, session, { kind: "tool_call", tool: name, outcome: "denied", details: { args: logged, code: e.code }, latencyMs: Date.now() - started });
      return { ok: false, simulated: true, code: e.code, message: e.message, ...(e.nextStep ? { next_step: e.nextStep } : {}), ...e.extra };
    }
    await audit(db, session, { kind: "error", tool: name, outcome: "error", details: { args: logged, error: String(e) }, latencyMs: Date.now() - started });
    return { ok: false, simulated: true, code: "SERVICE_UNAVAILABLE", message: "The bank system is not responding right now.", next_step: "Apologise, say it did not go through, and offer a transfer to a human agent." };
  }
}
