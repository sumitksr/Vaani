"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [["/admin", "Calls"], ["/admin/people", "People"], ["/admin/approvals", "Approvals"]] as const;

export function AdminNav() {
  const path = usePathname();
  return (
    <nav className="flex gap-5 text-sm">
      {LINKS.map(([href, label]) => {
        const current = href === "/admin" ? path === href : path.startsWith(href);
        return (
          <Link key={href} href={href} aria-current={current ? "page" : undefined}
            className={current ? "font-semibold text-zinc-900 underline underline-offset-4" : "text-zinc-600 hover:text-zinc-900"}>
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
