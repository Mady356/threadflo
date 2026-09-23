"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2, LockKeyhole, Route } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { BRAND, newToBrandQuestion } from "@/lib/branding";

function nextDestination(searchParams: URLSearchParams) {
  const next = searchParams.get("next") || "/my-work";
  if (!next.startsWith("/") || next.startsWith("//")) return "/my-work";
  return next;
}

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const auth = useAuth();
  const [fullName, setFullName] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (auth.status === "authenticated") router.replace(nextDestination(searchParams));
  }, [auth.status, router, searchParams]);

  useEffect(() => {
    if (searchParams.get("error") === "backend_not_configured") {
      setError("Authentication backend is not configured for production.");
    }
    if (auth.status === "session_expired") {
      setError("Your session expired. Please log in again.");
    }
  }, [auth.status, searchParams]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");
    setMessage("");
    if (mode === "signup" && password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    const result = mode === "login"
      ? await auth.signIn(email, password)
      : await auth.signUp({ fullName, businessName, email, password });
    setSubmitting(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    if (result.message) setMessage(result.message);
    if (result.user) router.replace(nextDestination(searchParams));
  };

  const showDevFallbackBanner = auth.isDevelopmentFallback;
  const showProductionBackendError = !auth.backendConfigured && process.env.NODE_ENV === "production";

  return (
    <main className="grid min-h-screen place-items-center bg-paper px-4 py-10">
      <section className="w-full max-w-md rounded-2xl bg-card p-6 shadow-soft ring-1 ring-border/80">
        <div className="flex items-center gap-3">
          <div className="grid h-11 w-11 place-items-center rounded-2xl bg-sageSoft text-sageDark"><Route size={21} /></div>
          <div>
            <p className="font-display text-2xl text-ink">{BRAND.name}</p>
            <p className="text-sm font-medium text-muted">Product passport operating system for textile businesses</p>
          </div>
        </div>

        <div className="mt-6">
          <h1 className="text-2xl font-semibold text-ink">{mode === "login" ? "Login" : "Create business account"}</h1>
          <p className="mt-1 text-sm font-medium text-muted">
            {mode === "login" ? "Access your internal business workspace." : "The first business user should be the owner or admin."}
          </p>
        </div>

        {showProductionBackendError && (
          <p className="mt-4 rounded-xl bg-urgentSoft px-3 py-2 text-sm font-medium text-urgent">
            Authentication backend is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY before staff use.
          </p>
        )}

        {showDevFallbackBanner && (
          <p className="mt-4 rounded-xl bg-brassSoft px-3 py-2 text-sm font-medium text-brass">
            Development fallback is active. Supabase is not configured. This mode is disabled in production and does not store passwords.
          </p>
        )}

        <form onSubmit={submit} className="mt-5 grid gap-3">
          {mode === "signup" && (
            <>
              <label className="grid gap-1 text-sm font-medium text-ink">
                Full name
                <input value={fullName} onChange={(event) => setFullName(event.target.value)} autoComplete="name" className="min-h-11 rounded-xl bg-surface px-3 text-sm outline-none ring-1 ring-border/70 focus:ring-sage/50" />
              </label>
              <label className="grid gap-1 text-sm font-medium text-ink">
                Business / store name
                <input value={businessName} onChange={(event) => setBusinessName(event.target.value)} autoComplete="organization" className="min-h-11 rounded-xl bg-surface px-3 text-sm outline-none ring-1 ring-border/70 focus:ring-sage/50" />
              </label>
            </>
          )}
          <label className="grid gap-1 text-sm font-medium text-ink">
            Work email
            <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" className="min-h-11 rounded-xl bg-surface px-3 text-sm outline-none ring-1 ring-border/70 focus:ring-sage/50" />
          </label>
          <label className="grid gap-1 text-sm font-medium text-ink">
            Password
            <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={mode === "login" ? "current-password" : "new-password"} className="min-h-11 rounded-xl bg-surface px-3 text-sm outline-none ring-1 ring-border/70 focus:ring-sage/50" />
          </label>
          {mode === "signup" && (
            <label className="grid gap-1 text-sm font-medium text-ink">
              Confirm password
              <input type="password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" className="min-h-11 rounded-xl bg-surface px-3 text-sm outline-none ring-1 ring-border/70 focus:ring-sage/50" />
            </label>
          )}

          {error && <p className="rounded-xl bg-urgentSoft px-3 py-2 text-sm font-medium text-urgent">{error}</p>}
          {message && <p className="rounded-xl bg-sageSoft px-3 py-2 text-sm font-medium text-sageDark">{message}</p>}

          <button disabled={submitting || auth.status === "loading" || showProductionBackendError} className="mt-1 inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-sage px-4 text-sm font-semibold text-white transition hover:bg-sageDark disabled:cursor-not-allowed disabled:opacity-70">
            {submitting ? <Loader2 className="animate-spin" size={17} /> : <LockKeyhole size={17} />}
            {mode === "login" ? "Login" : "Sign up"}
          </button>
        </form>

        <p className="mt-5 text-center text-sm font-medium text-muted">
          {mode === "login" ? newToBrandQuestion() : "Already have access?"}{" "}
          <Link href={mode === "login" ? "/signup" : "/login"} className="font-semibold text-sageDark hover:text-sage">
            {mode === "login" ? "Create account" : "Login"}
          </Link>
        </p>
        {process.env.NEXT_PUBLIC_DEMO_URL ? (
          <p className="mt-3 text-center text-sm font-medium text-muted">
            <a href={process.env.NEXT_PUBLIC_DEMO_URL} className="font-semibold text-sageDark hover:text-sage">
              Open Demo
            </a>
            <span className="text-muted"> — isolated sample business</span>
          </p>
        ) : null}
      </section>
    </main>
  );
}
