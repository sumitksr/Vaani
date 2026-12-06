# Vaani — AUreka Multilingual Inbound Voice Agent (Team Codesprint, solo)

Hackathon: AUreka by AU Small Finance Bank (HackerEarth), Use case 3.
- Idea submission: by 9 Dec 2026 (deck: `submission/Vaani_AUreka_Idea_Submission.pptx`)
- Prototype phase: 10–20 Dec 2026
- Grand Finale: ~28 Dec 2026, Jaipur (live testing, demo, jury Q&A)
- Full problem statement: `problem-statement.pdf`

## Decisions made so far
- **Architecture:** voice platform (ElevenLabs Agents or Sarvam — pick after a bake-off on Rec1, Rec2_Eng, Rec3_Eng_Hin + own Hinglish clips) calls tool endpoints on a Next.js + TypeScript backend on Vercel (Mumbai, `bom1`). Postgres + pgvector. Ops dashboard in the same app.
- **Telephony:** Indian SIP number via Vobiz (trial number +91 80 6426 4631, not linked yet), plus a web-call link as fallback.
- **Control layer (server-side, AI cannot bypass):** session state (unverified → verified → action pending → confirmed → executed); two-step actions (`prepare` returns one-time ID, `confirm` runs only that ID, same session, within 2 min); success reported only from the system result.
- **Check tiers ("block fast, unblock carefully"):**
  - Tier 0 public (rates, products): no checks
  - Tier 1 personal data: registered caller number + one knowledge check (card last 4)
  - Tier 2 temporary block / turn off ECOM, POS, ATM: Tier 1 + one spoken yes
  - Tier 3 permanent block + replacement: Tier 1 + one extra check (e.g. account last 4) + read-back + yes
  - Tier 4 unblock / turn channels back on: NOT on the call — in-app approval (simulated) or branch visit; Vaani explains and sends app link
  - Tiers live in a policy config file.
- **Language detection:** greeting discloses AI + recording and asks the caller to say their language or just speak. Language name spoken → use it; caller speaks → detect; silence → ask in each language in turn.
- **Knowledge base:** Rates at a Glance → structured table (exact lookup, never generated). CASA+TD, Assets, MF/HI/LI/3-in-1 KBs → chunked + vector search with source. No match → "I don't know" + offer transfer.
- **Data protection:** last 4 digits only, never ask PIN/OTP/CVV/password, minimal fields per tool, session locked to one customer, all data labelled simulated.
- **Escalation:** Cards, Loans, Deposits & Investments, Fraud & Disputes, General — with summary and verified status carried over.
- **Audit:** unique record per call (timestamps, intents, confirmations, system calls, outcomes, errors, escalations); dashboard with friction score, unresolved needs.
- **Benchmark (planned):** 36 scripted calls = 4 journeys × 3 languages × 2, + 8 attack calls, + 4 noisy calls. Metrics: task completion, turns, WER, intent/entity accuracy, attacks refused, audit completeness, time to first response, p50/p95 turn latency, cost per resolved call.

## Build plan (10–20 Dec)
1. 10–11: Foundations — repo, Excel import into Postgres, mock bank API (simulated label)
2. 11–13: Control layer + bank tools
3. 12–14: Knowledge base + rates table
4. 13–16: Voice agent, prompts, languages, phone number
5. 15–17: Escalation, audit, dashboard
6. 17–19: Benchmark + hardening
7. 19–20: Demo package (video, live number, web link, report)

## Waiting on
- Dummy data Excel, KB documents, Rates PDF and sample recordings from the organisers.
- Whether the Vobiz trial number accepts calls from unverified phones.
