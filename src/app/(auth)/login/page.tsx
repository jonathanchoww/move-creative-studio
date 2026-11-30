import type { Metadata } from "next";
import { Suspense } from "react";

import { LoginForm } from "@/components/auth/login-form";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-sidebar px-5 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-1 text-center">
          <span className="text-lg font-semibold tracking-[0.3em] text-sidebar-strong">MOVE</span>
          <span className="text-sm text-sidebar-muted">Creative Studio</span>
        </div>

        <div className="rounded-2xl bg-canvas p-7 shadow-xl shadow-black/30 sm:p-8">
          <h1 className="text-xl font-semibold tracking-tight text-ink">Sign in</h1>
          <p className="mt-1 mb-6 text-sm text-ink-muted">Use your MOVE Creative Studio account.</p>
          <Suspense>
            <LoginForm />
          </Suspense>
        </div>

        <p className="mt-6 text-center text-xs text-sidebar-muted">
          Internal tool for MOVE Private Fitness. Accounts are created by an administrator.
        </p>
      </div>
    </main>
  );
}
