"use client";
import { shortRefs } from "@/lib/threadflo/short-reference";
import { useState } from "react";
import {
  payable,
  validWorkerAmount,
  type Job,
} from "@/lib/production/workspace";
import { accountingToday } from "@/lib/threadflo/accounting-date";
import { MoreSurface } from "../MoreSurface";
import { Button, money } from "../ui";
import { useProduction } from "./useProduction";

export type WorkerAdvance = {
  id: string;
  date: string;
  method: string;
  reference: string;
  amount: number;
  remaining: number;
};

export function WorkerAdvances({
  entity,
  worker,
  name,
  user,
  source,
  jobs,
  hasMore,
  loading,
  loadMore,
  done,
}: {
  entity: string;
  worker: string;
  name: string;
  user: string;
  source?: WorkerAdvance | null;
  jobs: Job[];
  hasMore: boolean;
  loading: boolean;
  loadMore: () => void;
  done: () => void;
}) {
  const api = useProduction(entity, user, {
    query: "",
    filter: "Active",
    page: 1,
    worker,
  });
  const [mode, setMode] = useState<"record" | "apply">(
    source ? "apply" : "record",
  );
  const [selected, setSelected] = useState(jobs[0]?.id || "");
  const job = jobs.find((j) => j.id === selected);
  const [value, setValue] = useState(""),
    [date, setDate] = useState(accountingToday);
  const [method, setMethod] = useState("Cash"),
    [reference, setReference] = useState("");
  const [review, setReview] = useState(false);
  const allocation = mode === "apply";
  const limit = Math.min(source?.remaining ?? 0, job ? (payable(job) ?? 0) : 0);
  const valid =
    validWorkerAmount(value) &&
    (allocation
      ? Boolean(source && job && Number(value) <= limit)
      : /^\d{4}-\d{2}-\d{2}$/.test(date));
  const locked = api.busy || api.uncertain;
  const pending = api.pendingCommand;
  const ownPending =
    pending &&
    ((pending.action === "worker_advance" && pending.id === worker) ||
      (pending.action === "allocate_worker_advance" &&
        pending.payload.worker === worker));
  async function confirm() {
    if (!review || !valid || locked) return;
    const result = await api.command(
      allocation && source && job
        ? {
            id: job.id,
            action: "allocate_worker_advance",
            operationId: crypto.randomUUID(),
            revision: job.revision,
            payload: { amount: value, advanceId: source.id, worker },
          }
        : {
            id: worker,
            action: "worker_advance",
            operationId: crypto.randomUUID(),
            revision: 0,
            payload: { amount: value, date, method, reference },
          },
    );
    if (result) done();
  }
  const changeMode = () => {
    setMode(allocation ? "record" : "apply");
    setValue("");
  };
  return (
    <MoreSurface
      title={review ? "Review advance" : "Worker advances"}
      context={name}
      onBack={() => {
        if (!locked) {
          if (review) setReview(false);
          else done();
        }
      }}
      footer={
        <>
          <Button
            variant="primary"
            disabled={!valid || locked || !api.data}
            onClick={() => (review ? void confirm() : setReview(true))}
          >
            {review
              ? allocation
                ? "Confirm allocation"
                : "Confirm paid advance"
              : "Review advance"}
          </Button>
          <Button
            disabled={locked}
            onClick={() => (review ? setReview(false) : done())}
          >
            {review ? "Back" : "Cancel"}
          </Button>
        </>
      }
    >
      {review ? (
        <>
          <h2>
            {allocation
              ? "Apply advance to " + job?.reference
              : "Record advance paid to " + name}
          </h2>
          <p>
            {money(Number(value))} ·{" "}
            {allocation
              ? source?.method + " · " + source?.date
              : method + " · " + date}
          </p>
          {allocation ? (
            <p>
              Advance remaining after allocation{" "}
              {money((source?.remaining ?? 0) - Number(value))}
            </p>
          ) : (
            reference && <p>{reference}</p>
          )}
        </>
      ) : (
        <>
          <h2>
            {allocation ? "Apply available advance" : "Record a paid advance"}
          </h2>
          {source && (
            <Button disabled={locked} onClick={changeMode}>
              {allocation
                ? "Record another paid advance"
                : "Apply available advance"}
            </Button>
          )}
          {allocation && source ? (
            <>
              <p>
                Earliest open advance · {source.date} · {source.method}
                {source.reference && " · " + shortRefs(source.reference)}
              </p>
              <p>
                {money(source.remaining)} available of {money(source.amount)}
              </p>
              <label className="tf-editable-field">
                <span>Approved job</span>
                <select
                  value={selected}
                  disabled={locked}
                  onChange={(e) => setSelected(e.target.value)}
                >
                  <option value="">Choose a job</option>
                  {jobs.map((j) => (
                    <option key={j.id} value={j.id}>
                      {shortRefs(j.reference)} · {money(payable(j) ?? 0)} due
                    </option>
                  ))}
                </select>
              </label>
              {hasMore && (
                <Button disabled={loading || locked} onClick={loadMore}>
                  Load more jobs
                </Button>
              )}
              {job && <p>Available to apply {money(limit)}</p>}
            </>
          ) : (
            <p>
              Record money already sent to this worker. It will be available to
              apply to approved work in this branch.
            </p>
          )}
          <label className="tf-editable-field">
            <span>{allocation ? "Amount to apply" : "Advance paid"}</span>
            <input
              inputMode="decimal"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              disabled={locked}
            />
          </label>
          {!allocation && (
            <>
              <label className="tf-editable-field">
                <span>Payment method</span>
                <select
                  value={method}
                  onChange={(e) => setMethod(e.target.value)}
                  disabled={locked}
                >
                  {["Cash", "UPI", "Bank transfer", "Cheque"].map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </label>
              <label className="tf-editable-field">
                <span>Payment date</span>
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  disabled={locked}
                />
              </label>
              <label className="tf-editable-field">
                <span>Reference</span>
                <input
                  value={reference}
                  maxLength={160}
                  onChange={(e) => setReference(e.target.value)}
                  disabled={locked}
                />
              </label>
            </>
          )}
        </>
      )}
      {api.error && <p role="alert">{api.error}</p>}
      {api.uncertain &&
        (ownPending ? (
          <>
            <Button
              disabled={api.busy}
              onClick={async () => {
                if ((await api.check())?.status === "committed") done();
              }}
            >
              Check original advance
            </Button>
            <Button
              disabled={api.busy}
              onClick={async () => {
                if (await api.retry()) done();
              }}
            >
              Retry original advance
            </Button>
          </>
        ) : (
          <a href={`/production?entity=${encodeURIComponent(entity)}`}>
            Check the pending Production operation
          </a>
        ))}
    </MoreSurface>
  );
}
