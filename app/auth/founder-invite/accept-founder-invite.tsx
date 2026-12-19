"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Screen } from "@/components/threadflo/ui";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

const invalidInvite = "This invitation is invalid or has expired. Ask for a new one.";

export function AcceptFounderInvite() {
  const router = useRouter();
  const token = useRef<string | null>(null);
  const invitedUser = useRef<string | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    const value = fragment.get("invite");
    if (fragment.getAll("invite").length === 1 && value && /^[A-Za-z0-9_-]{32,128}$/.test(value)) {
      token.current = value;
      setReady(true);
    } else if (!token.current) {
      setError(invalidInvite);
    }
    if (window.location.hash) window.history.replaceState(window.history.state, "", window.location.pathname);
  }, []);

  async function accept() {
    if ((!token.current && !invitedUser.current) || busy) return;
    setBusy(true);
    setError("");
    try {
      const supabase = createSupabaseBrowserClient();
      if (token.current) {
        const { data, error: verificationError } = await supabase.auth.verifyOtp({
          token_hash: token.current,
          type: "invite",
        });
        if (verificationError || !data.user) {
          token.current = null;
          setReady(false);
          setError(invalidInvite);
          return;
        }
        invitedUser.current = data.user.id;
        token.current = null;
      }
      const response = await fetch("/api/auth/me", { cache: "no-store", redirect: "error" });
      if (response.status >= 500) throw new Error("verification_unavailable");
      const session = response.ok ? await response.json() : null;
      if (session?.user?.id !== invitedUser.current || session.user.controlRoomFounder !== true) {
        invitedUser.current = null;
        setReady(false);
        await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
        setError(invalidInvite);
        return;
      }
      router.replace("/auth/reset-password");
    } catch {
      setError("HQ couldn’t verify your invitation. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return <Screen title="Join Threadflo HQ" detail>
    <div className="tf-auth-fields">
      <p>Accept your founder invitation, then choose your password.</p>
      {error && <small className="tf-auth-error" role="alert">{error}</small>}
      <button type="button" className="tf-button tf-primary" onClick={() => void accept()} disabled={!ready || busy}>
        {busy ? "Verifying invitation…" : "Accept invitation"}
      </button>
    </div>
  </Screen>;
}
