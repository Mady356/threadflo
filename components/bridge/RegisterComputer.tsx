"use client";

import { OSStoreContext } from "@/lib/os-store-provider";
import { useContext, useState } from "react";
import { Button } from "@/components/threadflo/ui";

export function RegisterComputer({ hasDevices = false }: { hasDevices?: boolean }) {
  const store = useContext(OSStoreContext) as {activeEntityId?: string} | null;
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const [expiry, setExpiry] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function generate() {
    setBusy(true);
    setError("");
    setCode("");
    try {
      const response = await fetch("/api/bridge/devices/pairing-codes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storeEntityId: store?.activeEntityId }),
      });
      const body = await response.json().catch(() => ({})) as { code?: string; expiresAt?: string };
      if (!response.ok || !body.code || !body.expiresAt) {
        if (response.status === 403) throw new Error("Only an owner or admin can connect a shop computer.");
        throw new Error("We couldn't create a pairing code. Try again.");
      }
      setCode(body.code);
      setExpiry(body.expiresAt);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "We couldn't create a pairing code. Try again.");
    } finally {
      setBusy(false);
    }
  }
  if (!open) {
    return (
      <Button variant="primary" className="tf-bridge-connect" onClick={() => setOpen(true)}>
        {hasDevices ? "+ Connect another computer" : "Connect a computer"}
      </Button>
    );
  }

  return (
    <section className="tf-card tf-bridge-pairing" aria-labelledby="bridge-pairing-title">
      <h2 id="bridge-pairing-title">Connect a computer</h2>
      <ol>
        <li>Install and open Threadflo Bridge on the computer.</li>
        <li>Create a temporary pairing code.</li>
        <li>Enter the code in Bridge.</li>
      </ol>
      {!code ? (
        <Button variant="primary" disabled={busy} onClick={() => void generate()}>
          {busy ? "Creating…" : "Create pairing code"}
        </Button>
      ) : (
        <div className="tf-bridge-code" role="status" aria-live="polite">
          <strong>{code}</strong>
          <p>This code can be used once and expires shortly.</p>
          <p>Expires {new Date(expiry).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.</p>
        </div>
      )}
      {error ? <p className="tf-bridge-error" role="alert">{error}</p> : null}
    </section>
  );
}
