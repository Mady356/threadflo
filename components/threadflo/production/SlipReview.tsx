"use client";
import { useState } from "react";
import type { JobSlip } from "@/lib/production/slip";
import { Button } from "../ui";
export function SlipReview({ entity, job, url, canApply, apply }: {
  entity: string; job: string; url: string; canApply: boolean; apply: (result: JobSlip) => void;
}) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("not_read"), [error, setError] = useState("");
  const [result, setResult] = useState<JobSlip | null>(null), [canRetry, setCanRetry] = useState(true);
  const [applied, setApplied] = useState(false);
  const asset = /[?&]id=([0-9a-f-]{36})/i.exec(url)?.[1];
  if (!asset || !url.startsWith("/api/production/media?")) return null;
  async function load(read = false) {
    if (busy) return;
    setOpen(true); setBusy(true); setError("");
    try {
      const r = await fetch(read ? "/api/production/slip" : `/api/production/slip?${new URLSearchParams({ entity, job, asset: asset! })}`, read ? {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entity, job, asset, consent: true, retry: status === "failed" }),
      } : { cache: "no-store" });
      const body = await r.json();
      if (!r.ok) throw Error(body.error || "Could not read the slip");
      setStatus(body.status); setResult(body.result || null); setCanRetry(body.canRetry !== false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Slip unavailable");
      // Recover status only; never retry a paid read without another explicit tap.
      if (read) {
        try {
          const saved = await fetch(`/api/production/slip?${new URLSearchParams({ entity, job, asset: asset! })}`, { cache: "no-store" });
          if (saved.ok) {
            const body = await saved.json();
            setStatus(body.status); setResult(body.result || null); setCanRetry(body.canRetry !== false);
          }
        } catch { /* Keep the original error and manual status check available. */ }
      }
    }
    finally { setBusy(false); }
  }
  return <section className="pr-card">
    {!open ? <Button onClick={() => void load()}>Review paper slip</Button> : <>
      <h3>Paper slip · review required</h3>
      <p>Read slip sends only this selected image/PDF to OpenAI. It does not issue materials, create inventory or record a receipt.</p>
      <a href={url} target="_blank" rel="noreferrer">Open original slip</a>
      <p role="status">{busy ? "Loading / reading slip…" : status === "reading" ? "Reading in progress. Check the saved result shortly." : status === "ready" ? "Read complete · verify every suggestion against the original" : status === "failed" ? "Read did not complete. Your original is safe." : "Not read yet"}</p>
      {error ? <p role="alert">{error}</p> : null}
      <Button disabled={busy} onClick={() => void load()}>Check saved result</Button>
      {status !== "ready" && status !== "reading" ? <Button disabled={busy || !canRetry} onClick={() => void load(true)}>{status === "failed" ? "Retry Read slip" : "Read slip"}</Button> : null}
      {!canRetry && status === "failed" ? <p>Read limit reached. Enter the details manually from the original.</p> : null}
      {result ? <>
        <p>Document: {result.kind.replaceAll("_", " ")} · Reference: {result.reference || "Not read"}</p>
        <p>Worker: {result.worker || "Not read"} · Work: {result.work || "Not read"}</p>
        <p>Due: {result.dueDate || "Not read"}</p><p>{result.instructions}</p>
        {result.expectedOutput ? <p>Expected output: {result.expectedOutput}</p> : null}
        {result.warnings.map((warning, i) => <p className="pr-warning" key={i}>{warning}</p>)}
        {result.lines.map((line, i) => <div className="pr-card" key={i}>
          <b>Slip said: {line.text || "Unreadable item"}</b>
          <p>{line.code || "No code"} · {line.quantity ?? "Quantity unreadable"} {line.unit || "Unit unreadable"}</p>
          <p>{line.confidence < 0.8 ? "Uncertain · " : ""}Not matched to inventory. Select the exact stock using Items to send.</p>
        </div>)}
        {canApply && result.kind === "job_order" ? <Button disabled={busy || applied} onClick={() => { apply(result); setApplied(true); }}>{applied ? "Instructions copied to draft" : "Copy work instructions to draft"}</Button> : null}
        <p>Worker, quantities, stock matches and rates are never selected automatically. For a receipt, use the existing job’s Receive action and review its outputs and material reconciliation.</p>
      </> : null}
    </>}
  </section>;
}
