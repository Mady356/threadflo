"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight, BookOpenText, ListChecks, Monitor, Printer, RefreshCw } from "lucide-react";
import type { BridgeContext, OverviewView, PrinterView } from "@/lib/bridge/types";
import { PrintRequestCard, ProblemCard } from "../jobs";
import { AutoRefresh, Dot, Empty, Modal, OptionCard, PageHeader, Section, TimeAgo, useAction } from "../ui";

function Stat({ href, icon, label, value, meta, tone }: { href: string; icon: React.ReactNode; label: string; value: number; meta: string; tone?: "healthy" | "urgent" | "neutral" }) {
  return (
    <Link href={href} className="br-card br-stat">
      <span className="br-stat-icon">{icon}</span>
      <span>
        <span className="br-stat-label">{label}</span>
        <span className="br-stat-value" style={{ display: "block" }}>{value}</span>
        <span className="br-stat-meta">{tone ? <Dot tone={tone} /> : null}{meta}</span>
      </span>
    </Link>
  );
}

export function TestPrintButton({ printers, primary = true }: { printers: PrinterView[]; primary?: boolean }) {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<string | null>(printers.find((p) => p.online)?.id ?? printers[0]?.id ?? null);
  const { run, pending } = useAction();
  const send = async (id: string) => {
    const ok = await run(`/api/bridge/printers/${id}`, { action: "test" }, { success: "Test print sent" });
    if (ok) setOpen(false);
  };
  return (
    <>
      <button type="button" className={`br-btn ${primary ? "primary" : ""}`} disabled={!printers.length || !!pending} onClick={() => (printers.length === 1 ? send(printers[0].id) : setOpen(true))}>
        <Printer />Test print
      </button>
      {open ? (
        <Modal title="Test print" subtitle="Send a short test label or page." onClose={() => setOpen(false)} footer={<>
          <button type="button" className="br-btn" onClick={() => setOpen(false)}>Cancel</button>
          <button type="button" className="br-btn primary" disabled={!choice || !!pending} onClick={() => choice && send(choice)}>Print test</button>
        </>}>
          <div className="br-options">
            {printers.map((p) => (
              <OptionCard key={p.id} selected={choice === p.id} onSelect={() => setChoice(p.id)} icon={<Printer />} title={p.name} description={`${p.purposeLabel}${p.locationName ? ` · ${p.locationName}` : ""} · ${p.statusLabel}`} />
            ))}
          </div>
        </Modal>
      ) : null}
    </>
  );
}

export function HomeView({ ctx, overview, printers, appOrigin }: { ctx: BridgeContext; overview: OverviewView; printers: PrinterView[]; appOrigin: string }) {
  const { run, pending } = useAction();
  const o = overview;
  return (
    <>
      <AutoRefresh />
      <PageHeader
        title="Bridge"
        subtitle={o.headline}
        status={
          <span className="br-pill">
            {o.bridgeOnline ? <Dot tone="healthy" /> : <Dot hollow />}
            {o.bridgeOnline ? "Bridge online" : o.devices.total ? "Bridge offline" : "No computer paired"}
          </span>
        }
      />

      {o.incoming.map((r) => <PrintRequestCard key={r.id} request={r} canOperate={ctx.canOperate} />)}

      {o.failures.length ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {o.failures.map((j) => <ProblemCard key={`${j.source}-${j.id}`} job={j} />)}
        </div>
      ) : null}

      {o.devices.total === 0 ? (
        <div className="br-card">
          <Empty icon={<Monitor />} title="Connect your first computer" action={<Link className="br-btn primary" href="/devices?pair=1">Pair a computer</Link>}>
            Install Threadflo Bridge on the computer your printers and accounting software are connected to, then pair it with a code.
          </Empty>
        </div>
      ) : null}

      <div className="br-stats">
        <Stat href="/printers" icon={<Printer />} label="Printers" value={o.printers.total} meta={o.printers.total ? `${o.printers.online} online` : "None yet"} tone={o.printers.total ? (o.printers.online === o.printers.total ? "healthy" : "neutral") : undefined} />
        <Stat href="/erp" icon={<BookOpenText />} label="ERP connections" value={o.erp.total} meta={o.erp.summary} tone={o.erp.total ? (o.erp.connected === o.erp.total ? "healthy" : "urgent") : undefined} />
        <Stat href="/activity" icon={<ListChecks />} label="Pending jobs" value={o.jobs.pending} meta={o.jobs.running ? `${o.jobs.running} currently running` : "Nothing running"} />
        <Stat href="/devices" icon={<Monitor />} label="Devices" value={o.devices.total} meta={`${o.devices.online} online`} tone={o.devices.total ? (o.devices.online ? "healthy" : "neutral") : undefined} />
      </div>

      <div className="br-actions">
        <TestPrintButton printers={printers} />
        <button type="button" className="br-btn" disabled={!!pending || !o.erp.total} onClick={() => run("/api/bridge/sync", {}, { success: "Sync started" })}><RefreshCw />Sync now</button>
        <a className="br-btn" href={appOrigin} target="_blank" rel="noreferrer"><ArrowUpRight />Open Threadflo</a>
      </div>

      <Section title="Recent activity" action={<Link className="br-link" href="/activity">View all</Link>}>
        <div className="br-card br-list br-activity">
          {o.activity.length ? o.activity.map((a) => (
            <div className="br-row" key={a.id}>
              <Dot tone={a.tone === "neutral" ? "neutral" : a.tone} />
              <span className="br-row-main">{a.title}</span>
              <span className="br-row-end"><TimeAgo iso={a.at} /></span>
            </div>
          )) : <Empty title="Nothing yet">Printing and sync activity will show up here.</Empty>}
        </div>
      </Section>
    </>
  );
}
