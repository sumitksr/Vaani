"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

/** Reloads the server data every few seconds while the tab is visible. */
export function AutoRefresh({ seconds = 5 }: { seconds?: number }) {
  const router = useRouter();
  const [on, setOn] = useState(true);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => {
      if (!document.hidden) router.refresh();
    }, seconds * 1000);
    return () => clearInterval(t);
  }, [on, router, seconds]);
  return (
    <label className="flex items-center gap-2 text-sm text-zinc-600">
      <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} className="h-4 w-4" />
      Update every {seconds} s
    </label>
  );
}
