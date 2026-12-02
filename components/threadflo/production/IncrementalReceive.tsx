"use client";
import { beginRefreshActivity } from "@/lib/pwa-refresh";
import { LinkedReceiptRows, linkedReceiptOutputs, ReceiptDetails } from "./LinkedReceiptRows";
import { Fragment, useEffect, useRef, useState } from "react";
import Image from "next/image";
import {
  materialRemaining,
  quantity,
  grouped,
  type Job,
  type Command,
} from "@/lib/production/workspace";
import { Button, RecordIdentity, Sheet } from "../ui";
import { ProductionTask } from "./ProductionTask";
import { OutputVariantPicker } from "./OutputVariantPicker";
import { readReviewedReceipt } from "@/lib/production/output-identity-review";
import type { AmendmentPiece } from "@/lib/production/amendments";
import { quantityUnit } from "@/lib/threadflo/quantity-unit";
import type { ProductionData } from "./useProduction";
import "./fulfilment-receive.css";
import { operationHash } from "@/lib/production/operation-hash";
import { RecordedJobReceipt } from "./RecordedJobReceipt";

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
  declinedPieces,
  data,
  user,
  selectionCache,
  onClose,
  onRecorded,
}: {
  jobs: Job[];
  declinedPieces?: AmendmentPiece[];
  data: ProductionData;
  user: string;
  selectionCache: string;
  onClose: () => void;
  onRecorded: () => void;
}) {
  const basis = useRef(initialJobs).current;
  const [jobs, setJobs] = useState(basis);
  const [allItems, setAllItems] = useState(false);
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
          if (
            saved.pending?.commands.some(
              (command: Command) =>
                command.payload?.identityReview !== undefined,
            )
          )
            readReviewedReceipt(
              { version: 1, ...saved.pending },
              saved.pending,
            );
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
    const endActivity = beginRefreshActivity();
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
      endActivity();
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
    const unit = "unit" in line ? line.unit : job.inputs.find(input => input.id === line.inputId)?.unit;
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
            <label className="production-location-quantity">
              <span>{unit ? "Qty · " + unit : "Qty"}</span>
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
            </label>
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
  const splitOutput = count === 1 && edits[jobs[0].id].outputs.some(output =>
    new Set(output.allocations.filter(row => Number(row.quantity) > 0).map(row => row.location)).size > 1);
  const originalIssueLink = (job: Job) => (
    <a
      className="tf-directory-row"
      href={`/production?job=${job.id}&entity=${job.entity}`}
      target="_blank"
      rel="noreferrer"
    >
      <RecordIdentity
        name={
          count > 1
            ? job.reference + " · " + worker(job)
            : [worker(job), job.process].filter(Boolean).join(" · ")
        }
        detail={[
          count > 1 ? job.name : job.reference,
          ...(job.orderGroups || []).map(
            (group) => group.snapshot.reference,
          ),
          date,
        ]
          .filter(Boolean)
          .join(" · ")}
      />
      <Image
        src="/approved/icons/people-chevron.svg"
        width={16}
        height={16}
        alt=""
      />
    </a>
  );
  const addFinishedItem = (job: Job) => (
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
  const linked = view === "review" && count === 1 && !withWorker
    ? linkedReceiptOutputs(jobs[0], (pending || prepared)?.commands.find(command => command.id === jobs[0].id))
    : [];
  const sourceReview = linked.length > 0;
  const finished = grouped(
    jobs.flatMap((job) =>
      edits[job.id].outputs.map((output) => ({
        quantity: Number(output.quantity),
        unit: output.unit,
      })),
    ),
  );
  if (view === "recorded" && result) {
    const commands = pending?.commands || prepared?.commands;
    if (!commands)
      return (
        <ProductionTask title="Job receipt" onBack={leave} node="2940:24161">
          <p role="alert">
            The original receipt allocation is unavailable on this device. Open
            the saved Job Issue to review its records.
          </p>
          <Button onClick={leave}>Done</Button>
        </ProductionTask>
      );
    return (
      <RecordedJobReceipt
        records={result.results}
        commands={commands}
        declinedPieces={declinedPieces}
        data={data}
        onDone={leave}
      />
    );
  }
  const title = view === "review" ? "Review Job Receive" : "Job Receive";
  const issue = jobs[0];
  const affected = (declinedPieces || []).flatMap(piece => {
    const input = issue.inputs.find(row => row.stockId === piece.stockId && row.orderItemId === piece.itemId);
    if (!input || quantityUnit(input.unit) !== "pcs" || materialRemaining(input) !== 1) return [];
    const row = edits[issue.id].materials.find(row => row.inputId === input.id);
    return row ? [{piece, input, row}] : [];
  });
  const affectedInputs = new Set(affected.map(({input}) => input.id));
  const edit = edits[issue.id];
  // A retained mixed receipt must remain fully visible and editable.
  const declinedEditor = Boolean(declinedPieces) && !allItems && !edit.outputs.length &&
    edit.materials.every(row => !Number(row.used) && (!Number(row.unused) ||
      (affectedInputs.has(row.inputId) && Number(row.unused) === 1 && row.allocations.length === 1)));
  const selectedPieces = affected.filter(({row}) => Number(row.unused) === 1);
  const destinations = new Set(selectedPieces.map(({row}) => row.allocations[0].location));
  const pieceEditor = declinedEditor && destinations.size <= 1;
  const destination = selectedPieces[0]?.row.allocations[0].location || affected[0]?.row.allocations[0]?.location || issue.source;
  const context =
    count > 1
      ? `${count} Job Issues${view === "edit" ? " · selected" : ""}`
      : `${jobs[0].reference} · ${worker(jobs[0])}`;
  const positive = jobs.every(
    (job) =>
      edits[job.id].materials.some(
        (row) => Number(row.used) > 0 || Number(row.unused) > 0,
      ) || edits[job.id].outputs.some((row) => Number(row.quantity) > 0),
  );
  const backToReceipt = () => {
    setPrepared(null);
    setView("edit");
  };
  const saveDraft = () => {
    if (retain()) setNotice("Draft saved on this device.");
  };
  const hasSplit = jobs.some((job) =>
    edits[job.id].outputs.some(
      (output) =>
        output.allocations.filter((a) => Number(a.quantity) > 0).length > 1,
    ),
  );
  const groupByDestination = count === 1 && hasSplit && !sourceReview;
  const node =
    view === "review"
      ? count > 1
        ? "2940:23951"
        : sourceReview
          ? "2957:29820"
          : hasSplit
            ? "2941:26762"
            : materialOnly
              ? withWorker
                ? "2941:25280"
                : "2940:23904"
              : withWorker
                ? "2940:23857"
                : "2940:23810"
      : count > 1
        ? "2940:23652"
        : hasSplit
          ? "2941:25852"
          : materialOnly
            ? "2940:23545"
            : withWorker
              ? "2940:23405"
              : "2940:23256";
  const totalOrZero = (rows: { quantity: number; unit: string }[]) =>
    rows.some((r) => r.quantity > 0)
      ? grouped(rows)
      : [...new Set(rows.map((r) => r.unit))]
          .map((unit) => "0 " + unit)
          .join(" · ") || "0";
  const reviewRow = (key: string, label: string, value: string) => (
    <div key={key} className="tf-review-value receipt-review-line">
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
  const footer = rejected ? (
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
      context={pieceEditor ? issue.reference + " · Change declined" : context}
      onBack={() =>
        view === "review" && !pending
          ? (setPrepared(null), setView("edit"))
          : leave()
      }
      locked={busy || (Boolean(pending) && !result)}
      className={view === "review" ? "production-receive-v3 production-receive-review" : "production-receive-v3"}
      footer={
        <>
          {footer}
          {!rejected &&
            (view === "edit" ? (
              <Button disabled={blocked} onClick={saveDraft}>
                Save draft
              </Button>
            ) : (
              <Button
                disabled={busy || Boolean(pending)}
                onClick={backToReceipt}
              >
                {sourceReview || pieceEditor ? "Back" : "Back to receipt"}
              </Button>
            ))}
        </>
      }
      node={pieceEditor && view === "edit" ? "2940:24090" : node}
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
          {jobs.map((job) => (
            <section className="production-receive-section" data-split-output={splitOutput || undefined} key={job.id}>
              {!splitOutput && originalIssueLink(job)}
              {!splitOutput && <h2>Finished items</h2>}
              {!edits[job.id].outputs.length && (
                <p className="production-caption">
                  No finished items received.
                </p>
              )}
              {pieceEditor ? <>
                <h2>Affected source pieces</h2>
                {affected.map(({piece, input, row}) => <button key={input.id} type="button"
                  className="tf-directory-row production-picker-row declined-piece" disabled={blocked}
                  aria-pressed={Number(row.unused) === 1}
                  onClick={() => patch(job.id, current => {
                    const material = current.materials.find(line => line.inputId === input.id)!;
                    material.unused = Number(material.unused) === 1 ? "0" : "1";
                    material.allocations = [{location:destination,quantity:material.unused}];
                  })}>
                  <span className="tf-selection-circle" aria-hidden="true" data-selected={Number(row.unused) === 1} />
                  <RecordIdentity name={piece.barcode} detail={input.name} /><span className="tf-directory-value">1 pc</span>
                </button>)}
                {!affected.length && <p role="status">No individually identified pieces from this change are available to return.</p>}
                {!!affected.length && <div className="declined-return-location">
                  <label>Receiving location<select value={destination} disabled={blocked} onChange={event => {
                    const location = event.target.value;
                    patch(job.id, current => { for (const row of current.materials) {
                      if (affectedInputs.has(row.inputId)) row.allocations = [{location, quantity:row.unused}];
                    } });
                  }}>{locations.map(location => <option value={location.id} key={location.id}>{location.name}</option>)}</select></label>
                  <label>Qty · pcs<output>{selectedPieces.length}</output></label>
                </div>}
                <div className="tf-review-value"><span>Still with worker</span><span>{totalOrZero(left)}</span></div>
                <p className="production-caption">Receive the declined-change pieces back at the boutique before a new issue.</p>
                <button type="button" className="production-tertiary" disabled={blocked} onClick={() => setAllItems(true)}>Other receipt options</button>
              </> : <>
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
                        <details className="production-receipt-item-actions">
                          <summary>{output.name}</summary>
                          <button type="button" className="production-tertiary" disabled={blocked}
                            onClick={() => patch(job.id, edit => {
                              edit.outputs = edit.outputs.filter(line => line.id !== output.id);
                            })}>
                            Remove finished item
                          </button>
                        </details>
                        <p className="production-caption">
                          {[
                            output.colour,
                            output.size,
                            group?.snapshot.reference,
                            item
                              ? `expected ${item.quantity} ${output.unit}`
                              : null,
                            output.stage === "wip" ? "Work in progress" : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      </div>
                      <label className="production-quiet-field">
                        Received · {output.unit}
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
                    {locationRows(job, output, output.quantity, update)}
                  </article>
                );
              })}
              {!splitOutput && addFinishedItem(job)}
              <ReceiptDetails collapsed={count > 1} summary={`Source materials used · ${totalOrZero(job.inputs.map(input => ({
                unit: input.unit, quantity: Number(edits[job.id].materials.find(row => row.inputId === input.id)?.used || 0),
              })))}`}>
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
                  <ReceiptDetails key={input.id} collapsed={splitOutput}
                    summary={`${input.name} · ${row.used} used · ${row.unused} returned`}>
                  <article className="production-receive-card">
                    <div className="production-receive-card-top">
                      <div>
                        <strong>{input.name}</strong>
                        <p className="production-caption">{input.code}</p>
                      </div>
                      <span>
                        {input.quantity} {input.unit} issued
                      </span>
                    </div>
                    {input.used || input.unused ? (
                      <p className="production-caption">
                        Previously used {input.used} · returned {input.unused}{" "}
                        {input.unit}
                      </p>
                    ) : null}
                    <div className="production-material-balance">
                      <label className="production-quiet-field">
                        Used · {input.unit}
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
                      <label className="production-quiet-field">
                        Came back · {input.unit}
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
                    <div className="tf-review-value receipt-review-line">
                      {" "}
                      <span>Still with worker</span>
                      <strong>
                        {Number.isFinite(remaining) ? remaining : "—"}{" "}
                        {input.unit}
                      </strong>
                    </div>
                    {Number(row.unused) > 0
                      ? locationRows(job, row, row.unused, update)
                      : null}
                  </article>
                  </ReceiptDetails>
                );
              })}
              </ReceiptDetails>
              {splitOutput && <ReceiptDetails collapsed summary="Other receipt options">
                {addFinishedItem(job)}
                {originalIssueLink(job)}
              </ReceiptDetails>}
              </>}
            </section>
          ))}
        </>
      ) : (
        <>
          <p className="production-receipt-status">
            {sourceReview ? finished.replace(/ pcs$/, " finished pcs") + " · 0 outstanding" : count > 1
              ? "Each issue posts separately"
              : materialOnly
                ? `0 finished · ${returned.replace(/ pcs$/, " source pieces")} returned`
                : `${finished.replace(/ pcs$/, " finished pieces")}${finished.endsWith(" pcs") ? "" : " finished"} · ${withWorker ? "job stays active" : "job complete"}`}
          </p>
          {sourceReview && <LinkedReceiptRows rows={linked} entity={jobs[0].entity} place={place} recorded={false} />}
          {sourceReview && <p className="production-caption">Finished pieces enter stock only after confirming the receipt.</p>}
          <ReceiptDetails collapsed={sourceReview} summary="Receipt details">
          {jobs.map((job) => {
            const edit = edits[job.id];
            const materials = job.inputs.flatMap((input) => {
              const line = edit.materials.find((m) => m.inputId === input.id);
              return line
                ? [
                    {
                      input,
                      line,
                      remaining: rounded(
                        materialRemaining(input) -
                          Number(line.used) -
                          Number(line.unused),
                      ),
                    },
                  ]
                : [];
            });
            const remaining = materials.filter((m) => m.remaining > 0);
            const barcodes: string[] =
              (pending || prepared)?.commands
                .find((c) => c.id === job.id)
                ?.payload.identityReview?.outputs?.flatMap(
                  (o: { pieces: { barcode: string }[] }) =>
                    o.pieces.map((p) => p.barcode),
                ) || [];
            return (
              <section key={job.id} className="receipt-review-group">
                {!groupByDestination && (
                  <h2>
                    {count > 1 ? job.reference + " · " + worker(job)
                      : materialOnly ? (withWorker ? "Returned pieces" : "Source items returned to stock")
                      : "Finished items to stock"}
                  </h2>
                )}
                {edit.outputs.map((out) => {
                  const allocations = out.allocations.filter(a => Number(a.quantity) > 0);
                  if (!allocations.length) return null;
                  const name = out.name + (out.stage === "wip" ? " · WIP" : "");
                  return (
                    <Fragment key={out.id}>
                      {groupByDestination && <h2>{name} · {out.quantity} {out.unit}</h2>}
                      {allocations.map(a => reviewRow(a.location, groupByDestination ? place(a.location) : name,
                        a.quantity + " " + out.unit + (groupByDestination ? "" : " · " + place(a.location))))}
                    </Fragment>
                  );
                })}
                {(materialOnly || count > 1) &&
                  materials.flatMap(({ input, line }) =>
                    line.allocations
                      .filter(
                        (a) =>
                          Number(a.quantity) > 0 && Number(line.unused) > 0,
                      )
                      .map((a, i) =>
                        reviewRow(
                          input.id + i,
                          (pieceEditor ? selectedPieces.find(p => p.input.id === input.id)?.piece.barcode || input.name : input.name) + (count > 1 ? " returned" : ""),
                          `${a.quantity} ${pieceEditor ? "pc" : input.unit} · ${place(a.location)}`,
                        ),
                      ),
                  )}
                {count === 1 && (
                  <h2>
                    {materialOnly && withWorker
                      ? "Remaining work"
                      : "Materials reconciled"}
                  </h2>
                )}
                {materials.map(({ input, line, remaining }) =>
                  !materialOnly && count === 1
                    ? reviewRow(
                        input.id,
                        input.name,
                        [
                          line.used + " used",
                          Number(line.unused) > 0 || !remaining
                            ? line.unused + " returned"
                            : "",
                          remaining ? remaining + " with worker" : "",
                        ]
                          .filter(Boolean)
                          .join(" · ") +
                          (input.unit === "pcs" ? "" : " " + input.unit),
                      )
                    : Number(line.used) > 0
                      ? reviewRow(
                          input.id,
                          input.name + " used",
                          line.used + " " + input.unit,
                        )
                      : null,
                )}
                {materialOnly &&
                  count === 1 &&
                  !withWorker &&
                  reviewRow(
                    "used",
                    "Used",
                    totalOrZero(
                      materials.map((m) => ({
                        quantity: Number(m.line.used),
                        unit: m.input.unit,
                      })),
                    ),
                  )}
                {(materialOnly || (count > 1 && remaining.length > 0)) &&
                  reviewRow(
                    "remaining",
                    pieceEditor ? "Still with karigar" : "Still with worker",
                    remaining.length
                      ? grouped(
                          remaining.map((m) => ({
                            quantity: m.remaining,
                            unit: m.input.unit,
                          })),
                        )
                      : totalOrZero(
                          materials.map((m) => ({
                            quantity: 0,
                            unit: m.input.unit,
                          })),
                        ),
                  )}
                {materialOnly && withWorker && remaining.length > 1 && (
                  <details>
                    <summary>Remaining materials</summary>
                    {remaining.map(({ input, remaining }) =>
                      reviewRow(
                        input.id,
                        input.name,
                        remaining + " " + input.unit,
                      ),
                    )}
                  </details>
                )}
                {barcodes.length > 0 && (
                  <details
                    className="production-reviewed-barcodes"
                    open={sourceReview}
                  >
                    <summary>Exact output barcodes</summary>
                    {barcodes.join(" + ")}
                  </details>
                )}
              </section>
            );
          })}
</ReceiptDetails>
          {!sourceReview && (!groupByDestination || withWorker) && <p className="production-caption">
            {count > 1
              ? "Separate units and source records remain intact."
              : materialOnly
                ? withWorker
                  ? pieceEditor ? "No finished stock created. A new Job Issue may only use returned pieces after confirmation." : "No finished stock created. Only returned materials enter stock after confirmation."
                  : "No finished stock is created. All source pieces are returned."
                : withWorker
                  ? `The remaining ${grouped(left)} stay with the karigar.`
                  : "All issued materials are reconciled. Confirm to record finished stock."}
          </p>}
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
