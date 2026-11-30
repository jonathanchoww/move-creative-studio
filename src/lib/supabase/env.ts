/**
 * Public Supabase configuration.
 *
 * Both values are safe to ship to the browser: the publishable key only
 * grants what Row Level Security allows. Secret keys (service role / secret
 * keys) must never be read here or given a NEXT_PUBLIC_ prefix.
 *
 * The variables are referenced literally so Next.js can inline them into
 * the client bundle.
 */
export function getSupabasePublicEnv() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();

  if (!url || !publishableKey) {
    throw new Error(
      "Missing Supabase configuration. Set NEXT_PUBLIC_SUPABASE_URL and " +
        "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in .env.local (see .env.example).",
    );
  }

  if (!/^https?:\/\/[^/]+\/?$/.test(url)) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL must be the project URL only, e.g. " +
        "https://<project-ref>.supabase.co, with no path such as /rest/v1/.",
    );
  }

  return { url: url.replace(/\/$/, ""), publishableKey };
}
