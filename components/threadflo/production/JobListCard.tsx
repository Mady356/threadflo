"use client";

import { shortRefs } from "@/lib/threadflo/short-reference";
import { materialRemaining, type Job } from "@/lib/production/workspace";
import { countText, jobDaysLate } from "@/lib/production/presentation";
import { receiveEligible } from "@/lib/production/receive-selection";

export function JobListCard({ job, worker, today, disabled, canReceive, open, receive,
  selecting = false, selected = false, toggle,
}: {
  job: Job; worker: string; today: string; disabled: boolean; canReceive: boolean;
  open: () => void; receive: () => void; selecting?: boolean;
  selected?: boolean; toggle?: () => void;
}) {
  const date = job.due ? new Date(`${job.due}T12:00:00`) : null;
  const late = jobDaysLate(job, today);
  const due = late ? `${late} ${late === 1 ? "day" : "days"} late`
    : date && Number.isFinite(date.getTime()) ? `due ${date.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}` : "";
  const held = job.inputs.map(input => ({ quantity: job.status === "completed" ? input.quantity : materialRemaining(input), unit: input.unit })).filter(row => row.quantity > 0);
  const amount = held.length ? job.inputs.length === 1 && job.inputs[0].unit !== "pcs" ? `${countText(held)} ${job.inputs[0].name}` : countText(held) : "";
  const identity = <span className="tf-directory-identity" data-attention={late > 0 && !selecting || undefined}>
    <strong>{[worker, job.process].filter(Boolean).join(" · ")}</strong>
    <small>{[shortRefs(job.reference), amount && selecting ? `${countText(held)} with karigar` : amount, selecting ? "" : due].filter(Boolean).join(" · ")}</small>
  </span>;
  if (selecting) return (
    <button type="button" className="tf-directory-row production-job-select" role="checkbox"
      aria-checked={selected} aria-label={`${worker} · ${job.reference}`}
      disabled={disabled || !canReceive || !receiveEligible(job)} onClick={toggle}>
      <span className="tf-selection-circle" aria-hidden="true" data-selected={selected} />
      {identity}
    </button>
  );
  const receivable = job.status !== "completed";
  return (
    <article className="tf-directory-row production-job-row">
      <button type="button" className="production-job-source" disabled={disabled} onClick={open}>
        {identity}
      </button>
      <button type="button" className="production-job-action" aria-label={receivable ? `Receive from ${worker} · ${job.reference}` : undefined}
        disabled={disabled || (receivable && !canReceive)}
        onClick={receivable ? receive : open}>
        {receivable ? "Receive" : "Completed"}
        <img src="/approved/icons/people-chevron.svg" width="16" height="16" alt="" />
      </button>
    </article>
  );
}
