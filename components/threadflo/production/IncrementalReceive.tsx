"use client";
import { shortRefs } from "@/lib/threadflo/short-reference";
import { beginRefreshActivity } from "@/lib/pwa-refresh";
import { useEffect, useRef, useState } from "react";
import {
  materialRemaining,
  quantity,
  type Job,
  type Command,
} from "@/lib/production/workspace";
import { countText } from "@/lib/production/presentation";
import { Button, DirectoryRecord, EditableField, InlineAddAction, RecordIdentity, Sheet } from "../ui";
import { ProductionTask } from "./ProductionTask";
import { OutputVariantPicker } from "./OutputVariantPicker";
import { readReviewedReceipt } from "@/lib/production/output-identity-review";
import type { AmendmentPiece } from "@/lib/production/amendments";
import { quantityUnit } from "@/lib/threadflo/quantity-unit";
import type { ProductionData } from "./useProduction";
import {
  expectedOutputs, receiptEdit, followMaterials, outputsFitMaterial,
  type Allocation, type MaterialEdit, type OutputEdit, type ReceiptEdit,
} from "@/lib/production/receive-draft";
import { FooterSummary, RecordLabel, RecordLine } from "./RecordParts";
import { KarigarRateSheet, LostMaterialSheet, quoteText, rateSummary, type QuoteInput } from "./KarigarSheets";
import "../retail/purchase-receiving.css";
import "./fulfilment-receive.css";
import { operationHash } from "@/lib/production/operation-hash";
import { RecordedJobReceipt } from "./RecordedJobReceipt";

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
  onOpenJob,
}: {
  jobs: Job[];
  declinedPieces?: AmendmentPiece[];
  data: ProductionData;
  user: string;
  selectionCache: string;
  onClose: () => void;
  onRecorded: () => void;
  /** Leaves the finished receipt for the job's own page. */
  onOpenJob?: (job: Job, rate?: boolean) => void;
}) {
  const basis = useRef(initialJobs).current;
  const [jobs, setJobs] = useState(basis);
  const fresh = (job: Job) => receiptEdit(job, declinedPieces);
  const [edits, setEdits] = useState<Record<string, ReceiptEdit>>(() =>
    Object.fromEntries(initialJobs.map((job) => [job.id, fresh(job)])),
  );
  const [losing, setLosing] = useState<string | null>(null),
    [rating, setRating] = useState(false),
    [uploading, setUploading] = useState("");
  const [view, setView] = useState<"edit" | "recorded">("edit");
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
    /** Completing an expected item, not adding another. */
    replaces?: string;
  } | null>(null);
  const lock = useRef(false);
  const cacheScope = `${user}:${basis[0].entity}:${basis
    .map((job) => job.id)
    .sort()
    .join(",")}`;
  const cache = `threadflo:incremental-receive:v3:${cacheScope}`,
    // Receipts begun before the expected items were filled in. An interrupted
    // confirmation there must still be finished, never entered again.
    earlier = `threadflo:incremental-receive:v2:${cacheScope}`;
  const locations = data.locations.filter(
    (location) => location.company_entity_id === jobs[0].entity,
  );
  const worker = (job: Job) =>
    data.workers.find((worker) => worker.id === job.worker)?.name || "Karigar";
  const blocked = busy || Boolean(pending) || !ready || rejected || Boolean(uploading);
  useEffect(() => {
    let active = true;
    async function recover() {
      try {
        let saved = JSON.parse(localStorage.getItem(cache) || "null");
        if (!saved) {
          const before = JSON.parse(localStorage.getItem(earlier) || "null");
          if (before?.pending || before?.result) saved = before;
        }
        // Something else was recorded on this job since the draft (a rate, a
        // loss, another receipt). Its old quantities would only be refused.
        if (saved && !saved.pending && !saved.result && Array.isArray(saved.jobs) &&
          saved.jobs.some((job: Job) => basis.some((now) => now.id === job.id && now.revision !== job.revision))) {
          const unchanged = basis.every((now) => {
            const old = saved.jobs.find((job: Job) => job.id === now.id) as Job | undefined;
            return old && JSON.stringify([old.inputs, old.outputs]) === JSON.stringify([now.inputs, now.outputs]);
          });
          if (unchanged) saved = { ...saved, jobs: basis };
          else {
            saved = null;
            if (active) setNotice("This job changed, so the quantities were filled in again.");
          }
        }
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
          setView(saved.result ? "recorded" : "edit");
          if (saved.pending && !saved.result)
            setError("This receipt was sent but not confirmed. Check it before entering anything again.");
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
  }, [cache, earlier, basis]);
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
      if (row.used.trim() === "")
        throw Error(`Enter how much ${input.name} was used.`);
      const used = quantity(row.used, input.unit, true),
        unused = quantity(row.unused || "0", input.unit, true),
        lost = quantity(row.lost || "0", input.unit, true);
      if (rounded(used + unused + lost) > materialRemaining(input))
        throw Error(
          `${input.name}: used, came back and lost add up to more than the ${materialRemaining(input)} ${input.unit} still with the karigar.`,
        );
      physical += used + unused + lost;
      return {
        inputId: input.id,
        used,
        unused,
        allocations: allocations(row.allocations.map((a, _, all) => all.length === 1 ? { ...a, quantity: String(unused) } : a), unused, input.unit),
        ...(lost ? { lost, lossReason: row.lossReason, ...(row.lossNote ? { lossNote: row.lossNote } : {}) } : {}),
      };
    });
    const outputs = edit.outputs.filter((row) => Number(row.quantity) !== 0).map((row) => {
      const n = quantity(row.quantity, row.unit),
        group = job.orderGroups?.find((group) => group.id === row.orderGroupId),
        item = group?.snapshot.items.find(
          (item) => item.id === row.orderItemId,
        );
      if (!item || item.unit !== row.unit)
        throw Error("Choose which item this is on the Production Order.");
      if (row.stage === "finished" && !row.productId)
        throw Error(`Choose the item for ${row.name} before confirming.`);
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
        throw Error(`${row.name}: more received than the Production Order asks for.`);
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
        throw Error(`Enter the material used for ${row.name}.`);
      physical += n;
      const { expected: _expected, touched: _touched, ...line } = row;
      return {
        ...line,
        quantity: n,
        allocations: allocations(row.allocations, n, row.unit),
      };
    });
    if (
      !outputs.length &&
      materials.some((row) => row.used > 0)
    )
      throw Error("Add the finished items this material was used for, or enter only what came back.");
    if (!physical)
      throw Error(
        `${job.reference}: enter what was received or came back.`,
      );
    return { version: 2, location: job.source, materials, outputs, ...(edit.quote ? { quote: edit.quote } : {}) };
  }
  /** Piece barcodes are worked out from the entered receipt without changing
   * anything, then that exact request is kept and recorded once. */
  async function prepare(): Promise<ReceiptRequest> {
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
      throw Error(body.error || "Nothing was recorded. Check the quantities and try again.");
    return readReviewedReceipt(body, original);
  }
  async function confirm() {
    if (lock.current || busy || !ready || rejected || uploading) return;
    const retry = Boolean(pending);
    lock.current = true;
    const endActivity = beginRefreshActivity();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const request = pending || (await prepare());
      if (!retain(edits, request, null)) return;
      try {
        localStorage.setItem(selectionCache, JSON.stringify({ jobs, data }));
      } catch {
        retain(edits, null, null);
        throw Error("This phone could not keep a copy of the receipt. Nothing was recorded.");
      }
      setPending(request);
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
            "We could not confirm this receipt. Check it again before entering anything.",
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
        throw Error("The reply was incomplete. Check this receipt again before entering anything.");
      // Keep the immutable request and acknowledgement together until Done.
      if (!retain(edits, request, body))
        throw Error("The receipt was recorded, but this phone could not save a copy. Check it again to open it.");
      setResult(body);
      setView("recorded");
    } catch (error) {
      setError(/failed to fetch|networkerror|load failed/i.test((error as Error).message)
        ? "No connection. Check this receipt again when you are back online."
        : (error as Error).message);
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
      localStorage.removeItem(earlier);
      localStorage.removeItem(selectionCache);
      onRecorded();
    } else onClose();
  }
  function openJob(job: Job, rate = false) {
    localStorage.removeItem(cache);
    localStorage.removeItem(earlier);
    localStorage.removeItem(selectionCache);
    if (onOpenJob) onOpenJob(job, rate);
    else onRecorded();
  }
  async function addPhoto(job: Job, output: OutputEdit, file: File) {
    if (blocked) return;
    setUploading(output.id);
    setError("");
    try {
      const form = new FormData();
      form.set("file", file);
      const response = await fetch(`/api/production/media?${new URLSearchParams({ entity: job.entity, job: job.id, for: "receipt" })}`, { method: "POST", body: form }),
        body = await response.json();
      if (!response.ok) throw Error(body.error || "The photo was not added.");
      setEdits((current) => {
        const next = structuredClone(current);
        const line = next[job.id].outputs.find((row) => row.id === output.id);
        if (line) line.photo = body.url;
        return next;
      });
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setUploading("");
    }
  }
  const count = jobs.length;
  const editing = blocked;
  const materialRow = (job: Job, id: string) => edits[job.id].materials.find((row) => row.inputId === id);
  const value = (text?: string) => Number(text) || 0;
  const left = jobs.flatMap((job) =>
    job.inputs.map((input) => {
      const row = materialRow(job, input.id);
      return { unit: input.unit, quantity: Math.max(0, rounded(materialRemaining(input) - value(row?.used) - value(row?.unused) - value(row?.lost))) };
    }),
  );
  const returned = jobs.flatMap((job) => job.inputs.map((input) => ({ unit: input.unit, quantity: value(materialRow(job, input.id)?.unused) })));
  const lost = jobs.flatMap((job) => job.inputs.flatMap((input) => {
    const row = materialRow(job, input.id);
    return value(row?.lost) > 0 ? [{ job, input, row: row!, unit: input.unit, quantity: value(row!.lost) }] : [];
  }));
  const outputs = jobs.flatMap((job) => edits[job.id].outputs);
  const withKarigar = left.some((row) => row.quantity > 0);
  const materialOnly = !outputs.some((row) => value(row.quantity) > 0);
  const positive = jobs.every((job) =>
    edits[job.id].materials.some((row) => value(row.used) > 0 || value(row.unused) > 0 || value(row.lost) > 0) ||
    edits[job.id].outputs.some((row) => value(row.quantity) > 0));
  const zero = (rows: { quantity: number; unit: string }[]) =>
    rows.some((row) => row.quantity > 0) ? countText(rows) : `0 ${rows[0]?.unit || "pcs"}`;

  if (view === "recorded" && result) {
    if (!pending)
      return (
        <ProductionTask title="Job receipt" onBack={leave} node="2940:24161" className="production-record-page">
          <p role="alert">This receipt was recorded. Open the job to see it.</p>
          <Button onClick={leave}>Done</Button>
        </ProductionTask>
      );
    return (
      <RecordedJobReceipt
        records={result.results}
        commands={pending.commands}
        declinedPieces={declinedPieces}
        data={data}
        onDone={leave}
        onOpenJob={onOpenJob ? openJob : undefined}
      />
    );
  }

  const issue = jobs[0];
  // A declined change: only its own pieces come back, each chosen by barcode.
  const affected = (declinedPieces || []).flatMap((piece) => {
    const input = issue.inputs.find((row) => row.stockId === piece.stockId && row.orderItemId === piece.itemId);
    if (!input || quantityUnit(input.unit) !== "pcs" || materialRemaining(input) !== 1) return [];
    const row = materialRow(issue, input.id);
    return row ? [{ piece, input, row }] : [];
  });
  const affectedInputs = new Set(affected.map(({ input }) => input.id));
  const pieceEditor = Boolean(declinedPieces) && !edits[issue.id].outputs.length &&
    edits[issue.id].materials.every((row) => !value(row.used) && !value(row.lost) &&
      (!value(row.unused) || (affectedInputs.has(row.inputId) && value(row.unused) === 1)));
  const chosen = affected.filter(({ row }) => value(row.unused) === 1);
  const back = (job: Job) => edits[job.id].materials.find((row) => value(row.unused) > 0)?.allocations[0].location ||
    edits[job.id].materials[0]?.allocations[0].location || job.source;
  const backTo = (job: Job) => (
    <EditableField label="Back to">
      <select aria-label="Returned material location" value={back(job)} disabled={editing} onChange={(event) => {
        const location = event.target.value;
        patch(job.id, (edit) => {
          for (const row of edit.materials) row.allocations = [{ location, quantity: row.unused || "0" }];
        });
      }}>
        {locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
      </select>
    </EditableField>
  );

  function changeOutput(job: Job, id: string, change: (line: OutputEdit) => void) {
    patch(job.id, (edit) => {
      change(edit.outputs.find((line) => line.id === id)!);
      followMaterials(job, edit);
    });
  }
  function changeMaterial(job: Job, id: string, change: (line: MaterialEdit) => void) {
    patch(job.id, (edit) => {
      change(edit.materials.find((line) => line.inputId === id)!);
      outputsFitMaterial(job, edit, job.inputs.find((input) => input.id === id)!);
      followMaterials(job, edit);
    });
  }
  function addItem(job: Job) {
    setAdding({
      jobId: job.id,
      line: {
        id: crypto.randomUUID(), orderGroupId: "", orderItemId: "", name: "", productId: "", unit: "pcs",
        quantity: "1", stage: "finished", allocations: [{ location: job.source, quantity: "1" }], touched: true,
      },
    });
  }
  const outputCard = (job: Job, output: OutputEdit) => {
    const group = job.orderGroups?.find((row) => row.id === output.orderGroupId);
    const split = output.allocations.length > 1;
    const product = data.products.find((row) => row.id === output.productId);
    const picture = output.photo || String(product?.metadata?.thumbnail_url || "");
    const quantityInput = (
      <input
        aria-label={`${output.name} received quantity`}
        type="number"
        min="0"
        inputMode="decimal"
        step={quantityUnit(output.unit) === "pcs" ? 1 : 0.001}
        value={output.quantity}
        disabled={editing}
        onChange={(event) => changeOutput(job, output.id, (line) => {
          line.quantity = event.target.value;
          line.touched = true;
          setTotal(line.allocations, event.target.value);
        })}
      />
    );
    return (
      <article className="purchase-receipt-card" key={output.id}>
        <label className="purchase-photo-slot" aria-busy={uploading === output.id || undefined}>
          {picture ? <img src={picture} alt="" /> : <><img src="/approved/icons/plus.svg" width="18" height="18" alt="" /><small>{uploading === output.id ? "Adding…" : "Add photo"}</small></>}
          <input type="file" className="sr-only" aria-label={`Photo of ${output.name}`} accept="image/jpeg,image/png,image/webp" disabled={editing}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void addPhoto(job, output, file);
            }} />
        </label>
        <div className="purchase-receipt-top">
          <div>
            <strong>{output.name}</strong>
            <small>{output.expected ? `Expected · ${output.expected} ${output.unit}` : output.stage === "wip" ? "Work in progress" : "Added item"}</small>
          </div>
          {split ? <label className="purchase-received-field"><span>Received</span>{quantityInput}</label> : null}
        </div>
        <div className="purchase-received-sizes">{[output.colour, output.size, group?.snapshot.reference].filter(Boolean).join(" · ")}</div>
        {output.stage === "finished" && !output.productId ? (
          <InlineAddAction disabled={editing} onClick={() => setAdding({ jobId: job.id, line: structuredClone(output), replaces: output.id })}>+ Choose item</InlineAddAction>
        ) : null}
        <div className="purchase-receipt-locations">
          {output.allocations.map((allocation, index) => (
            <div className="purchase-location-row" key={index}>
              <select
                aria-label={`${output.name} receiving location ${index + 1}`}
                value={allocation.location}
                disabled={editing}
                onChange={(event) => changeOutput(job, output.id, (line) => { line.allocations[index].location = event.target.value; })}
              >
                {locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
              </select>
              <div className="purchase-allocation-value">
                <small>{split ? `Qty · ${output.unit}` : "Received"}</small>
                {split ? <input
                  aria-label={`${output.name} received at location ${index + 1}`}
                  inputMode="decimal"
                  type="number"
                  min="0"
                  value={allocation.quantity}
                  disabled={editing}
                  onChange={(event) => changeOutput(job, output.id, (line) => { line.allocations[index].quantity = event.target.value; })}
                /> : quantityInput}
              </div>
              {split && index > 0 ? (
                <button type="button" className="production-remove-location" aria-label={`Remove receiving location ${index + 1}`} disabled={editing}
                  onClick={() => changeOutput(job, output.id, (line) => {
                    line.allocations.splice(index, 1);
                    setTotal(line.allocations, line.quantity);
                  })}>×</button>
              ) : null}
            </div>
          ))}
          <InlineAddAction disabled={editing || output.allocations.length >= locations.length}
            onClick={() => changeOutput(job, output.id, (line) => {
              line.allocations.push({
                location: locations.find((location) => !line.allocations.some((row) => row.location === location.id))?.id || "",
                quantity: "0",
              });
            })}>
            <img src="/approved/icons/add-location.svg" width="18" height="18" alt="" />
            Add location
          </InlineAddAction>
        </div>
      </article>
    );
  };
  const materialsFor = (job: Job) => (
    <>
      {job.inputs.filter((input) => materialRemaining(input) > 0).map((input) => {
        const row = materialRow(job, input.id)!;
        const field = (label: string, name: string, current: string, change: (line: MaterialEdit, next: string) => void) => (
          <EditableField label={`${label} · ${input.unit}`}>
            <input aria-label={`${input.name} ${name}`} type="number" inputMode="decimal" min="0"
              step={quantityUnit(input.unit) === "pcs" ? 1 : 0.001} value={current} disabled={editing}
              onChange={(event) => changeMaterial(job, input.id, (line) => change(line, event.target.value))} />
          </EditableField>
        );
        return (
          <div className="production-material-line" key={input.id}>
            <RecordLine name={input.name} detail={[input.code, `${materialRemaining(input)} ${input.unit} ${materialRemaining(input) === input.quantity ? "given" : "still with karigar"}`].filter(Boolean).join(" · ")} />
            <div className="production-sheet-pair">
              {field("Used", "used", row.used, (line, next) => { line.used = next; line.touched = true; })}
              {field("Came back", "came back", row.unused, (line, next) => { line.unused = next; setTotal(line.allocations, next); })}
            </div>
          </div>
        );
      })}
      {edits[job.id].materials.some((row) => value(row.unused) > 0) ? backTo(job) : null}
    </>
  );
  const lossFor = (job: Job) => (
    <>
      {lost.filter((row) => row.job.id === job.id).map(({ input, row, quantity: n }) => (
        <DirectoryRecord key={input.id} name="Lost or spoiled" detail={`${input.name} · ${(row.lossReason || "").toLowerCase()}`}
          value={`${n} ${n === 1 && input.unit === "pcs" ? "pc" : input.unit}`} disabled={editing} onClick={() => setLosing(`${job.id}:${input.id}`)} />
      ))}
      <InlineAddAction disabled={editing} onClick={() => setLosing(`${job.id}:`)}>+ Record lost or spoiled</InlineAddAction>
    </>
  );
  const [losingJob, losingInput] = (losing || "").split(":");
  const lossJob = jobs.find((job) => job.id === losingJob);
  const lossLine = lossJob && losingInput ? materialRow(lossJob, losingInput) : undefined;
  const setLoss = (job: Job, id: string, loss?: { quantity: number; reason: string; note?: string }) =>
    changeMaterial(job, id, (line) => {
      if (loss) Object.assign(line, { lost: String(loss.quantity), lossReason: loss.reason, lossNote: loss.note });
      else { delete line.lost; delete line.lossReason; delete line.lossNote; }
      // Used follows again: the lost piece was not used.
      line.touched = false;
    });

  const received = outputs.map((row) => ({ quantity: value(row.quantity), unit: row.unit }));
  const expected = outputs.map((row) => ({ quantity: row.expected ?? value(row.quantity), unit: row.unit }));
  const oneUnit = new Set(outputs.map((row) => row.unit)).size === 1;
  const total = (rows: { quantity: number }[]) => rounded(rows.reduce((sum, row) => sum + row.quantity, 0));
  const still = withKarigar ? `${countText(left).replace(/ pcs?$/, "")} still with karigar` : "";
  const progress = oneUnit ? `${total(received)} of ${total(expected)} ${outputs[0].unit} received` : `${zero(received)} received`;
  const lossText = lost.length ? `${lost.length === 1 || new Set(lost.map((row) => row.unit)).size === 1 ? total(lost) + (lost[0].unit === "pcs" ? "" : " " + lost[0].unit) : countText(lost)} ${lost.every((row) => /spoiled/i.test(row.row.lossReason || "")) ? "spoiled" : "lost"}` : "";
  const summary = pieceEditor
    ? `${chosen.length} ${chosen.length === 1 ? "pc" : "pcs"} coming back · ${still || "nothing left with karigar"}`
    : count > 1
      ? [progress, lossText, `${count} jobs${withKarigar ? "" : " complete"}`].filter(Boolean).join(" · ")
      : materialOnly
        ? ["0 finished", `${zero(returned)} came back`, lossText, still || "job complete"].filter(Boolean).join(" · ")
        : [progress, lossText, still || (lossText ? "complete" : "job complete")].filter(Boolean).join(" · ");
  const split = outputs.some((row) => row.allocations.length > 1);
  const node = pieceEditor ? "2940:24090" : count > 1 ? "2940:23652" : lost.length ? "3125:41786" : split ? "2941:25852"
    : materialOnly ? "2940:23545" : withKarigar ? "2940:23405" : "2940:23256";
  const planned = expected.some((row) => row.quantity > 0) ? countText(expected) : "";
  const agreed = issue.rate.status === "agreed" && !issue.quote;
  const quote = edits[issue.id].quote;

  return (
    <ProductionTask
      title="Job Receive"
      context={count > 1 ? `${count} jobs · ${[...new Set(jobs.map(worker))].join(", ")}` : pieceEditor ? `${issue.reference} · Change declined` : `${issue.reference} · ${worker(issue)}`}
      onBack={leave}
      locked={busy || (Boolean(pending) && !result)}
      className="production-record-page production-receive-v4"
      node={node}
      footer={rejected ? <Button variant="primary" onClick={leave}>Reload Jobs</Button> : <>
        <FooterSummary>{summary}</FooterSummary>
        <Button variant="primary" loading={busy} disabled={!ready || busy || Boolean(uploading) || (!pending && !positive)} onClick={() => void confirm()}>
          {pending ? "Check this receipt" : "Confirm Job Receive"}
        </Button>
        {!pending ? <Button disabled={editing} onClick={() => { if (retain()) onClose(); }}>Save draft</Button> : null}
      </>}
    >
      {error ? <p role="alert" className="production-error">{error}</p> : null}
      {notice ? <p role="status" className="production-caption">{notice}</p> : null}
      {pieceEditor ? <>
        <p className="production-caption">{worker(issue)} could not make the change. Take these pieces back before giving them out again.</p>
        {affected.map(({ piece, input, row }) => (
          <button key={input.id} type="button" className="tf-directory-row production-picker-row declined-piece" disabled={editing}
            aria-pressed={value(row.unused) === 1}
            onClick={() => patch(issue.id, (edit) => {
              const line = edit.materials.find((material) => material.inputId === input.id)!;
              line.unused = value(line.unused) === 1 ? "0" : "1";
              line.allocations = [{ location: back(issue), quantity: line.unused }];
            })}>
            <span className="tf-selection-circle" aria-hidden="true" data-selected={value(row.unused) === 1} />
            <RecordIdentity name={piece.barcode} detail={input.name} />
            <span className="tf-directory-value">1 pc</span>
          </button>
        ))}
        {affected.length ? backTo(issue) : <p role="status">None of these pieces are still with the karigar.</p>}
      </> : jobs.map((job) => {
        const lines = edits[job.id].outputs;
        const used = job.inputs.map((input) => ({ unit: input.unit, quantity: value(materialRow(job, input.id)?.used) }));
        const held = job.inputs.map((input) => ({ unit: input.unit, quantity: materialRemaining(input) }));
        return (
          <section className="production-receive-job" key={job.id} data-article-receiving="">
            {count > 1 ? <RecordLabel>{shortRefs(job.reference)} · {worker(job)}</RecordLabel>
              : <p className="production-caption">{materialOnly ? "Nothing finished this time" : `${lines.length} ${lines.length === 1 ? "item" : "items"}${planned ? ` · ${planned} expected` : ""}`}</p>}
            {lines.map((line) => outputCard(job, line))}
            <InlineAddAction disabled={editing} onClick={() => addItem(job)}>{lines.length ? "+ Add another item" : "+ Add finished item"}</InlineAddAction>
            {count > 1 ? (
              <details className="production-material-details" open={job.inputs.some((input) => materialRow(job, input.id)?.used === "") || undefined}>
                <summary><RecordIdentity name={`Material given to ${worker(job)}`} detail={`${zero(used)} of ${countText(held)} used`} /></summary>
                {materialsFor(job)}
              </details>
            ) : <><RecordLabel>Material given to {worker(job)}</RecordLabel>{materialsFor(job)}</>}
            {lossFor(job)}
            {count === 1 ? (agreed
              ? <RecordLine name="Karigar’s rate" detail={rateSummary(job)} />
              : <DirectoryRecord name="Karigar’s rate" disabled={editing} onClick={() => setRating(true)}
                  detail={quote ? `Asked for ${quoteText(quote)}` : job.quote ? rateSummary(job) : "Add now, or after the work is checked"} />) : null}
          </section>
        );
      })}
      {rating ? (
        <KarigarRateSheet context={`${issue.reference} · ${worker(issue)} · ${zero(received)} received`} initial={quote || issue.quote}
          received={total(received)}
          onSave={(next) => { patch(issue.id, (edit) => { edit.quote = next as QuoteInput; }); setRating(false); }}
          onClear={quote ? () => { patch(issue.id, (edit) => { delete edit.quote; }); setRating(false); } : undefined}
          onClose={() => setRating(false)} />
      ) : null}
      {lossJob ? (
        <LostMaterialSheet context={`${lossJob.reference} · ${worker(lossJob)}`} recordsNow={false}
          materials={losingInput ? lossJob.inputs.filter((input) => input.id === losingInput) : lossJob.inputs.filter((input) => !value(materialRow(lossJob, input.id)?.lost))}
          limit={(input) => Math.max(0, rounded(materialRemaining(input) - value(materialRow(lossJob, input.id)?.unused)))}
          initial={lossLine?.lost ? { inputId: losingInput, quantity: value(lossLine.lost), reason: lossLine.lossReason || "", note: lossLine.lossNote } : undefined}
          onSave={(loss) => { setLoss(lossJob, loss.inputId, loss); setLosing(null); }}
          onRemove={() => { setLoss(lossJob, losingInput); setLosing(null); }}
          onClose={() => setLosing(null)} />
      ) : null}
      {adding ? (
        <Sheet compact closeLabel="Close" className="production-record-sheet" title={adding.replaces ? "Choose item" : "Add finished item"} onClose={() => setAdding(null)}>
          <div className="production-sheet-body">
            {adding.replaces ? <p>{adding.line.name}</p> : (
              <EditableField label="Item on the Production Order">
                <select
                  aria-label="Item on the Production Order"
                  value={`${adding.line.orderGroupId}:${adding.line.orderItemId}`}
                  onChange={(event) => {
                    const [groupId, itemId] = event.target.value.split(":"),
                      group = jobs.find((job) => job.id === adding.jobId)?.orderGroups?.find((row) => row.id === groupId),
                      item = group?.snapshot.items.find((row) => row.id === itemId);
                    if (item)
                      setAdding({ ...adding, line: { ...adding.line, orderGroupId: groupId, orderItemId: itemId, name: item.description, unit: item.unit, productId: adding.line.productId || item.productId || "" } });
                  }}
                >
                  <option value=":">Choose</option>
                  {jobs.find((job) => job.id === adding.jobId)?.orderGroups?.flatMap((group) =>
                    group.snapshot.items.map((item) => (
                      <option key={`${group.id}:${item.id}`} value={`${group.id}:${item.id}`}>{group.snapshot.reference} · {item.description}</option>
                    )))}
                </select>
              </EditableField>
            )}
            <EditableField label="Finished or still in work">
              <select aria-label="Finished or still in work" value={adding.line.stage}
                onChange={(event) => setAdding({ ...adding, line: { ...adding.line, stage: event.target.value as OutputEdit["stage"] } })}>
                <option value="finished">Finished</option>
                <option value="wip">Needs more work</option>
              </select>
            </EditableField>
            <OutputVariantPicker
              entity={jobs[0].entity}
              value={adding.line.productId}
              onChange={(id, variant) => setAdding({ ...adding, line: { ...adding.line, productId: id, colour: variant?.colour, size: variant?.size } })}
            />
            <Button
              variant="primary"
              disabled={!adding.line.orderItemId || (adding.line.stage === "finished" && !adding.line.productId)}
              onClick={() => {
                const job = jobs.find((row) => row.id === adding.jobId)!;
                patch(adding.jobId, (edit) => {
                  if (adding.replaces) edit.outputs = edit.outputs.map((row) => row.id === adding.replaces ? { ...row, stage: adding.line.stage, productId: adding.line.productId, colour: adding.line.colour, size: adding.line.size } : row);
                  else edit.outputs.push(adding.line);
                  followMaterials(job, edit);
                });
                setAdding(null);
              }}
            >
              {adding.replaces ? "Use this item" : "Add finished item"}
            </Button>
            <Button onClick={() => setAdding(null)}>Cancel</Button>
          </div>
        </Sheet>
      ) : null}
    </ProductionTask>
  );
}
