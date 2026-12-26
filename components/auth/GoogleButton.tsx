"use client";
import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { insideAnotherApp } from "@/lib/auth/google";
import "./start.css";

/**
 * Google's own button, light theme: its logo, colours, font and spacing are fixed by its branding rules, which it
 * checks before showing our name on its page. Do not restyle it. https://developers.google.com/identity/branding-guidelines
 */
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
    <button type="button" className="tf-google" disabled={disabled || busy} aria-busy={busy || undefined} onClick={() => void start()}>
      <img src="/icons/google-g.png" width="20" height="20" alt="" /><span>{busy ? "Opening Google…" : "Continue with Google"}</span>
    </button>
  </>;
}
