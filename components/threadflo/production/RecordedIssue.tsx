"use client";
import { useState } from "react";
import { Button } from "../ui";
import { ProductionTask } from "./ProductionTask";
import { ShareButton } from "@/components/share/ShareSheet";
import {
  jobSlipUrl,
  productionShareAdapter,
} from "@/lib/share/adapters/production";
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
                <span>
                  {input.name}
                  {slip && input.code ? ` · ${input.code}` : ""}
                </span>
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
      title={slip ? "Issue slip" : "Job Issue recorded"}
      node={slip ? "2435:4642" : "2435:4611"}
      className="production-issue-task production-issue-recorded"
      onBack={() => (slip ? setSlip(false) : onDone())}
      footer={
        slip ? (
          <ShareButton
            adapter={() => productionShareAdapter(job, worker)}
            label="Share selected files"
            variant="primary"
          />
        ) : (
          <Button variant="primary" onClick={onDone}>
            Back to Jobs
          </Button>
        )
      }
    >
      <section className="production-issue-order">
        <strong>
          {slip ? entity : `${job.reference} · ${worker} · ${job.process}`}
        </strong>
        {slip ? (
          <>
            <strong>JOB ISSUE · {job.reference}</strong>
            <div className="production-issue-context-row">
              <span>Issued to</span>
              <small>{worker}</small>
            </div>
            <div className="production-issue-context-row">
              <span>From</span>
              <small>{source}</small>
            </div>
            <div className="production-issue-context-row">
              <span>Date</span>
              <small>{job.issueDate || job.createdAt.slice(0, 10)}</small>
            </div>
          </>
        ) : (
          <small>
            {job.issueDate || job.createdAt.slice(0, 10)} · {source}
          </small>
        )}
        {rows}
        {job.instructions ? (
          <p className="production-caption">{job.instructions}</p>
        ) : null}
      </section>
      {slip ? (
        <>
          <section className="production-issue-order">
            <div className="production-issue-context-row">
              <span>✓ Issue slip · PDF</span>
              <small>1 file</small>
            </div>
            {job.orderGroups?.flatMap((group) =>
              group.snapshot.items.flatMap((item) =>
                item.instructions.attachmentIds.map((id) => (
                  <a
                    key={`${group.id}:${id}`}
                    href={`/api/production/orders/media?${new URLSearchParams({ entity: job.entity, job: job.id, id })}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Private instruction · open original
                  </a>
                )),
              ),
            )}
          </section>
          <a
            className="tf-button"
            href={jobSlipUrl(job)}
            target="_blank"
            rel="noreferrer"
          >
            Print / Save PDF
          </a>
        </>
      ) : (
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
      )}
    </ProductionTask>
  );
}
