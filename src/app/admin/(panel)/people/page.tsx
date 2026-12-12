import Link from "next/link";
import { Suspense } from "react";
import { listPeople } from "@/lib/admin/people";
import { requireAdmin } from "@/lib/admin/session";
import { getDb } from "@/lib/db/client";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default function Page(props: PageProps<"/admin/people">) {
  return <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><Content {...props} /></Suspense>;
}

async function Content({ searchParams }: PageProps<"/admin/people">) {
  await requireAdmin();
  const sp = await searchParams;
  const q = one(sp.q);
  const deleted = one(sp.deleted);
  const people = await listPeople(await getDb(), q);
  const shown = people.slice(0, 200);
  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">People</h1>
        <Link href="/admin/people/new" className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700">Add person</Link>
      </div>
      {deleted && <p role="status" className="mb-4 rounded-md border border-green-300 bg-green-50 p-3 text-sm text-green-800">Deleted {deleted}.</p>}
      <form method="get" action="/admin/people" className="mb-4 flex gap-2">
        <input name="q" aria-label="Search people" defaultValue={q} placeholder="Name, mobile or customer ID"
          className="w-full rounded-md border border-zinc-300 px-3 py-2 text-sm focus:border-zinc-900 focus:outline-none" />
        <button className="rounded-md border border-zinc-300 px-4 py-2 text-sm font-medium hover:bg-zinc-50">Search</button>
      </form>
      <p className="mb-2 text-sm text-zinc-500">
        {people.length} {people.length === 1 ? "person" : "people"}{people.length > shown.length ? `, showing the first ${shown.length}` : ""}
      </p>
      <ul className="divide-y divide-zinc-200 border-y border-zinc-200">
        {shown.map((p) => (
          <li key={p.cifId}>
            <Link href={`/admin/people/${encodeURIComponent(p.cifId)}`} prefetch={false} className="flex flex-wrap justify-between gap-x-4 px-1 py-3 text-sm hover:bg-zinc-50">
              <span className="font-medium">{p.name}</span>
              <span className="tabular-nums text-zinc-500">{p.mobile}, {p.cifId}</span>
            </Link>
          </li>
        ))}
        {!shown.length && <li className="py-3 text-sm text-zinc-500">Nobody matches “{q}”.</li>}
      </ul>
    </>
  );
}
