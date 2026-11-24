"use client";
/* eslint-disable @next/next/no-img-element */

import { useCallback, useEffect, useState } from "react";
import { sourcePhotoUrl } from "@/lib/vision/guided-flow";

type SavedReview = { id: string; reference_id?: string; referenceId?: string; decision: string };

type Crop = {
  id: string;
  asset_id: string;
  geometry: { kind: "rectangle"; x: number; y: number; width: number; height: number } | { kind: "polygon"; points: { x: number; y: number }[] };
  model_id: string;
  model_version: string;
  preprocessing: string;
  checkpoint_verified: boolean;
  checkpoint_sha256: string | null;
  description: string | null;
  revision: number;
  removed_at?: string | null;
};

const DECISIONS = [
  ["usable", "Usable", "usability"],
  ["unusable", "Unusable", "usability"],
  ["cannot_assess", "Cannot assess", "usability"],
  ["include", "Include in research gallery", "inclusion"],
  ["reject_inclusion", "Reject inclusion", "inclusion"],
  ["same_shape", "Same motif shape", "pair"],
  ["different_motif", "Different motifs", "pair"],
  ["insufficient_evidence", "Insufficient evidence", "pair"],
  ["group_remove", "Remove group link", "group"],
] as const;

function Overlay({ crop }: { crop: Crop }) {
  if (crop.geometry?.kind === "rectangle") {
    const box = crop.geometry;
    return <div style={{ position: "absolute", left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%`, border: "2px solid #9c3b4a" }} />;
  }
  if (crop.geometry?.kind === "polygon") {
    const points = crop.geometry.points.map(point => `${point.x},${point.y}`).join(" ");
    return <svg viewBox="0 0 1 1" preserveAspectRatio="none" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}><polygon points={points} fill="none" stroke="#9c3b4a" strokeWidth="0.01" /></svg>;
  }
  return null;
}

function Frame({ crop, label, missing, onMissing }: { crop: Crop; label: string; missing: boolean; onMissing: () => void }) {
  return (
    <figure>
      {missing ? <p className="gpc-note">The source photograph is unavailable.</p> : (
        <div style={{ position: "relative" }}>
          <img src={sourcePhotoUrl(crop.asset_id)} alt={label} style={{ width: "100%" }} onError={onMissing} />
          <Overlay crop={crop} />
        </div>
      )}
      <figcaption>{label}{crop.description ? `. ${crop.description}` : ""}</figcaption>
    </figure>
  );
}

export function MotifReview({ preview = false, entityId = "" }: { preview?: boolean; entityId?: string }) {
  const [crops, setCrops] = useState<Crop[]>([]);
  const [reviews, setReviews] = useState<SavedReview[]>([]);
  const [selected, setSelected] = useState<string>("");
  const [groupId, setGroupId] = useState("");
  const [message, setMessage] = useState(preview ? "" : entityId ? "Loading saved crops." : "Open a branch before reviewing motif crops.");
  const [missing, setMissing] = useState<Record<string, boolean>>({});
  const crop = crops.find(item => item.id === selected) || crops[0];
  const neighbour = crops.find(item => item.id !== crop?.id);

  const load = useCallback(async () => {
    const response = await fetch(`/api/vision/motif-gallery?entity=${encodeURIComponent(entityId)}`);
    const payload = await response.json();
    if (!response.ok) { setMessage(payload.error || "The motif gallery could not be read."); return; }
    setCrops(((payload.references || []) as Crop[]).filter(item => !item.removed_at)); // A revoked crop leaves review.
    setReviews(payload.reviews || []);
    setMessage((payload.references || []).length ? "" : "No motif crop is waiting in this branch.");
  }, [entityId]);

  useEffect(() => { if (!preview && entityId) void load(); }, [preview, entityId, load]);

  async function choose(decision: string, kind: string) {
    if (preview || !crop) return;
    const response = await fetch("/api/vision/motif-gallery", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "review", referenceId: crop.id, kind, decision, otherReferenceId: kind === "pair" ? neighbour?.id : null, groupId: decision === "group_add" ? groupId : null }),
    });
    const payload = await response.json();
    if (!response.ok) { setMessage(payload.error || "The decision could not be saved."); return; }
    await load();
    setMessage("Saved. Reload shows the same decision.");
  }

  async function revoke() {
    if (preview || !crop) return;
    if (!window.confirm("Revoke this crop? It leaves new gallery snapshots and search, its identity associations are closed, and a Passport attribute promoted from it needs review. The Passport value is not removed. This cannot be undone.")) return;
    const response = await fetch("/api/vision/motif-gallery", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "revoke", referenceId: crop.id }) });
    const payload = await response.json();
    if (!response.ok) { setMessage(payload.error || "The crop could not be revoked."); return; }
    setSelected("");
    await load();
    setMessage("Revoked. Its identity associations are closed; a promoted attribute that used it needs review.");
  }

  if (preview) {
    return (
      <main className="gpc">
        <header className="gpc-top"><p className="gpc-kicker">Motif reference review</p><h1>Synthetic review fixture</h1></header>
        <p className="gpc-note">Synthetic review fixture. This is not a photograph from a business. Inclusion does not accept a product attribute or a motif identity.</p>
      </main>
    );
  }

  const mine = reviews.filter(review => (review.reference_id || review.referenceId) === crop?.id);
  return (
    <main className="gpc">
      <header className="gpc-top"><p className="gpc-kicker">Motif reference review</p><h1>Review this crop before it can be searched</h1></header>
      <p className="gpc-note">Inclusion in the research gallery does not accept a product attribute, a motif identity, or a supplier article. A similarity score is an uncalibrated ranking signal. The box includes surrounding textile.</p>
      {message ? <p className="gpc-note">{message}</p> : null}
      {crop ? (
        <div className="gpc-region-list">
          <Frame crop={crop} label="Source photograph" missing={Boolean(missing[crop.asset_id])} onMissing={() => setMissing(current => ({ ...current, [crop.asset_id]: true }))} />
          {neighbour ? <Frame crop={neighbour} label="Proposed neighbour. Not an accepted match." missing={Boolean(missing[neighbour.asset_id])} onMissing={() => setMissing(current => ({ ...current, [neighbour.asset_id]: true }))} /> : <p className="gpc-note">No other crop is available to compare.</p>}
        </div>
      ) : null}
      {crop ? <p className="gpc-note">Model {crop.model_id}@{crop.model_version}. Preprocessing {crop.preprocessing}. Checkpoint {crop.checkpoint_verified ? crop.checkpoint_sha256 : "not verified"}. DINOv2 has not isolated the motif from the surrounding cloth.</p> : null}
      <div className="gpc-actions">
        {crops.map((item, index) => <button key={item.id} type="button" className={item.id === crop?.id ? "gpc-primary" : ""} aria-pressed={item.id === crop?.id} onClick={() => setSelected(item.id)}>{`Crop ${index + 1}${item.description ? ` · ${item.description}` : ""}`}</button>)}
        {DECISIONS.map(([value, label, kind]) => <button key={value} type="button" disabled={!crop || (kind === "pair" && !neighbour)} onClick={() => void choose(value, kind)}>{label}</button>)}
        <input aria-label="Provisional group" value={groupId} onChange={event => setGroupId(event.target.value)} placeholder="Provisional group" />
        <button type="button" disabled={!crop || !groupId} onClick={() => void choose("group_add", "group")}>Add group link</button>
        <button type="button" disabled={!crop} onClick={() => void revoke()}>Revoke crop</button>
      </div>
      <section>
        <h2>Saved decision</h2>
        <ul>{mine.length ? mine.map(review => <li key={review.id}>{review.decision}</li>) : <li>No decision yet. Another reviewer answer stays hidden until you record one.</li>}</ul>
      </section>
    </main>
  );
}
