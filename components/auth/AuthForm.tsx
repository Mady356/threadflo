"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Eye, EyeOff } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { VERIFICATION_PENDING_MESSAGE, passwordResetRedirectUrl } from "@/lib/auth/onboarding";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { PWAAuthSlot } from "@/components/pwa/PWAAuthSlot";
import { Screen, Alert } from "@/components/threadflo/ui";
import { signInDestination } from "@/lib/threadflo/routes";

export function AuthForm({ mode, founderOnly = false }: { mode: "login" | "signup"; founderOnly?: boolean }) {
  const auth = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get("next");
  const [name, setName] = useState("");
  const [organization, setOrganization] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [pendingEmail, setPendingEmail] = useState("");
  const [resendIn, setResendIn] = useState(0);

  useEffect(() => {
    if (auth.needsRecovery) {
      router.replace("/auth/recovery");
      return;
    }
    if (auth.status === "authenticated" && (auth.user?.businessId || auth.user?.localFounder || auth.user?.controlRoomFounder)) {
      router.replace(signInDestination(next, auth.user.localFounder || auth.user.controlRoomFounder));
    }
  }, [auth.needsRecovery, auth.status, auth.user, next, router]);

  useEffect(() => {
    if (params.get("error") === "verification_failed") {
      setError("That verification link is invalid or has expired. Request a new one.");
    }
    if (params.get("pending") === "1") setMessage(VERIFICATION_PENDING_MESSAGE);
    if (params.get("pending") === "disabled") {
      setError("Email confirmation is not enabled for this project, so the organization was not created.");
    }
  }, [params]);

  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = window.setTimeout(() => setResendIn((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [resendIn]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = mode === "login"
        ? await auth.signIn(email, password)
        : await auth.signUp({ fullName: name, businessName: organization, email, password });
      if (!result.ok) {
        setError(result.error);
        if (result.code === "email_unconfirmed") setPendingEmail(email.trim().toLowerCase());
        return;
      }
      if (result.needsRecovery) {
        router.replace("/auth/recovery");
        return;
      }
      if (result.pendingVerification) {
        setPendingEmail(email.trim().toLowerCase());
        setMessage(result.message || VERIFICATION_PENDING_MESSAGE);
        setResendIn(60);
        return;
      }
      if (result.user) router.replace(signInDestination(next, result.user.localFounder || result.user.controlRoomFounder));
    } catch {
      setError("Authentication is temporarily unavailable. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function forgot() {
    if (!email.trim()) {
      setError("Enter your email first.");
      return;
    }
    if (!auth.backendConfigured) {
      setError("Password recovery is not available in the local preview.");
      return;
    }
    setBusy(true);
    setError("");
    const redirectTo = passwordResetRedirectUrl(window.location.origin);
    const { error: resetError } = await createSupabaseBrowserClient().auth.resetPasswordForEmail(email.trim(), { redirectTo });
    setBusy(false);
    setMessage(resetError ? "Could not send the reset link. Try again." : "If this email has an account, a password reset link has been sent.");
  }

  async function resend() {
    if (!pendingEmail || resendIn > 0) return;
    setBusy(true);
    setError("");
    const result = await auth.resendVerification(pendingEmail);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      if (result.code === "already_registered") setPendingEmail("");
      return;
    }
    setMessage(result.message || "We sent another verification email.");
    setResendIn(60);
  }

  if (pendingEmail && message) {
    return (
      <Screen title="Check your email" detail>
        <Alert title={message}>
          The organization is created after the address is verified. It is not active yet.
        </Alert>
        {error ? <small className="tf-auth-error" role="alert">{error}</small> : null}
        <div className="tf-auth-footer">
          <button className="tf-button tf-primary" type="button" disabled={busy || resendIn > 0} onClick={() => void resend()}>
            {resendIn > 0 ? `Resend verification email in ${resendIn}s` : "Resend verification email"}
          </button>
          <Link className="tf-link" href="/login">Log in</Link>
        </div>
      </Screen>
    );
  }

  return (
    <Screen title={mode === "login" ? (founderOnly ? "Control Room sign-in" : "Log in") : "Create organization"} detail>
      <form id="tf-auth-form" onSubmit={(event) => void submit(event)} className="tf-auth-fields">
        {auth.status === "session_expired" ? <Alert title="Your session has ended">Log in again to continue. Your drafts are kept on this phone.</Alert> : null}
        {mode === "signup" ? (
          <>
            <label className="tf-input"><span>Your name</span><input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" required /></label>
            <label className="tf-input">
              <span>Organization name</span>
              <input value={organization} onChange={(event) => setOrganization(event.target.value)} autoComplete="organization" required />
              <small>Shown on every document.</small>
            </label>
          </>
        ) : null}
        <label className="tf-input">
          <span>Email</span>
          <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required />
          {mode === "signup" ? <small>Each email belongs to one organization.</small> : null}
        </label>
        <label className="tf-input">
          <span>Password</span>
          <div className={`tf-password ${error ? "error" : ""}`}>
            <input type={visible ? "text" : "password"} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={mode === "login" ? "current-password" : "new-password"} required minLength={mode === "signup" ? 8 : undefined} />
            <button type="button" aria-label={visible ? "Hide password" : "Show password"} onClick={() => setVisible(!visible)}>{visible ? <EyeOff /> : <Eye />}</button>
          </div>
          {error ? <small className="tf-auth-error" role="alert">{error}</small> : null}
        </label>
        {mode === "login" ? (
          <>
            <button type="button" className="tf-link tf-left" onClick={() => void forgot()}>Forgot password</button>
            <p className="tf-cap">{founderOnly ? "Use your Control Room account." : "You'll open the organization this email belongs to."}</p>
            {pendingEmail ? (
              <button type="button" className="tf-link tf-left" disabled={busy || resendIn > 0} onClick={() => void resend()}>
                {resendIn > 0 ? `Resend verification email in ${resendIn}s` : "Resend verification email"}
              </button>
            ) : null}
          </>
        ) : null}
        {message ? <Alert title={message} /> : null}
        <PWAAuthSlot />
        <div className="tf-auth-footer">
          <button className="tf-button tf-primary" type="submit" disabled={busy || auth.status === "loading"}>{busy ? "Please wait…" : mode === "login" ? "Log in" : "Create organization"}</button>
          {!founderOnly && <Link className="tf-link" href={mode === "login" ? "/signup" : "/login"}>{mode === "login" ? "Create organization" : "Log in"}</Link>}
        </div>
      </form>
    </Screen>
  );
}
