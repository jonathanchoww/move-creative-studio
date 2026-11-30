import type { ReactNode } from "react";

import { AppShell } from "@/components/layout/app-shell";

/**
 * Layout for every in-app section. Authentication will be enforced here
 * (and in data access via Supabase RLS) in a later milestone.
 */
export default function AppLayout({ children }: { children: ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
