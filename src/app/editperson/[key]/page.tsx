import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getDb } from "@/lib/db/client";
import { adminKeyMatches } from "@/lib/admin/key";
import { ACCOUNT_TYPES, CREDIT_CARD_TYPES, getPerson, listPeople, personToForm } from "@/lib/admin/people";
import { CARD_STATUSES } from "@/lib/db/schema";
import { deletePersonAction, updatePersonAction } from "../../_admin/actions";
import { PersonForm } from "../../_admin/person-form";

export const metadata: Metadata = { title: "Edit people", robots: { index: false, follow: false } };

type Props = PageProps<"/editperson/[key]">;

export default function Page({ params, searchParams }: Props) {
  return (
    <main className="mx-auto w-full max-w-3xl px-5 py-10">
      <Suspense fallback={<p className="text-sm text-neutral-500">Loading…</p>}>
        <EditPeople params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

async function EditPeople({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  const key = decodeURIComponent((await params).key);
  if (!adminKeyMatches(key)) redirect("/");
  const sp = await searchParams;
  const base = `/editperson/${encodeURIComponent(key)}`;
  const cif = one(sp.cif);

  return (
    <>
      <div className="mb-6 flex items-baseline justify-between gap-4">
        <h1 className="text-2xl font-semibold">{cif ? "Edit person" : "Edit or delete people"}</h1>
        <a href={`/addperson/${encodeURIComponent(key)}`} className="text-sm underline">+ Add a person</a>
      </div>
      {cif ? <EditOne cif={cif} adminKey={key} base={base} confirmError={one(sp.err) === "confirm"} />
        : <PeopleList q={one(sp.q)} base={base} deleted={one(sp.deleted)} />}
    </>
  );
}

async function PeopleList({ q, base, deleted }: { q: string; base: string; deleted: string }) {
  const people = await listPeople(await getDb(), q);
  const shown = people.slice(0, 100);
  return (
    <>
      {deleted && <div role="status" className="mb-4 rounded-md border border-green-300 bg-green-50 p-3 text-sm text-green-800">Deleted {deleted}.</div>}
      <form method="get" action={base} className="mb-4 flex gap-2">
        <input name="q" defaultValue={q} placeholder="Search name, mobile or CIF"
          className="w-full rounded-md border border-neutral-300 px-3 py-2 text-sm focus:border-neutral-900 focus:outline-none" />
        <button className="rounded-md bg-neutral-900 px-4 py-2 text-sm text-white">Search</button>
      </form>
      <p className="mb-2 text-xs text-neutral-500">
        {people.length} {people.length === 1 ? "person" : "people"}{people.length > shown.length ? `, showing the first ${shown.length}` : ""}
      </p>
      <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-200">
        {shown.map((p) => (
          <li key={p.cifId}>
            <a href={`${base}?cif=${encodeURIComponent(p.cifId)}`} className="flex justify-between gap-4 px-4 py-3 text-sm hover:bg-neutral-50">
              <span className="font-medium">{p.name}</span>
              <span className="font-mono text-neutral-500">{p.mobile} · {p.cifId}</span>
            </a>
          </li>
        ))}
        {!shown.length && <li className="px-4 py-3 text-sm text-neutral-500">Nobody matches.</li>}
      </ul>
    </>
  );
}

async function EditOne({ cif, adminKey, base, confirmError }: { cif: string; adminKey: string; base: string; confirmError: boolean }) {
  const person = await getPerson(await getDb(), cif);
  if (!person) {
    return <p className="text-sm">No person with id {cif}. <a href={base} className="underline">Back to the list</a></p>;
  }
  return (
    <>
      <p className="mb-6 text-sm text-neutral-600">
        <a href={base} className="underline">← All people</a>
        <span className="ml-3 font-mono">{person.customer.cifId}</span>
        {person.otherAccounts > 0 && <span className="ml-3">This person has {person.otherAccounts} more account(s) that this form leaves unchanged.</span>}
      </p>

      <PersonForm mode="edit" action={updatePersonAction} adminKey={adminKey} cifId={cif} initial={personToForm(person)}
        accountTypes={ACCOUNT_TYPES} creditTypes={CREDIT_CARD_TYPES} cardStatuses={CARD_STATUSES} />

      <form action={deletePersonAction} className="mt-10 rounded-lg border border-red-200 p-4">
        <input type="hidden" name="key" value={adminKey} />
        <input type="hidden" name="cifId" value={cif} />
        <h2 className="text-sm font-semibold text-red-800">Delete this person</h2>
        <p className="mt-1 text-sm text-neutral-600">
          Removes {person.customer.name}, their accounts, cards, loan, FD and transactions. This can&apos;t be undone.
          Call logs are kept but no longer linked to them.
        </p>
        {confirmError && <p role="alert" className="mt-2 text-sm text-red-700">Tick the box to confirm.</p>}
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input type="checkbox" name="confirm" className="h-4 w-4" /> Yes, delete {person.customer.name}
        </label>
        <button className="mt-3 rounded-md bg-red-700 px-4 py-2 text-sm font-medium text-white">Delete</button>
      </form>
    </>
  );
}
