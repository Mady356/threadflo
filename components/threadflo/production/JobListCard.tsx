"use client";
import { materialRemaining, type Job } from "@/lib/production/workspace";
import { Button } from "../ui";
import { receiveEligible } from "@/lib/production/receive-selection";
export function JobListCard({
  job,
  worker,
  disabled,
  canReceive,
  open,
  receive,
  selecting = false,
  selected = false,
  toggle,
}: {
  job: Job;
  worker: string;
  disabled: boolean;
  canReceive: boolean;
  open: () => void;
  receive: () => void;
  selecting?: boolean;
  selected?: boolean;
  toggle?: () => void;
}) {
  const date = job.due ? new Date(`${job.due}T12:00:00`) : null;
  if (selecting)
    return (
      <button
        className="final-job-select"
        role="checkbox"
        aria-checked={selected}
        aria-label={`${worker} · ${job.reference}`}
        disabled={disabled || !canReceive || !receiveEligible(job)}
        onClick={toggle}
      >
        <span className="final-job-circle">
          <img
            src="/approved/icons/selection-circle.svg"
            width="24"
            height="24"
            alt=""
          />
          {selected ? <span aria-hidden="true">✓</span> : null}
        </span>
        <span className="final-job-title">
          <span>
            {worker} · {job.process}
          </span>
          <small>{job.reference} ›</small>
        </span>
        <span className="final-job-materials">
          {job.inputs.map((input) => (
            <span key={input.id}>
              {input.name} · {input.quantity} {input.unit} sent
              {job.receiptMode === "grouped" &&
              ["pcs", "pc", "pieces", "set", "sets"].includes(
                input.unit.toLowerCase(),
              )
                ? ` · ${input.unused || 0} returned`
                : ""}
            </span>
          ))}
        </span>
        {date && !Number.isNaN(date.getTime()) ? (
          <span className="final-job-due">
            Due{" "}
            {date.toLocaleDateString("en-IN", {
              day: "numeric",
              month: "short",
            })}
          </span>
        ) : null}
      </button>
    );
  return (
    <article className="wf-job-card" data-figma-node="2188:34411">
      <button className="wf-job-heading" onClick={open}>
        <strong>
          {worker} · {job.process}
        </strong>
        <small>{job.reference} ›</small>
      </button>
      <div className="wf-job-materials">
        {job.inputs.map((input) => (
          <p key={input.id}>
            <span>{input.name}</span> · {input.quantity} {input.unit} sent
            {job.receiptMode === "grouped"
              ? ` · ${input.unused} came back · ${materialRemaining(input)} remaining`
              : ""}
          </p>
        ))}
        {job.receiptMode !== "grouped"
          ? job.outputs.map((output) => (
              <p key={output.id}>
                {output.name} · {output.returned} {output.unit} returned ·{" "}
                {Math.max(0, output.quantity - output.returned - output.lost)}{" "}
                remaining
              </p>
            ))
          : null}
      </div>
      <div className="wf-job-bottom">
        <small>
          {date && !Number.isNaN(date.getTime())
            ? `Due ${date.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`
            : "Due date not set"}
        </small>
        {job.status !== "completed" ? (
          <Button
            variant="contextual"
            disabled={disabled || !canReceive}
            onClick={receive}
          >
            Receive
          </Button>
        ) : (
          <small>Completed</small>
        )}
      </div>
    </article>
  );
}
