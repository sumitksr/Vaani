import type { Metadata } from "next";
import { Suspense } from "react";
import { logoutAction } from "../../_admin/login-actions";
import { AdminNav } from "../../_admin/nav";

export const metadata: Metadata = { title: "Vaani admin", robots: { index: false, follow: false } };

/** Layout only. Each page inside checks the login itself. */
export default function PanelLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-6xl px-5 pb-16 text-zinc-900">
      <header className="mb-8 flex flex-wrap items-center justify-between gap-x-8 gap-y-3 border-b border-zinc-200 py-4">
        <div className="flex flex-wrap items-center gap-x-8 gap-y-2">
          <span className="font-semibold">Vaani admin</span>
          <Suspense fallback={null}><AdminNav /></Suspense>
        </div>
        <form action={logoutAction}><button className="text-sm text-zinc-600 underline underline-offset-2 hover:text-zinc-900">Log out</button></form>
      </header>
      <main>{children}</main>
    </div>
  );
}
