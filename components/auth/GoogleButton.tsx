"use client";
import { useEffect, useState } from "react";
import { Alert, Button } from "@/components/threadflo/ui";
import { useAuth } from "@/lib/auth";
import { insideAnotherApp, openInChrome } from "@/lib/auth/google";
import { copyText } from "@/lib/share/native";
import "./start.css";

/**
 * Google's own button, light theme: its logo, colours, font and spacing are fixed by its branding rules, which it
 * checks before showing our name on its page. Do not restyle it. https://developers.google.com/identity/branding-guidelines
 * The logo is in /icons, which the middleware leaves open to people who are not signed in.
 */
export function GoogleButton({ next, disabled = false }: { next?: string | null; disabled?: boolean }) {
  const auth = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [inside, setInside] = useState(false);
  useEffect(() => {
    const standalone = window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    setInside(insideAnotherApp(navigator.userAgent, standalone));
    // Coming back from Google with the phone's Back button shows this page as it was left.
    const back = (event: PageTransitionEvent) => { if (event.persisted) setBusy(false); };
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, []);
  async function start() {
    setError(""); setBusy(true);
    const result = await auth.signInWithGoogle(next);
    if (result.error) { setError(result.error); setBusy(false); }
  }
  if (inside) return <OpenOutside />;
  return <>
    {error ? <p className="tf-start-error" role="alert">{error}</p> : null}
    <button type="button" className="tf-google" disabled={disabled || busy} aria-busy={busy} onClick={() => void start()}>
      <img src="/icons/google-g.png" width={20} height={20} alt="" /><span>{busy ? "Opening Google…" : "Continue with Google"}</span>
    </button>
  </>;
}

/** Google turns people away inside the browser of Instagram, Facebook and some other apps. Say so before they try. */
function OpenOutside() {
  // Shown only in the browser, after the check above. The address without its query: an old "stopped" note does not travel.
  const here = window.location.origin + window.location.pathname, chrome = openInChrome(here, navigator.userAgent), browser = /iPhone|iPad|iPod/.test(navigator.userAgent) ? "Safari" : "Chrome";
  const [said, setSaid] = useState("");
  return <>
    <Alert title={`Open this in ${browser} first`} tone="watch">Google does not sign people in from inside another app.{chrome ? "" : ` Copy the link, open ${browser} and paste it.`}</Alert>
    {chrome ? <a className="tf-button tf-primary" data-tf-action="primary" href={chrome}>Open in Chrome</a> : null}
    <Button variant={chrome ? "secondary" : "primary"} onClick={async () => setSaid((await copyText(here)) ? "Link copied" : "Could not copy. Press and hold the address instead.")}>{said || "Copy the link"}</Button>
  </>;
}
