import "server-only";

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

import { getSupabasePublicEnv } from "./env";

/**
 * Supabase client for Server Components, Server Actions and Route Handlers.
 *
 * Create a new client per request; never share one between requests.
 * It acts as the signed-in user, so RLS applies to every query.
 */
export async function createClient() {
  // Read cookies first: it marks the caller as request-time, so it is never
  // run during prerendering.
  const cookieStore = await cookies();
  const { url, publishableKey } = getSupabasePublicEnv();

  return createServerClient(url, publishableKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Server Components cannot set cookies. This is safe to ignore
          // because src/proxy.ts refreshes the session on every request.
          // Server Actions and Route Handlers can set cookies, so sign-in and
          // sign-out writes go through.
        }
      },
    },
  });
}
