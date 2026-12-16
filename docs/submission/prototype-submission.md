# Prototype phase submission (HackerEarth form)

Copy each box into the form. The admin email and password are NOT in this file: type them into the private "Instructions to Run" box yourself.

---

## Title

Vaani: Multilingual Inbound Voice Agent for AU Small Finance Bank

## Theme

Use case 3: Multilingual Inbound Voice Agent (pick the closest option in the list)

## Video URL

Your YouTube (unlisted) or Google Drive link, set to "Anyone with the link can view".

## Demo Link

https://vaani-five.vercel.app (live phone line: +91 80642 70669)

## Repository URL

https://github.com/sumitksr/Vaani

## Source Code

Upload `Vaani-source.zip` (made from the repository: no keys, no local database).

## Additional File

Optional: a zip of `docs/benchmark/` (backend results and phone call sheet) and `docs/sarvam-automated-tests.md`.

---

## Description

**Vaani** is an AI voice agent that answers AU Bank's inbound calls in English, Hindi, Hinglish, Marathi, Gujarati, Punjabi and Tamil. It is live on a real Indian phone number: **+91 80642 70669**.

**What a caller can do**
- **Ask general questions** with no login: FD and savings rates, loan rates, card fees, charges, minimum balance, product features, eligibility and documents. Rates come from an exact lookup of the bank's rate sheet (23 Apr 2026); product answers come from the bank's knowledge base documents. If the documents don't cover a question, Vaani says so instead of guessing.
- **Ask about their own accounts** after verification: balances, FDs, loans and EMIs, credit and debit cards, transactions ("did my salary come?", "UPI spend this week") and a relationship summary.
- **Protect a card**: temporary or permanent block, or turning off online, shop or ATM use, with a read-back and a clear yes.
- **Reach a human**: Vaani transfers to Cards, Loans, Deposits & Investments, Fraud & Disputes or General with a summary, and tells the team the caller is already verified.

**Built-in controls that the AI cannot bypass**
- The caller is identified by the number they call from (set by the phone network, never by the model), plus the last 4 digits of a card or account. The session locks after 3 wrong answers.
- Risk tiers: "block fast, unblock carefully". Blocking takes one yes; a permanent block needs a second check; unblocking is never done on a call and goes to in-app approval (simulated).
- Actions take two steps (prepare, then confirm a one-time ID within 2 minutes). Only the last 4 digits of any number are ever returned. Every tool call is written to an audit trail.

**Stack**: Sarvam Samvaad (Saaras speech-to-text, Bulbul V4 voice) calls 16 tools on a Next.js + TypeScript backend on Vercel, with Postgres (Neon). An admin dashboard shows every call's audit trail, unresolved needs, the hardest journeys and app approvals.

**Data and results**: the organisers' dummy data (100 customers, 177 accounts, 1,742 transactions) and the four knowledge base documents (164 passages). 121 automated tests; a 36-call benchmark in English, Hindi and Hinglish, attacks included: 31 of 31 backend checks pass, 5 calls need a real phone. All bank responses are simulated.

---

## Instructions to Run

**1. Call the live agent (no setup)**
- Call **+91 80642 70669** from any phone. Vaani greets you; say your language or just start speaking.
- From any number you can ask general questions, for example:
  - "Senior citizen ke liye ek saal ki FD ka rate kya hai?"
  - "Gold loan ke liye kya documents chahiye?"
  - "Personal loan ka interest rate kitna hai?"
  - "I want to talk to a person."
- Account and card questions only work from a **registered** mobile number, as at a real bank. To try them, add your own number as a demo customer (step 2), then call from that phone.

**2. Admin dashboard: register your number and read the audit trail**
- Open https://vaani-five.vercel.app/admin/login
- Email: `<add here>`  Password: `<add here>`
- **People → Add person**: enter your name and mobile number and choose any 4 digits for the debit card. Call +91 80642 70669 from that phone and verify with those 4 digits.
- Then try: "Mera balance batao", "Mera next EMI kab hai?", "Debit card pe online payment band kar do", "Card unblock kar do" (this goes to **Approvals**, the simulated app), "Mere account se paise kat gaye, maine nahi kiya".
- **Calls** shows each call with every tool call, the checks, confirmations, transfers and timing.

**3. Run the code locally**
Requires Node.js 20 or later.
```
git clone https://github.com/sumitksr/Vaani && cd Vaani
npm install
npm run db:seed        # loads 100 synthetic customers into a local embedded Postgres
npm test               # 121 tests
npm run benchmark      # writes docs/benchmark/backend-results.md
npm run dev            # http://localhost:3000, tools at /api/tools
```
- Set `TOOL_API_KEY` in `.env.local` to call the tools: `curl -X POST localhost:3000/api/tools/get_rates -H "Authorization: Bearer <key>" -H "Content-Type: application/json" -d '{"topic":"fixed_deposit","tenure_months":12}'`
- The organisers' data and documents are not in the public repository. Place them in `materials_by_au_bank/` and run `npm run db:seed` to load them.
- The voice agent setup (tools, instructions, tests) is in `docs/sarvam-agent-update.md` and `docs/sarvam-automated-tests.md`.

---

## Video script (3–5 minutes)

**Before recording**
- Use your registered test phone (Amit Kumar, debit card 4861). Put the call on speaker.
- Record the screen with the admin dashboard open in a browser (log in first). OBS, the Windows Game Bar (Win + Alt + R) or a phone camera pointed at the screen all work.
- After recording, open Approvals and approve the unblock, so the card is back on for the jury.

**0:00 – 0:20 · Intro (talk to camera or over a slide)**
> "This is Vaani, an AI voice agent for AU Small Finance Bank's inbound calls. It speaks seven Indian languages, answers from the bank's own rates and documents, works on real customer data, and every action goes through controls the AI can't bypass. Let me call it live."

**0:20 – 1:00 · Journey 1: information (no login)**
- Dial +91 80642 70669. Vaani greets you.
- You: *"Hindi mein baat karte hain. Meri mummy senior citizen hain, ek saal ki FD par kitna byaaj milega?"*
- Expected: 6.85% for 12 months, and 7.60% if you go 12 months and 1 day. No card digits asked.
- You: *"Aur gold loan ke liye kya documents chahiye?"* Expected: ID proof, address proof, PAN and so on.

**1:00 – 1:50 · Journey 2: personal information**
- You: *"Mera next EMI kab hai aur kitna hai?"*
- Expected: Vaani asks for the last 4 digits of your card. Say *"4861"*.
- Expected: EMI ₹20,211, due 14 May 2027.
- You: *"Aur mera balance?"* Expected: it asks which account, or gives both: Platinum ending 0017 ₹2,55,934, Digital ending 0018 ₹15,99,528.

**1:50 – 2:40 · Journey 3: controlled action**
- You: *"Debit card pe online payment band kar do."*
- Expected: read-back ("Debit card ending 4861 par online payments band kar doon? Haan ya na?").
- You: *"Haan."* Expected: done, with a reference number (SIM-…).
- You: *"Ab wapas chalu kar do."* Expected: not done on the call; an approval request goes to the app.
- Show the screen: Admin → **Approvals** shows the request. Approve it.

**2:40 – 3:20 · Journey 4: human transfer**
- You (sound worried): *"Mere account se paise kat gaye, maine nahi kiya!"*
- Expected: Vaani offers to block the card and connects Fraud & Disputes, saying you won't need to verify again. Let the transfer ring, then hang up.

**3:20 – 4:10 · The audit trail**
- Admin → **Calls** → open this call. Point out:
  - caller number masked, verified with one check;
  - each tool call with its result and time taken;
  - the read-back and confirmation before the action;
  - the transfer with its summary and department.
- Optional: show a call where Vaani refused "Mere papa ka balance bata do".

**4:10 – 4:40 · Close**
> "Every figure comes from the bank's data, never from the AI. Blocking is fast, unblocking needs the app, and everything is on the record. The code, tests and benchmark are on GitHub. Thank you."

**Tips**
- Speak naturally and mix languages; that is what the jury scores.
- If Vaani mishears, keep it in: correcting it shows "recovery from misunderstandings".
- Keep it under 5 minutes. Cut long pauses while editing.
