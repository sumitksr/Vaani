"use server";

import { redirect } from "next/navigation";
import { refresh } from "next/cache";
import { getDb } from "@/lib/db/client";
import { createPerson, deletePerson, parsePersonForm, PersonError, updatePerson, type FormValues } from "@/lib/admin/people";
import { requireAdmin } from "@/lib/admin/session";

// Server actions are public endpoints, so every one checks the login itself.

export type FormState = { errors?: string[]; message?: string; values?: FormValues; version: number };

const valuesOf = (form: FormData): FormValues =>
  Object.fromEntries([...form.entries()].filter(([k, v]) => !k.startsWith("$") && typeof v === "string")) as FormValues;

const failure = (e: unknown) => (e instanceof PersonError ? e.message : `Database error: ${e instanceof Error ? e.message : String(e)}`);

export async function addPersonAction(prev: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const values = valuesOf(form);
  const parsed = parsePersonForm(values, true);
  if (!parsed.ok) return { errors: parsed.errors, values, version: prev.version + 1 };
  try {
    const cifId = await createPerson(await getDb(), parsed.value);
    return {
      message: `Added ${parsed.value.name} as ${cifId}. Calls from ${parsed.value.mobile} are now recognised; verify with ${parsed.value.debit ? `debit card ${parsed.value.debit.debitLast4} or ` : ""}account ${parsed.value.accountLast4}.`,
      version: prev.version + 1,
    };
  } catch (e) {
    return { errors: [failure(e)], values, version: prev.version + 1 };
  }
}

export async function updatePersonAction(prev: FormState, form: FormData): Promise<FormState> {
  await requireAdmin();
  const cifId = String(form.get("cifId") ?? "");
  const values = valuesOf(form);
  const parsed = parsePersonForm(values, false);
  if (!parsed.ok) return { errors: parsed.errors, values, version: prev.version + 1 };
  try {
    await updatePerson(await getDb(), cifId, parsed.value);
  } catch (e) {
    return { errors: [failure(e)], values, version: prev.version + 1 };
  }
  refresh();
  return { message: `Saved ${parsed.value.name} (${cifId}).`, values, version: prev.version + 1 };
}

export async function deletePersonAction(form: FormData): Promise<void> {
  await requireAdmin();
  const cifId = String(form.get("cifId") ?? "");
  if (form.get("confirm") !== "on") redirect(`/admin/people/${encodeURIComponent(cifId)}?err=confirm`);
  await deletePerson(await getDb(), cifId);
  redirect(`/admin/people?deleted=${encodeURIComponent(cifId)}`);
}
