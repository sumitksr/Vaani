"use server";

import { redirect } from "next/navigation";
import { decideAppApproval } from "@/lib/control/actions";
import { getDb } from "@/lib/db/client";

/** The request id is the access: random, never spoken on the call, usable once, expires in 15 minutes. */
export async function decideAction(form: FormData): Promise<void> {
  const id = String(form.get("id") ?? "");
  await decideAppApproval(await getDb(), id, form.get("decision") === "approve");
  redirect(`/approve/${encodeURIComponent(id)}`);
}
