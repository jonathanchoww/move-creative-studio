"use server";

import { isAuthRetryableFetchError, type AuthError } from "@supabase/supabase-js";
import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";

import { LOGIN_PATH, getSafeRedirectPath } from "./routes";

export type SignInState = {
  error: string | null;
  email: string;
};

const MAX_EMAIL_LENGTH = 320;
const MAX_PASSWORD_LENGTH = 1024;

export async function signIn(_previous: SignInState, formData: FormData): Promise<SignInState> {
  const email = formData.get("email");
  const password = formData.get("password");

  if (
    typeof email !== "string" ||
    typeof password !== "string" ||
    !email.trim() ||
    !password ||
    email.length > MAX_EMAIL_LENGTH ||
    password.length > MAX_PASSWORD_LENGTH
  ) {
    return { error: "Enter your email and password.", email: typeof email === "string" ? email : "" };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password,
  });

  if (error) {
    return { error: signInErrorMessage(error), email };
  }

  redirect(getSafeRedirectPath(formData.get("next")));
}

function signInErrorMessage(error: AuthError): string {
  if (isAuthRetryableFetchError(error) || (error.status ?? 0) >= 500) {
    return "Sign-in is unavailable right now. Try again shortly.";
  }
  if (error.status === 429) {
    return "Too many sign-in attempts. Wait a few minutes and try again.";
  }
  // One message for every credential failure, so the form does not reveal
  // whether an account exists.
  return "Email or password is incorrect.";
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect(LOGIN_PATH);
}
