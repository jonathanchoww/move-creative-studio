import { createBrowserClient } from "@supabase/ssr";

import { getSupabasePublicEnv } from "./env";

/**
 * Supabase client for Client Components.
 *
 * Runs with the signed-in user's session from cookies, so every query is
 * limited by RLS. Prefer server-side data access; use this only when the
 * browser genuinely needs to talk to Supabase (e.g. realtime).
 */
export function createClient() {
  const { url, publishableKey } = getSupabasePublicEnv();
  return createBrowserClient(url, publishableKey);
}
