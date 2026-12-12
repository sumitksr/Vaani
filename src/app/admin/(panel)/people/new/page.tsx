import Link from "next/link";
import { Suspense } from "react";
import { ACCOUNT_TYPES, CREDIT_CARD_TYPES, EMPTY_FORM } from "@/lib/admin/people";
import { requireAdmin } from "@/lib/admin/session";
import { CARD_STATUSES } from "@/lib/db/schema";
import { addPersonAction } from "../../../../_admin/actions";
import { PersonForm } from "../../../../_admin/person-form";

export default function Page() {
  return <Suspense fallback={<p className="text-sm text-zinc-500">Loading…</p>}><Content /></Suspense>;
}

async function Content() {
  await requireAdmin();
  return (
    <div className="max-w-3xl">
      <Link href="/admin/people" className="text-sm underline">All people</Link>
      <h1 className="mt-3 text-2xl font-semibold">Add person</h1>
      <p className="mb-6 mt-2 text-sm text-zinc-600">
        When this mobile number calls Vaani, the agent recognises them and verifies them with the last 4 digits of a card or account.
      </p>
      <PersonForm mode="add" action={addPersonAction} initial={EMPTY_FORM}
        accountTypes={ACCOUNT_TYPES} creditTypes={CREDIT_CARD_TYPES} cardStatuses={CARD_STATUSES} />
    </div>
  );
}
