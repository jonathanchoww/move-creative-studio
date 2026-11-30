"use client";

import { useSearchParams } from "next/navigation";
import { useActionState } from "react";

import { signIn, type SignInState } from "@/lib/auth/actions";

const initialState: SignInState = { error: null, email: "" };

const inputClass =
  "w-full rounded-lg border border-line bg-surface px-3.5 py-2.5 text-[15px] text-ink transition-colors duration-150 placeholder:text-ink-muted/70 focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent/25";

export function LoginForm() {
  const [state, formAction, pending] = useActionState(signIn, initialState);
  // Validated again on the server before it is used for a redirect.
  const next = useSearchParams().get("next") ?? "";

  return (
    <form action={formAction} className="flex flex-col gap-5">
      <input type="hidden" name="next" value={next} />

      <div className="flex flex-col gap-1.5">
        <label htmlFor="email" className="text-sm font-medium text-ink-soft">
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          defaultValue={state.email}
          className={inputClass}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="password" className="text-sm font-medium text-ink-soft">
          Password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          className={inputClass}
        />
      </div>

      <p role="alert" aria-live="polite" className="min-h-5 text-sm text-danger">
        {state.error}
      </p>

      <button
        type="submit"
        disabled={pending}
        className="rounded-lg bg-ink px-4 py-2.5 text-[15px] font-medium text-white transition-[background-color,transform] duration-150 hover:bg-ink-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
      >
        {pending ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
