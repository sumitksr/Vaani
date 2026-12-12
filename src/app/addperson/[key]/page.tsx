import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { adminKeyMatches } from "@/lib/admin/key";
import { ACCOUNT_TYPES, CREDIT_CARD_TYPES, EMPTY_FORM } from "@/lib/admin/people";
import { CARD_STATUSES } from "@/lib/db/schema";
import { addPersonAction } from "../../_admin/actions";
import { PersonForm } from "../../_admin/person-form";

export const metadata: Metadata = { title: "Add person", robots: { index: false, follow: false } };

export default function Page({ params }: PageProps<"/addperson/[key]">) {
  return (
    <main className="mx-auto w-full max-w-3xl px-5 py-10">
      <Suspense fallback={<p className="text-sm text-neutral-500">Loading…</p>}>
        <AddPerson params={params} />
      </Suspense>
    </main>
  );
}

async function AddPerson({ params }: { params: PageProps<"/addperson/[key]">["params"] }) {
  const key = decodeURIComponent((await params).key);
  if (!adminKeyMatches(key)) redirect("/");

  return (
    <>
      <div className="mb-6 flex items-baseline justify-between gap-4">
        <h1 className="text-2xl font-semibold">Add a person</h1>
        <a href={`/editperson/${encodeURIComponent(key)}`} className="text-sm underline">Edit or delete people →</a>
      </div>
      <p className="mb-6 text-sm text-neutral-600">
        Creates a customer in the bank database. When this mobile number calls Vaani, the agent recognises them
        and can verify them with the debit card, credit card or account last 4.
      </p>
      <PersonForm mode="add" action={addPersonAction} adminKey={key} initial={EMPTY_FORM}
        accountTypes={ACCOUNT_TYPES} creditTypes={CREDIT_CARD_TYPES} cardStatuses={CARD_STATUSES} />
    </>
  );
}
