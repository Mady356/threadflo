"use client";
import { businessDateOf } from "@/lib/threadflo/business-calendar";
import { useState } from "react";
import { JobIssueSlip } from "./JobIssueSlip";
import { Button } from "../ui";
import { ProductionTask } from "./ProductionTask";
import { ShareButton } from "@/components/share/ShareSheet";
import { productionShareAdapter } from "@/lib/share/adapters/production";
import type { Job } from "@/lib/production/workspace";
import type { ProductionData } from "./useProduction";

/** P07/P08 use only the confirmed issue and its immutable source snapshots.
 * Opening, printing or sharing an existing slip cannot post another issue. */
export function RecordedIssue({
  job,
  data,
  onDone,
  onWork,
}: {
  job: Job;
  data: ProductionData;
  onDone: () => void;
  onWork: () => void;
}) {
  const [slip, setSlip] = useState(false);
  const worker =
      data.workers.find((worker) => worker.id === job.worker)?.name ||
      "Karigar",
    source =
      data.locations.find((location) => location.id === job.source)?.name ||
      "Location unavailable",
    entity =
      data.entities.find((entity) => entity.id === job.entity)?.name ||
      "Business";
  if (slip)
    return (
      <JobIssueSlip
        job={job}
        worker={worker}
        entity={entity}
        source={source}
        onClose={() => setSlip(false)}
      />
    );
  const rows = (
    <>
      {job.orderGroups?.map((group) => (
        <section key={group.id} className="production-issue-record-group">
          <strong>
            {group.snapshot.name || group.snapshot.reference} ·{" "}
            {group.snapshot.reference}
          </strong>
          {job.inputs
            .filter((input) => input.orderGroupId === group.id)
            .map((input) => (
              <div key={input.id}>
                <span>{input.name}</span>
                <small>
                  {input.quantity} {input.unit}
                </small>
              </div>
            ))}
        </section>
      ))}
    </>
  );
  return (
    <ProductionTask
      title="Job Issue recorded"
      node="2435:4611"
      className="production-issue-task production-issue-recorded"
      onBack={onDone}
      footer={
        <Button variant="primary" onClick={onDone}>
          Back to Jobs
        </Button>
      }
    >
      <section className="production-issue-order">
        <strong>
          {job.reference} · {worker} · {job.process}
        </strong>
        <small>
          {job.issueDate || businessDateOf(job.createdAt)} · {source}
        </small>
        {rows}
        {job.instructions ? (
          <p className="production-caption">{job.instructions}</p>
        ) : null}
      </section>
      <section className="production-issue-record-actions">
        <button type="button" onClick={() => setSlip(true)}>
          <span>Issue slip</span>
          <small>Preview ›</small>
        </button>
        <ShareButton
          adapter={() => productionShareAdapter(job, worker)}
          label="Share files"
        >
          <span>Share files</span>
          <small>Open ›</small>
        </ShareButton>
        <button type="button" onClick={onWork}>
          <span>Karigar work</span>
          <small>Open ›</small>
        </button>
      </section>
    </ProductionTask>
  );
}
