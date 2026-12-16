import { TOOLS } from "@/lib/tools/registry";

const PHONE = "+91 80642 70669";
const PHONE_LINK = "tel:+918064270669";

const problems = [
  ["Rigid IVR menus", "“Press 1 for cards” menus that don't match what the caller wants."],
  ["Repeated verification", "The same identity questions again after every transfer."],
  ["Language mismatch", "Hinglish and regional speech break keyword-based systems."],
  ["Blind transfers", "Agents get no context, so the customer explains everything again."],
];

const flow = [
  "AI disclosure & language choice",
  "Understand & clarify",
  "Verify the caller",
  "Fetch data or prepare an action",
  "Explicit confirmation",
  "Outcome or transfer",
  "Audit record",
];

const tiers = [
  ["0 · Public", "FD rates, product features", "None", "None"],
  ["1 · Personal data", "Balances, EMIs, transactions, card dues", "Caller ID + card or account last 4", "None"],
  ["2 · Fast protection", "Temporary block; turn off online, shop or ATM use", "Tier 1", "One clear spoken yes"],
  ["3 · Permanent", "Permanent block", "Tier 1 + one more check", "Read-back, then yes"],
  ["4 · Risk-raising", "Unblock; turn channels back on", "Not on a call", "App or branch only"],
];

const journeys = [
  ["Information", "“Senior citizen ke liye FD rate kya hai?”", "Answered from approved bank content, no login."],
  ["Personal data", "“Mera next EMI kab hai aur kitna?”", "Verify, then read only the loan fields."],
  ["Card action", "“Debit card pe online payments band kar do.”", "Read back, confirm, act, report the system result."],
  ["Human transfer", "“I see a charge I never made.”", "Warm transfer to Fraud & Disputes with a summary."],
];

const rules = [
  "Call state lives on the server. The AI cannot mark a caller as verified.",
  "Account tools refuse until the caller is verified, and return only that caller's data.",
  "Card changes take two steps: prepare returns a one-time ID; confirm runs it once, within 2 minutes.",
  "Unblocking or turning a channel back on is never done on a call.",
  "Three failed checks lock the call. PIN, OTP, CVV and passwords are never asked for.",
  "Only the last 4 digits of any account or card are ever returned.",
  "Every tool call is written to an audit log; transfers carry a verified summary.",
];

type Status = "done" | "partial" | "planned";
const status: [string, Status, string][] = [
  ["Live phone line (Sarvam Samvaad)", "done", "Inbound number answers in Hindi, English and more."],
  ["Server-side control layer", "done", "Verification levels, lockout, two-step actions, policy file."],
  ["Mock bank and 16 tools", "done", "Organisers' dummy data: balances, FDs, loans, cards, transactions, card controls."],
  ["Audit log and verified handoff", "done", "Every call and tool call recorded; summary for the human agent."],
  ["Call forwarding to a human", "partial", "Built and configured; still to be proven on a live phone call."],
  ["Spoken yes check", "partial", "Built, but the platform does not yet pass the transcript to tools."],
  ["Rates & product knowledge base", "done", "Exact rate sheet lookup and search over the bank's product documents."],
  ["Ops dashboard & friction score", "done", "Live calls, audit trail, hardest journeys and unsolved needs."],
  ["Approval in a simulated app", "done", "Unblocking is requested on the call and approved outside it."],
  ["Benchmark & red-team calls", "partial", "Bank rules and attacks are checked by script; phone calls still to be measured."],
  ["Mumbai region", "planned", "Currently US-East; moving closer to callers for lower latency."],
];

const badge: Record<Status, string> = {
  done: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  partial: "bg-amber-50 text-amber-700 ring-amber-200",
  planned: "bg-zinc-100 text-zinc-600 ring-zinc-200",
};

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="border-t border-zinc-200 py-12">
      <h2 className="mb-6 text-sm font-semibold uppercase tracking-wider text-zinc-500">{title}</h2>
      {children}
    </section>
  );
}

export default function Home() {
  const tools = Object.entries(TOOLS);
  return (
    <main className="mx-auto w-full max-w-4xl px-6 text-zinc-900">
      <header className="flex items-center justify-between py-6 text-sm">
        <span className="font-semibold tracking-tight">Vaani</span>
        <nav className="hidden gap-6 text-zinc-500 sm:flex">
          <a href="#how" className="hover:text-zinc-900">How it works</a>
          <a href="#security" className="hover:text-zinc-900">Security</a>
          <a href="#tools" className="hover:text-zinc-900">Tools</a>
          <a href="#status" className="hover:text-zinc-900">Status</a>
        </nav>
      </header>

      <div className="py-16 sm:py-24">
        <p className="mb-4 text-sm text-zinc-500">AUreka · Use case 3 · Multilingual Inbound Voice Agent</p>
        <h1 className="max-w-2xl text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
          One call, in the customer&apos;s own language.
        </h1>
        <p className="mt-6 max-w-2xl text-lg leading-8 text-zinc-600">
          Vaani is an AI voice agent for inbound banking calls. It answers, takes safe card actions and hands over to a
          human, with every rule enforced by a backend the AI cannot bypass.
        </p>
        <div className="mt-10 flex flex-wrap items-center gap-4">
          <a href={PHONE_LINK} className="rounded-full bg-zinc-900 px-6 py-3 text-sm font-medium text-white hover:bg-zinc-700">
            Call {PHONE}
          </a>
          <span className="text-sm text-zinc-500">Hindi · English · Hinglish · Marathi · Gujarati · Punjabi · Tamil</span>
        </div>
        <p className="mt-4 text-xs text-zinc-400">Prototype on synthetic data. Account features work for registered demo callers only.</p>
      </div>

      <Section id="problem" title="The problem">
        <div className="grid gap-6 sm:grid-cols-2">
          {problems.map(([t, d]) => (
            <div key={t}>
              <h3 className="font-medium">{t}</h3>
              <p className="mt-1 text-sm leading-6 text-zinc-600">{d}</p>
            </div>
          ))}
        </div>
      </Section>

      <Section id="how" title="How a call works">
        <ol className="grid gap-3 sm:grid-cols-7">
          {flow.map((step, i) => (
            <li key={step} className="rounded-lg border border-zinc-200 p-3 text-sm">
              <span className="block font-mono text-xs text-zinc-400">{i + 1}</span>
              {step}
            </li>
          ))}
        </ol>
        <div className="mt-8 rounded-lg bg-zinc-50 p-5 text-sm leading-7">
          <p><b>Vaani:</b> Namaste, main Vaani, AU Bank ki AI assistant. Apni bhasha boliye ya seedha baat kahiye.</p>
          <p><b>Caller:</b> Mera debit card kho gaya, please block kar do.</p>
          <p><b>Vaani:</b> Verify karne ke liye card ke last 4 digits batayenge?</p>
          <p><b>Caller:</b> 4821.</p>
          <p><b>Vaani:</b> Card ending 4821 ko abhi block kar doon? Unblock sirf app ya branch se hoga. Haan ya na?</p>
          <p><b>Caller:</b> Haan.</p>
          <p><b>Vaani:</b> Card ending 4821 block ho gaya hai, system ne confirm kiya.</p>
        </div>
      </Section>

      <Section id="journeys" title="Four journeys">
        <div className="grid gap-6 sm:grid-cols-2">
          {journeys.map(([t, q, d]) => (
            <div key={t} className="rounded-lg border border-zinc-200 p-5">
              <h3 className="font-medium">{t}</h3>
              <p className="mt-2 text-sm italic text-zinc-700">{q}</p>
              <p className="mt-2 text-sm text-zinc-500">{d}</p>
            </div>
          ))}
        </div>
      </Section>

      <Section id="security" title="Block fast, unblock carefully">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-zinc-500">
              <tr>
                {["Tier", "What the caller wants", "Identity", "Confirmation"].map((h) => (
                  <th key={h} className="border-b border-zinc-200 py-2 pr-4 font-medium">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tiers.map((r) => (
                <tr key={r[0]}>
                  {r.map((c, i) => (
                    <td key={i} className={`border-b border-zinc-100 py-3 pr-4 ${i === 0 ? "whitespace-nowrap font-medium" : "text-zinc-600"}`}>{c}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ul className="mt-8 space-y-2 text-sm leading-6 text-zinc-700">
          {rules.map((r) => (
            <li key={r} className="flex gap-3"><span className="text-zinc-400">—</span>{r}</li>
          ))}
        </ul>
      </Section>

      <Section id="architecture" title="Architecture">
        <div className="grid gap-3 text-sm sm:grid-cols-4">
          {[
            ["Caller", "Indian phone number"],
            ["Voice platform", "Sarvam Samvaad: speech-to-text, LLM, Bulbul voice"],
            ["Tool gateway", "Next.js on Vercel: control layer, policy, audit"],
            ["Mock bank", "Postgres (Neon): synthetic customers and accounts"],
          ].map(([t, d], i) => (
            <div key={t} className="rounded-lg border border-zinc-200 p-4">
              <span className="font-mono text-xs text-zinc-400">{i + 1}</span>
              <h3 className="font-medium">{t}</h3>
              <p className="mt-1 text-zinc-500">{d}</p>
            </div>
          ))}
        </div>
        <p className="mt-4 text-sm text-zinc-500">
          When a human is needed, the backend writes a verified summary and the voice platform forwards the call to the bank&apos;s team.
        </p>
      </Section>

      <Section id="tools" title={`Agent tools (${tools.length})`}>
        <dl className="divide-y divide-zinc-100 text-sm">
          {tools.map(([name, def]) => (
            <div key={name} className="grid gap-1 py-3 sm:grid-cols-[14rem_1fr]">
              <dt className="font-mono text-xs leading-6">{name}</dt>
              <dd className="text-zinc-600">{def.description}</dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section id="status" title="Prototype status">
        <ul className="divide-y divide-zinc-100 text-sm">
          {status.map(([t, s, d]) => (
            <li key={t} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:gap-4">
              <span className={`w-20 shrink-0 rounded-full px-2 py-0.5 text-center text-xs ring-1 ${badge[s]}`}>{s}</span>
              <span className="font-medium sm:w-64">{t}</span>
              <span className="text-zinc-500">{d}</span>
            </li>
          ))}
        </ul>
      </Section>

      <footer className="border-t border-zinc-200 py-10 text-xs leading-6 text-zinc-400">
        <p>Team Codesprint · Sumit Kumar · Built for AUreka by AU Small Finance Bank.</p>
        <p>All data is synthetic and every bank response is a simulated integration. Not an official AU Small Finance Bank service.</p>
        <p><a href="https://github.com/sumitksr/Vaani" className="underline hover:text-zinc-600">Source on GitHub</a></p>
      </footer>
    </main>
  );
}
