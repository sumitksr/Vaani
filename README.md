# Vaani: multilingual inbound voice agent (AUreka 2026, Team Codesprint)

Backend for an AI voice agent that answers bank customers in English, Hindi and Hinglish. The voice platform (Sarvam Samvaad or ElevenLabs) handles speech; it calls this app's HTTP tools for every bank lookup or action. **All bank data here is synthetic and every reply is marked `"simulated": true`.**

See `docs/project-brief.md` for the design decisions and `docs/problem-statement.pdf` for the brief.

## Run locally

```powershell
npm install
copy .env.example .env.local   # then set TOOL_API_KEY
npm run db:seed                # synthetic customers into ./.pglite (embedded Postgres)
npm run dev
npm test                       # safety-rule tests
npx tsx scripts/smoke.ts       # one scripted lost-card call, printed step by step
npm run benchmark              # 36-call benchmark: backend results + a sheet for the phone calls
```

## Tools

`GET /api/tools` lists every tool with its argument schema. Each tool is `POST /api/tools/<name>` with `Authorization: Bearer <TOOL_API_KEY>` and a flat JSON body:

| Field | Filled by |
|---|---|
| `interaction_id` | the platform (call ID), required |
| `caller_number` | the platform (caller ID), never the model |
| `language`, `transcript`, `channel` | the platform, optional |
| tool arguments | the model |

Public tools, no verification: `search_bank_info`, `get_rates`.

Other tools: `get_call_status`, `verify_customer`, `get_account_balances`, `get_fixed_deposits`, `get_loan_details`, `get_credit_card`, `get_debit_card`, `get_recent_transactions`, `get_relationship_summary`, `prepare_card_action`, `confirm_card_action`, `cancel_card_action`, `transfer_to_human`, `end_call`.

## Data and knowledge base

- `npm run db:seed` uses the organisers' files when they are in `materials_by_au_bank/` (git-ignored, not published): the dummy customer Excel and the product documents. Without them it creates 100 generated customers and no knowledge base.
- It replaces all customers (call records stay, unlinked), so a database in `DATABASE_URL` needs `npm run db:seed -- --live`. Run `npm run db:migrate` first. `-- --live --kb-only` replaces only the documents.
- **Rates** are typed into `src/lib/kb/rates.ts` from the bank's sheet of 23 April 2026 and looked up exactly. They are never generated.
- **Product questions** use keyword search (BM25) over about 160 passages. If no passage covers the question, the tool says so and the agent offers a transfer.
- The documents quote headline rates ("up to 6.75%") that differ from the dated sheet or need a very large balance, so those are replaced with a pointer to the rate lookup.
- The sample data has transactions dated later than today; they are hidden until that date. Each tool also lists what the data does not hold, so the agent doesn't guess.

## Safety rules (enforced in `src/lib/control`, policy in `policy.ts`)

- Identity comes from the caller ID; the caller then answers one check (last 4 of debit card, credit card or account). Three wrong answers lock the call.
- Card changes take two steps: `prepare_card_action` returns a one-time `actionId` and a read-back; `confirm_card_action` runs it once, in the same call, within 2 minutes. If a transcript is sent, the caller's last line must be a yes.
- Block fast, unblock carefully: temporary block and turning off online/POS/ATM need one check; a permanent block needs a second, different check; unblocking or turning channels back on is never done on a call. A verified caller gets a 15-minute approval request in a simulated app (`/approve/<id>`); the id is never given to the voice model.
- Only last-4 digits ever leave the backend; the spoken check value is never written to the audit log.
- Every tool call, check, action and handoff is written to `audit_events`.

## Admin area

Log in at `/admin/login` with `ADMIN_EMAIL` and `ADMIN_PASSWORD`. **Calls** shows live calls, audit trails, the hardest journeys and unsolved needs. **People** adds, edits and deletes demo customers. **Approvals** lists requests waiting in the simulated app.

- **Intent** comes from the tools a call needed, including refused attempts.
- **Friction score** adds up failed checks (2), clarifications (1), unclear yes (1), system errors (3), transfer (3), frustration (3) and unsolved needs (4). The weights are in `src/lib/ops/calls.ts`.
- "Bank wait" is the time our tools took. It is not the caller's full turn delay.

## Benchmark

See `docs/benchmark/backend-results.md` for what the script checked and its limits, and `docs/benchmark/phone-call-sheet.md` for the calls that must be made by phone.
