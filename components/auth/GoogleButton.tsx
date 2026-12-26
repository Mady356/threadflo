"use client";
import { useState } from "react";
import { Button } from "@/components/threadflo/ui";
import { useAuth } from "@/lib/auth";
import { insideAnotherApp } from "@/lib/auth/google";

/** Google requires its own mark on this button before launch: see "Sign in with Google" in docs/AUTH_PRODUCTION.md. */
export function GoogleButton({ next, disabled = false }: { next?: string | null; disabled?: boolean }) {
  const auth = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function start() {
    setError("");
    const standalone = window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (insideAnotherApp(navigator.userAgent, standalone)) {
      setError("Google does not sign people in from inside another app. Open this page in Chrome or Safari.");
      return;
    }
    setBusy(true);
    const result = await auth.signInWithGoogle(next);
    if (result.error) { setError(result.error); setBusy(false); }
  }
  return <>
    {error ? <p className="tf-start-error" role="alert">{error}</p> : null}
    <Button variant="primary" loading={busy} disabled={disabled} onClick={() => void start()}>{busy ? "Opening Google…" : "Continue with Google"}</Button>
  </>;
}
