import type { ReactNode } from "react";

import { AppShell } from "@/components/layout/app-shell";

/**
 * Layout for every in-app section. Signed-out requests never reach it:
 * src/proxy.ts redirects them to /login. The user menu inside the shell
 * verifies the session again server-side, and data access goes through
 * src/lib/auth/dal.ts with RLS enforced in the database.
 */
export default function AppLayout({ children }: { children: ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
