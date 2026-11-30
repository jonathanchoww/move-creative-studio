import { Suspense, type ReactNode } from "react";

import { UserMenu, UserMenuFallback } from "@/components/auth/user-menu";

import { BrandMark } from "./brand-mark";
import { MobileNav, SidebarNav } from "./sidebar-nav";

/**
 * Authenticated application frame: fixed sidebar on large screens,
 * a top bar with horizontal navigation on smaller ones.
 */
export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh bg-canvas lg:flex">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2 focus:text-sm focus:text-ink focus:shadow"
      >
        Skip to content
      </a>

      <aside className="hidden lg:sticky lg:top-0 lg:flex lg:h-dvh lg:w-64 lg:shrink-0 lg:flex-col lg:bg-sidebar lg:px-4 lg:py-7">
        <div className="px-3 pb-9">
          <BrandMark />
        </div>
        <div className="flex-1 overflow-y-auto">
          <SidebarNav />
        </div>
        <div className="border-t border-sidebar-active px-3 pt-5">
          <Suspense fallback={<UserMenuFallback />}>
            <UserMenu />
          </Suspense>
        </div>
      </aside>

      <header className="bg-sidebar px-4 pt-4 lg:hidden">
        <div className="flex items-center justify-between gap-4 pb-4">
          <BrandMark />
          <div className="max-w-[60%] min-w-0">
            <Suspense fallback={<UserMenuFallback />}>
              <UserMenu />
            </Suspense>
          </div>
        </div>
        <MobileNav />
      </header>

      <main id="main-content" className="min-w-0 flex-1">
        <div className="mx-auto w-full max-w-6xl px-5 py-8 sm:px-8 lg:px-12 lg:py-12">{children}</div>
      </main>
    </div>
  );
}
