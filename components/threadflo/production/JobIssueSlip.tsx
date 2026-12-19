"use client";

import { businessDateOf } from "@/lib/threadflo/business-calendar";
import { useEffect, useMemo, useState } from "react";
import { ShareSheet, type ShareAdapter } from "@/components/share/ShareSheet";
import {
  productionShareAdapter,
  jobSlipUrl,
} from "@/lib/share/adapters/production";
import type { Job } from "@/lib/production/workspace";
import { Button, RecordIdentity } from "../ui";
import { ProductionTask } from "./ProductionTask";
import "./production-issue.css";

export function JobIssueSlip({
  job,
  worker,
  source,
  entity,
  onClose,
  historical = false,
}: {
  job: Job;
  worker: string;
  source: string;
  entity: string;
  onClose: () => void;
  historical?: boolean;
}) {
  const adapter = useMemo(
    () => productionShareAdapter(job, worker),
    [job, worker],
  );
  const references =
    adapter.options.find((option) => option.id === "instructions")?.assets ||
    [];
  const [selection, setSelection] = useState(["slip"]);
  const [sharing, setSharing] = useState<ShareAdapter | null>(null);
  const date = job.issueDate || businessDateOf(job.createdAt);
  const dateLabel = new Date(date + "T12:00:00").toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const [metadata, setMetadata] = useState<
    Record<string, { name: string; mime: string }>
  >({});
  useEffect(() => {
    if (!adapter.options.some((option) => option.id === "instructions")) return;
    const controller = new AbortController();
    async function load() {
      let offset: number | null = 0;
      while (offset !== null) {
        const params = new URLSearchParams({
          entity: job.entity,
          job: job.id,
          view: "references",
          offset: String(offset),
        });
        const response = await fetch("/api/production/orders/media?" + params, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) return;
        const page = (await response.json()) as {
          files: { id: string; name: string; mime: string }[];
          next: number | null;
        };
        if (controller.signal.aborted || !Array.isArray(page.files)) return;
        setMetadata((old) => ({
          ...old,
          ...Object.fromEntries(page.files.map((file) => [file.id, file])),
        }));
        if (
          page.next !== null &&
          (!Number.isSafeInteger(page.next) || page.next <= offset)
        )
          return;
        offset = page.next;
      }
    }
    void load().catch(() => {
      /* Original file selection and reopen remain available by ID. */
    });
    return () => controller.abort();
  }, [adapter, job.entity, job.id]);
  const files = [
    { id: "slip", label: "Issue slip", detail: "PDF" },
    ...references.map((ref) => {
      const file = metadata[ref.id];
      const detail = file?.mime.startsWith("image/")
        ? "Photo"
        : file?.mime.startsWith("video/")
          ? "Video"
          : file?.mime.startsWith("audio/")
            ? "Audio"
            : file?.mime === "application/pdf"
              ? "PDF"
              : "Private instruction";
      return { ...ref, label: file?.name || ref.label, detail };
    }),
  ];
  const instructionText = [
    ...new Set(
      [
        job.instructions,
        ...(job.orderGroups || []).flatMap((group) =>
          group.snapshot.items.map((item) => item.instructions.text),
        ),
      ].filter(Boolean),
    ),
  ].join(" · ");
  function openShare() {
    const options = adapter.options
      .filter((option) =>
        option.id === "slip"
          ? selection.includes("slip")
          : option.assets?.some((asset) => selection.includes(asset.id)),
      )
      .map((option) => ({
        ...option,
        defaultSelected: true,
        assets: option.assets?.filter((asset) => selection.includes(asset.id)),
      }));
    if (options.length)
      setSharing({ ...adapter, title: "Share selected files", options });
  }
  return (
    <ProductionTask
      title="Issue slip"
      context={historical ? undefined : job.reference + " · " + worker}
      node={
        historical
          ? "2965:39342"
          : job.orderGroups?.length === 1
            ? "2941:27090"
            : "2940:23017"
      }
      className={
        historical
          ? "production-issue-slip production-historical-slip"
          : "production-issue-slip"
      }
      onBack={onClose}
      footer={
        <>
          <Button
            variant="primary"
            disabled={!selection.length}
            onClick={openShare}
          >
            Share selected files
          </Button>
          <Button onClick={onClose}>Done</Button>
        </>
      }
    >
      <section className="production-slip-document">
        {historical ? (
          <>
            <strong>{entity.toUpperCase()}</strong>
            <h2>JOB ISSUE · {job.reference}</h2>
          </>
        ) : (
          <h2>{entity.toUpperCase()} · JOB ISSUE</h2>
        )}
        <dl>
          <div>
            <dt>Issued to</dt>
            <dd>{worker}</dd>
          </div>
          <div>
            <dt>From</dt>
            <dd>{source}</dd>
          </div>
          <div>
            <dt>Date</dt>
            <dd>{dateLabel}</dd>
          </div>
        </dl>
        {historical ? (
          Array.from(
            new Set(job.inputs.map((input) => input.orderGroupId)),
          ).map((id) => {
            const group = job.orderGroups?.find((row) => row.id === id);
            return (
              <section
                className="production-slip-group"
                key={id || "ungrouped"}
              >
                <h3>
                  {group
                    ? [group.snapshot.reference, group.snapshot.name]
                        .filter(Boolean)
                        .join(" · ")
                    : "Items"}
                </h3>
                <dl>
                  {job.inputs
                    .filter((input) => input.orderGroupId === id)
                    .map((input) => (
                      <div key={input.id}>
                        <dt>
                          {[input.name, input.code].filter(Boolean).join(" · ")}
                        </dt>
                        <dd>
                          {input.quantity} {input.unit}
                        </dd>
                      </div>
                    ))}
                </dl>
              </section>
            );
          })
        ) : (
          <>
            <h3>Items</h3>
            <dl>
              {job.inputs.map((input) => {
                const group = job.orderGroups?.find(
                  (row) => row.id === input.orderGroupId,
                );
                return (
                  <div key={input.id}>
                    <dt>
                      {[group?.snapshot.reference, input.name]
                        .filter(Boolean)
                        .join(" · ")}
                    </dt>
                    <dd>
                      {input.quantity} {input.unit}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </>
        )}
        {instructionText && <p>{instructionText}</p>}
      </section>
      {!historical && <h2>Reference files</h2>}
      {files.map((file) => (
        <div key={file.id} className="production-slip-file">
          <label>
            <input
              type="checkbox"
              checked={selection.includes(file.id)}
              onChange={(event) => {
                const checked = event.currentTarget.checked;
                setSelection((old) =>
                  checked
                    ? [...old, file.id]
                    : old.filter((id) => id !== file.id),
                );
              }}
            />
            <RecordIdentity name={file.label} detail={file.detail} />
          </label>
          {file.id !== "slip" && (
            <a
              href={`/api/production/orders/media?${new URLSearchParams({ entity: job.entity, job: job.id, id: file.id })}`}
              target="_blank"
              rel="noreferrer"
              aria-label={`Open original ${file.label}`}
            >
              Open
            </a>
          )}
        </div>
      ))}
      <a
        className="production-slip-print"
        href={jobSlipUrl(job)}
        target="_blank"
        rel="noreferrer"
      >
        Print / Save PDF
      </a>
      {sharing && (
        <ShareSheet adapter={sharing} onClose={() => setSharing(null)} />
      )}
    </ProductionTask>
  );
}
