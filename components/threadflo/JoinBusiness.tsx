"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { JoinWithGoogle, type JoinPreview } from "@/components/auth/JoinWithGoogle";
import { StartScreen } from "@/components/auth/StartScreen";
import { googleSignInOn } from "@/lib/auth/google";
import { ONBOARDING_COUNTRIES, toE164 } from "@/lib/onboarding/phone";
import { Alert, Button } from "./ui";

/** The invitation decides how a person is checked: a code to its phone number, or Google and the owner. */
export function JoinBusiness({ token }: { token: string }) {
  const [preview, setPreview] = useState<JoinPreview | null>(null);
  const [error, setError] = useState(""), [gone, setGone] = useState(false);
  const load = useCallback(async () => {
    const response = await fetch(`/api/onboarding/invitations/${encodeURIComponent(token)}`, { cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    if (response.status === 404) return setGone(true);
    if (!response.ok) throw new Error(data.error || "Could not open this invitation. Try again.");
    setPreview(data);
  }, [token]);
  const open = useCallback(() => {
    setError("");
    void load().catch((reason: Error) => setError(reason.message));
  }, [load]);
  useEffect(open, [open]);
  if (preview?.verify === "google") return <JoinWithGoogle token={token} preview={preview} reload={load} switchedOn={googleSignInOn()} />;
  if (preview) return <JoinWithPhone token={token} />;
  if (gone) return <StartScreen title="This link no longer works" footer={<Link className="tf-button" href="/login">Log in</Link>}>
    <Alert title="A newer link may have been made" tone="watch">Ask the person who sent it for a new one, and check that you opened the whole link.</Alert>
  </StartScreen>;
  return <StartScreen title={error ? "This link did not open" : "Opening your invitation…"} footer={error ? <><Button onClick={open}>Try again</Button><Link className="tf-button" href="/login">Log in</Link></> : null}>
    {error ? <p className="tf-start-error" role="alert">{error}</p> : null}
  </StartScreen>;
}

function JoinWithPhone({ token }: { token: string }) {
  const auth = useAuth();
  const [preview, setPreview] = useState<JoinPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const countryCode = useRef<HTMLSelectElement>(null);
  const nationalNumber = useRef<HTMLInputElement>(null);
  const [otp, setOtp] = useState("");
  const [phase, setPhase] = useState<"details" | "code" | "done">("details");
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [joined, setJoined] = useState<{ businessName: string; role: string; needsSwitch: boolean } | null>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((current) => current - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  useEffect(() => {
    void fetch(`/api/onboarding/invitations/${encodeURIComponent(token)}`)
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "This invitation is not valid.");
        setPreview(data);
      })
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "This invitation is not valid."));
  }, [token]);

  const phoneNumber = () => toE164(countryCode.current?.value || "", nationalNumber.current?.value || "");

  const sendCode = async () => {
    setError(null);
    const phone = phoneNumber();
    if (!phone) {
      setError("Enter the phone number on the invitation.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(`/api/onboarding/invitations/${encodeURIComponent(token)}/otp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone }),
      });
      const data = await response.json();
      if (!response.ok || !data.sent) {
        setError(data.error || "No SMS was sent.");
        return;
      }
      setCooldown(data.cooldownSeconds || 30);
      setPhase("code");
    } catch {
      setError("Could not request a verification code. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  const verifyAndJoin = async () => {
    const phone = phoneNumber();
    if (!phone || otp.length !== 6) {
      setError("Enter the 6-digit code.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/onboarding/invitations/${encodeURIComponent(token)}/accept`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, otp }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || "Could not join this business.");
        return;
      }
      setJoined(data);
      setPhase("done");
      await auth.refreshSession();
    } catch {
      setError("Could not confirm this invitation. Check your connection and try the original link again.");
    } finally {
      setBusy(false);
    }
  };

  const checkingSession = auth.status === "loading";
  const canVerify = preview?.status === "pending" || preview?.status === "accepted";
  const confirmed = joined || (preview?.acceptedForViewer ? preview : null);
  if (confirmed) {
    return (
      <section className="tf-onboard">
        <div className="tf-safe-top" />
        <div className="tf-body">
          <h1>You joined {confirmed.businessName}</h1>
          <p className="tf-sub">Your role is {confirmed.role}. You share this business&apos;s products, purchases, production and sales.</p>
          {confirmed.needsSwitch ? <Alert title="This is an additional business" tone="watch">Your previous workspace is still active. Switch businesses from More → Team.</Alert> : null}
        </div>
        <footer className="tf-footer"><Link className="tf-button tf-primary" href={confirmed.needsSwitch ? "/more/team" : "/"}>
          {confirmed.needsSwitch ? "Open Team & businesses" : "Go to dashboard"}
        </Link></footer>
      </section>
    );
  }

  return (
    <section className="tf-onboard">
      <div className="tf-safe-top" />
      <div className="tf-body">
        <h1>You&apos;ve been invited</h1>
        {!preview && !error ? <p className="tf-sub">Opening the invitation…</p> : null}
        {preview ? (
          <>
            <div className="tf-card">
              <p className="tf-cap">Business</p>
              <h2>{preview.businessName}</h2>
              <p className="tf-sub">{preview.inviteeName} · {preview.role}</p>
              <p className="tf-sub">You are joining the shared workspace. Access starts only after this phone number is verified.</p>
            </div>
            {checkingSession ? <p className="tf-sub" role="status">Checking your session…</p> : !canVerify ? <Alert title={`This invitation is ${preview.status}.`} tone="watch" /> : (
              <>
                <div className="tf-fields">
                  <label className="tf-field"><span>Country</span>
                    <select ref={countryCode} defaultValue="91">
                      {ONBOARDING_COUNTRIES.map((country) => <option key={country.code} value={country.code}>{country.label}</option>)}
                    </select>
                  </label>
                  <label className="tf-field"><span>Phone number</span><input ref={nationalNumber} type="tel" autoComplete="tel-national" /></label>
                </div>
                {phase === "code" ? (
                  <>
                    <label className="tf-field" style={{ display: "block" }}><span className="tf-sub">6-digit code</span>
                      <input inputMode="numeric" autoComplete="one-time-code" value={otp} onChange={(event) => setOtp(event.target.value.replace(/\D/g, "").slice(0, 6))} />
                    </label>
                    <button className="tf-link" type="button" disabled={busy || cooldown > 0} onClick={sendCode}>{cooldown > 0 ? `Resend code in 00:${String(cooldown).padStart(2, "0")}` : "Resend code"}</button>
                  </>
                ) : null}
              </>
            )}
          </>
        ) : null}
        {error ? <Alert title={error} tone="urgent" /> : null}
      </div>
      <footer className="tf-footer">
        {!checkingSession && canVerify && phase === "details" ? <Button variant="primary" disabled={busy} onClick={sendCode}>{busy ? "Sending…" : "Send OTP"}</Button> : null}
        {!checkingSession && phase === "code" ? <Button variant="primary" disabled={busy} onClick={verifyAndJoin}>{busy ? "Checking…" : "Verify and join"}</Button> : null}
        <Link className="tf-button" href="/welcome">Back</Link>
      </footer>
    </section>
  );
}
