"use client";

import { useState } from "react";
import { purchaseAudit } from "@/lib/living-map/purchase-audit";
import styles from "./purchase-review.module.css";

export function PurchaseReview({ id, revised }: { id: string; revised: boolean }) {
  const [copy, setCopy] = useState<"idle" | "done" | "manual">("idle");
  const finding = purchaseAudit(id);
  if (!finding) return null;
  const task = [
    "Threadflo Purchase · Proposed task for review",
    finding.action,
    "First verify the current candidate against the linked evidence. Use synthetic records in an isolated test environment. Preserve existing permissions and original documents. Report what passed and what remains unverified. Do not merge, deploy or write to hosted services.",
    ...finding.sources.map(([label, href]) => label + " · " + href),
  ].join("\n\n");

  async function copyTask() {
    try {
      await navigator.clipboard.writeText(task);
      setCopy("done");
    } catch {
      setCopy("manual");
    }
  }

  return <details className={styles.audit} data-purchase-review={id}>
    <summary><span>Purchase audit</span><strong>{finding.headline}</strong></summary>
    <div>
      <p className={styles.meta}>12 Dec 2026 · Snapshot of #116 and #124</p>
      {revised && <p role="note">This review covers the original goal. Check it against the revised goal before using it.</p>}
      <h3>Expected outcome</h3><p>{finding.requirement}</p>
      <h3>What we checked</h3><p>{finding.observed}</p>
      {id === "purchase" && <p>Of 113 historical screen states, 101 have a signed-in local capture and 12 rely on fixtures. None establishes production readiness.</p>}
      <h3>What remains open</h3><p>{finding.gap}</p>
      <h3>Codex recommendation · Proposed</h3><p>{finding.action}</p>
      <button type="button" onClick={copyTask}>Copy task</button>
      <span role="status">{copy === "done" ? "Copied" : copy === "manual" ? "Select the task below" : ""}</span>
      {copy === "manual" && <textarea aria-label="Proposed task" readOnly rows={6} value={task} onFocus={event => event.currentTarget.select()} />}
      <h3>Evidence</h3>
      <div className={styles.sources}>
        {finding.sources.map(([label, href]) =>
          <a href={href} key={href} target="_blank" rel="noreferrer">{label} ↗︎</a>)}
      </div>
    </div>
  </details>;
}
