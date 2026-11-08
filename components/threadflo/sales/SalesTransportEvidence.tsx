"use client";

import { useEffect, useState } from "react";
import { captureJSON } from "@/lib/smart-capture/client";

type Evidence = { eway_number: string; generated_on: string; evidence: string };

export function SalesTransportEvidence({ id, eligibility }: { id: string; eligibility: string }) {
  const [result, setResult] = useState<{ evidence: Evidence | null; canRecord: boolean }>();
  const [number, setNumber] = useState("");
  const [date, setDate] = useState("");
  const [evidence, setEvidence] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const url = `/api/sales/visits/${encodeURIComponent(id)}/eway`;
  useEffect(() => {
    let active = true;
    void captureJSON(url).then(value => { if (active) setResult(value as typeof result); })
      .catch(error => { if (active) setMessage(error.message); });
    return () => { active = false; };
  }, [url]);
  async function save() {
    setBusy(true);
    try {
      const response = await captureJSON(url, { number, date, evidence });
      setResult({ evidence: response.evidence as Evidence, canRecord: false });
      setMessage("");
    } catch (error) { setMessage((error as Error).message); }
    finally { setBusy(false); }
  }
  return <details className="sv-field">
    <summary>E-way bill</summary>
    <p>{eligibility === "required" ? "Generate an e-way bill before movement." : eligibility === "review_state_rules" ? "Review state transport rules before movement." : "Review the consignment for any special requirement."}</p>
    {result?.evidence ? <p>Portal reference recorded by staff · {result.evidence.eway_number} · {result.evidence.generated_on}</p>
      : result?.canRecord ? <form onSubmit={event => { event.preventDefault(); void save(); }}>
        <label>Portal e-way bill number<input inputMode="numeric" pattern="[0-9]{12}" value={number} onChange={event => setNumber(event.target.value)} required /></label>
        <label>Generated date<input type="date" value={date} onChange={event => setDate(event.target.value)} required /></label>
        <label>Supporting portal reference<input value={evidence} onChange={event => setEvidence(event.target.value)} required minLength={5} maxLength={500} /></label>
        <button type="submit" className="tf-button" disabled={busy}>Record portal reference</button>
      </form> : null}
    {message && <p role="status">{message}</p>}
  </details>;
}
