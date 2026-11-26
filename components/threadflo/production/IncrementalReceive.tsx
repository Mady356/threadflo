"use client";
import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import {
  materialRemaining,
  quantity,
  grouped,
  type Job,
  type Command,
} from "@/lib/production/workspace";
import { Button, Sheet } from "../ui";
import { ProductionTask } from "./ProductionTask";
import { OutputVariantPicker } from "./OutputVariantPicker";
import { readReviewedReceipt } from "@/lib/production/output-identity-review";
import type { ProductionData } from "./useProduction";
import "./fulfilment-receive.css";
import { operationHash } from "@/lib/production/operation-hash";
import { ShareButton } from "@/components/share/ShareSheet";
import { productionReceiptShareAdapter } from "@/lib/share/adapters/production";

type Allocation = { location: string; quantity: string };
type MaterialEdit = {
  inputId: string;
  used: string;
  unused: string;
  allocations: Allocation[];
};
type OutputEdit = {
  id: string;
  orderGroupId: string;
  orderItemId: string;
  name: string;
  productId: string;
  colour?: string;
  size?: string;
  unit: string;
  quantity: string;
  stage: "finished" | "wip";
  allocations: Allocation[];
};
type ReceiptEdit = { materials: MaterialEdit[]; outputs: OutputEdit[] };
type ReceiptRequest = {
  entity: string;
  operation: string;
  commands: Command[];
};
type ReceiptResult = {
  requestHash: string;
  version: number;
  entity: string;
  operation: string;
  results: {
    operationId: string;
    job: Job;
    recordedAt: string;
    receipt: { id: string; reference: string; jobId: string; date: string };
    event: { payload: { received: any[] } };
  }[];
};
const rounded = (n: number) => Math.round(n * 1000) / 1000;

/** New opt-in issues only. Historical final receipts use their original editor.
 * The exact batch request is retained before submission, including for one issue.
 * Unknown responses cannot unlock editing or manufacture a second operation. */
export function IncrementalReceive({
  jobs: initialJobs,
  data,
  user,
  selectionCache,
  onClose,
  onRecorded,
}: {
  jobs: Job[];
  data: ProductionData;
  user: string;
  selectionCache: string;
  onClose: () => void;
  onRecorded: () => void;
}) {
  const basis = useRef(initialJobs).current;
  const [jobs, setJobs] = useState(basis);
  const [edits, setEdits] = useState<Record<string, ReceiptEdit>>(() =>
    Object.fromEntries(
      initialJobs.map((job) => [
        job.id,
        {
          materials: job.inputs.map((input) => ({
            inputId: input.id,
            used: "0",
            unused: "0",
            allocations: [{ location: job.source, quantity: "0" }],
          })),
          outputs: [],
        },
      ]),
    ),
  );
  const [view, setView] = useState<"edit" | "review" | "recorded">("edit");
  const [prepared, setPrepared] = useState<ReceiptRequest | null>(null);
  const [pending, setPending] = useState<ReceiptRequest | null>(null),
    [result, setResult] = useState<ReceiptResult | null>(null);
  const [ready, setReady] = useState(false),
    [busy, setBusy] = useState(false),
    [rejected, setRejected] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [adding, setAdding] = useState<{
    jobId: string;
    line: OutputEdit;
  } | null>(null);
  const lock = useRef(false);
  const cache = `threadflo:incremental-receive:v2:${user}:${basis[0].entity}:${basis
    .map((job) => job.id)
    .sort()
    .join(",")}`;
  const locations = data.locations.filter(
    (location) => location.company_entity_id === jobs[0].entity,
  );
  const worker = (job: Job) =>
    data.workers.find((worker) => worker.id === job.worker)?.name || "Worker";
  const place = (id: string) =>
    locations.find((location) => location.id === id)?.name ||
    "Location unavailable";
  const date = new Date(
    result?.results[0]?.recordedAt || Date.now(),
  ).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const blocked = busy || Boolean(pending) || !ready || rejected;
  useEffect(() => {
    let active = true;
    async function recover() {
      try {
        const saved = JSON.parse(localStorage.getItem(cache) || "null");
        if (saved) {
          if (
            !Array.isArray(saved.jobs) ||
            saved.jobs.length !== basis.length ||
            new Set(saved.jobs.map((job: Job) => job.id)).size !==
              basis.length ||
            saved.jobs.some(
              (job: Job) =>
                job.entity !== basis[0].entity ||
                job.receiptWorkflowVersion !== 2 ||
                !basis.some((initial) => initial.id === job.id),
            ) ||
            !saved.edits ||
            saved.jobs.some(
              (job: Job) =>
                !Array.isArray(saved.edits[job.id]?.materials) ||
                !Array.isArray(saved.edits[job.id]?.outputs) ||
                job.inputs.some(
                  (input) =>
                    !saved.edits[job.id].materials.some(
                      (row: MaterialEdit) =>
                        row.inputId === input.id &&
                        Array.isArray(row.allocations),
                    ),
                ),
            )
          )
            throw Error("Invalid receipt recovery");
          if (
            saved.pending &&
            (saved.pending.entity !== basis[0].entity ||
              !Array.isArray(saved.pending.commands) ||
              saved.pending.commands.length !== saved.jobs.length ||
              new Set(
                saved.pending.commands.map((command: Command) => command.id),
              ).size !== saved.jobs.length ||
              new Set(
                saved.pending.commands.map(
                  (command: Command) => command.operationId,
                ),
              ).size !== saved.jobs.length ||
              saved.pending.commands.some(
                (command: Command) =>
                  command.action !== "receive" ||
                  !saved.jobs.some(
                    (job: Job) =>
                      job.id === command.id &&
                      job.revision === command.revision,
                  ),
              ))
          )
            throw Error("Invalid retained confirmation");
          if (saved.pending?.commands.some(
            (command: Command) => command.payload?.identityReview !== undefined,
          )) readReviewedReceipt({ version: 1, ...saved.pending }, saved.pending);
          if (
            saved.result &&
            (!saved.pending ||
              saved.result.version !== 1 ||
              saved.result.entity !== saved.pending.entity ||
              saved.result.operation !== saved.pending.operation ||
              !Array.isArray(saved.result.results) ||
              saved.result.results.length !== saved.jobs.length ||
              saved.jobs.some(
                (job: Job) =>
                  !saved.result.results.some(
                    (row: any) =>
                      row.job?.id === job.id && row.receipt?.jobId === job.id,
                  ),
              ))
          )
            throw Error("Invalid retained acknowledgement");
          if (
            saved.result?.requestHash &&
            saved.result.requestHash !== (await operationHash(saved.pending))
          )
            throw Error("Retained receipt request hash changed");
          if (!active) return;
          // Earlier clients did not bind the reply to its complete request hash.
          // Recover by retrying the same immutable operation, not by re-posting anew.
          if (saved.result && !saved.result.requestHash) saved.result = null;
          setJobs(saved.jobs);
          setEdits(saved.edits);
          setPending(saved.pending || null);
          setResult(saved.result || null);
          setView(
            saved.result ? "recorded" : saved.pending ? "review" : "edit",
          );
        }
        setReady(true);
      } catch {
        if (!active) return;
        setError(
          "The retained receipt could not be read. Resolve its original confirmation before recording again.",
        );
      }
    }
    void recover();
    return () => {
      active = false;
    };
  }, [cache, basis]);
  function retain(nextEdits = edits, request = pending, ack = result) {
    try {
      localStorage.setItem(
        cache,
        JSON.stringify({
          jobs,
          edits: nextEdits,
          pending: request,
          result: ack,
        }),
      );
      return true;
    } catch {
      setError(
        "Receipt recovery storage unavailable. Keep this page open; nothing new was submitted.",
      );
      return false;
    }
  }
  useEffect(() => {
    if (!ready || pending || result) return;
    try {
      localStorage.setItem(
        cache,
        JSON.stringify({ jobs, edits, pending: null, result: null }),
      );
    } catch {
      setError("Receipt recovery storage unavailable. Keep this page open.");
    }
  }, [cache, edits, ready, jobs, pending, result]);
  useEffect(() => {
    if (!pending || result) return;
    const unload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const pop = (event: PopStateEvent) => {
      event.stopImmediatePropagation();
      window.history.forward();
      setError("Check the original receipt confirmation before leaving.");
    };
    window.addEventListener("beforeunload", unload);
    window.addEventListener("popstate", pop, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      window.removeEventListener("popstate", pop, true);
    };
  }, [pending, result]);
  function patch(jobId: string, change: (edit: ReceiptEdit) => void) {
    if (blocked) return;
    setEdits((current) => {
      const next = structuredClone(current);
      change(next[jobId]);
      return next;
    });
    setError("");
  }
  function setTotal(rows: Allocation[], value: string) {
    if (rows.length === 1) rows[0].quantity = value;
  }
  function allocations(rows: Allocation[], total: number, unit: string) {
    if (
      rows.length > 50 ||
      new Set(rows.map((row) => row.location)).size !== rows.length
    )
      throw Error("Choose each receiving location once.");
    const values = rows.map((row) => {
      if (!locations.some((location) => location.id === row.location))
        throw Error("Choose a receiving location in this store.");
      return {
        location: row.location,
        quantity: quantity(row.quantity, unit, true),
      };
    });
    if (rounded(values.reduce((sum, row) => sum + row.quantity, 0)) !== total)
      throw Error("Location quantities must equal the received quantity.");
    return values;
  }
  function payload(job: Job) {
    const edit = edits[job.id];
    let physical = 0;
    const materials = job.inputs.map((input) => {
      const row = edit.materials.find((row) => row.inputId === input.id);
      if (!row) throw Error("Original material changed. Reload this issue.");
      const used = quantity(row.used, input.unit, true),
        unused = quantity(row.unused, input.unit, true);
      if (rounded(used + unused) > materialRemaining(input))
        throw Error(
          `${input.name}: Used and Came back exceed the material still with worker.`,
        );
      physical += used + unused;
      return {
        inputId: input.id,
        used,
        unused,
        allocations: allocations(row.allocations, unused, input.unit),
      };
    });
    const outputs = edit.outputs.map((row) => {
      const n = quantity(row.quantity, row.unit),
        group = job.orderGroups?.find((group) => group.id === row.orderGroupId),
        item = group?.snapshot.items.find(
          (item) => item.id === row.orderItemId,
        );
      if (!item || item.unit !== row.unit)
        throw Error("Choose an exact original planned item.");
      if (row.stage === "finished" && !row.productId)
        throw Error("Choose the finished Item Master variant.");
      if (
        n +
          job.outputs
            .filter(
              (output) =>
                output.orderGroupId === row.orderGroupId &&
                output.orderItemId === row.orderItemId,
            )
            .reduce((sum, output) => sum + output.returned, 0) >
        item.quantity
      )
        throw Error("Received output exceeds this original planned quantity.");
      if (
        !job.inputs.some(
          (input) =>
            input.orderGroupId === row.orderGroupId &&
            input.orderItemId === row.orderItemId &&
            input.used +
              (materials.find((material) => material.inputId === input.id)
                ?.used || 0) >
              0,
        )
      )
        throw Error("Record the used source material for each finished item.");
      physical += n;
      return {
        ...row,
        quantity: n,
        allocations: allocations(row.allocations, n, row.unit),
      };
    });
    if (
      !outputs.length &&
      (!materials.some((row) => row.unused > 0) ||
        materials.some((row) => row.used > 0))
    )
      throw Error(
        "Material-only receipts require positive unchanged returns and no source consumption.",
      );
    if (!physical)
      throw Error(
        `${job.reference}: enter a positive received output or source-material quantity.`,
      );
    return { version: 2, location: job.source, materials, outputs };
  }
  async function review() {
    if (lock.current || busy) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const original: ReceiptRequest = {
        entity: jobs[0].entity,
        operation: crypto.randomUUID(),
        commands: jobs.map((job) => ({
          id: job.id,
          revision: job.revision,
          operationId: crypto.randomUUID(),
          action: "receive",
          payload: payload(job),
        })),
      };
      const response = await fetch("/api/production/receive-batch/prepare", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(original),
        }),
        body = await response.json();
      if (!response.ok)
        throw Error(
          body.error ||
            "Output barcodes could not be prepared. Review before confirming.",
        );
      const verified = readReviewedReceipt(body, original);
      if (retain()) {
        setPrepared(verified);
        setView("review");
      }
    } catch (error) {
      setError((error as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function confirm() {
    if (lock.current || !ready || rejected) return;
    const retry = Boolean(pending);
    let request: ReceiptRequest;
    try {
      if (!pending && !prepared)
        throw Error("Review the exact output barcodes before confirming.");
      request = pending || prepared!;
    } catch (error) {
      setError((error as Error).message);
      return;
    }
    if (!retain(edits, request, null)) return;
    try {
      localStorage.setItem(selectionCache, JSON.stringify({ jobs, data }));
    } catch {
      setError("Cannot retain the selected sources. Nothing submitted.");
      return;
    }
    lock.current = true;
    setBusy(true);
    setPending(request);
    setError("");
    try {
      const requestHash = await operationHash(request);
      const response = await fetch("/api/production/receive-batch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request),
        }),
        body = await response.json();
      if (!response.ok) {
        // A later rejected retry does not disprove an earlier interrupted
        // submission. Keep its original identity until its result is known.
        if (!retry && body.outcome === "not_applied") {
          retain(edits, null, null);
          setPending(null);
          setRejected(true);
        }
        throw Error(
          body.error ||
            "Receipt outcome unconfirmed. Retry the original request.",
        );
      }
      if (
        body.version !== 1 ||
        body.entity !== request.entity ||
        body.operation !== request.operation ||
        body.requestHash !== requestHash ||
        !Array.isArray(body.results) ||
        body.results.length !== request.commands.length ||
        new Set(body.results.map((row: any) => row.job?.id)).size !==
          request.commands.length ||
        new Set(body.results.map((row: any) => row.receipt?.id)).size !==
          request.commands.length ||
        request.commands.some(
          (command) =>
            !body.results.some(
              (row: any) =>
                row.operationId === command.operationId &&
                row.job?.id === command.id &&
                row.job?.revision === command.revision + 1 &&
                row.receipt?.id &&
                row.receipt.jobId === command.id,
            ),
        )
      )
        throw Error(
          "Incomplete receipt acknowledgement. Retry the original request.",
        );
      // Keep the immutable request and acknowledgement together until Back to Jobs.
      if (!retain(edits, request, body))
        throw Error(
          "Receipt was acknowledged but device recovery could not be updated. Retry the original request to recover it.",
        );
      setResult(body);
      setView("recorded");
    } catch (error) {
      setError((error as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function leave() {
    if (pending && !result) return;
    if (result || rejected) {
      if (rejected)
        localStorage.setItem(
          cache + ":rejected",
          JSON.stringify({ jobs, edits }),
        );
      localStorage.removeItem(cache);
      localStorage.removeItem(selectionCache);
      onRecorded();
    } else onClose();
  }
  function locationRows(
    job: Job,
    line: MaterialEdit | OutputEdit,
    total: string,
    update: (change: (line: MaterialEdit | OutputEdit) => void) => void,
  ) {
    return (
      <div className="production-location-allocations">
        {line.allocations.map((allocation, index) => (
          <div className="production-location-row" key={index}>
            <Image
              src="/approved/icons/production-location.svg"
              width="18"
              height="18"
              alt=""
            />
            <select
              aria-label={`${"name" in line ? line.name : job.inputs.find((input) => input.id === line.inputId)?.name} receiving location ${index + 1}`}
              value={allocation.location}
              disabled={blocked}
              onChange={(event) =>
                update((current) => {
                  current.allocations[index].location = event.target.value;
                })
              }
            >
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
            <input
              aria-label={`Received at location ${index + 1}`}
              inputMode="decimal"
              type="number"
              min="0"
              value={allocation.quantity}
              disabled={blocked || line.allocations.length === 1}
              onChange={(event) =>
                update((current) => {
                  current.allocations[index].quantity = event.target.value;
                })
              }
            />
            {line.allocations.length > 1 ? (
              <button
                aria-label={`Remove receiving location ${index + 1}`}
                disabled={blocked}
                onClick={() =>
                  update((current) => {
                    current.allocations.splice(index, 1);
                    setTotal(current.allocations, total);
                  })
                }
              >
                ×
              </button>
            ) : null}
          </div>
        ))}
        <button
          className="production-tertiary"
          disabled={blocked || line.allocations.length >= locations.length}
          onClick={() =>
            update((current) => {
              current.allocations.push({
                location:
                  locations.find(
                    (location) =>
                      !current.allocations.some(
                        (row) => row.location === location.id,
                      ),
                  )?.id || "",
                quantity: "0",
              });
            })
          }
        >
          <Image src="/approved/icons/plus.svg" width="16" height="16" alt="" />
          Add location
        </button>
      </div>
    );
  }
  const count = jobs.length;
  const sourceReview =
    view === "review" &&
    count === 1 &&
    Boolean(
      jobs[0].orderGroups?.some(
        (group) =>
          group.snapshot.sourceOrderId ||
          group.snapshot.sourceAllocations?.length,
      ),
    );
  const materialOnly = jobs.every((job) => !edits[job.id].outputs.length);
  const returned = grouped(
    jobs.flatMap((job) =>
      job.inputs.map((input) => ({
        quantity: Number(
          edits[job.id].materials.find((row) => row.inputId === input.id)
            ?.unused || 0,
        ),
        unit: input.unit,
      })),
    ),
  );
  const left = jobs.flatMap((job) =>
    job.inputs.map((input) => ({
      quantity: rounded(
        materialRemaining(input) -
          Number(
            edits[job.id].materials.find((row) => row.inputId === input.id)
              ?.used || 0,
          ) -
          Number(
            edits[job.id].materials.find((row) => row.inputId === input.id)
              ?.unused || 0,
          ),
      ),
      unit: input.unit,
    })),
  );
  const withWorker = left.some((line) => line.quantity > 0);
  const finished = grouped(
    jobs.flatMap((job) =>
      edits[job.id].outputs.map((output) => ({
        quantity: Number(output.quantity),
        unit: output.unit,
      })),
    ),
  );
  const receiptReference = result?.results[0]?.receipt.reference;
  const title =
    view === "recorded"
      ? "Receipt recorded"
      : view === "review"
        ? "Review Job Receive"
        : "Job Receive";
  const context =
    count > 1
      ? `${count} Job Issues${view === "edit" ? " · selected" : ""}`
      : `${view === "recorded" ? receiptReference : jobs[0].reference} · ${worker(jobs[0])}${view === "edit" && jobs[0].name ? ` · ${jobs[0].name}` : ""}`;
  const positive = jobs.every(
    (job) =>
      edits[job.id].materials.some(
        (row) => Number(row.used) > 0 || Number(row.unused) > 0,
      ) || edits[job.id].outputs.some((row) => Number(row.quantity) > 0),
  );
  const footer =
    view === "recorded" ? (
      <Button variant="primary" onClick={leave}>
        Back to Jobs
      </Button>
    ) : rejected ? (
      <Button variant="primary" onClick={leave}>
        Reload Jobs
      </Button>
    ) : (
      <Button
        variant="primary"
        loading={busy}
        disabled={!ready || busy || (view === "edit" && !positive)}
        onClick={view === "edit" ? review : () => void confirm()}
      >
        {pending
          ? "Retry original confirmation"
          : view === "review"
            ? "Confirm Job Receive"
            : "Review Job Receive"}
      </Button>
    );
  return (
    <ProductionTask
      title={title}
      context={context}
      onBack={() =>
        view === "review" && !pending
          ? (setPrepared(null), setView("edit"))
          : leave()
      }
      locked={busy || (Boolean(pending) && !result)}
      footer={footer}
      node={
        view === "recorded"
          ? "2435:4791"
          : view === "review"
            ? sourceReview
              ? "2471:10399"
              : "2435:4767"
            : "2435:4745"
      }
    >
      {error ? (
        <p role="alert" className="production-error">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="production-caption">
          {notice}
        </p>
      ) : null}
      {view === "edit" ? (
        <>
          {count > 1 ? (
            <>
              <p className="production-caption">
                {count} Job Issues · {date}
              </p>
              <button
                className="production-save"
                disabled={blocked}
                onClick={() => {
                  if (retain()) setNotice("Draft saved on this device.");
                }}
              >
                Save draft
              </button>
            </>
          ) : null}
          {jobs.map((job) => (
            <section className="production-receive-section" key={job.id}>
              <div className="production-receive-context">
                <div>
                  <strong>
                    {job.reference} · {worker(job)}
                  </strong>
                  {count === 1 ? (
                    <a
                      href={`/production?job=${job.id}&entity=${job.entity}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      View issue ›
                    </a>
                  ) : null}
                </div>
                <div>
                  <span className="production-caption">
                    {count === 1 ? `${date} · ` : ""}
                    {job.orderGroups
                      ?.map((group) => group.snapshot.reference)
                      .join(" · ")}
                  </span>
                  {count === 1 ? (
                    <button
                      className="production-save"
                      disabled={blocked}
                      onClick={() => {
                        if (retain()) setNotice("Draft saved on this device.");
                      }}
                    >
                      Save draft
                    </button>
                  ) : null}
                </div>
              </div>
              <h2>Finished items{count > 1 ? ` · ${job.reference}` : ""}</h2>
              {!edits[job.id].outputs.length ? (
                <div className="production-empty-output">
                  <strong>No finished items received yet</strong>
                  <p>
                    Return unused source materials below. No finished stock will
                    be created.
                  </p>
                </div>
              ) : null}
              {edits[job.id].outputs.map((output) => {
                const group = job.orderGroups?.find(
                    (group) => group.id === output.orderGroupId,
                  ),
                  item = group?.snapshot.items.find(
                    (item) => item.id === output.orderItemId,
                  );
                const update = (
                  change: (line: MaterialEdit | OutputEdit) => void,
                ) =>
                  patch(job.id, (edit) =>
                    change(edit.outputs.find((line) => line.id === output.id)!),
                  );
                return (
                  <article className="production-receive-card" key={output.id}>
                    <div className="production-receive-card-top">
                      <div>
                        <strong>{output.name}</strong>
                        <p className="production-caption">
                          {group?.snapshot.reference} ·{" "}
                          {output.stage === "finished"
                            ? "Finished item"
                            : "Work in progress"}
                        </p>
                      </div>
                      <label className="production-quiet-field">
                        Received
                        <input
                          aria-label={`${output.name} received quantity`}
                          type="number"
                          min="0"
                          inputMode="decimal"
                          value={output.quantity}
                          disabled={blocked}
                          onChange={(event) =>
                            update((line) => {
                              (line as OutputEdit).quantity =
                                event.target.value;
                              setTotal(line.allocations, event.target.value);
                            })
                          }
                        />
                      </label>
                    </div>
                    <p className="production-issued">
                      <span>Expected</span>
                      {item?.quantity} {output.unit}
                    </p>
                    {locationRows(job, output, output.quantity, update)}
                    <button
                      className="production-tertiary"
                      disabled={blocked}
                      onClick={() =>
                        patch(job.id, (edit) => {
                          edit.outputs = edit.outputs.filter(
                            (line) => line.id !== output.id,
                          );
                        })
                      }
                    >
                      Remove finished item
                    </button>
                  </article>
                );
              })}
              <button
                className="production-tertiary"
                disabled={blocked}
                onClick={() =>
                  setAdding({
                    jobId: job.id,
                    line: {
                      id: crypto.randomUUID(),
                      orderGroupId: "",
                      orderItemId: "",
                      name: "",
                      productId: "",
                      unit: "pcs",
                      quantity: "1",
                      stage: "finished",
                      allocations: [{ location: job.source, quantity: "1" }],
                    },
                  })
                }
              >
                <Image
                  src="/approved/icons/plus.svg"
                  width="16"
                  height="16"
                  alt=""
                />
                Add finished item
              </button>
              <h2 className="production-materials-heading">Materials issued</h2>
              {job.inputs.map((input) => {
                const row = edits[job.id].materials.find(
                  (row) => row.inputId === input.id,
                )!;
                const remaining = rounded(
                  materialRemaining(input) -
                    Number(row.used) -
                    Number(row.unused),
                );
                const update = (
                  change: (line: MaterialEdit | OutputEdit) => void,
                ) =>
                  patch(job.id, (edit) =>
                    change(
                      edit.materials.find((row) => row.inputId === input.id)!,
                    ),
                  );
                return (
                  <article className="production-receive-card" key={input.id}>
                    <div className="production-receive-card-top">
                      <div>
                        <strong>{input.name}</strong>
                        <p className="production-caption">{input.code}</p>
                      </div>
                      <label className="production-quiet-field">
                        Came back
                        <input
                          aria-label={`${input.name} came back`}
                          type="number"
                          inputMode="decimal"
                          min="0"
                          value={row.unused}
                          disabled={blocked}
                          onChange={(event) =>
                            update((line) => {
                              (line as MaterialEdit).unused =
                                event.target.value;
                              setTotal(line.allocations, event.target.value);
                            })
                          }
                        />
                      </label>
                    </div>
                    <p className="production-issued">
                      <span>Issued</span>
                      {input.quantity} {input.unit}
                    </p>
                    {input.used || input.unused ? (
                      <p className="production-caption">
                        Previously used {input.used} · returned {input.unused}{" "}
                        {input.unit}
                      </p>
                    ) : null}
                    <div className="production-material-balance">
                      <label className="production-quiet-field">
                        Used
                        <input
                          aria-label={`${input.name} used`}
                          type="number"
                          inputMode="decimal"
                          min="0"
                          value={row.used}
                          disabled={blocked}
                          onChange={(event) =>
                            update((line) => {
                              (line as MaterialEdit).used = event.target.value;
                            })
                          }
                        />
                      </label>
                      <p>
                        <span>Still with worker</span>
                        <strong>
                          {Number.isFinite(remaining) ? remaining : "—"}{" "}
                          {input.unit}
                        </strong>
                      </p>
                    </div>
                    {Number(row.unused) > 0
                      ? locationRows(job, row, row.unused, update)
                      : null}
                  </article>
                );
              })}
            </section>
          ))}
        </>
      ) : (
        <>
          <p className="production-caption">
            {count > 1
              ? `${count} Job Issues`
              : (view === "recorded" ? receiptReference : jobs[0].reference) +
                " · " +
                worker(jobs[0])}{" "}
            · {date}
          </p>
          <p>
            {count > 1
              ? `${count} issues · reviewed separately`
              : materialOnly
                ? `0 finished · ${returned} returned${withWorker ? " · job active" : ""}`
                : sourceReview
                  ? `${finished.endsWith(" pcs") ? `${finished.slice(0, -4)} finished pcs` : `${finished} finished`} · ${withWorker ? grouped(left) : "0"} outstanding`
                  : `${finished} finished · ${withWorker ? grouped(left) : "0"} with worker`}
          </p>
          <h2>
            {view === "recorded" ? "Finished items" : "Finished items to stock"}
          </h2>
          <div className="production-summary-card production-finished-summary">
            {jobs.flatMap((job) =>
              edits[job.id].outputs.map((output) => (
                <div key={output.id}>
                  <span>
                    {count > 1 ? `${job.reference} · ` : ""}
                    {output.name}
                  </span>
                  <span>
                    {output.quantity} {output.unit}
                    {view === "review"
                      ? ` · ${output.allocations
                          .filter((row) => Number(row.quantity) > 0)
                          .map((row) => place(row.location))
                          .join(", ")}`
                      : ""}
                  </span>
                </div>
              )),
            )}
            {materialOnly ? (
              <>
                <div>
                  <span>Finished output</span>
                  <span>0 pcs</span>
                </div>
                <div>
                  <span>New item stock</span>
                  <span>None</span>
                </div>
              </>
            ) : null}
            {(sourceReview ||
              (pending || prepared)?.commands.some(
                (command) => command.payload.identityReview?.outputs?.length,
              )) &&
            !materialOnly ? (
              <div>
                <span>
                  {(pending || prepared)?.commands.some(
                    (command) => command.payload.identityReview,
                  )
                    ? "Exact output barcodes"
                    : "Output barcodes"}
                </span>
                <span className="production-reviewed-barcodes">
                  {(pending || prepared)?.commands
                    .flatMap(
                      (command) =>
                        command.payload.identityReview?.outputs?.flatMap(
                          (output: { pieces: { barcode: string }[] }) =>
                            output.pieces.map((piece) => piece.barcode),
                        ) || [],
                    )
                    .join(" + ") || "Assigned on confirmation"}
                </span>
              </div>
            ) : null}
          </div>
          <h2>
            {view === "recorded"
              ? "Materials"
              : sourceReview
                ? "Job materials reconciled"
                : "Materials reconciled"}
          </h2>
          <div className="production-summary-card">
            {sourceReview ? (
              <>
                <div>
                  <span>Production inputs</span>
                  <span>{withWorker ? "Partly reconciled" : "Reconciled"}</span>
                </div>
                <div>
                  <span>Worker balance</span>
                  <span>{withWorker ? grouped(left) : "0"} outstanding</span>
                </div>
              </>
            ) : (
              jobs.flatMap((job) =>
                job.inputs.map((input) => {
                  const row = edits[job.id].materials.find(
                      (row) => row.inputId === input.id,
                    )!,
                    remaining = rounded(
                      materialRemaining(input) -
                        Number(row.used) -
                        Number(row.unused),
                    );
                  return (
                    <div key={`${job.id}:${input.id}`}>
                      <span>
                        {count > 1 ? `${job.reference} · ` : ""}
                        {input.name}
                      </span>
                      <span>
                        {view === "recorded"
                          ? remaining > 0
                            ? `${Number(row.used) > 0 ? `${row.used} used · ` : ""}${Number(row.unused) > 0 ? `${row.unused} back · ` : ""}${remaining} with worker`
                            : `${row.used} used · ${row.unused} back`
                          : materialOnly && withWorker
                            ? `Back ${row.unused} · Worker ${remaining}`
                            : remaining > 0
                              ? `Used ${row.used}${Number(row.unused) > 0 ? ` · Back ${row.unused}` : ""} · With worker ${remaining}`
                              : `Used ${row.used} · Back ${row.unused}`}
                        {input.unit !== "pcs" ? ` ${input.unit}` : ""}
                      </span>
                    </div>
                  );
                }),
              )
            )}
          </div>
          {view === "review" ? (
            <p className="production-caption">
              {sourceReview
                ? `${finished.endsWith(" pcs") ? `${finished.slice(0, -4)} finished pieces` : `${finished} finished output`} enter stock only when receipt is confirmed.`
                : jobs.some((job) =>
                      job.inputs.some(
                        (input) =>
                          materialRemaining(input) -
                            Number(
                              edits[job.id].materials.find(
                                (row) => row.inputId === input.id,
                              )?.used || 0,
                            ) -
                            Number(
                              edits[job.id].materials.find(
                                (row) => row.inputId === input.id,
                              )?.unused || 0,
                            ) >
                          0,
                      ),
                    )
                  ? "Remaining materials stay with the worker. Each issue retains its own source history."
                  : "All issued materials reconciled. Linked plans are fulfilled only by actual recorded output."}
            </p>
          ) : (
            <>
              <h2>Linked records</h2>
              <div className="production-summary-card">
                {jobs.map((job) => (
                  <div key={job.id}>
                    <span>Original Job Issue</span>
                    <a
                      href={`/production?job=${job.id}&entity=${job.entity}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {job.reference} ›
                    </a>
                  </div>
                ))}
                {jobs
                  .flatMap((job) => job.orderGroups || [])
                  .filter(
                    (group, index, all) =>
                      all.findIndex((row) => row.orderId === group.orderId) ===
                      index,
                  )
                  .map((group) => (
                    <div key={group.orderId}>
                      <span>Production Order</span>
                      <a
                        href={`/production?section=orders&order=${group.orderId}&entity=${jobs[0].entity}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {group.snapshot.reference} ›
                      </a>
                    </div>
                  ))}
              </div>
              <ShareButton
                className="production-tertiary"
                adapter={() => productionReceiptShareAdapter(result!.results)}
                label="Share receipt files ›"
              >
                <span>Share receipt files ›</span>
              </ShareButton>
            </>
          )}
        </>
      )}
      {adding ? (
        <Sheet
          compact
          closeLabel="Close"
          className="production-selector-sheet"
          title="Add finished item"
          onClose={() => setAdding(null)}
        >
          <div className="production-add-output">
            <label>
              Original planned item
              <select
                aria-label="Original planned item"
                value={`${adding.line.orderGroupId}:${adding.line.orderItemId}`}
                onChange={(event) => {
                  const [groupId, itemId] = event.target.value.split(":"),
                    group = jobs
                      .find((job) => job.id === adding.jobId)
                      ?.orderGroups?.find((group) => group.id === groupId),
                    item = group?.snapshot.items.find(
                      (item) => item.id === itemId,
                    );
                  if (item)
                    setAdding({
                      ...adding,
                      line: {
                        ...adding.line,
                        orderGroupId: groupId,
                        orderItemId: itemId,
                        name: item.description,
                        unit: item.unit,
                      },
                    });
                }}
              >
                <option value=":">Choose original source</option>
                {jobs
                  .find((job) => job.id === adding.jobId)
                  ?.orderGroups?.flatMap((group) =>
                    group.snapshot.items.map((item) => (
                      <option
                        key={`${group.id}:${item.id}`}
                        value={`${group.id}:${item.id}`}
                      >
                        {group.snapshot.reference} · {item.description}
                      </option>
                    )),
                  )}
              </select>
            </label>
            <label>
              Inventory stage
              <select
                aria-label="Received inventory stage"
                value={adding.line.stage}
                onChange={(event) =>
                  setAdding({
                    ...adding,
                    line: {
                      ...adding.line,
                      stage: event.target.value as OutputEdit["stage"],
                    },
                  })
                }
              >
                <option value="finished">Finished item</option>
                <option value="wip">Work in progress</option>
              </select>
            </label>
            <OutputVariantPicker
              entity={jobs[0].entity}
              value={adding.line.productId}
              onChange={(id, variant) =>
                setAdding({
                  ...adding,
                  line: {
                    ...adding.line,
                    productId: id,
                    colour: variant?.colour,
                    size: variant?.size,
                  },
                })
              }
            />
            <Button
              variant="primary"
              disabled={
                !adding.line.orderItemId ||
                (adding.line.stage === "finished" && !adding.line.productId)
              }
              onClick={() => {
                patch(adding.jobId, (edit) => {
                  edit.outputs.push(adding.line);
                });
                setAdding(null);
              }}
            >
              Add finished item
            </Button>
          </div>
        </Sheet>
      ) : null}
    </ProductionTask>
  );
}
