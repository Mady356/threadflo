import { useEffect, useRef, useState } from "react";
import type { PrinterView } from "@/lib/bridge/types";
import type {
  DesktopAdapter,
  NativeStatus,
  PrintJob,
  PrintPage,
  PrintResolution,
  Workspace,
} from "./adapter";
import { ReprintLabels } from "./ReprintLabels";
import { BridgeAction, BridgeNotice, BridgeRow, ScreenTitle } from "./Chrome";

const purposeLabel = {
  labels: "Barcode labels",
  documents: "Invoices / documents",
};
function configuredPurpose(printer: PrinterView) {
  return printer.purpose === "labels" ? purposeLabel.labels : printer.purposeLabel;
}

type View =
  | { kind: "home" | "discover" | "history" }
  | { kind: "purpose"; name: string }
  | {
      kind: "detail" | "test" | "remove" | "editName" | "editPurpose";
      printer: PrinterView;
    }
  | { kind: "review" | "reprint"; job: PrintJob; from: "history" | "home" }
  | { kind: "result"; id: string; printer: PrinterView };
const home = { kind: "home" } as const;

function jobStatus(job: PrintJob) {
  if (job.operatorOutcome === "printed") return "Printed · confirmed";
  if (job.operatorOutcome === "missing") return "Output not found";
  if (job.operatorOutcome === "closed") return "Closed after review";
  if (job.rawStatus === "completed") return "Sent to printer";
  if (job.rawStatus === "failed") return "Needs attention";
  if (job.printerArchived && ["queued", "held"].includes(job.rawStatus))
    return "Waiting for printer";
  return job.status;
}

function jobDetail(job: PrintJob) {
  return [
    new Date(job.requestedAt || job.startedAt).toLocaleString(),
    job.printerName,
    job.remaining !== null && !job.operatorOutcome
      ? "Check that it printed"
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

function mergeJobs(original: PrintJob[], extra: PrintJob[]) {
  return [
    ...new Map([...original, ...extra].map((job) => [job.id, job])).values(),
  ];
}

export function PrintersWorkspace({
  adapter,
  data,
  status,
  offline = false,
  refresh,
}: {
  adapter: DesktopAdapter;
  data: Workspace;
  status: NativeStatus;
  /** Printer states are old while Bridge is offline, so say nothing about them. */
  offline?: boolean;
  refresh: () => Promise<void>;
}) {
  const [view, setView] = useState<View>(home);
  const [history, setHistory] = useState<PrintPage | null>(null);
  const [pending, setPending] = useState<PrintPage | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [test, setTest] = useState<PrintJob | null>(null);
  const [retry, setRetry] = useState<"retryAll" | "retryRemaining">("retryAll");
  const [batchOptions,setBatchOptions] = useState(false);
  const running = useRef(false);

  const run = async (work: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Printer operation unavailable.",
      );
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  const open = (next: View) => {
    setError("");
    setView(next);
  };
  const goHome = () => open(home);
  const discover = () =>
    void run(async () => {
      await adapter.discover();
      await refresh();
    });
  const reloadHistory = () =>
    run(async () => {
      setHistory(
        adapter.printQueue
          ? await adapter.printQueue("history", "first")
          : {
              jobs: data.jobs.filter((job) =>
                ["completed", "cancelled"].includes(job.rawStatus),
              ),
              nextCursor: null,
            },
      );
    });
  const showHistory = () => {
    setHistory(null);
    open({ kind: "history" });
    void reloadHistory();
  };
  const loadMore = (which: "history" | "pending", page: PrintPage) =>
    void run(async () => {
      if (!page.nextCursor || !adapter.printQueue) return;
      const next = await adapter.printQueue(which, page.nextCursor);
      (which === "history" ? setHistory : setPending)({
        jobs: mergeJobs(page.jobs, next.jobs),
        nextCursor: next.nextCursor,
      });
    });

  const testId = view.kind === "result" ? view.id : "";
  useEffect(() => {
    if (!testId || !adapter.printQueue) return;
    let active = true;
    let fetching = false;
    const read = async () => {
      if (fetching) return;
      fetching = true;
      try {
        const page = await adapter.printQueue!("test", testId);
        if (active) setTest(page.jobs[0] ?? null);
      } catch (e) {
        if (active)
          setError(e instanceof Error ? e.message : "Test result unavailable.");
      } finally {
        fetching = false;
      }
    };
    void read();
    const timer = window.setInterval(() => void read(), 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [adapter, testId]);

  const resolve = (job: PrintJob, operation: PrintResolution, next: View) =>
    void run(async () => {
      if (!adapter.printReview || !job.reviewToken) return;
      await adapter.printReview(job.id, job.reviewToken, operation);
      setPending(null);
      open(next);
      await refresh();
      if (next.kind === "history" && adapter.printQueue)
        setHistory(await adapter.printQueue("history", "first"));
    });

  const current =
    "printer" in view
      ? (data.printers.find((p) => p.id === view.printer.id) ?? view.printer)
      : null;
  const pendingPage = pending
    ? {
        ...pending,
        jobs: mergeJobs(
          data.jobs,
          pending.jobs.filter(
            (j) => !data.jobs.some((currentJob) => currentJob.id === j.id),
          ),
        ),
      }
    : {
        jobs: data.jobs.filter(
          (j) =>
            !j.operatorOutcome &&
            !["completed", "cancelled"].includes(j.rawStatus),
        ),
        nextCursor: data.nextCursor ?? null,
      };
  const reviewRow = (job: PrintJob, from: "history" | "home") => (
    <BridgeRow
      key={job.id}
      title={job.title}
      detail={jobDetail(job)}
      status={jobStatus(job)}
      onClick={() => open({ kind: "review", job, from })}
    />
  );

  let screen;
  switch (view.kind) {
    case "home":
      screen = (
        <>
          <ScreenTitle
            title="Printers & Queue"
            action={
              <BridgeAction
                role="primary"
                className="bd-wide"
                disabled={adapter.preview}
                onClick={() => {
                  setNotice("");
                  open({ kind: "discover" });
                  discover();
                }}
              >
                + Add printer
              </BridgeAction>
            }
          />
          {!offline && data.printers.filter((printer) => !printer.online).map((printer) => (
            <BridgeNotice key={printer.id} title={`${printer.name} is not ready`}>
              {printer.statusDetail ? `${printer.statusDetail.replace(/\.$/, "")}. ` : ""}Check that it is switched on, has labels or paper, and its cable is plugged in.
            </BridgeNotice>
          ))}
          <section aria-label="Printers">
            <h2>Printers</h2>
            {data.printers.length ? (
              data.printers.map((printer) => (
                <BridgeRow
                  key={printer.id}
                  title={printer.name}
                  detail={printer.purposeLabel}
                  status={offline ? "Not known" : printer.online ? "Connected" : printer.statusLabel}
                  onClick={() => open({ kind: "detail", printer })}
                />
              ))
            ) : (
              <p className="bd-muted">No printer connected</p>
            )}
          </section>
          <section aria-label="Pending print jobs">
            <div className="bd-section-head">
              <h2>Pending print jobs</h2>
              <BridgeAction
                role="contextual"
                className="bd-history-action"
                onClick={showHistory}
              >
                History
              </BridgeAction>
            </div>
            {pendingPage.jobs.length ? (
              pendingPage.jobs.map((job) => reviewRow(job, "home"))
            ) : (
              <div className="bd-empty">
                <strong>No pending print jobs</strong>
                <p>New print jobs will appear here.</p>
              </div>
            )}
            {pendingPage.nextCursor && (
              <BridgeAction
                onClick={() => loadMore("pending", pendingPage)}
                disabled={busy}
              >
                More pending jobs
              </BridgeAction>
            )}
          </section>
        </>
      );
      break;
    case "history":
      screen = (
        <>
          <ScreenTitle
            title="Print history"
            action={
              <BridgeAction role="contextual" onClick={goHome}>
                Back to queue
              </BridgeAction>
            }
          />
          {history ? (
            history.jobs.length ? (
              history.jobs.map((job) => reviewRow(job, "history"))
            ) : (
              <p>No print history yet.</p>
            )
          ) : error ? (
            <BridgeAction onClick={() => void reloadHistory()}>
              Retry
            </BridgeAction>
          ) : (
            <p role="status">Loading history…</p>
          )}
          {history?.nextCursor && (
            <BridgeAction
              disabled={busy}
              onClick={() => loadMore("history", history)}
            >
              Load older jobs
            </BridgeAction>
          )}
          <p className="bd-muted">
            “Sent to printer” does not prove a label came out. Check the printer.
          </p>
        </>
      );
      break;
    case "discover": {
      const available = status.printers;
      screen = (
        <>
          <ScreenTitle title="Add printer" back={goHome} />
          {notice && <p role="status">{notice}</p>}
          <h2>
            {available.length
              ? "Available printers"
              : busy
                ? "Finding Windows printers…"
                : "No available printers"}
          </h2>
          {available.map((printer) => {
            const added = data.printers.find(p => p.systemName === printer.systemName);
            return (
              <BridgeRow
                key={printer.systemName}
                title={printer.systemName}
                detail={added ? configuredPurpose(added) : printer.driver}
                status={added ? "Added" : "Connect"}
                disabled={busy}
                onClick={
                  added
                    ? undefined
                    : () => open({ kind: "purpose", name: printer.systemName })
                }
              />
            );
          })}
          {!available.length && !busy && (
            <p className="bd-muted">
              Add a printer in Windows, then refresh this list.
            </p>
          )}
          <div className="bd-actions">
            <BridgeAction role={available.length ? "contextual" : "secondary"} className={available.length ? "bd-refresh-action" : "bd-wide"} disabled={busy} onClick={discover}>
              {available.length ? "Refresh" : "Refresh printers"}
            </BridgeAction>
          </div>
          {available.length > 0 && (
            <p className="bd-muted">
              Not listed? Add the printer in Windows, then refresh.
            </p>
          )}
        </>
      );
      break;
    }
    case "purpose":
      screen = (
        <>
          <ScreenTitle
            title={view.name}
            back={() => open({ kind: "discover" })}
          />
          <h2>What will you use this printer for?</h2>
          {(["labels", "documents"] as const).map((purpose) => (
            <BridgeRow
              key={purpose}
              title={purposeLabel[purpose]}
              detail={
                purpose === "labels"
                  ? "Print Threadflo barcode labels"
                  : "Invoices and job slips"
              }
              status="Add"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await adapter.addPrinter(view.name, purpose);
                  setNotice(`${view.name} added.`);
                  await refresh();
                  open({ kind: "discover" });
                })
              }
            />
          ))}
        </>
      );
      break;
    case "detail":
      screen = current && (
        <>
          <ScreenTitle
            title={
              current.purpose === "labels"
                ? "Barcode printer"
                : "Printer details"
            }
            back={goHome}
          />
          <BridgeRow
            title="Printer"
            detail={current.systemName}
            status={current.online ? "Connected" : current.statusLabel}
          />
          <BridgeRow
            title="Print type"
            detail={configuredPurpose(current)}
            status={
              adapter.printerEdit && !adapter.preview ? "Change" : undefined
            }
            onClick={
              adapter.printerEdit && !adapter.preview
                ? () => open({ kind: "editPurpose", printer: current })
                : undefined
            }
          />
          <BridgeRow
            title="Printer name"
            detail={current.name}
            status={
              adapter.printerEdit && !adapter.preview ? "Edit" : undefined
            }
            onClick={
              adapter.printerEdit && !adapter.preview
                ? () => {
                    setName(current.name);
                    open({ kind: "editName", printer: current });
                  }
                : undefined
            }
          />
          <div className="bd-actions bd-printer-actions">
            <BridgeAction
              role="primary"
              disabled={adapter.preview || !current.online}
              onClick={() => open({ kind: "test", printer: current })}
            >
              Test print
            </BridgeAction>
            <BridgeAction
              role="contextual"
              className="bd-wide"
              disabled={adapter.preview}
              onClick={() => open({ kind: "remove", printer: current })}
            >
              Remove printer
            </BridgeAction>
          </div>
        </>
      );
      break;
    case "editName":
    case "editPurpose":
      screen = current && (
        <>
          <ScreenTitle
            title={view.kind === "editName" ? "Printer name" : "Print type"}
            back={() => open({ kind: "detail", printer: current })}
          />
          {view.kind === "editName" ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  await adapter.printerEdit?.(current.id, "name", name.trim());
                  await refresh();
                  open({ kind: "detail", printer: current });
                });
              }}
            >
              <label className="bd-field">
                Printer name
                <input
                  value={name}
                  maxLength={60}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </label>
              <BridgeAction
                role="primary"
                type="submit"
                disabled={busy || !name.trim()}
              >
                Save name
              </BridgeAction>
            </form>
          ) : (
            (["labels", "documents"] as const).map((value) => (
              <BridgeRow
                key={value}
                title={purposeLabel[value]}
                status={current.purpose === value ? "Selected" : "Choose"}
                disabled={busy}
                onClick={
                  current.purpose === value
                    ? undefined
                    : () =>
                        void run(async () => {
                          await adapter.printerEdit?.(
                            current.id,
                            "purpose",
                            value,
                          );
                          await refresh();
                          open({ kind: "detail", printer: current });
                        })
                }
              />
            ))
          )}
        </>
      );
      break;
    case "remove":
      screen = current && (
        <>
          <ScreenTitle
            title="Remove printer"
            back={() => open({ kind: "detail", printer: current })}
          />
          <h2>Remove {current.name}?</h2>
          <p>
            Unresolved jobs remain available for review. Waiting jobs cannot
            print on a removed printer.
          </p>
          <div className="bd-actions">
            <BridgeAction
              role="destructive"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await adapter.printerAction(current.id, "remove");
                  await refresh();
                  goHome();
                })
              }
            >
              Remove printer
            </BridgeAction>
            <BridgeAction
              onClick={() => open({ kind: "detail", printer: current })}
            >
              Cancel
            </BridgeAction>
          </div>
        </>
      );
      break;
    case "test":
      screen = current && (
        <>
          <ScreenTitle
            title="Test print"
            back={() => open({ kind: "detail", printer: current })}
          />
          <h2>
            {current.purpose === "labels"
              ? "Barcode printer"
              : "Document printer"}
          </h2>
          <p className="bd-muted">
            A sample {current.purpose === "labels" ? "label" : "page"} will be
            sent to {current.systemName || current.name}.
          </p>
          <div className="bd-actions bd-printer-actions">
            <BridgeAction
              role="primary"
              disabled={busy || !current.online}
              onClick={() =>
                void run(async () => {
                  const response = (await adapter.printerAction(
                    current.id,
                    "test",
                  )) as { jobId?: string } | undefined;
                  if (!response?.jobId)
                    throw Error(
                      "Test submission was not confirmed. Check the queue before sending another test.",
                    );
                  setTest(null);
                  open({
                    kind: "result",
                    id: response.jobId,
                    printer: current,
                  });
                  await refresh();
                })
              }
            >
              {current.purpose === "labels"
                ? "Print test label"
                : "Print test page"}
            </BridgeAction>
            <BridgeAction
              role="contextual"
              className="bd-cancel-printer-test"
              onClick={() => open({ kind: "detail", printer: current })}
            >
              Cancel
            </BridgeAction>
          </div>
          <p className="bd-muted">
            The sample does not create inventory or sellable barcodes.
          </p>
        </>
      );
      break;
    case "result":
      screen = (
        <>
          <ScreenTitle
            title="Test print"
            back={() => open({ kind: "detail", printer: view.printer })}
          />
          <h2>
            {test?.rawStatus === "completed"
              ? "Sent to printer"
              : test?.rawStatus === "failed"
                ? "Check print outcome"
                : "Waiting for test print"}
          </h2>
          <p>Check that the sample printed correctly.</p>
          <BridgeRow
            title="Windows print queue"
            detail={view.printer.name}
            status={test ? jobStatus(test) : "Waiting"}
          />
          {test?.rawStatus === "completed" &&
            test.reviewToken &&
            adapter.printReview && (
              <div className="bd-actions">
                <BridgeAction
                  role="primary"
                  disabled={busy}
                  onClick={() =>
                    resolve(test, "printed", {
                      kind: "detail",
                      printer: view.printer,
                    })
                  }
                >
                  Printed correctly
                </BridgeAction>
                <BridgeAction
                  className="bd-wide"
                  disabled={busy}
                  onClick={() =>
                    resolve(test, "missing", {
                      kind: "detail",
                      printer: view.printer,
                    })
                  }
                >
                  Did not print
                </BridgeAction>
              </div>
            )}
          {test?.rawStatus === "failed" && (
            <BridgeAction
              onClick={() => open({ kind: "review", job: test, from: "home" })}
            >
              Review print job
            </BridgeAction>
          )}
        </>
      );
      break;
    case "review":
    case "reprint": {
      const job = view.job;
      const canReview =
        Boolean(job.reviewToken && adapter.printReview) && !job.operatorOutcome;
      const canSelect = Boolean(adapter.reprintLabels && adapter.printLabelPage && job.reviewToken && job.printKind === "labels" && !job.printerArchived && (job.rawStatus==="completed" || (job.rawStatus==="failed" && !job.operatorOutcome)));
      const canRepeat =
        canReview && job.rawStatus === "failed" && !job.printerArchived;
      const from =
        view.from === "history" ? { kind: "history" as const } : home;
      const partial =
        !!job.progress &&
        job.progress.done > 0 &&
        job.progress.done < job.progress.total;
      const labels = job.printKind === "labels";
      const selectedCount = job.progress &&
        (retry === "retryRemaining" ? job.progress.total - job.progress.done : job.progress.total);
      const countLabel = (count: number) => `${count} ${count === 1 ? "label" : "labels"}`;
      screen =
        view.kind === "review" ? (
          <>
            <ScreenTitle title="Review print job" back={() => open(from)} />
            <h2>
              {job.subtitle && job.subtitle !== job.printerName
                ? job.subtitle
                : job.title}
            </h2>
            <BridgeRow
              title="Printer"
              detail={job.printerArchived ? job.printerName : job.printKind === "labels" ? "Barcode printer" : undefined}
              status={job.printerArchived ? "Removed" : job.printerName}
            />
            <BridgeRow
              title="Requested"
              detail={new Date(job.requestedAt || job.startedAt).toLocaleString(undefined, {day: "numeric", month: "short", hour: "numeric", minute: "2-digit"})}
              status={job.progress ? `${job.progress.total} ${job.printKind === "labels" ? "labels" : "requested"}` : undefined}
            />
            {canReview && ["queued", "held", "failed"].includes(job.rawStatus) ? (
              <details className="bd-job-outcome">
                <summary className="bd-row" aria-label="Status and print job actions">
                  <span className="bd-row-copy">
                    <strong>Status</strong>
                    <small>{job.error?.title || "Check that it printed"}</small>
                  </span>
                  <span className="bd-row-status">{jobStatus(job)}</span>
                </summary>
                <BridgeAction role="contextual" disabled={busy} onClick={() => {
                  if (window.confirm("Close this job without sending another print?")) resolve(job, "closed", from);
                }}>Close without reprinting</BridgeAction>
                {canRepeat && canSelect && <BridgeAction role="contextual" disabled={busy} onClick={()=>{
                  setBatchOptions(true);setRetry("retryAll");open({kind:"reprint",job,from:view.from});
                }}>Review whole batch or remainder</BridgeAction>}
              </details>
            ) : <BridgeRow title="Status" detail={job.error?.title} status={jobStatus(job)} />}
            {job.rawStatus === "failed" && !job.operatorOutcome && (
              <p className="bd-warning">
                {job.printKind === "labels" ? "Check the printer and existing labels before reprinting." : "Check the printer and the Windows print queue before reprinting."}
              </p>
            )}
            <div className="bd-actions">
              {canReview &&
                (job.rawStatus === "failed" ||
                  (job.printKind === "test" &&
                    job.rawStatus === "completed")) && (
                  <BridgeAction
                    role="primary"
                    disabled={busy}
                    onClick={() => resolve(job, "printed", from)}
                  >
                    Confirm printed
                  </BridgeAction>
                )}
              {(canRepeat || canSelect) && (
                <BridgeAction
                  className="bd-wide"
                  disabled={busy}
                  onClick={() => {
                    setBatchOptions(false);
                    setRetry("retryAll");
                    open({ kind: "reprint", job, from: view.from });
                  }}
                >
                  Review reprint
                </BridgeAction>
              )}
            </div>
          </>
        ) : canSelect && !batchOptions ? <ReprintLabels key={job.id+job.reviewToken} adapter={adapter} job={job} busy={busy}
          back={()=>open({kind:"review",job,from:view.from})}
          submit={selection=>void run(async()=>{
            await adapter.reprintLabels!(job.id,job.reviewToken!,selection);
            setPending(null);open(from);await refresh();
            if(from.kind==="history" && adapter.printQueue) setHistory(await adapter.printQueue("history","first"));
          })}/> : (
          <>
            <ScreenTitle
              title={
                job.printKind === "labels" ? "Reprint labels" : "Reprint job"
              }
              back={() => open({ kind: "review", job, from: view.from })}
            />
            <h2>{job.subtitle || job.title}{labels && job.progress ? ` · ${countLabel(job.progress.total)}` : ""}</h2>
            <p>{labels ? "Only reprint labels that are missing or damaged. Check the physical output first." :
              "Check the printer first. Some of it may already have printed."}</p>
            <BridgeRow
              title="The whole job"
              detail={labels && job.progress ? countLabel(job.progress.total) : undefined}
              status={retry === "retryAll" ? "Selected" : "Select"}
              onClick={() => setRetry("retryAll")}
            />
            {partial && (
              <BridgeRow
                title="Only what may not have printed"
                detail={labels && job.progress ? countLabel(job.progress.total - job.progress.done) : undefined}
                status={retry === "retryRemaining" ? "Selected" : "Select"}
                onClick={() => setRetry("retryRemaining")}
              />
            )}
            {labels && <p className="bd-warning">Reprinted labels retain their original barcodes.</p>}
            <div className="bd-actions">
              <BridgeAction
                role="primary"
                disabled={!canRepeat || busy}
                onClick={() => resolve(job, retry, from)}
              >
                {labels && selectedCount ? `Reprint ${countLabel(selectedCount)}` : "Print again"}
              </BridgeAction>
              <BridgeAction
                onClick={() => open({ kind: "review", job, from: view.from })}
              >
                Cancel
              </BridgeAction>
            </div>
          </>
        );
      break;
    }
  }

  return (
    <div className="bd-screen">
      {error && (
        <p className="bd-error-text" role="alert">
          {error}
        </p>
      )}
      {screen}
    </div>
  );
}
