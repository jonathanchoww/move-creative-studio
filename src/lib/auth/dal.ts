import "server-only";

import { redirect } from "next/navigation";
import { cache } from "react";

import { createClient } from "@/lib/supabase/server";

import { LOGIN_PATH } from "./routes";

/**
 * Data Access Layer for authentication.
 *
 * Every server-side read or mutation of application data must start with
 * `requireUser()` (or receive a user from it). The proxy only redirects
 * navigation; this is where identity is actually verified.
 */

export type CurrentUser = {
  id: string;
  email: string | null;
};

/**
 * Returns the verified signed-in user, or null.
 * `getClaims()` validates the JWT signature, unlike `getSession()`, which
 * trusts the cookie as-is and must not be used for authorisation.
 * Memoised for the duration of a single request.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();

  if (error || !data?.claims?.sub) return null;

  const { sub, email } = data.claims;
  return { id: sub, email: typeof email === "string" ? email : null };
});

/** Returns the verified user, or redirects to the login page. */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect(LOGIN_PATH);
  return user;
}
