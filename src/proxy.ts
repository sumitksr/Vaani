import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, sessionTokenValid } from "@/lib/admin/auth";

/**
 * /admin/*          needs a signed-in admin; everyone else goes to the login page
 * /approve/<id>     simulated customer app; the one-time id is the access
 * The admin pages and their server actions check the session again; this just answers early.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const needsLogin = pathname.startsWith("/admin") && pathname !== "/admin/login";
  if (needsLogin && !sessionTokenValid(request.cookies.get(SESSION_COOKIE)?.value)) {
    return NextResponse.redirect(new URL("/admin/login", request.url), 303);
  }
  const res = NextResponse.next();
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("Referrer-Policy", "same-origin");
  res.headers.set("X-Frame-Options", "DENY");
  return res;
}

export const config = {
  matcher: ["/admin/:path*", "/approve/:path*"],
};
