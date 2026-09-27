"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Screen, Alert } from "@/components/threadflo/ui";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";

export default function ResetPasswordPage() {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!isSupabaseConfigured()) {
      setError("Password recovery is not available in the local preview.");
      return;
    }
    const supabase = createSupabaseBrowserClient();
    supabase.auth.getUser().then(({ data }) => {
      const confirmed = Boolean(data.user?.email_confirmed_at);
      setReady(confirmed);
      if (!confirmed) setError("This reset link is invalid or has expired. Request a new one from the log in page.");
    }).catch(() => setError("This reset link is invalid or has expired. Request a new one from the log in page."));
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (password.length < 8) {
      setError("Use at least 8 password characters.");
      return;
    }
    setBusy(true);
    setError("");
    const { error: updateError } = await createSupabaseBrowserClient().auth.updateUser({ password });
    setBusy(false);
    if (updateError) {
      setError(updateError.message);
      return;
    }
    setMessage("Password updated.");
    router.replace("/");
  }

  return (
    <Screen title="Choose a new password" detail>
      <form onSubmit={(event) => void submit(event)} className="tf-auth-fields">
        {message ? <Alert title={message} /> : null}
        <label className="tf-input">
          <span>New password</span>
          <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" required minLength={8} disabled={!ready || busy} />
          {error ? <small className="tf-auth-error" role="alert">{error}</small> : null}
        </label>
        <div className="tf-auth-footer">
          <button className="tf-button tf-primary" type="submit" disabled={!ready || busy}>{busy ? "Please wait…" : "Update password"}</button>
        </div>
      </form>
    </Screen>
  );
}
