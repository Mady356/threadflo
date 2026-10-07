"use client";

import { useState } from "react";
import { Activity, CloudCog, Download, FolderLock } from "lucide-react";
import type { BridgeContext, BridgeSettings, DeviceView, PrinterView } from "@/lib/bridge/types";
import { Dot, PageHeader, Section, TimeAgo, Toggle, useAction } from "../ui";

type Patch = Partial<Omit<BridgeSettings, "defaultPrinters" | "folders">> & { defaultPrinters?: Partial<BridgeSettings["defaultPrinters"]>; folders?: Partial<BridgeSettings["folders"]> };

function Row({ title, help, children }: { title: string; help?: string; children: React.ReactNode }) {
  return (
    <div className="br-setting">
      <div className="br-setting-text"><strong>{title}</strong>{help ? <span>{help}</span> : null}</div>
      <div className="br-setting-control">{children}</div>
    </div>
  );
}

export function SettingsView({ ctx, settings: initial, printers, devices }: { ctx: BridgeContext; settings: BridgeSettings; printers: PrinterView[]; devices: DeviceView[] }) {
  const { run } = useAction();
  const [s, setS] = useState(initial);
  const [cloud, setCloud] = useState<string | null>(null);
  const [bridgeCheck, setBridgeCheck] = useState<DeviceView[] | null>(null);
  const disabled = !ctx.canManage;

  const save = async (patch: Patch) => {
    const next = { ...s, ...patch, defaultPrinters: { ...s.defaultPrinters, ...(patch.defaultPrinters ?? {}) }, folders: { ...s.folders, ...(patch.folders ?? {}) } };
    setS(next);
    const res = await run<{ settings: BridgeSettings }>("/api/bridge/settings", patch, { method: "PUT", success: "Saved", key: "settings" });
    if (res?.settings) setS(res.settings);
  };

  const printerSelect = (key: keyof BridgeSettings["defaultPrinters"], filter: (p: PrinterView) => boolean) => (
    <select className="br-select" disabled={disabled} value={s.defaultPrinters[key] ?? ""} onChange={(e) => save({ defaultPrinters: { [key]: e.target.value || null } })} aria-label={key}>
      <option value="">Not set</option>
      {printers.filter(filter).map((p) => <option key={p.id} value={p.id}>{p.name}{p.locationName ? ` · ${p.locationName}` : ""}</option>)}
    </select>
  );

  const testCloud = async () => {
    setCloud("Checking…");
    const started = performance.now();
    try {
      const res = await fetch("/api/bridge/status", { credentials: "same-origin", cache: "no-store" });
      const ms = Math.round(performance.now() - started);
      setCloud(res.ok ? `Connected to Threadflo Cloud in ${ms} ms.` : "Threadflo Cloud answered with an error. Try again in a minute.");
    } catch {
      setCloud("Couldn't reach Threadflo Cloud from this browser. Check your internet connection.");
    }
  };

  const testBridge = async () => {
    const res = await fetch("/api/bridge/printers", { credentials: "same-origin", cache: "no-store" }).then((r) => r.json()).catch(() => null);
    setBridgeCheck((res?.devices as DeviceView[] | undefined) ?? devices);
  };

  return (
    <>
      <PageHeader title="Settings" subtitle="Only Bridge settings live here. Everything else stays in Threadflo." />

      <Section title="Startup">
        <div className="br-card">
          <Row title="Launch Bridge on startup" help="Bridge opens in the system tray when the computer starts."><Toggle label="Launch Bridge on startup" disabled={disabled} checked={s.launchOnStartup} onChange={(v) => save({ launchOnStartup: v })} /></Row>
          <Row title="Auto reconnect" help="Reconnect to Threadflo by itself after the internet drops."><Toggle label="Auto reconnect" disabled={disabled} checked={s.autoReconnect} onChange={(v) => save({ autoReconnect: v })} /></Row>
          <Row title="Allow offline queue" help="Keep printing jobs already received and hold ERP work until the connection is back."><Toggle label="Allow offline queue" disabled={disabled} checked={s.allowOfflineQueue} onChange={(v) => save({ allowOfflineQueue: v })} /></Row>
        </div>
      </Section>

      <Section title="Synchronisation">
        <div className="br-card">
          <Row title="Automatic sync interval" help="How often Bridge checks your ERP connection.">
            <select className="br-select" disabled={disabled} value={s.syncIntervalMinutes} onChange={(e) => save({ syncIntervalMinutes: Number(e.target.value) })}>
              {[1, 5, 15, 30, 60].map((m) => <option key={m} value={m}>{m} min</option>)}
            </select>
          </Row>
          <Row title="Retry failed jobs" help="Automatic retries when the ERP couldn't be reached. Entries that may have arrived are never retried by themselves.">
            <select className="br-select" disabled={disabled} value={s.retryFailedJobs} onChange={(e) => save({ retryFailedJobs: Number(e.target.value) })}>
              {[0, 1, 2, 3, 5].map((n) => <option key={n} value={n}>{n === 0 ? "Don't retry" : `${n} times`}</option>)}
            </select>
          </Row>
          <Row title="Local queue limit" help="Most jobs each computer holds while offline.">
            <select className="br-select" disabled={disabled} value={s.localQueueLimit} onChange={(e) => save({ localQueueLimit: Number(e.target.value) })}>
              {[100, 250, 500, 1000, 2000].map((n) => <option key={n} value={n}>{n} jobs</option>)}
            </select>
          </Row>
          <Row title="Check large label requests" help="Requests with more labels than this wait on the Home page for someone to press Print.">
            <select className="br-select" disabled={disabled} value={s.holdLabelsAbove} onChange={(e) => save({ holdLabelsAbove: Number(e.target.value) })}>
              {[0, 50, 100, 250, 500, 1000].map((n) => <option key={n} value={n}>{n === 0 ? "Print everything straight away" : `More than ${n} labels`}</option>)}
            </select>
          </Row>
        </div>
      </Section>

      <Section title="Default printers">
        <div className="br-card">
          <Row title="Product labels">{printerSelect("productLabels", (p) => p.purpose === "labels")}</Row>
          <Row title="Carton labels">{printerSelect("cartonLabels", (p) => p.purpose === "labels" || p.purpose === "shipping")}</Row>
          <Row title="Documents">{printerSelect("documents", (p) => p.purpose === "documents")}</Row>
          <Row title="Receipts">{printerSelect("receipts", (p) => p.purpose === "receipts")}</Row>
        </div>
      </Section>

      <Section title="Local folders">
        <div className="br-card">
          <Row title="ERP import" help="Files your ERP exports for Threadflo.">
            <input className="br-input br-mono" disabled={disabled} defaultValue={s.folders.erpImport} onBlur={(e) => e.target.value !== s.folders.erpImport && save({ folders: { erpImport: e.target.value } })} aria-label="ERP import folder" />
          </Row>
          <Row title="ERP export" help="Where Threadflo writes entries for your ERP to import.">
            <input className="br-input br-mono" disabled={disabled} defaultValue={s.folders.erpExport} onBlur={(e) => e.target.value !== s.folders.erpExport && save({ folders: { erpExport: e.target.value } })} aria-label="ERP export folder" />
          </Row>
        </div>
        <div className="br-callout"><FolderLock /><div>Bridge asks on each computer before it reads or writes these folders, and touches nothing else on the computer.</div></div>
      </Section>

      <Section title="Diagnostics">
        <div className="br-card pad" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div className="br-actions">
            <button type="button" className="br-btn" onClick={testBridge}><Activity />Test Bridge</button>
            <button type="button" className="br-btn" onClick={testCloud}><CloudCog />Test cloud connection</button>
            <a className="br-btn" href="/api/bridge/diagnostics" download><Download />Export diagnostic logs</a>
          </div>
          {cloud ? <p className="br-muted">{cloud}</p> : null}
          {bridgeCheck ? (
            <div className="br-list">
              {bridgeCheck.length ? bridgeCheck.map((d) => (
                <div className="br-row" key={d.id} style={{ padding: "10px 0" }}>
                  {d.online ? <Dot tone="healthy" /> : <Dot hollow />}
                  <span className="br-row-main"><span className="br-row-title">{d.name}</span> <span className="br-subtle">· {d.online ? "responding" : "not responding"}{d.queuePending ? ` · ${d.queuePending} jobs waiting` : ""}{d.autostart === false ? " · not set to start with the computer" : ""}</span></span>
                  <span className="br-row-end">{d.online ? "Now" : <TimeAgo iso={d.lastSeenAt} />}</span>
                </div>
              )) : <p className="br-muted">No computers are paired yet.</p>}
            </div>
          ) : null}
        </div>
      </Section>
    </>
  );
}
