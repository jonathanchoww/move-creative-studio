import { requireUser } from "@/lib/auth/dal";
import { signOut } from "@/lib/auth/actions";

/**
 * Signed-in user and sign-out control. Reads the session, so it must be
 * rendered inside a <Suspense> boundary (Cache Components requirement).
 */
export async function UserMenu() {
  const user = await requireUser();

  return (
    <div className="flex items-center justify-between gap-3">
      <p className="min-w-0 truncate text-xs text-sidebar-text" title={user.email ?? undefined}>
        {user.email ?? "Signed in"}
      </p>
      <form action={signOut}>
        <button
          type="submit"
          className="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-sidebar-muted transition-colors duration-150 hover:bg-sidebar-hover hover:text-sidebar-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Sign out
        </button>
      </form>
    </div>
  );
}

export function UserMenuFallback() {
  return <div className="h-6 w-full animate-pulse rounded bg-sidebar-hover" aria-hidden="true" />;
}
