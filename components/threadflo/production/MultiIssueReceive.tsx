"use client";
import { useEffect, useRef, useState } from "react";
import {
  materialRemaining,
  type Job,
  type Command,
} from "@/lib/production/workspace";
import type { ProductionData } from "./useProduction";
import { ProductionFlow } from "./ProductionFlow";
import { JobReceive } from "./JobReceive";
import { ReceiptEditor } from "./ProductionEditors";
import { Button, Sheet } from "../ui";
import { receiptBalanceSummary } from "@/lib/production/receive-selection";
type Request = { entity: string; operation: string; commands: Command[] };
export function MultiIssueReceive({
  jobs,
  data,
  user,
  onClose,
  onRecorded,
}: {
  jobs: Job[];
  data: ProductionData;
  user: string;
  onClose: () => void;
  onRecorded: () => void;
}) {
  const cache = `threadflo:receive-batch:v1:${user}:${jobs[0].entity}:${jobs
    .map((j) => `${j.id}@${j.revision}`)
    .sort()
    .join(",")}`;
  const [payloads, setPayloads] = useState<Record<string, Record<string, any>>>(
      {},
    ),
    [editing, setEditing] = useState<Job | null>(null),
    [view, setView] = useState<"edit" | "review" | "recorded">("edit"),
    [pending, setPending] = useState<Request | null>(null),
    [busy, setBusy] = useState(false),
    [ready, setReady] = useState(false),
    [rejected, setRejected] = useState(false),
    [error, setError] = useState(""),
    [source, setSource] = useState<Job | null>(null),
    [addingSource, setAddingSource] = useState(false);
  const lock = useRef(false),
    blocked = useRef(false);
  useEffect(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(cache) || "null");
      if (raw) {
        if (
          raw.pending &&
          (raw.pending.entity !== jobs[0].entity ||
            !Array.isArray(raw.pending.commands) ||
            raw.pending.commands.length !== jobs.length ||
            raw.pending.commands.some(
              (c: Command) => !jobs.some((j) => j.id === c.id),
            ))
        )
          throw Error("Invalid retained receipt");
        setPayloads(raw.payloads || {});
        setPending(raw.pending || null);
        if (raw.pending) setView("review");
      }
      setReady(true);
    } catch {
      blocked.current = true;
      setError(
        "The retained receipt could not be read. Resolve the original save before recording another.",
      );
    }
  }, [cache, jobs]);
  function retain(
    next: Record<string, Record<string, any>>,
    request: Request | null,
  ) {
    try {
      localStorage.setItem(
        cache,
        JSON.stringify({ payloads: next, pending: request }),
      );
      return true;
    } catch {
      setError("Receipt recovery storage unavailable. Nothing submitted.");
      return false;
    }
  }
  function stage(job: Job, payload: Record<string, any>) {
    const next = { ...payloads, [job.id]: payload };
    if (retain(next, null)) {
      setPayloads(next);
      setEditing(null);
    }
    return Promise.resolve(false);
  }
  async function confirm() {
    if (lock.current || blocked.current || !ready) return;
    const request = pending || {
      entity: jobs[0].entity,
      operation: crypto.randomUUID(),
      commands: jobs.map((job) => ({
        id: job.id,
        revision: job.revision,
        operationId: crypto.randomUUID(),
        action: "receive" as const,
        payload: payloads[job.id],
      })),
    };
    if (!retain(payloads, request)) return;
    lock.current = true;
    setPending(request);
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/production/receive-batch", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request),
        }),
        body = await response.json();
      if (!response.ok) {
        if (body.outcome === "not_applied") {
          retain(payloads, null);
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
        body.operation !== request.operation ||
        body.entity !== request.entity ||
        !Array.isArray(body.results) ||
        body.results.length !== jobs.length ||
        request.commands.some(
          (c) =>
            !body.results.some(
              (r: any) => r.operationId === c.operationId && r.job?.id === c.id,
            ),
        )
      )
        throw Error(
          "Receipt acknowledgement incomplete. Check the original request.",
        );
      setView("recorded");
      setPending(null);
      // Keep the original request until Back to Production, including after an
      // acknowledged save. Refresh can replay it to recover the recorded result.
      for (const j of jobs)
        localStorage.removeItem(
          `threadflo:job-receive:v1:${user}:${j.entity}:${j.id}:${j.revision}`,
        );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const complete = jobs.every((job) => Boolean(payloads[job.id]));
  const destinations = [
    ...new Set(jobs.map((job) => payloads[job.id]?.location || job.source)),
  ];
  const commonDestination =
    destinations.length === 1
      ? data.locations.find((l) => l.id === destinations[0])?.name
      : "";
  if (editing)
    return editing.receiptMode === "grouped" ? (
      <JobReceive
        job={editing}
        data={data}
        user={user}
        disabled={busy}
        error=""
        uncertain={false}
        stageOnly
        record={(payload) => stage(editing, payload)}
        onClose={() => setEditing(null)}
        retry={() => {}}
        check={() => {}}
      />
    ) : (
      <ProductionFlow
        label="Issue receipt details"
        onClose={() => setEditing(null)}
      >
        <header className="final-task-header">
          <button aria-label="Back" onClick={() => setEditing(null)}>
            <img
              src="/approved/icons/people-back.svg"
              width="20"
              height="20"
              alt=""
            />
          </button>
          <h1>{editing.reference}</h1>
        </header>
        <div className="pr-flow-body">
          <p>Stage details for review. No stock moves here.</p>
          <ReceiptEditor
            stageOnly
            job={editing}
            data={data}
            disabled={busy}
            cancel={() => setEditing(null)}
            record={(payload) => stage(editing, payload)}
          />
        </div>
      </ProductionFlow>
    );
  return (
    <ProductionFlow
      label="Job Receive"
      locked={busy || Boolean(pending)}
      onClose={() => {
        if (!pending && !busy) {
          if (view === "review") setView("edit");
          else if (view === "recorded") onRecorded();
          else onClose();
        }
      }}
    >
      <header className="final-task-header">
        <button
          aria-label="Back from Job Receive"
          disabled={busy || Boolean(pending)}
          onClick={() =>
            view === "review"
              ? setView("edit")
              : view === "recorded"
                ? onRecorded()
                : onClose()
          }
        >
          <img
            src="/approved/icons/people-back.svg"
            width="20"
            height="20"
            alt=""
          />
        </button>
        <h1>Job Receive</h1>
      </header>
      <div className="pr-flow-body final-receive-summary">
        <h2>
          {view === "recorded"
            ? "Job Receive recorded"
            : view === "review"
              ? `Review ${jobs.length} Job Issues`
              : `${jobs.length} Job Issues selected`}
        </h2>
        <p>
          {view === "recorded"
            ? `${jobs.length} Job Issues · Saved with separate source balances`
            : view === "review"
              ? `${commonDestination || "Separate godowns"} · No stock moved yet`
              : `Received on ${new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}${commonDestination ? ` · To ${commonDestination}` : ""}`}
        </p>
        {jobs.map((job) => {
          const payload = payloads[job.id],
            materials = payload?.materials || [];
          return (
            <section key={job.id} className="final-receive-card">
              <strong>
                {data.workers.find((w) => w.id === job.worker)?.name ||
                  "Karigar"}{" "}
                · {job.reference}
              </strong>
              {job.inputs.map((input) => (
                <p key={input.id}>
                  {input.name} · {materialRemaining(input)} {input.unit} given
                </p>
              ))}
              {payload ? (
                <p className="final-balance-summary">
                  {receiptBalanceSummary(job, materials)}
                </p>
              ) : (
                <p>Returns, usage and WIP tracked separately</p>
              )}
              {!commonDestination ? (
                <p>
                  To{" "}
                  {data.locations.find(
                    (l) => l.id === (payload?.location || job.source),
                  )?.name || "Review destination"}
                </p>
              ) : null}
              {(payload?.outputs || []).map((output: any) => (
                <p key={output.id}>
                  {output.name} · {output.quantity} {output.unit} ·{" "}
                  {output.stage === "wip" ? "Needs more work" : "Finished"}
                  {output.outputStatus === "held" ? " · Quality hold" : ""}
                </p>
              ))}
              <button
                className="final-original-issue"
                onClick={() => setSource(job)}
              >
                View original issue ›
              </button>
              {view === "edit" ? (
                <button
                  className="final-issue-edit"
                  aria-label={`${payload ? "Edit" : "Enter"} receipt details · ${job.reference}`}
                  disabled={!ready || busy || Boolean(pending)}
                  onClick={() => setEditing(job)}
                >
                  <span className="sr-only">Edit receipt details</span>
                </button>
              ) : null}
            </section>
          );
        })}
        <p>
          {view === "recorded"
            ? "Materials, stock output and issue history remain linked."
            : view === "review"
              ? "Verify each issue separately before recording."
              : "Each Job Issue keeps its original quantities and units."}
        </p>
        {view === "edit" ? (
          <Button disabled={!ready} onClick={() => setAddingSource(true)}>
            + Add received item
          </Button>
        ) : null}
        {error ? <p role="alert">{error}</p> : null}
        {rejected ? (
          <Button onClick={onRecorded}>Reload issues and review again</Button>
        ) : null}
        {pending ? (
          <p role="status">
            Save status not confirmed. Retry the identical request before
            editing.
          </p>
        ) : null}
      </div>
      <footer className="pr-flow-dock">
        {view === "recorded" ? (
          <Button variant="primary" onClick={onRecorded}>
            Back to Production
          </Button>
        ) : view === "review" ? (
          <>
            <Button
              variant="primary"
              disabled={busy || !ready || rejected}
              onClick={() => void confirm()}
            >
              {busy
                ? "Recording…"
                : pending
                  ? "Retry original Job Receive"
                  : "Confirm Job Receive"}
            </Button>
            <Button
              disabled={busy || Boolean(pending)}
              onClick={() => setView("edit")}
            >
              Back to edit
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="primary"
              disabled={!complete || !ready || busy}
              onClick={() => setView("review")}
            >
              Review received items
            </Button>
            <Button
              disabled={!ready || busy}
              onClick={() => {
                if (retain(payloads, null)) onClose();
              }}
            >
              Save draft
            </Button>
          </>
        )}
      </footer>
      {addingSource ? (
        <Sheet title="Source Job Issue" onClose={() => setAddingSource(false)}>
          {jobs.map((job) => (
            <Button
              key={job.id}
              onClick={() => {
                setAddingSource(false);
                setEditing(job);
              }}
            >
              {data.workers.find((w) => w.id === job.worker)?.name || "Karigar"}{" "}
              · {job.reference}
            </Button>
          ))}
        </Sheet>
      ) : null}
      {source ? (
        <ProductionFlow label="Original issue" onClose={() => setSource(null)}>
          <header className="final-task-header">
            <button
              aria-label="Back to receipt"
              onClick={() => setSource(null)}
            >
              <img
                src="/approved/icons/people-back.svg"
                width="20"
                height="20"
                alt=""
              />
            </button>
            <h1>{source.reference}</h1>
          </header>
          <div className="pr-flow-body final-receive-summary">
            <h2>
              {data.workers.find((w) => w.id === source.worker)?.name} ·{" "}
              {source.process}
            </h2>
            {source.inputs.map((input) => (
              <section className="final-receive-card" key={input.id}>
                <strong>{input.name}</strong>
                <p>
                  {input.quantity} {input.unit} sent
                </p>
                <p>
                  {materialRemaining(input)} {input.unit} remaining
                </p>
              </section>
            ))}
            <p>{source.instructions}</p>
          </div>
        </ProductionFlow>
      ) : null}
    </ProductionFlow>
  );
}
