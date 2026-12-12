import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { getAppApproval } from "@/lib/control/actions";
import { getDb } from "@/lib/db/client";
import { decideAction } from "../../_ops/approval-action";

export const metadata: Metadata = { title: "Approve a card change (simulated)", robots: { index: false, follow: false } };

type Props = PageProps<"/approve/[id]">;

export default function Page({ params }: Props) {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col px-6 py-12 text-zinc-900">
      <p className="text-sm text-zinc-500">Simulated banking app for the Vaani prototype. Not a real bank app.</p>
      <Suspense fallback={<p className="mt-10 text-sm text-zinc-500">Loading request…</p>}>
        <Approval params={params} />
      </Suspense>
    </main>
  );
}

const DONE: Record<string, [string, string]> = {
  executed: ["Approved", "The change is now active on the card."],
  declined: ["Declined", "Nothing was changed."],
  failed: ["That didn't go through", "Nothing was changed. Call Vaani again to send a new request."],
  expired: ["This request has expired", "Nothing was changed. Call Vaani again to send a new request."],
};

async function Approval({ params }: Pick<Props, "params">) {
  await connection(); // expiry depends on the current time
  const { id } = await params;
  const req = await getAppApproval(await getDb(), id);
  if (!req) return <h1 className="mt-10 text-2xl font-semibold">No request found at this link</h1>;
  if (req.status !== "awaiting_app") {
    const [title, text] = DONE[req.status] ?? ["This request is closed", "Nothing more to do."];
    return (
      <div className="mt-10" role="status">
        <h1 className="text-2xl font-semibold">{title}</h1>
        <p className="mt-3">{text}</p>
        <p className="mt-6 text-sm text-zinc-500">Request: {req.summary}</p>
      </div>
    );
  }
  return (
    <form action={decideAction} className="mt-10">
      <input type="hidden" name="id" value={id} />
      <h1 className="text-2xl font-semibold">Approve this change?</h1>
      <p className="mt-4 text-lg leading-7">{req.summary}</p>
      <p className="mt-4 text-sm text-zinc-600">You asked for this on a call with Vaani. If that wasn&apos;t you, decline it.</p>
      <div className="mt-8 grid gap-3">
        <button name="decision" value="approve" className="rounded-md bg-zinc-900 px-5 py-3 font-medium text-white hover:bg-zinc-700">Approve change</button>
        <button name="decision" value="decline" className="rounded-md border border-zinc-300 px-5 py-3 font-medium hover:bg-zinc-50">Decline</button>
      </div>
    </form>
  );
}
