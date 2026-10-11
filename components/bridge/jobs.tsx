"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, ChevronDown, Pause, Play, Printer, RotateCcw, X } from "lucide-react";
import type { JobView, PrintRequestView } from "@/lib/bridge/types";
import { LabelPreview } from "./LabelPreview";
import { Badge, Clock, DayTime, Drawer, StatusBadge, TimeAgo, useAction } from "./ui";

type Detail = {
  job: JobView;
  attempts: { no: number; status: string; startedAt: string; finishedAt: string | null; detail: string | null; device: string | null }[];
  result?: { summary?: string } | null;
};

function useJobActions() {
  const { run, pending } = useAction();
  const url = (job: JobView) => (job.source === "print" ? `/api/bridge/print-jobs/${job.id}` : `/api/bridge/sync-jobs/${job.id}`);
  return {
    pending,
    retry: (job: JobView, mode?: "remaining" | "all") => run(url(job), { action: "retry", mode }, { success: mode === "remaining" ? "Printing the remaining labels" : "Trying again", key: `retry-${job.id}` }),
    pause: (job: JobView) => run(url(job), { action: job.source === "print" ? "hold" : "pause" }, { success: "Paused", key: `pause-${job.id}` }),
    resume: (job: JobView) => run(url(job), { action: job.source === "print" ? "release" : "resume" }, { success: "Resumed", key: `resume-${job.id}` }),
    cancel: (job: JobView) => run(url(job), { action: "cancel" }, { success: "Cancelled", key: `cancel-${job.id}` }),
  };
}

/** Primary recovery buttons for a job. For half-printed jobs the person chooses. */
export function JobActions({ job, onViewError, compact = false }: { job: JobView; onViewError?: () => void; compact?: boolean }) {
  const a = useJobActions();
  const sm = compact ? "sm" : "";
  return (
    <div className="br-actions">
      {job.canRetry && job.remaining != null && job.remaining > 0 ? (
        <>
          <button type="button" className={`br-btn primary ${sm}`} onClick={() => a.retry(job, "remaining")} disabled={!!a.pending}><Printer />Print remaining {job.remaining}</button>
          <button type="button" className={`br-btn ${sm}`} onClick={() => a.retry(job, "all")} disabled={!!a.pending}>Reprint all {job.progress?.total}</button>
        </>
      ) : job.canRetry ? (
        <button type="button" className={`br-btn ${compact ? "" : "primary"} ${sm}`} onClick={() => a.retry(job)} disabled={!!a.pending}><RotateCcw />Retry</button>
      ) : null}
      {job.canResume ? <button type="button" className={`br-btn ${sm}`} onClick={() => a.resume(job)} disabled={!!a.pending}><Play />{job.source === "print" ? "Print now" : "Resume"}</button> : null}
      {job.canPause && !compact ? <button type="button" className={`br-btn ${sm}`} onClick={() => a.pause(job)} disabled={!!a.pending}><Pause />Pause</button> : null}
      {onViewError && job.status === "Failed" ? <button type="button" className={`br-btn ${sm}`} onClick={onViewError}>View error</button> : null}
    </div>
  );
}

export function JobDrawer({ job, onClose }: { job: JobView; onClose: () => void }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const a = useJobActions();
  useEffect(() => {
    let live = true;
    fetch(`/api/bridge/jobs/${job.source}/${job.id}`, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (live) setDetail(d); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [job.id, job.source, job.rawStatus]);
  const j = detail?.job ?? job;
  return (
    <Drawer title={j.title} onClose={onClose}>
      <div className="br-title-row" style={{ gap: 10 }}>
        <StatusBadge status={j.status} />
        <span className="br-subtle">{j.typeLabel} · started <DayTime iso={j.startedAt} /></span>
      </div>
      {j.subtitle ? <p className="br-muted">{j.subtitle}</p> : null}

      {j.error ? (
        <div className="br-callout urgent" role="alert">
          <AlertTriangle />
          <div><strong>{j.error.title}</strong>{j.error.body}</div>
        </div>
      ) : null}

      {j.progress ? (
        <p className="br-muted">{j.progress.done.toLocaleString("en-IN")} of {j.progress.total.toLocaleString("en-IN")} labels acknowledged by the OS queue. Physical printing is unverified.</p>
      ) : null}
      {detail?.result?.summary ? <p className="br-muted">{detail.result.summary}</p> : null}

      <dl className="br-kv">
        {j.printerName ? <><dt>Printer</dt><dd>{j.printerName}</dd></> : null}
        {j.connectionName ? <><dt>System</dt><dd>{j.connectionName}</dd></> : null}
        {j.deviceName ? <><dt>Computer</dt><dd>{j.deviceName}</dd></> : null}
        {j.completedAt ? <><dt>Finished</dt><dd><DayTime iso={j.completedAt} /></dd></> : null}
      </dl>

      <JobActions job={j} />
      {j.canCancel ? <div><button type="button" className="br-btn ghost sm danger" onClick={async () => { await a.cancel(j); onClose(); }}><X />Cancel job</button></div> : null}

      <details className="br-card br-disclosure">
        <summary><span className="br-strong">View diagnostics</span><ChevronDown /></summary>
        <div className="br-disclosure-body">
          {j.technical ? <pre className="br-pre">{j.technical}</pre> : <p className="br-subtle">No technical details for this job.</p>}
          {detail?.attempts?.length ? (
            <div className="br-list">
              {detail.attempts.map((at) => (
                <div className="br-row" key={at.no} style={{ padding: "10px 0" }}>
                  <div className="br-row-main">
                    <div className="br-row-title">Attempt {at.no} · {at.status}</div>
                    <div className="br-row-meta">{at.device ?? "—"}{at.detail ? ` · ${at.detail}` : ""}</div>
                  </div>
                  <span className="br-row-end"><Clock iso={at.startedAt} /></span>
                </div>
              ))}
            </div>
          ) : null}
          <p className="br-subtle br-mono">{j.source}:{j.id}</p>
        </div>
      </details>
    </Drawer>
  );
}

/** A failed job, explained in plain words with the way out next to it. */
export function ProblemCard({ job }: { job: JobView }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="br-card br-problem">
      <span className="br-problem-icon"><AlertTriangle /></span>
      <div className="br-row-main" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div>
          <div className="br-row-title">{job.title}{job.subtitle ? <span className="br-subtle"> · {job.subtitle}</span> : null}</div>
          <div className="br-strong" style={{ marginTop: 6 }}>{job.error?.title}</div>
          <div className="br-muted">{job.error?.body}</div>
        </div>
        <JobActions job={job} onViewError={() => setOpen(true)} compact />
      </div>
      <span className="br-subtle" style={{ whiteSpace: "nowrap" }}><TimeAgo iso={job.startedAt} /></span>
      {open ? <JobDrawer job={job} onClose={() => setOpen(false)} /> : null}
    </div>
  );
}

export function PrintRequestCard({ request, canOperate }: { request: PrintRequestView; canOperate: boolean }) {
  const { run, pending } = useAction();
  const act = (action: string, success: string) => run(`/api/bridge/print-jobs/${request.id}`, { action }, { success, key: action });
  return (
    <div className="br-card br-request">
      <div style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
        <div>
          <div className="br-title-row" style={{ gap: 10 }}>
            <span className="br-eyebrow">Incoming print request</span>
            {request.rawStatus === "held" ? <Badge tone="watch">Waiting for you</Badge> : <StatusBadge status={request.status} />}
          </div>
          <h3 className="br-h2" style={{ marginTop: 6 }}>{request.title}</h3>
        </div>
        <dl className="br-kv">
          <dt>Quantity</dt><dd>{request.quantity.toLocaleString("en-IN")}</dd>
          <dt>Template</dt><dd>{request.templateLabel}</dd>
          <dt>Printer</dt><dd>{request.printerLabel}</dd>
          <dt>Requested by</dt><dd>{request.requestedBy}</dd>
          <dt>Requested from</dt><dd>{request.requestedFrom} · <TimeAgo iso={request.createdAt} /></dd>
        </dl>
        {canOperate ? (
          <div className="br-actions">
            {request.rawStatus === "held"
              ? <button type="button" className="br-btn primary" onClick={() => act("release", "Sent to the printer")} disabled={!!pending}><Printer />Print labels</button>
              : request.rawStatus === "queued"
                ? <button type="button" className="br-btn" onClick={() => act("hold", "Held")} disabled={!!pending}><Pause />Hold</button>
                : null}
            {request.rawStatus === "held" ? <button type="button" className="br-btn" onClick={() => act("cancel", "Request cancelled")} disabled={!!pending}>Cancel request</button> : null}
          </div>
        ) : null}
      </div>
      {request.preview?.template ? (
        <div className="br-request-preview">
          <LabelPreview widthMm={request.preview.template.widthMm} heightMm={request.preview.template.heightMm} elements={request.preview.template.elements} fields={request.preview.fields} maxWidth={220} maxHeight={160} />
          <span className="br-subtle">First label</span>
        </div>
      ) : null}
    </div>
  );
}
