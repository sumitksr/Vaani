import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { isAdmin } from "@/lib/admin/session";
import { LoginForm } from "../../_admin/login-form";

export const metadata: Metadata = { title: "Vaani admin login", robots: { index: false, follow: false } };

export default function Page() {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center px-6 py-12 text-zinc-900">
      <h1 className="text-2xl font-semibold">Vaani admin</h1>
      <Suspense fallback={<p className="mt-8 text-sm text-zinc-500">Loading…</p>}>
        <Login />
      </Suspense>
    </main>
  );
}

async function Login() {
  if (await isAdmin()) redirect("/admin");
  return <LoginForm />;
}
