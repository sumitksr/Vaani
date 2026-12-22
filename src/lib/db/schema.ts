import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

// ---------------------------------------------------------------------------
// Mock bank data. Mirrors the organisers' Customer_Master and
// Last_5_Transactions sheets, split into one table per product.
// Everything in these tables is synthetic: a simulated core-banking system.
// ---------------------------------------------------------------------------

const money = (name: string) => numeric(name, { precision: 14, scale: 2, mode: "number" });

export const customers = pgTable("customers", {
  cifId: text("cif_id").primaryKey(),
  name: text("name").notNull(),
  mobile: text("mobile").notNull(), // 10-digit Indian mobile, no country code
}, (t) => [uniqueIndex("customers_mobile_idx").on(t.mobile)]);

export const savingsAccounts = pgTable("savings_accounts", {
  accountNumber: text("account_number").primaryKey(),
  cifId: text("cif_id").notNull().references(() => customers.cifId),
  slot: integer("slot").notNull(), // 1..3, order in Customer_Master
  accountType: text("account_type").notNull(), // BSBDA, Vikaas, Digital, Value, Platinum, Royale
  balance: money("balance").notNull(),
}, (t) => [index("savings_cif_idx").on(t.cifId)]);

export const fixedDeposits = pgTable("fixed_deposits", {
  id: serial("id").primaryKey(),
  cifId: text("cif_id").notNull().references(() => customers.cifId),
  balance: money("balance").notNull(),
  interestRate: numeric("interest_rate", { precision: 5, scale: 2, mode: "number" }).notNull(),
  maturityDate: date("maturity_date").notNull(),
}, (t) => [index("fd_cif_idx").on(t.cifId)]);

export const loans = pgTable("loans", {
  id: serial("id").primaryKey(),
  cifId: text("cif_id").notNull().references(() => customers.cifId),
  balance: money("balance").notNull(),
  emiAmount: money("emi_amount").notNull(),
  emisPaid: integer("emis_paid").notNull(),
  emisLeft: integer("emis_left").notNull(),
  emiDueDate: date("emi_due_date").notNull(),
}, (t) => [index("loans_cif_idx").on(t.cifId)]);

export const CARD_STATUSES = ["active", "temp_blocked", "perm_blocked"] as const;
export type CardStatus = (typeof CARD_STATUSES)[number];

export const debitCards = pgTable("debit_cards", {
  id: serial("id").primaryKey(),
  cifId: text("cif_id").notNull().references(() => customers.cifId),
  cardLast4: text("card_last4").notNull(),
  cardType: text("card_type").notNull(), // derived from the account type mapping
  linkedAccount: text("linked_account").references(() => savingsAccounts.accountNumber),
  status: text("status").$type<CardStatus>().notNull().default("active"),
  ecomEnabled: boolean("ecom_enabled").notNull(),
  posEnabled: boolean("pos_enabled").notNull(),
  atmEnabled: boolean("atm_enabled").notNull(),
}, (t) => [index("debit_cif_idx").on(t.cifId)]);

export const creditCards = pgTable("credit_cards", {
  id: serial("id").primaryKey(),
  cifId: text("cif_id").notNull().references(() => customers.cifId),
  cardLast4: text("card_last4").notNull(),
  cardType: text("card_type").notNull(),
  status: text("status").$type<CardStatus>().notNull().default("active"),
  outstanding: money("outstanding").notNull(),
  creditLimit: money("credit_limit").notNull(),
  dueDate: date("due_date").notNull(),
  billDate: date("bill_date").notNull(),
}, (t) => [index("credit_cif_idx").on(t.cifId)]);

export const transactions = pgTable("transactions", {
  id: serial("id").primaryKey(),
  accountNumber: text("account_number").notNull().references(() => savingsAccounts.accountNumber),
  txnDate: date("txn_date").notNull(),
  description: text("description").notNull(),
  direction: text("direction").$type<"CR" | "DR">().notNull(),
  amount: money("amount").notNull(),
}, (t) => [index("txn_account_idx").on(t.accountNumber)]);

/** Short passages from the bank's product documents, for public questions. */
export const kbChunks = pgTable("kb_chunks", {
  id: serial("id").primaryKey(),
  source: text("source").notNull(), // document name
  product: text("product").notNull(),
  section: text("section").notNull(),
  text: text("text").notNull(),
});

// ---------------------------------------------------------------------------
// Control layer state. Owned by the backend, never by the voice model.
// ---------------------------------------------------------------------------

export const callSessions = pgTable("call_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  interactionId: text("interaction_id").notNull(),
  channel: text("channel").notNull().default("phone"), // phone | web
  callerNumber: text("caller_number"), // normalised 10-digit, from the platform, never from the model
  cifId: text("cif_id").references(() => customers.cifId), // set only after verification
  authLevel: integer("auth_level").notNull().default(0), // 0 none, 1 caller id + 1 check, 2 + extra check
  factorsPassed: jsonb("factors_passed").$type<string[]>().notNull().default([]),
  failedChecks: integer("failed_checks").notNull().default(0),
  locked: boolean("locked").notNull().default(false),
  language: text("language"),
  status: text("status").notNull().default("active"), // active | ended
  outcome: text("outcome"), // resolved | transferred | abandoned | failed
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  endedAt: timestamp("ended_at", { withTimezone: true }),
}, (t) => [uniqueIndex("sessions_interaction_idx").on(t.interactionId)]);

export const pendingActions = pgTable("pending_actions", {
  id: uuid("id").primaryKey().defaultRandom(), // the one-time action id
  sessionId: uuid("session_id").notNull().references(() => callSessions.id),
  action: text("action").notNull(),
  cardKind: text("card_kind").notNull(), // debit | credit
  cardId: integer("card_id").notNull(),
  summary: text("summary").notNull(), // what the agent must read back
  status: text("status").notNull().default("pending"), // pending | executed | cancelled | expired | failed
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  executedAt: timestamp("executed_at", { withTimezone: true }),
  result: jsonb("result"),
}, (t) => [index("pending_session_idx").on(t.sessionId)]);

export const auditEvents = pgTable("audit_events", {
  id: serial("id").primaryKey(),
  sessionId: uuid("session_id").references(() => callSessions.id),
  interactionId: text("interaction_id"),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  kind: text("kind").notNull(), // tool_call | auth | action_prepared | action_executed | denied | handoff | callback | session | error
  tool: text("tool"),
  outcome: text("outcome").notNull(), // ok | denied | failed | error
  details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
  latencyMs: integer("latency_ms"),
}, (t) => [index("audit_session_idx").on(t.sessionId), index("audit_at_idx").on(t.at)]);

export const handoffs = pgTable("handoffs", {
  id: serial("id").primaryKey(),
  sessionId: uuid("session_id").notNull().references(() => callSessions.id),
  department: text("department").notNull(),
  reason: text("reason").notNull(),
  summary: text("summary").notNull(),
  verified: boolean("verified").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
