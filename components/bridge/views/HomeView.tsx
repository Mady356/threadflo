"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight, BookOpenText, Monitor, Printer } from "lucide-react";
import type { BridgeContext, OverviewView, PrinterView } from "@/lib/bridge/types";
import { ProblemCard } from "../jobs";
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

      {o.devices.total === 0 ? (
        <div className="br-card">
          <Empty icon={<Monitor />} title="Connect your first computer" action={<Link className="br-btn primary" href="/devices?pair=1">Pair a computer</Link>}>
            Install Threadflo Bridge on the computer your printers and accounting software are connected to, then pair it with a code.
          </Empty>
        </div>
      ) : null}

      <div className="br-entry-cards">
        <Stat href="/printers" icon={<Printer />} label="Printers & Queue" value={o.printers.total} meta={o.printers.total ? `${o.printers.online} online · pair once, print automatically` : "Pair a computer and choose its installed printer"} tone={o.printers.total ? (o.printers.online === o.printers.total ? "healthy" : "neutral") : undefined} />
        <Stat href="/erp" icon={<BookOpenText />} label="ERP & Accounting" value={o.erp.total} meta={o.erp.summary} tone={o.erp.total ? (o.erp.connected === o.erp.total ? "healthy" : "urgent") : undefined} />
      </div>
      {o.incoming.length ? <div className="br-callout watch"><Printer /><div>{o.incoming.length} requests are paused by an existing print policy. <Link className="br-link" href="/printers">Review queue</Link></div></div> : null}
      {o.failures.length ? <details className="br-card pad"><summary>{o.failures.length} jobs need attention</summary><div style={{ display: "grid", gap: 10, marginTop: 12 }}>{o.failures.map(j => <ProblemCard key={`${j.source}-${j.id}`} job={j} />)}</div></details> : null}
      <div className="br-callout"><Monitor /><div><strong>{o.jobs.pending} jobs waiting · {o.jobs.running} running</strong><p>Keep the paired helper running. Closing this browser does not stop its queue. <Link className="br-link" href="/devices">Manage computers</Link></p></div></div>

      <div className="br-actions">
        <TestPrintButton printers={printers} />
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
