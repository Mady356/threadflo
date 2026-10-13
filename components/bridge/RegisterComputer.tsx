"use client";
import { useState } from "react";
export function RegisterComputer() {
  const [code, setCode] = useState(""),
    [expiry, setExpiry] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function generate() {
    setBusy(true);
    setError("");
    setCode("");
    try {
      const response = await fetch("/api/bridge/devices/pairing-codes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const body = await response.json();
      if (!response.ok) throw Error(body.error || "Unable to create code");
      setCode(body.code);
      setExpiry(body.expiresAt);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to create code");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section>
      <p>
        Open the installed Threadflo Bridge application on the shop computer.
        Enter this single-use code in its registration dialog. Only register a
        computer you trust to print and connect to your accounting software.
      </p>
      <button
        className="tf-button tf-primary"
        disabled={busy}
        onClick={() => void generate()}
      >
        {busy ? "Creating…" : "Create pairing code"}
      </button>
      {code && (
        <div role="status">
          <p>
            <strong>{code}</strong>
          </p>
          <p>
            Expires {new Date(expiry).toLocaleTimeString()}. Creating another
            code retires this one.
          </p>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
