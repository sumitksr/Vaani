import Link from "next/link";
import { Suspense } from "react";
import { ACCOUNT_TYPES, CREDIT_CARD_TYPES, getPerson, personToForm } from "@/lib/admin/people";
import { requireAdmin } from "@/lib/admin/session";
import { getDb } from "@/lib/db/client";
import { CARD_STATUSES } from "@/lib/db/schema";
import { deletePersonAction, updatePersonAction } from "../../../../_admin/actions";
import { PersonForm } from "../../../../_admin/person-form";

export default function Page(props: PageProps<"/admin/people/[cif]">) {
  return <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><Content {...props} /></Suspense>;
}

async function Content({ params, searchParams }: PageProps<"/admin/people/[cif]">) {
  await requireAdmin();
  const { cif } = await params;
  const { err } = await searchParams;
  const person = await getPerson(await getDb(), cif);
  const back = <Link href="/admin/people" className="text-sm underline">All people</Link>;
  if (!person) return <>{back}<h1 className="mt-3 text-2xl font-semibold">No person with ID {cif}</h1></>;
  const { name } = person.customer;
  return (
    <div className="max-w-3xl">
      {back}
      <h1 className="mt-3 text-2xl font-semibold">{name}</h1>
      <p className="mb-6 mt-1 text-sm text-zinc-600">
        {cif}{person.otherAccounts > 0 && `. Has ${person.otherAccounts} more savings ${person.otherAccounts === 1 ? "account" : "accounts"}, which this form doesn't change.`}
      </p>
      <PersonForm mode="edit" action={updatePersonAction} cifId={cif} initial={personToForm(person)}
        accountTypes={ACCOUNT_TYPES} creditTypes={CREDIT_CARD_TYPES} cardStatuses={CARD_STATUSES} />

      <form action={deletePersonAction} className="mt-10 rounded-lg border border-red-200 p-4">
        <input type="hidden" name="cifId" value={cif} />
        <h2 className="text-sm font-semibold text-red-800">Delete this person</h2>
        <p className="mt-1 text-sm text-zinc-600">
          Removes {name} and their accounts, cards, loan, FD and transactions. This can&apos;t be undone. Call records are kept, but no longer linked to them.
        </p>
        {err === "confirm" && <p role="alert" className="mt-2 text-sm text-red-700">Tick the box to confirm.</p>}
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input type="checkbox" name="confirm" className="h-4 w-4" /> Yes, delete {name}
        </label>
        <button className="mt-3 rounded-md bg-red-700 px-4 py-2 text-sm font-medium text-white hover:bg-red-800">Delete person</button>
      </form>
    </div>
  );
}
