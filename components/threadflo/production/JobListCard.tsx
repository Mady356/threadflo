"use client";
import Image from "next/image";
import { materialRemaining, type Job } from "@/lib/production/workspace";
import { receiveEligible } from "@/lib/production/receive-selection";
import { Button } from "../ui";

/** Approved P01/P09/P10 card. Selection never issues or receives stock. */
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
  const compact = !due && job.inputs.length === 1;
  const materials = <span className="production-job-materials">
    {job.inputs.map(input => {
      const countable = ["pcs", "pc", "pieces", "set", "sets"].includes(input.unit.toLowerCase());
      const progressed = (input.used || 0) > 0 || (input.unused || 0) > 0;
      return <span key={input.id}>{input.name} · {input.quantity} {input.unit} sent
        {job.receiptMode === "grouped" && countable ? ` · ${input.unused || 0} returned` : ""}
        {job.receiptMode === "grouped" && progressed ? ` · ${materialRemaining(input)} ${input.unit} with karigar` : ""}
      </span>;
    })}
    {job.receiptMode !== "grouped" ? job.outputs.map(output => <span key={output.id}>
      {output.name} · {output.returned} {output.unit} returned · {Math.max(0, output.quantity-output.returned-output.lost)} remaining
    </span>) : null}
  </span>;
  if (selecting) return <button type="button" className="production-job-card production-job-select"
    data-compact={compact || undefined} role="checkbox" aria-checked={selected}
    aria-label={`${worker} · ${job.reference}`}
    disabled={disabled || !canReceive || !receiveEligible(job)} onClick={toggle}>
    <span className="production-job-circle" aria-hidden="true">
      <Image src="/approved/icons/selection-circle.svg" width={24} height={24} alt="" />
      {selected ? <span>✓</span> : null}
    </span>
    <span className="production-job-heading"><span>{worker} · {job.process}</span><small>{job.reference} ›</small></span>
    {materials}{due ? <span className="production-job-due">{due}</span> : null}
  </button>;
  return <article className="production-job-card" data-compact={compact || undefined}>
    <button type="button" className="production-job-heading" disabled={disabled} onClick={open}>
      <span>{worker} · {job.process}</span><small>{job.reference} ›</small>
    </button>
    {materials}
    {due || !compact || job.status === "completed" ? <div className="production-job-bottom">
      <span className="production-job-due">{due}</span>
      {job.status !== "completed" ? <Button variant="contextual" disabled={disabled || !canReceive} onClick={receive}>Receive</Button> : <small>Completed</small>}
    </div> : <button type="button" className="production-job-open" aria-label={`Open ${job.reference}`} disabled={disabled} onClick={open} />}
  </article>;
}
