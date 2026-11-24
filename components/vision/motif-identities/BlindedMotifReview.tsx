"use client";

import { useEffect, useState } from "react";
import type { BlindedReviewSession } from "@/lib/vision/independent-review";
import { Crop } from "./MotifIdentities";

// Deliberately separate from the catalogue: this screen never requests identity names, associations or model suggestions.
export function BlindedMotifReview({ entityId }: { entityId: string }) {
  const [references, setReferences] = useState<{ referenceId: string; revision: number }[]>([]);
  const [reference, setReference] = useState("");
  const [session, setSession] = useState<BlindedReviewSession | null>(null);
  const [decision, setDecision] = useState("identity");
  const [identityName, setIdentityName] = useState("");
  const [description, setDescription] = useState("");
  const [message, setMessage] = useState(entityId ? "Loading reviewed crops." : "Open a branch before reviewing motifs.");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [beginKey, setBeginKey] = useState("");
  useEffect(() => {
    if (!entityId) return;
    const controller = new AbortController();
    void fetch(`/api/vision/motif-identities/reviews?entity=${encodeURIComponent(entityId)}`, { signal: controller.signal }).then(async response => {
      const data = await response.json();
      if (!response.ok) { setMessage(data.error || "Crops could not be read."); return; }
      setReferences(data); setMessage(data.length ? "Choose a crop to begin a blinded judgment." : "No eligible reviewed crop is available.");
    }).catch(error => { if (error.name !== "AbortError") setMessage("Crops could not be read. Reload and try again."); });
    return () => controller.abort();
  }, [entityId]);
  async function submit(action: "begin" | "decide") {
    setBusy(true);
    try {
      const key = beginKey || crypto.randomUUID();
      setBeginKey(key);
      const response = await fetch("/api/vision/motif-identities/reviews", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify(action === "begin" ? { action, entityId, referenceId: reference, idempotencyKey: key } : { action, entityId, sessionId: session?.sessionId, decision, identityName, description }),
      });
      const data = await response.json();
      if (!response.ok) { setMessage(data.error || "The judgment could not be saved. Try again."); return; }
      if (action === "begin") { setSession(data.saved); setMessage("Assess the photograph before consulting the catalogue or any similarity suggestions."); }
      else { setSaved(true); setMessage(`Judgment saved. Review independence: ${data.saved.label_independence}. Identity acceptance and research approval still require separate human decisions.`); }
    } catch { setMessage("The judgment could not be saved. Check the connection and retry."); }
    finally { setBusy(false); }
  }
  return <main className="gpc mid mid-blind">
    <header className="gpc-top"><p className="gpc-kicker">Motif identities</p><h1>Blinded human review</h1></header>
    <p className="gpc-note">Judge the drawing from the photograph. Model suggestions and existing labels stay hidden until your judgment is saved. Prior exposure recorded by this system prevents an independent label. Describe uncertainty when the motif is unclear.</p>
    <p role="status" className="gpc-note">{message}</p>
    {!session ? <section>
      <label htmlFor="blind-reference">Reviewed crop</label><select id="blind-reference" value={reference} disabled={busy} onChange={event => { setReference(event.target.value); setBeginKey(""); }}>
        <option value="">Choose a crop</option>{references.map((item,index) => <option key={item.referenceId} value={item.referenceId}>Crop {index+1}, revision {item.revision}</option>)}
      </select>
      <button type="button" disabled={!reference || busy} onClick={() => void submit("begin")}>{busy ? "Opening" : "Begin blinded review"}</button>
    </section> : <section>
      <Crop assetId={session.assetId} geometry={session.geometry} label="Photograph and selected motif region" />
      {session.priorExposure ? <p className="gpc-note">A prior suggestion or label exposure is recorded. This judgment will remain engineering evidence.</p> : null}
      <form onSubmit={event => { event.preventDefault(); void submit("decide"); }}>
        <fieldset disabled={busy || saved}>
          <legend>Your judgment</legend>
          <label htmlFor="blind-decision">Decision</label><select id="blind-decision" value={decision} onChange={event => setDecision(event.target.value)}>
            <option value="identity">Known motif identity</option><option value="novel">Previously unseen motif</option>
            <option value="cannot_assess">Cannot assess photograph</option><option value="uncertain">Uncertain identity</option>
          </select>
          {decision === "identity" ? <label>Identity name from your own judgment <input value={identityName} onChange={event => setIdentityName(event.target.value)} maxLength={80} required /></label> : null}
          <label>Describe the motif and your reasoning <textarea value={description} onChange={event => setDescription(event.target.value)} required maxLength={500} /></label>
          <p className="gpc-note">A known motif name must match one confirmed identity. If you do not know its catalogue name, save an uncertain judgment. This form creates no identity or product link.</p>
          <button type="submit" className="gpc-primary">{busy ? "Saving" : "Save human judgment"}</button>
        </fieldset>
      </form>
    </section>}
  </main>;
}
