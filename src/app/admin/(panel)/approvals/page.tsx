import Link from "next/link";
import { Suspense } from "react";
import { requireAdmin } from "@/lib/admin/session";
import { getDb } from "@/lib/db/client";
import { loadApprovals } from "@/lib/ops/calls";
import { AutoRefresh } from "../../../_ops/auto-refresh";

const time = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
const RESULT: Record<string, string> = { executed: "Approved", declined: "Declined", failed: "Failed", expired: "Expired" };

export default function Page() {
  return <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><Content /></Suspense>;
}

async function Content() {
  await requireAdmin();
  const all = await loadApprovals(await getDb());
  const waiting = all.filter((a) => a.status === "awaiting_app");
  const closed = all.filter((a) => a.status !== "awaiting_app");
  return (
    <>
      <div className="mb-8 flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Approvals</h1>
          <p className="mt-1 text-sm text-zinc-600">Callers asked for these on a call. The customer approves them in their app, which is simulated here.</p>
        </div>
        <AutoRefresh />
      </div>
      <h2 className="mb-3 text-lg font-semibold">Waiting</h2>
      {waiting.length ? (
        <ul className="space-y-3">
          {waiting.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm">
              <div>
                <p className="font-medium">{a.summary}</p>
                <p className="mt-1 text-zinc-600">Expires {time.format(a.expiresAt)}. <Link href={`/admin?call=${a.sessionId}`} className="underline">See the call</Link></p>
              </div>
              <a href={`/approve/${a.id}`} target="_blank" rel="noreferrer" className="rounded-md bg-zinc-900 px-4 py-2 font-medium text-white hover:bg-zinc-700">Open customer&apos;s app</a>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-zinc-600">Nothing is waiting. A request appears here when a verified caller asks to unblock a card or turn payments back on.</p>}

      {closed.length > 0 && (
        <>
          <h2 className="mb-3 mt-10 text-lg font-semibold">Closed</h2>
          <ul className="divide-y divide-zinc-100 border-y border-zinc-200 text-sm">
            {closed.map((a) => (
              <li key={a.id} className="flex flex-wrap justify-between gap-x-4 py-3">
                <Link href={`/admin?call=${a.sessionId}`} className="underline underline-offset-2">{a.summary}</Link>
                <span className="text-zinc-600">{RESULT[a.status] ?? a.status}, {time.format(a.createdAt)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
