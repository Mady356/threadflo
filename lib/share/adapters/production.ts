"use client";

import type { ShareAdapter } from "@/components/share/ShareSheet";
import type { Job } from "@/lib/production/workspace";

/**
 * Production: the job issue slip (server-generated PDF from the recorded job)
 * or a record link. Printing and sharing use the same PDF and never record
 * anything.
 */

export const jobSlipUrl = (job: Pick<Job, "id" | "entity">, download = false) =>
  `/api/share/production/jobs/${encodeURIComponent(job.id)}/slip?entity=${encodeURIComponent(job.entity)}${download ? "&download=1" : ""}`;

export function productionShareAdapter(job: Job, workerName: string): ShareAdapter {
  const issued = job.status === "active" || job.status === "completed";
  return {
    request: { sourceType: "production_job", sourceId: job.id },
    title: "Share job",
    subtitle: [`${workerName} · ${job.process}`, job.reference],
    options: [
      {
        id: "slip",
        intent: "document",
        kind: "file",
        label: "Job issue slip (PDF)",
        detail: `Revision ${job.revision} · work, quantities, instructions${job.rate.status === "agreed" ? ", agreed rate" : ""}`,
        unavailable: issued ? undefined : "Issue the job first; drafts have no slip.",
        defaultSelected: true,
      },
      { id: "link", intent: "record_link", kind: "link", label: "Threadflo link", detail: "Opens this job for people with access" },
    ],
    async prepare(sel, signal) {
      if (sel.optionId === "link") return { title: job.reference, files: [], url: `${window.location.origin}/production?job=${job.id}`, text: `${job.reference} · ${job.process} · ${workerName}`, format: "link" };
      const r = await fetch(jobSlipUrl(job), { signal, cache: "no-store" });
      if (!r.ok) throw Error((await r.json().catch(() => ({}))).error || "The slip couldn't be prepared. Try again.");
      const name = r.headers.get("x-threadflo-filename") || `Job-slip-${job.reference}.pdf`;
      return { title: `Job slip ${job.reference}`, files: [new File([await r.blob()], name, { type: "application/pdf" })], format: "pdf" };
    },
  };
}
