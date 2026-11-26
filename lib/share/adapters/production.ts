"use client";

import type { ShareAdapter } from "@/components/share/ShareSheet";
import type { Job } from "@/lib/production/workspace";
import type { ProductionAmendment } from "@/lib/production/amendments";

/** Uses the existing prepare-then-tap share workflow, preserving native user
 * activation and the established Download fallback. Never records acceptance. */
export function productionAmendmentShareAdapter(
  entity: string,
  reference: string,
  amendment: ProductionAmendment,
): ShareAdapter {
  const accepted = amendment.response?.accepted === true;
  return {
    request: { sourceType: "production_job", sourceId: amendment.jobId },
    title: accepted ? "Share amended instructions" : "Share change request",
    subtitle: [
      reference,
      accepted
        ? `Accepted amendment ${amendment.revision}`
        : "Pending request · not effective",
    ],
    options: [
      {
        id: amendment.id,
        intent: "document",
        kind: "file",
        label: accepted
          ? "Amended job slip (PDF)"
          : "Pending change request (PDF)",
        detail: "Original Job Issue and selected piece identities retained",
        defaultSelected: true,
      },
    ],
    async prepare(_selection, signal) {
      const response = await fetch(
        `/api/share/production/jobs/${amendment.jobId}/slip?${new URLSearchParams({ entity, amendment: amendment.id })}`,
        { cache: "no-store", signal },
      );
      if (!response.ok)
        throw Error(
          "The original linked job slip could not be prepared. Nothing changed.",
        );
      return {
        title: reference,
        files: [
          new File(
            [await response.blob()],
            response.headers.get("x-threadflo-filename") ||
              `Job-amendment-${amendment.id}.pdf`,
            { type: "application/pdf" },
          ),
        ],
        format: "pdf",
      };
    },
  };
}

/**
 * Production: the job issue slip (server-generated PDF from the recorded job)
 * or a record link. Printing and sharing use the same PDF and never record
 * anything.
 */

export const jobSlipUrl = (job: Pick<Job, "id" | "entity">, download = false) =>
  `/api/share/production/jobs/${encodeURIComponent(job.id)}/slip?entity=${encodeURIComponent(job.entity)}${download ? "&download=1" : ""}`;
export function productionReceiptShareAdapter(
  records: { job: Job; receipt: { id: string; reference: string } }[],
): ShareAdapter {
  return {
    request: { sourceType: "production_job", sourceId: records[0].job.id },
    title: "Share receipt files",
    options: records.map((row, index) => ({
      id: row.receipt.id,
      sourceId: row.job.id,
      intent: "document",
      kind: "file",
      label: row.receipt.reference,
      detail: `Original receipt · ${row.job.reference}`,
      defaultSelected: true,
    })),
    async prepare(selection, signal) {
      const row = records.find((row) => row.receipt.id === selection.optionId);
      if (!row) throw Error("Choose an original receipt.");
      const response = await fetch(
        `/api/share/production/jobs/${row.job.id}/receipt?${new URLSearchParams({ entity: row.job.entity, receipt: row.receipt.id })}`,
        { signal, cache: "no-store" },
      );
      if (!response.ok)
        throw Error("Original receipt could not be prepared. Try again.");
      return {
        title: row.receipt.reference,
        files: [
          new File(
            [await response.blob()],
            `Job-receipt-${row.receipt.id}.pdf`,
            { type: "application/pdf" },
          ),
        ],
        format: "pdf",
      };
    },
  };
}

export function productionShareAdapter(
  job: Job,
  workerName: string,
): ShareAdapter {
  const issued = job.status === "active" || job.status === "completed";
  const ids = [
    ...new Set(
      job.orderGroups?.flatMap((group) =>
        group.snapshot.items.flatMap((item) => item.instructions.attachmentIds),
      ) || [],
    ),
  ];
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
        unavailable: issued
          ? undefined
          : "Issue the job first; drafts have no slip.",
        defaultSelected: true,
      },
      {
        id: "link",
        intent: "record_link",
        kind: "link",
        label: "Threadflo link",
        detail: "Opens this job for people with access",
      },
      ...(ids.length
        ? [
            {
              id: "instructions",
              intent: "document" as const,
              kind: "file" as const,
              label: "Photos / video / voice",
              detail: "Choose original private instruction files",
              assets: ids.map((id, index) => ({
                id,
                label: `Reference ${index + 1}`,
              })),
              defaultAssets: "all" as const,
            },
          ]
        : []),
    ],
    async prepare(sel, signal) {
      if (sel.optionId === "instructions") {
        if (
          !sel.assetIds.length ||
          sel.assetIds.some((id) => !ids.includes(id))
        )
          throw Error("Choose original instruction files.");
        const files = [];
        for (const id of sel.assetIds) {
          const response = await fetch(
            `/api/production/orders/media?${new URLSearchParams({ entity: job.entity, job: job.id, id })}`,
            { signal, cache: "no-store" },
          );
          if (!response.ok)
            throw Error("Private instruction unavailable; nothing was shared.");
          const blob = await response.blob(),
            extension: Record<string, string> = {
              "image/jpeg": "jpg",
              "image/png": "png",
              "image/webp": "webp",
              "application/pdf": "pdf",
              "video/mp4": "mp4",
              "video/quicktime": "mov",
              "video/webm": "webm",
              "audio/mp4": "m4a",
              "audio/webm": "webm",
              "audio/mpeg": "mp3",
              "audio/wav": "wav",
              "audio/ogg": "ogg",
            };
          if (!extension[blob.type])
            throw Error("Private reference type unavailable.");
          files.push(
            new File([blob], `Instruction-${id}.${extension[blob.type]}`, {
              type: blob.type,
            }),
          );
        }
        return {
          title: `Instructions · ${job.reference}`,
          files,
          format: "references",
        };
      }
      if (sel.optionId === "link")
        return {
          title: job.reference,
          files: [],
          url: `${window.location.origin}/production?job=${job.id}`,
          text: `${job.reference} · ${job.process} · ${workerName}`,
          format: "link",
        };
      const r = await fetch(jobSlipUrl(job), { signal, cache: "no-store" });
      if (!r.ok)
        throw Error(
          (await r.json().catch(() => ({}))).error ||
            "The slip couldn't be prepared. Try again.",
        );
      const name =
        r.headers.get("x-threadflo-filename") ||
        `Job-slip-${job.reference}.pdf`;
      return {
        title: `Job slip ${job.reference}`,
        files: [new File([await r.blob()], name, { type: "application/pdf" })],
        format: "pdf",
      };
    },
  };
}
