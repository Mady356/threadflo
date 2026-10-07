"use client";

import Link from "next/link";
import { useState } from "react";
import { ListChecks } from "lucide-react";
import type { JobTab } from "@/lib/bridge/service";
import type { JobView } from "@/lib/bridge/types";
import { JobDrawer } from "../jobs";
import { AutoRefresh, Clock, Empty, PageHeader, StatusBadge, useAction } from "../ui";

const TABS: { id: JobTab; label: string }[] = [
  { id: "all", label: "All" },
  { id: "printing", label: "Printing" },
  { id: "erp", label: "ERP" },
  { id: "import", label: "Import" },
  { id: "export", label: "Export" },
];

function RowActions({ job, onOpen }: { job: JobView; onOpen: () => void }) {
  const { run, pending } = useAction();
  const url = job.source === "print" ? `/api/bridge/print-jobs/${job.id}` : `/api/bridge/sync-jobs/${job.id}`;
  const stop = (e: React.MouseEvent) => e.stopPropagation();
  if (job.status === "Failed") {
    return (
      <span className="br-actions" style={{ justifyContent: "flex-end", flexWrap: "nowrap" }} onClick={stop}>
        {job.remaining == null && job.canRetry ? <button type="button" className="br-btn sm" disabled={!!pending} onClick={() => run(url, { action: "retry" }, { success: "Trying again" })}>Retry</button> : null}
        <button type="button" className="br-btn sm" onClick={onOpen}>{job.remaining != null ? "Choose…" : "View error"}</button>
      </span>
    );
  }
  if (job.canPause) return <span onClick={stop}><button type="button" className="br-btn sm" disabled={!!pending} onClick={() => run(url, { action: job.source === "print" ? "hold" : "pause" }, { success: "Paused" })}>Pause</button></span>;
  if (job.canResume) return <span onClick={stop}><button type="button" className="br-btn sm" disabled={!!pending} onClick={() => run(url, { action: job.source === "print" ? "release" : "resume" }, { success: "Resumed" })}>{job.source === "print" ? "Print" : "Resume"}</button></span>;
  return <span className="br-subtle">—</span>;
}

export function ActivityView({ jobs, tab }: { jobs: JobView[]; tab: JobTab }) {
  const [open, setOpen] = useState<JobView | null>(null);
  const failed = jobs.filter((j) => j.status === "Failed").length;
  return (
    <>
      <AutoRefresh ms={8000} />
      <PageHeader title="Sync Activity" subtitle="Live view of printing, ERP sync and other jobs." />
      <div className="br-card" style={{ overflow: "hidden" }}>
        <nav className="br-tabs" style={{ padding: "0 12px" }} aria-label="Filter jobs">
          {TABS.map((t) => (
            <Link key={t.id} href={t.id === "all" ? "/activity" : `/activity?tab=${t.id}`} aria-selected={tab === t.id} scroll={false}>
              {t.label}{tab === t.id && failed > 0 ? <span className="br-tab-count">{failed} failed</span> : null}
            </Link>
          ))}
        </nav>
        {jobs.length ? (
          <div className="br-table-wrap">
            <table className="br-table stack jobs">
              <thead>
                <tr>
                  <th>Job</th>
                  <th className="hide-sm">Type</th>
                  <th>Status</th>
                  <th className="hide-sm">Started at</th>
                  <th style={{ textAlign: "right" }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={`${j.source}-${j.id}`} onClick={() => setOpen(j)} tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") setOpen(j); }}>
                    <td>
                      <div className="br-row-title">{j.title}</div>
                      <div className="br-row-meta">
                        {j.error ? j.error.title : j.subtitle ?? j.printerName ?? j.connectionName ?? ""}
                        <span className="br-mobile-only"> · <Clock iso={j.startedAt} /></span>
                      </div>
                    </td>
                    <td className="hide-sm br-muted">{j.typeLabel}</td>
                    <td><StatusBadge status={j.status} /></td>
                    <td className="hide-sm br-muted br-num"><Clock iso={j.startedAt} /></td>
                    <td className="end"><RowActions job={j} onOpen={() => setOpen(j)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty center icon={<ListChecks />} title="Nothing here yet">Jobs appear as soon as Threadflo sends something to print or sync.</Empty>
        )}
      </div>
      {open ? <JobDrawer job={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}
