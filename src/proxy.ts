import type { NextRequest } from "next/server";

import { DEFAULT_AUTHENTICATED_PATH, LOGIN_PATH, isPublicPath } from "@/lib/auth/routes";
import { redirectWithSession, updateSession } from "@/lib/supabase/proxy";

/**
 * Runs before every page request:
 * 1. Refreshes the Supabase session cookie.
 * 2. Sends signed-out users to the login page and signed-in users away from it.
 *
 * This is a first line of defence for navigation, not the security boundary:
 * server code must still verify the user via `src/lib/auth/dal.ts`, and the
 * database enforces access with RLS.
 */
export async function proxy(request: NextRequest) {
  const { response, isAuthenticated } = await updateSession(request);
  const { pathname, search } = request.nextUrl;

  if (!isAuthenticated && !isPublicPath(pathname)) {
    const loginUrl = new URL(LOGIN_PATH, request.url);
    loginUrl.searchParams.set("next", `${pathname}${search}`);
    return redirectWithSession(response, loginUrl);
  }

  if (isAuthenticated && isPublicPath(pathname)) {
    return redirectWithSession(response, new URL(DEFAULT_AUTHENTICATED_PATH, request.url));
  }

  return response;
}

export const config = {
  matcher: [
    // Every path except Next.js internals and static files.
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml)$).*)",
  ],
};
