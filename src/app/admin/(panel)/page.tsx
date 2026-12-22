import { Suspense } from "react";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin/session";
import { getDb } from "@/lib/db/client";
import { loadCall, loadReport, type Event } from "@/lib/ops/calls";
import { AutoRefresh } from "../../_ops/auto-refresh";

const time = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
const clock = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
const ms = (n: number | null) => (n === null ? "–" : `${n} ms`);
const verified = (level: number, locked: boolean) => (locked ? "Locked" : level === 0 ? "Not verified" : `Level ${level}`);

export default function Page(props: PageProps<"/admin">) {
  return <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><Content {...props} /></Suspense>;
}

async function Content({ searchParams }: PageProps<"/admin">) {
  await requireAdmin();
  const { call } = await searchParams;
  return (
    <>
      <div className="mb-8 flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{call ? "Call record" : "Calls"}</h1>
          <p className="mt-1 text-sm text-zinc-500">Synthetic customers and a simulated bank. Times are in IST.</p>
        </div>
        <AutoRefresh />
      </div>
      {typeof call === "string" ? <OneCall id={call} /> : <AllCalls />}
    </>
  );
}

const th = "border-b border-zinc-300 py-2 pr-4 text-left font-medium text-zinc-500";
const td = "border-b border-zinc-100 py-2.5 pr-4 align-top";

function Figures({ items }: { items: [string, string | number][] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-5 border-y border-zinc-200 py-5 sm:grid-cols-4 lg:grid-cols-7">
      {items.map(([k, v]) => (
        <div key={k}>
          <dt className="text-xs text-zinc-500">{k}</dt>
          <dd className="mt-1 text-lg font-semibold tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Head({ cols }: { cols: string[] }) {
  return <thead><tr>{cols.map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>;
}

const base = "/admin";

async function AllCalls() {
  const { calls, totals, journeys, unresolved, transferReasons } = await loadReport(await getDb());
  if (!calls.length) return <p className="text-sm text-zinc-600">No calls yet. Call the Vaani number and the record appears here.</p>;
  return (
    <div className="space-y-12">
      <Figures items={[
        ["Calls", totals.calls], ["Live now", totals.live], ["Resolved", totals.resolved], ["Sent to a human", totals.transferred],
        ["Requests refused", totals.refused], ["Bank wait, median", ms(totals.p50)], ["Bank wait, 95th pct", ms(totals.p95)],
      ]} />

      <section>
        <h2 className="mb-3 text-lg font-semibold">Latest calls</h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <Head cols={["Started", "Caller", "Language", "Wanted", "Identity", "Result", "Friction"]} />
            <tbody>
              {calls.slice(0, 50).map((c) => (
                <tr key={c.id}>
                  <td className={`${td} whitespace-nowrap`}><a href={`${base}?call=${c.id}`} className="underline underline-offset-2">{time.format(c.startedAt)}</a></td>
                  <td className={`${td} whitespace-nowrap tabular-nums`}>{c.caller}</td>
                  <td className={td}>{c.language ?? "–"}</td>
                  <td className={td}>{c.intents.join(", ") || "–"}</td>
                  <td className={`${td} whitespace-nowrap`}>{verified(c.authLevel, c.locked)}</td>
                  <td className={`${td} whitespace-nowrap ${c.state === "live" ? "font-medium text-emerald-700" : ""}`}>{c.state}</td>
                  <td className={`${td} tabular-nums`}>{c.score}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid gap-12 lg:grid-cols-2">
        <section>
          <h2 className="mb-1 text-lg font-semibold">Hardest journeys</h2>
          <p className="mb-3 text-sm text-zinc-500">Average friction: failed checks, repeats, errors, transfers and unsolved needs.</p>
          <table className="w-full text-sm">
            <Head cols={["Journey", "Calls", "Friction", "To human"]} />
            <tbody>
              {journeys.map((j) => (
                <tr key={j.intent}>
                  <td className={td}>{j.intent}</td>
                  <td className={`${td} tabular-nums`}>{j.calls}</td>
                  <td className={`${td} tabular-nums`}>{j.average.toFixed(1)}</td>
                  <td className={`${td} tabular-nums`}>{j.transfers}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section>
          <h2 className="mb-1 text-lg font-semibold">Unsolved needs</h2>
          <p className="mb-3 text-sm text-zinc-500">What callers wanted that Vaani could not finish.</p>
          {unresolved.length ? (
            <ul className="text-sm">
              {unresolved.slice(0, 20).map((u) => (
                <li key={u.id} className="border-b border-zinc-100 py-2.5">
                  <a href={`${base}?call=${u.id}`} className="underline underline-offset-2">{u.need}</a>
                  {u.intents.length > 0 && <span className="text-zinc-500"> ({u.intents.join(", ")})</span>}
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-zinc-600">None in these calls.</p>}
        </section>
        <section>
          <h2 className="mb-1 text-lg font-semibold">Why calls went to a person</h2>
          <p className="mb-3 text-sm text-zinc-500">The reason behind each call&apos;s latest transfer.</p>
          {transferReasons.length ? (
            <table className="w-full text-sm">
              <Head cols={["Reason", "Calls"]} />
              <tbody>
                {transferReasons.map((t) => (
                  <tr key={t.trigger}>
                    <td className={td}>{TRIGGER[t.trigger] ?? t.trigger}</td>
                    <td className={`${td} tabular-nums`}>{t.calls}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="text-sm text-zinc-600">No transfers in these calls.</p>}
        </section>
      </div>
    </div>
  );
}

const TRIGGER: Record<string, string> = {
  caller_asked: "Caller asked for a person", cannot_help: "Vaani could not help", not_understood: "Vaani did not understand", fraud: "Fraud or dispute",
  upset: "Caller was upset", verification_failed: "Identity check failed", not_recorded: "Not recorded",
};
const KIND: Record<string, string> = {
  session: "Call", auth: "Identity check", tool_call: "Bank request", action_prepared: "Change prepared", action_executed: "Change made",
  action_cancelled: "Change cancelled", denied: "Refused", handoff: "Transfer", callback: "Callback request", app_approval: "App approval", error: "Error",
};
const TONE: Record<string, string> = { ok: "text-emerald-700", denied: "text-amber-700" };

/** Flattens an event's details to "name: value" pairs, dropping internal ids. */
function facts(e: Event): string {
  const { args, ...rest } = e.details as { args?: Record<string, unknown> } & Record<string, unknown>;
  return Object.entries({ ...args, ...rest })
    .filter(([k, v]) => !["actionId", "action_id", "handoffId"].includes(k) && v !== null && v !== undefined && v !== "")
    .map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`)
    .join(" · ");
}

async function OneCall({ id }: { id: string }) {
  const record = z.uuid().safeParse(id).success ? await loadCall(await getDb(), id) : null;
  if (!record) return <p className="text-sm">That call isn&apos;t in the records. <a href={base} className="underline">Back to all calls</a></p>;
  const { call, events, transfers, approvals, interactionId } = record;
  return (
    <div className="space-y-10">
      <div>
        <a href={base} className="text-sm underline">All calls</a>
        <p className="mt-3 text-lg">{call.intents.join(", ") || "No request recorded"}</p>
        <p className="mt-1 break-all font-mono text-xs text-zinc-500">{interactionId}</p>
      </div>
      <Figures items={[
        ["Started", time.format(call.startedAt)], ["Length", `${call.seconds} s`], ["Caller", call.caller], ["Language", call.language ?? "–"],
        ["Identity", verified(call.authLevel, call.locked)], ["Result", call.state], ["Friction", call.score],
      ]} />
      {call.unresolvedNeed && <p className="text-sm"><b>Unsolved need:</b> {call.unresolvedNeed}</p>}

      {approvals.map((a) => (
        <section key={a.id} className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm">
          <h2 className="font-semibold">Waiting for approval in the customer&apos;s app (simulated)</h2>
          <p className="mt-1">{a.summary}</p>
          <a href={`/approve/${a.id}`} target="_blank" rel="noreferrer" className="mt-2 inline-block underline">Open the customer&apos;s app</a>
        </section>
      ))}
      {transfers.map((h) => (
        <section key={h.id} className="rounded-lg border border-zinc-200 p-4 text-sm">
          <h2 className="font-semibold">Summary sent to {h.department.replaceAll("_", " ")}</h2>
          <p className="mt-1">{h.summary}</p>
        </section>
      ))}

      <section>
        <h2 className="mb-3 text-lg font-semibold">Audit trail</h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <Head cols={["Time", "Step", "Result", "Details", "Wait"]} />
            <tbody>
              {events.map((e) => (
                <tr key={e.id}>
                  <td className={`${td} whitespace-nowrap tabular-nums`}>{clock.format(e.at)}</td>
                  <td className={td}>{KIND[e.kind] ?? e.kind}{e.tool && <span className="block font-mono text-xs text-zinc-500">{e.tool}</span>}</td>
                  <td className={`${td} ${TONE[e.outcome] ?? "text-red-700"}`}>{e.outcome}</td>
                  <td className={`${td} break-words text-zinc-600`}>{facts(e) || "–"}</td>
                  <td className={`${td} whitespace-nowrap tabular-nums`}>{ms(e.latencyMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
