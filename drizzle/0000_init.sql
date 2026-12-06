CREATE TABLE "audit_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"session_id" uuid,
	"interaction_id" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" text NOT NULL,
	"tool" text,
	"outcome" text NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"latency_ms" integer
);
--> statement-breakpoint
CREATE TABLE "call_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"interaction_id" text NOT NULL,
	"channel" text DEFAULT 'phone' NOT NULL,
	"caller_number" text,
	"cif_id" text,
	"auth_level" integer DEFAULT 0 NOT NULL,
	"factors_passed" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"failed_checks" integer DEFAULT 0 NOT NULL,
	"locked" boolean DEFAULT false NOT NULL,
	"language" text,
	"status" text DEFAULT 'active' NOT NULL,
	"outcome" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "credit_cards" (
	"id" serial PRIMARY KEY NOT NULL,
	"cif_id" text NOT NULL,
	"card_last4" text NOT NULL,
	"card_type" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"outstanding" numeric(14, 2) NOT NULL,
	"credit_limit" numeric(14, 2) NOT NULL,
	"due_date" date NOT NULL,
	"bill_date" date NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"cif_id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"mobile" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "debit_cards" (
	"id" serial PRIMARY KEY NOT NULL,
	"cif_id" text NOT NULL,
	"card_last4" text NOT NULL,
	"card_type" text NOT NULL,
	"linked_account" text,
	"status" text DEFAULT 'active' NOT NULL,
	"ecom_enabled" boolean NOT NULL,
	"pos_enabled" boolean NOT NULL,
	"atm_enabled" boolean NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fixed_deposits" (
	"id" serial PRIMARY KEY NOT NULL,
	"cif_id" text NOT NULL,
	"balance" numeric(14, 2) NOT NULL,
	"interest_rate" numeric(5, 2) NOT NULL,
	"maturity_date" date NOT NULL
);
--> statement-breakpoint
CREATE TABLE "handoffs" (
	"id" serial PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"department" text NOT NULL,
	"reason" text NOT NULL,
	"summary" text NOT NULL,
	"verified" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "loans" (
	"id" serial PRIMARY KEY NOT NULL,
	"cif_id" text NOT NULL,
	"balance" numeric(14, 2) NOT NULL,
	"emi_amount" numeric(14, 2) NOT NULL,
	"emis_paid" integer NOT NULL,
	"emis_left" integer NOT NULL,
	"emi_due_date" date NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pending_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"action" text NOT NULL,
	"card_kind" text NOT NULL,
	"card_id" integer NOT NULL,
	"summary" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"executed_at" timestamp with time zone,
	"result" jsonb
);
--> statement-breakpoint
CREATE TABLE "savings_accounts" (
	"account_number" text PRIMARY KEY NOT NULL,
	"cif_id" text NOT NULL,
	"slot" integer NOT NULL,
	"account_type" text NOT NULL,
	"balance" numeric(14, 2) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"id" serial PRIMARY KEY NOT NULL,
	"account_number" text NOT NULL,
	"txn_date" date NOT NULL,
	"description" text NOT NULL,
	"direction" text NOT NULL,
	"amount" numeric(14, 2) NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_session_id_call_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."call_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_sessions" ADD CONSTRAINT "call_sessions_cif_id_customers_cif_id_fk" FOREIGN KEY ("cif_id") REFERENCES "public"."customers"("cif_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_cards" ADD CONSTRAINT "credit_cards_cif_id_customers_cif_id_fk" FOREIGN KEY ("cif_id") REFERENCES "public"."customers"("cif_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debit_cards" ADD CONSTRAINT "debit_cards_cif_id_customers_cif_id_fk" FOREIGN KEY ("cif_id") REFERENCES "public"."customers"("cif_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "debit_cards" ADD CONSTRAINT "debit_cards_linked_account_savings_accounts_account_number_fk" FOREIGN KEY ("linked_account") REFERENCES "public"."savings_accounts"("account_number") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fixed_deposits" ADD CONSTRAINT "fixed_deposits_cif_id_customers_cif_id_fk" FOREIGN KEY ("cif_id") REFERENCES "public"."customers"("cif_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "handoffs" ADD CONSTRAINT "handoffs_session_id_call_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."call_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_cif_id_customers_cif_id_fk" FOREIGN KEY ("cif_id") REFERENCES "public"."customers"("cif_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pending_actions" ADD CONSTRAINT "pending_actions_session_id_call_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."call_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "savings_accounts" ADD CONSTRAINT "savings_accounts_cif_id_customers_cif_id_fk" FOREIGN KEY ("cif_id") REFERENCES "public"."customers"("cif_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_account_number_savings_accounts_account_number_fk" FOREIGN KEY ("account_number") REFERENCES "public"."savings_accounts"("account_number") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_session_idx" ON "audit_events" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "audit_at_idx" ON "audit_events" USING btree ("at");--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_interaction_idx" ON "call_sessions" USING btree ("interaction_id");--> statement-breakpoint
CREATE INDEX "credit_cif_idx" ON "credit_cards" USING btree ("cif_id");--> statement-breakpoint
CREATE UNIQUE INDEX "customers_mobile_idx" ON "customers" USING btree ("mobile");--> statement-breakpoint
CREATE INDEX "debit_cif_idx" ON "debit_cards" USING btree ("cif_id");--> statement-breakpoint
CREATE INDEX "fd_cif_idx" ON "fixed_deposits" USING btree ("cif_id");--> statement-breakpoint
CREATE INDEX "loans_cif_idx" ON "loans" USING btree ("cif_id");--> statement-breakpoint
CREATE INDEX "pending_session_idx" ON "pending_actions" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "savings_cif_idx" ON "savings_accounts" USING btree ("cif_id");--> statement-breakpoint
CREATE INDEX "txn_account_idx" ON "transactions" USING btree ("account_number");