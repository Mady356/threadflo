"use client";

import { materialRemaining, type Job } from "@/lib/production/workspace";
import { receiveEligible } from "@/lib/production/receive-selection";
import { RecordIdentity } from "../ui";

export function JobListCard({ job, worker, disabled, canReceive, open, receive,
  selecting = false, selected = false, toggle,
}: {
  job: Job; worker: string; disabled: boolean; canReceive: boolean;
  open: () => void; receive: () => void; selecting?: boolean;
  selected?: boolean; toggle?: () => void;
}) {
  const date = job.due ? new Date(`${job.due}T12:00:00`) : null;
  const due = date && Number.isFinite(date.getTime())
    ? `Due ${date.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}` : "";
  const material = job.inputs.map(input => selecting
    ? `${materialRemaining(input)} ${input.unit} outstanding`
    : `${input.name} · ${input.quantity} ${input.unit} issued`
  ).join(" + ");
  const identity = <RecordIdentity name={`${worker} · ${job.process}`}
    detail={[job.reference, material, selecting ? "" : due].filter(Boolean).join(" · ")} />;
  if (selecting) return (
    <button type="button" className="tf-directory-row production-job-select" role="checkbox"
      aria-checked={selected} aria-label={`${worker} · ${job.reference}`}
      disabled={disabled || !canReceive || !receiveEligible(job)} onClick={toggle}>
      <span className="tf-selection-circle" aria-hidden="true" data-selected={selected} />
      {identity}
    </button>
  );
  const canOpenReceive = job.status !== "completed" && Boolean(due || job.inputs.length !== 1);
  return (
    <article className="tf-directory-row production-job-row">
      <button type="button" className="production-job-source" disabled={disabled} onClick={open}>
        {identity}
      </button>
      <button type="button" className="production-job-action"
        disabled={disabled || (canOpenReceive && !canReceive)}
        onClick={canOpenReceive ? receive : open}>
        {canOpenReceive ? "Receive" : job.status === "completed" ? "Completed" : "Active"}
        <img src="/approved/icons/people-chevron.svg" width="16" height="16" alt="" />
      </button>
    </article>
  );
}
