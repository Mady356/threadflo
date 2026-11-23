"use client";

import { useState } from "react";

const DECISIONS = [
  ["usable", "Usable"],
  ["unusable", "Unusable"],
  ["cannot_assess", "Cannot assess"],
  ["include", "Include in research gallery"],
  ["reject_inclusion", "Reject inclusion"],
  ["same_shape", "Same motif shape"],
  ["different_motif", "Different motifs"],
  ["insufficient_evidence", "Insufficient evidence"],
  ["group_remove", "Remove group link"],
] as const;

export function MotifReview({ preview = false }: { preview?: boolean }) {
  const [decision, setDecision] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const other = decision ? "different_motif" : null;
  return (
    <main className="gpc">
      <header className="gpc-top">
        <p className="gpc-kicker">Motif reference review</p>
        <h1>Review this crop before it can be searched</h1>
      </header>
      <p className="gpc-note">Inclusion in the research gallery does not accept a product attribute, a motif identity, or a supplier article. A similarity score is an uncalibrated ranking signal.</p>
      {preview ? <p className="gpc-note">Synthetic review fixture. This is not a photograph from a business.</p> : null}
      {missing ? <p className="gpc-note">The source photograph is unavailable.</p> : (
        <div className="gpc-region-list">
          <figure>
            <svg viewBox="0 0 120 160" role="img" aria-label="Source photograph">
              <rect width="120" height="160" fill="#f4efe6" />
              <rect x="28" y="36" width="64" height="48" fill="#9c3b4a" />
            </svg>
            <figcaption>Source photograph</figcaption>
          </figure>
          <figure>
            <svg viewBox="0 0 64 48" role="img" aria-label="Selected motif crop">
              <rect width="64" height="48" fill="#9c3b4a" />
            </svg>
            <figcaption>Selected crop. The box includes surrounding textile.</figcaption>
          </figure>
          <figure>
            <svg viewBox="0 0 64 48" role="img" aria-label="Proposed neighbour">
              <rect width="64" height="48" fill="#7d3140" />
            </svg>
            <figcaption>Proposed neighbour. Not an accepted match.</figcaption>
          </figure>
        </div>
      )}
      <p className="gpc-note">Model pin threadflo.dinov2-vits14-384@1.0.0. Preprocessing imagenet-resize-224-bicubic@1.0.0. Checkpoint checksum is not verified. DINOv2 has not isolated the motif from the surrounding cloth.</p>
      <div className="gpc-actions">
        {DECISIONS.map(([value, label]) => <button key={value} type="button" className={decision === value ? "gpc-primary" : ""} onClick={() => setDecision(value)}>{label}</button>)}
        <button type="button" onClick={() => setMissing(value => !value)}>{missing ? "Show photograph" : "Photograph missing"}</button>
      </div>
      <section>
        <h2>Saved decision</h2>
        <p>{decision || "No decision yet."}</p>
        {other ? <p>Another reviewer recorded {other}. The disagreement stays visible.</p> : <p>The other review stays hidden until you record a decision.</p>}
      </section>
    </main>
  );
}
