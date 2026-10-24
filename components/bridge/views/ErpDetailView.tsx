"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { AlertTriangle, Building2, ChevronDown, Clock3, FileText, Link2, PlugZap, RefreshCw, ScrollText, Star, Unplug } from "lucide-react";
import { catalogEntry } from "@/lib/bridge/erp/catalog";
import type { BridgeContext, BridgeSettings, DeviceView, ErpConnectionView, ErpMappingKind, JobView, LocationRow } from "@/lib/bridge/types";
import { JobDrawer } from "../jobs";
import { AutoRefresh, Badge, Clock, Confirm, DayTime, Drawer, Dot, PageHeader, Section, StatusBadge, useAction } from "../ui";
import { ConnectionFields, type ErpFormState } from "./ErpAddView";

type Mapping = { kind: ErpMappingKind; localKey: string; remoteValue: string };
type Log = { id: string; level: string; message: string; event: string; at: string; detail: Record<string, unknown> | null };

const MAPPING_ROWS: { kind: ErpMappingKind; key: string; label: string; help: string; placeholder: string }[] = [
  { kind: "sales_ledger", key: "default", label: "Sales ledger", help: "Where sales are booked", placeholder: "Sales Accounts" },
  { kind: "purchase_ledger", key: "default", label: "Purchase ledger", help: "Where purchases are booked", placeholder: "Purchase Accounts" },
  { kind: "gst_ledger", key: "output_cgst", label: "Output CGST", help: "GST on sales", placeholder: "Output CGST" },
  { kind: "gst_ledger", key: "output_sgst", label: "Output SGST", help: "GST on sales", placeholder: "Output SGST" },
  { kind: "gst_ledger", key: "output_igst", label: "Output IGST", help: "GST on inter-state sales", placeholder: "Output IGST" },
  { kind: "gst_ledger", key: "input_cgst", label: "Input CGST", help: "GST on purchases", placeholder: "Input CGST" },
  { kind: "gst_ledger", key: "input_sgst", label: "Input SGST", help: "GST on purchases", placeholder: "Input SGST" },
  { kind: "gst_ledger", key: "input_igst", label: "Input IGST", help: "GST on inter-state purchases", placeholder: "Input IGST" },
  { kind: "customer_account", key: "default", label: "Customer account", help: "Used when a customer has no ledger of their own", placeholder: "Cash" },
  { kind: "supplier_account", key: "default", label: "Supplier account", help: "Used when a supplier has no ledger of their own", placeholder: "Sundry Creditors" },
  { kind: "inventory_location", key: "default", label: "Inventory location", help: "Godown stock is posted to", placeholder: "Main Location" },
];

function Tile({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    <div className="br-card br-tile">
      <span className="br-stat-icon">{icon}</span>
      <div><div className="br-stat-label">{label}</div><div className="br-strong" style={{ fontSize: 16 }}>{children}</div></div>
    </div>
  );
}

function Mappings({ connection, mappings, ledgers, canManage }: { connection: ErpConnectionView; mappings: Mapping[]; ledgers: { name: string; parent?: string }[]; canManage: boolean }) {
  const { run, pending } = useAction();
  const initial = useMemo(() => Object.fromEntries(MAPPING_ROWS.map((r) => [`${r.kind}:${r.key}`, mappings.find((m) => m.kind === r.kind && m.localKey === r.key)?.remoteValue ?? ""])), [mappings]);
  const [values, setValues] = useState<Record<string, string>>(initial);
  const listId = `ledgers-${connection.id}`;
  const save = () => run(`/api/bridge/erp/${connection.id}`, { action: "mappings", mappings: MAPPING_ROWS.map((r) => ({ kind: r.kind, localKey: r.key, remoteValue: values[`${r.kind}:${r.key}`] })) }, { success: "Mapping saved" });
  return (
    <div className="br-form">
      <div>
        <div className="br-strong">Ledger mapping</div>
        <p className="br-subtle">{ledgers.length ? `Suggestions come from the ${ledgers.length} ledgers read from ${connection.name}.` : `Leave blank to use ${connection.name}'s usual names. Press Sync now to load your ledgers as suggestions.`}</p>
      </div>
      <datalist id={listId}>{ledgers.map((l) => <option key={l.name} value={l.name} />)}</datalist>
      <div className="br-card" style={{ boxShadow: "none" }}>
        {MAPPING_ROWS.map((r) => (
          <div className="br-setting" key={`${r.kind}:${r.key}`}>
            <div className="br-setting-text"><strong>{r.label}</strong><span>{r.help}</span></div>
            <div className="br-setting-control">
              <input className="br-input sm" list={listId} disabled={!canManage} value={values[`${r.kind}:${r.key}`]} placeholder={r.placeholder} onChange={(e) => setValues({ ...values, [`${r.kind}:${r.key}`]: e.target.value })} aria-label={r.label} />
            </div>
          </div>
        ))}
      </div>
      {canManage ? <div><button type="button" className="br-btn" disabled={!!pending} onClick={save}>Save mapping</button></div> : null}
    </div>
  );
}

function Logs({ logs, onClose }: { logs: Log[]; onClose: () => void }) {
  return (
    <Drawer title="Connection log" onClose={onClose}>
      {logs.length ? (
        <div className="br-list">
          {logs.map((l) => (
            <details key={l.id} className="br-row" style={{ display: "block", padding: "10px 0" }}>
              <summary style={{ listStyle: "none", display: "flex", gap: 10, alignItems: "center", cursor: "pointer" }}>
                <Dot tone={l.level === "error" ? "urgent" : l.level === "warn" ? "watch" : "healthy"} />
                <span className="br-row-main">{l.message}</span>
                <span className="br-subtle"><Clock iso={l.at} /></span>
              </summary>
              <pre className="br-pre" style={{ marginTop: 8 }}>{JSON.stringify({ event: l.event, ...(l.detail ?? {}) }, null, 2)}</pre>
            </details>
          ))}
        </div>
      ) : <p className="br-muted">Nothing logged yet.</p>}
    </Drawer>
  );
}

export function ErpDetailView({ ctx, connection, mappings, jobs, logs, ledgers, companies, devices, folders }: {
  ctx: BridgeContext;
  connection: ErpConnectionView;
  mappings: Mapping[];
  jobs: JobView[];
  logs: Log[];
  ledgers: { name: string; parent?: string }[];
  companies: string[];
  devices: DeviceView[];
  locations: LocationRow[];
  folders: BridgeSettings["folders"];
}) {
  const router = useRouter();
  const { run, pending } = useAction();
  const c = connection;
  const entry = catalogEntry(c.provider);
  const [showLogs, setShowLogs] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [openJob, setOpenJob] = useState<JobView | null>(null);
  const [form, setForm] = useState<ErpFormState>({
    mode: c.mode,
    deviceId: c.deviceId ?? "",
    config: Object.fromEntries(Object.entries(c.config).filter(([k]) => k !== "lastVoucher" && k !== "host").map(([k, v]) => [k, v == null ? "" : String(v)])),
    secret: {},
  });
  const isBridge = c.mode !== "vendor_api";
  const isTally = c.provider === "tally";
  const company = typeof c.config.company === "string" ? c.config.company : null;
  const subtitle = c.status === "connected" ? `Your ${isTally ? "ERP" : "system"} is connected and ready.` : c.status === "needs_attention" ? "Bridge couldn't reach it last time." : c.status === "checking" ? "Checking the connection…" : c.deviceId ? "Waiting for the first check." : "Choose the computer it runs on to finish setup.";

  return (
    <>
      <AutoRefresh ms={c.status === "checking" ? 3000 : 12_000} />
      <PageHeader
        back={{ href: "/erp", label: "ERP" }}
        title={c.name}
        titleExtra={<>
          <Badge tone={c.tone}>{c.statusLabel}</Badge>
          {c.isPrimary ? <Badge tone="brand">Primary</Badge> : null}
        </>}
        subtitle={subtitle}
      />

      <div style={{ maxWidth: 820, display: "flex", flexDirection: "column", gap: 28 }}>
      {c.error ? <div className="br-callout urgent" role="alert"><AlertTriangle /><div><strong>{c.error.title}</strong>{c.error.body}</div></div> : null}

      <div className="br-tiles">
        {isTally ? <Tile icon={<Building2 />} label="Company name">{company ?? "Selection required"}</Tile>
          : <Tile icon={<Building2 />} label={c.mode === "bridge_files" ? "Export folder" : "Server"}>{c.facts[0]?.value ?? "—"}</Tile>}
        <Tile icon={<Clock3 />} label="Last sync">{c.lastSyncAt ? <DayTime iso={c.lastSyncAt} /> : c.lastHealthAt ? <>Checked <DayTime iso={c.lastHealthAt} /></> : "Not yet"}{c.status === "connected" ? <> <Dot tone="healthy" /></> : null}</Tile>
        <Tile icon={<FileText />} label="Vouchers posted today">{c.vouchersToday}</Tile>
        <Tile icon={<Link2 />} label="Connection type">{isTally ? `${c.modeLabel} · port ${c.config.port ?? 9000}` : c.modeLabel}</Tile>
      </div>

      <div className="br-actions">
        {isTally && ctx.canManage ? <Link className="br-btn" href={`/erp/${c.id}/shop`}>Existing shop import and reconciliation</Link> : null}
        {isBridge ? <button type="button" className="br-btn primary" disabled={!ctx.canOperate || !c.deviceId || !!pending} onClick={() => run(`/api/bridge/erp/${c.id}`, { action: "sync" }, { success: "Sync started" })}><RefreshCw />Sync now</button> : null}
        {isBridge ? <button type="button" className="br-btn" disabled={!ctx.canOperate || !c.deviceId || !!pending} onClick={() => run(`/api/bridge/erp/${c.id}`, { action: "test" }, { success: "Checking the connection" })}><PlugZap />Test connection</button> : null}
        <button type="button" className="br-btn" onClick={() => setShowLogs(true)}><ScrollText />View logs</button>
        {ctx.canManage && !c.isPrimary ? <button type="button" className="br-btn" disabled={!!pending} onClick={() => run(`/api/bridge/erp/${c.id}`, { action: "primary" }, { success: `${c.name} is now primary` })}><Star />Make primary</button> : null}
        {ctx.canManage ? <button type="button" className="br-btn danger" onClick={() => setDisconnecting(true)}><Unplug />Disconnect</button> : null}
      </div>

      {entry?.availability === "limited" ? (
        <div className="br-callout"><PlugZap /><div><strong>Connection check only, for now</strong>Bridge confirms it can reach {c.name}. Sales and purchases will be sent once {c.name}&apos;s integration details are confirmed.</div></div>
      ) : null}

      {isTally && !company ? <div className="br-card pad br-form"><h2 className="br-h3">Choose the company open in Tally</h2>{companies.length ? companies.map(name => <button key={name} className="br-btn" disabled={!ctx.canManage || !!pending} onClick={() => run(`/api/bridge/erp/${c.id}`, { action: "update", deviceId: c.deviceId, config: { ...c.config, company: name } }, { success: "Company selected; checking connection" })}>{name}</button>) : <p>No company list received yet. Run the connection check with Tally open on the paired computer.</p>}</div> : null}
      {isTally ? <div className="br-card pad"><h2 className="br-h3">Existing records and identity matching</h2><p className="br-muted">Stage original source GUIDs, link existing masters and approve a read-only baseline before enabling automatic writes.</p><Link className="br-btn" href={`/erp/${c.id}/identities`}>Preview existing records</Link></div> : null}
      {isTally ? <div className="br-card pad"><h2 className="br-h3">Tally → Threadflo receipts</h2><p className="br-muted">Collect receipt allocations without changing either system. Verify the exact existing sale before applying money.</p><Link className="br-btn" href={`/erp/${c.id}/receipts`}>Review incoming receipts</Link></div> : null}
      <Section title="Recent sync activity" action={<Link className="br-link" href="/activity?tab=erp">View all</Link>}>
        <div className="br-card br-list br-activity">
          {jobs.length ? jobs.map((j) => (
            <button type="button" className="br-row" key={j.id} onClick={() => setOpenJob(j)}>
              <Dot tone={j.status === "Completed" ? "healthy" : j.status === "Failed" ? "urgent" : j.status === "Running" ? "brand" : "neutral"} />
              <span className="br-row-main">{j.title}</span>
              <span className="br-row-end">{j.status !== "Completed" ? <StatusBadge status={j.status} /> : null}<Clock iso={j.startedAt} /></span>
            </button>
          )) : <div className="br-row"><span className="br-muted">Nothing synced yet.</span></div>}
        </div>
      </Section>

      <details className="br-card br-disclosure">
        <summary>
          <span><span className="br-strong" style={{ display: "block" }}>Advanced configuration</span><span className="br-subtle">Connection settings and ledger mapping</span></span>
          <ChevronDown />
        </summary>
        <div className="br-disclosure-body">
          {entry && entry.availability !== "threadflo" ? (
            <>
              <ConnectionFields entry={entry} state={form} setState={setForm} devices={devices} folders={folders} editing hasSecret={c.hasSecret} />
              {ctx.canManage ? <div><button type="button" className="br-btn" disabled={!!pending} onClick={() => run(`/api/bridge/erp/${c.id}`, { action: "update", mode: form.mode, deviceId: form.deviceId || null, config: form.config, secret: form.secret }, { success: "Connection settings saved" })}>Save connection settings</button></div> : null}
            </>
          ) : null}
          {c.capabilities.supportsSales || c.capabilities.supportsPurchases ? <Mappings connection={c} mappings={mappings} ledgers={ledgers} canManage={ctx.canManage} /> : null}
        </div>
      </details>

      </div>

      {showLogs ? <Logs logs={logs} onClose={() => setShowLogs(false)} /> : null}
      {openJob ? <JobDrawer job={openJob} onClose={() => setOpenJob(null)} /> : null}
      {disconnecting ? (
        <Confirm title={`Disconnect ${c.name}?`} danger confirmLabel="Disconnect" pending={!!pending} onClose={() => setDisconnecting(false)}
          body={<>Threadflo will stop sending entries to {c.name}. Nothing already in {c.name} is changed or deleted.{c.isPrimary ? " Another connected system becomes primary." : ""}</>}
          onConfirm={async () => { if (await run(`/api/bridge/erp/${c.id}`, { action: "disconnect" }, { success: `${c.name} disconnected` })) router.push("/erp"); }} />
      ) : null}
    </>
  );
}
