import { NextResponse, type NextRequest } from "next/server";
import { adminKeyMatches, dashboardKeyMatches } from "@/lib/admin/key";

/**
 * Pages that are not linked from the site:
 *   /addperson/<key>, /editperson/<key>   ADMIN_KEY
 *   /dashboard/<key>                      DASHBOARD_KEY (read-only, safe to share with the jury) or ADMIN_KEY
 *   /approve/<request id>                 simulated app; the one-time id is the access
 * A missing or wrong key goes straight back to the homepage.
 * The pages and their server actions check the key again; this just answers early.
 */
export function proxy(request: NextRequest) {
  const [, page, raw] = request.nextUrl.pathname.split("/");
  const key = decode(raw);
  const allowed = page === "approve" ? !!key : page === "dashboard" ? dashboardKeyMatches(key) : adminKeyMatches(key);
  if (!allowed) return NextResponse.redirect(new URL("/", request.url));
  const res = NextResponse.next();
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("Referrer-Policy", "no-referrer");
  return res;
}

function decode(raw: string | undefined): string | null {
  try {
    return raw ? decodeURIComponent(raw) : null;
  } catch {
    return null; // malformed %-escape
  }
}

export const config = {
  matcher: ["/addperson/:path*", "/editperson/:path*", "/dashboard/:path*", "/approve/:path*"],
};
