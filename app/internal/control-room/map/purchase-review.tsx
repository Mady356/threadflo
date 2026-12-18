"use client";

import { useState } from "react";
import { componentAudit } from "@/lib/living-map/map-audit";
import { journeyByComponent } from "@/lib/living-map/journeys";
import styles from "./purchase-review.module.css";

export function AuditReview({ id, revised }: { id: string; revised: boolean }) {
  const [copy, setCopy] = useState<"idle" | "done" | "manual">("idle");
  const finding = componentAudit(id);
  const journey = journeyByComponent[id];
  if (!finding) return null;
  const task = [
    "Threadflo · " + finding.group + " · " + finding.headline,
    "Reviewed outcome · " + finding.requirement,
    "Evidence · " + finding.observed,
    "Open question · " + finding.gap,
    ...(revised ? ["This snapshot predates a goal revision. Resolve any difference with the owner before acting."] : []),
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

  return <details className={styles.audit} data-audit={id} data-purchase-review={finding.group === "Purchase" ? journey?.id : undefined}>
    <summary><span>{finding.kind === "Journey" ? finding.group + " audit" : finding.kind === "Decision" ? "Owner decision" : "Reference review"}</span><strong>{finding.headline}</strong></summary>
    <div>
      <p className={styles.meta}>12 Dec 2026 · {journey ? "Evidence snapshot" : "Based on the component register"}</p>
      {revised && <p role="note">This review covers the original goal. Check it against the revised goal before using it.</p>}
      <h3>Expected outcome</h3><p>{finding.requirement}</p>
      <h3>{journey ? "What we checked" : "Recorded evidence"}</h3><p>{finding.observed}</p>
      {journey?.id === "purchase" && <p>Of 113 historical screen states, 101 have a signed-in local capture and 12 rely on fixtures. None establishes production readiness.</p>}
      <h3>What remains open</h3><p>{finding.gap}</p>
      <h3>{finding.kind === "Decision" ? "Decision brief · Proposed" : "Codex recommendation · Proposed"}</h3><p>{finding.action}</p>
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
