"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowUpRight, FolderOpen, Info, Monitor } from "lucide-react";
import { catalogEntry, type ErpCatalogEntry } from "@/lib/bridge/erp/catalog";
import { SUCCESS_MODES } from "@/lib/bridge/erp/success";
import type { BridgeSettings, DeviceView, ErpConnectionMode } from "@/lib/bridge/types";
import { DesktopNote } from "../Shell";
import { Dot, PageHeader, useAction } from "../ui";
import { ErpPicker } from "./ErpView";

export type ErpFormState = {
  mode: ErpConnectionMode;
  deviceId: string;
  config: Record<string, string>;
  secret: Record<string, string>;
};

export function DevicePicker({ devices, value, onChange, purpose }: { devices: DeviceView[]; value: string; onChange: (id: string) => void; purpose: string }) {
  if (!devices.length) {
    return (
      <div className="br-callout watch"><Monitor /><div><strong>No computer paired yet.</strong>You can save this now and choose the computer after you <Link className="br-link" href="/devices?pair=1">pair one</Link>.</div></div>
    );
  }
  return (
    <label className="br-field"><span>Computer {purpose}</span>
      <select className="br-select" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose later</option>
        {devices.map((d) => <option key={d.id} value={d.id}>{d.name}{d.locationName ? ` · ${d.locationName}` : ""}{d.online ? "" : " (offline)"}</option>)}
      </select>
    </label>
  );
}

/** Connection fields for a provider/mode. Shared by "add" and "Advanced configuration". */
export function ConnectionFields({ entry, state, setState, devices, folders, editing = false, hasSecret = false }: {
  entry: ErpCatalogEntry;
  state: ErpFormState;
  setState: (s: ErpFormState) => void;
  devices: DeviceView[];
  folders: BridgeSettings["folders"];
  editing?: boolean;
  hasSecret?: boolean;
}) {
  const cfg = (key: string, value: string) => setState({ ...state, config: { ...state.config, [key]: value } });
  const sec = (key: string, value: string) => setState({ ...state, secret: { ...state.secret, [key]: value } });
  const device = <DevicePicker devices={devices} value={state.deviceId} onChange={(deviceId) => setState({ ...state, deviceId })} purpose={entry.id === "tally" ? "running TallyPrime" : `that can reach ${entry.name}`} />;

  if (entry.id === "tally") {
    return (
      <div className="br-form">
        {device}
        <div className="br-form-row">
          <label className="br-field"><span>Company name in Tally</span>
            <input className="br-input" value={state.config.company ?? ""} onChange={(e) => cfg("company", e.target.value)} placeholder="Company name in Tally" maxLength={120} />
            <small>Leave blank to discover open companies, then explicitly choose one. Bridge will not pick a company for you.</small>
          </label>
          <label className="br-field"><span>Port</span>
            <input className="br-input" inputMode="numeric" value={state.config.port ?? "9000"} onChange={(e) => cfg("port", e.target.value.replace(/\D/g, "").slice(0, 5))} />
            <small>TallyPrime uses 9000 unless you changed it.</small>
          </label>
        </div>
        {!editing ? (
          <div className="br-callout"><Info /><div><strong>One setting in TallyPrime</strong>Open TallyPrime on that computer, press F1 › Settings › Connectivity, and set TallyPrime to act as a server (or “Both”) on port 9000.</div></div>
        ) : null}
      </div>
    );
  }

  if (entry.availability === "threadflo") return null;

  const mode = state.mode;
  return (
    <div className="br-form">
      {entry.modes.length > 1 ? (
        <label className="br-field"><span>Connection method</span>
          <select className="br-select" value={mode} onChange={(e) => setState({ ...state, mode: e.target.value as ErpConnectionMode })}>
            {SUCCESS_MODES.filter((m) => entry.modes.includes(m.value)).map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
          <small>{SUCCESS_MODES.find((m) => m.value === mode)?.help}</small>
        </label>
      ) : null}

      {mode !== "vendor_api" && mode !== "custom" ? device : null}

      {mode === "bridge_local_http" ? (
        <div className="br-form-row">
          <label className="br-field"><span>Server</span><input className="br-input" value={state.config.server ?? ""} onChange={(e) => cfg("server", e.target.value)} placeholder="192.168.1.50" /></label>
          <label className="br-field"><span>Port</span><input className="br-input" inputMode="numeric" value={state.config.port ?? ""} onChange={(e) => cfg("port", e.target.value.replace(/\D/g, "").slice(0, 5))} placeholder="8080" /></label>
          <label className="br-field"><span>Database</span><input className="br-input" value={state.config.database ?? ""} onChange={(e) => cfg("database", e.target.value)} placeholder="SUCCESSDB" /></label>
        </div>
      ) : null}

      {mode === "bridge_odbc" ? (
        <>
          <div className="br-form-row">
            <label className="br-field"><span>ODBC data source (DSN)</span><input className="br-input" value={state.config.dsn ?? ""} onChange={(e) => cfg("dsn", e.target.value)} placeholder="SUCCESSDB" /></label>
            <label className="br-field"><span>Server</span><input className="br-input" value={state.config.server ?? ""} onChange={(e) => cfg("server", e.target.value)} placeholder="192.168.1.50" /></label>
          </div>
          <div className="br-form-row">
            <label className="br-field"><span>Username</span><input className="br-input" autoComplete="off" value={state.secret.username ?? ""} onChange={(e) => sec("username", e.target.value)} placeholder={hasSecret ? "Saved — type to replace" : ""} /></label>
            <label className="br-field"><span>Password</span><input className="br-input" type="password" autoComplete="new-password" value={state.secret.password ?? ""} onChange={(e) => sec("password", e.target.value)} placeholder={hasSecret ? "••••••••" : ""} /></label>
          </div>
          <small className="br-subtle">Credentials are encrypted and only used by Bridge for this connection.</small>
        </>
      ) : null}

      {mode === "bridge_files" ? (
        <div className="br-callout"><FolderOpen /><div><strong>Exchange folders on that computer</strong>Threadflo writes entries to <span className="br-mono">{folders.erpExport}</span> for {entry.name} to import. You can change the folders in Settings; Bridge asks on the computer before using them.</div></div>
      ) : null}

      {mode === "vendor_api" ? (
        <>
          <label className="br-field"><span>API address</span><input className="br-input" value={state.config.baseUrl ?? ""} onChange={(e) => cfg("baseUrl", e.target.value)} placeholder="https://" /></label>
          <label className="br-field"><span>API key</span><input className="br-input" type="password" autoComplete="off" value={state.secret.apiKey ?? ""} onChange={(e) => sec("apiKey", e.target.value)} placeholder={hasSecret ? "Saved — type to replace" : ""} /></label>
        </>
      ) : null}

      {mode === "custom" ? (
        <label className="br-field"><span>How does your system exchange data?</span><textarea className="br-textarea" value={state.config.notes ?? ""} onChange={(e) => cfg("notes", e.target.value)} placeholder="For example: nightly CSV export to a shared folder, or a REST API on our server." /></label>
      ) : null}

      {entry.availability === "limited" ? (
        <div className="br-callout"><Info /><div><strong>Connection check only, for now</strong>Bridge can confirm it reaches {entry.name}. Sending sales and purchases will be switched on once {entry.name}&apos;s integration details are confirmed — nothing is sent until then.</div></div>
      ) : null}
      {entry.availability === "files" && entry.id !== "custom" ? (
        <div className="br-callout"><Info /><div><strong>Direct connection coming later</strong>{entry.name} connects through import/export files today.</div></div>
      ) : null}
    </div>
  );
}

export function ErpAddView({ devices, existing, initialProvider, folders, appOrigin, hasConnections }: { devices: DeviceView[]; existing: string[]; initialProvider: string | null; folders: BridgeSettings["folders"]; appOrigin: string; hasConnections: boolean }) {
  const router = useRouter();
  const { run, pending } = useAction();
  const initial = initialProvider ? catalogEntry(initialProvider) ?? null : null;
  const [entry, setEntry] = useState<ErpCatalogEntry | null>(initial && !existing.includes(initial.id) ? initial : null);
  const onlineDevice = devices.find((d) => d.online)?.id ?? devices[0]?.id ?? "";
  const [state, setState] = useState<ErpFormState>({ mode: initial?.defaultMode ?? "bridge_files", deviceId: onlineDevice, config: initial?.id === "tally" ? { port: "9000" } : {}, secret: {} });
  const [primary, setPrimary] = useState(!hasConnections);

  const pick = (e: ErpCatalogEntry) => {
    setEntry(e);
    setState({ mode: e.defaultMode ?? "bridge_files", deviceId: onlineDevice, config: e.id === "tally" ? { port: "9000" } : {}, secret: {} });
  };

  const connect = async () => {
    if (!entry) return;
    const res = await run<{ id: string }>("/api/bridge/erp", { provider: entry.id, mode: state.mode, deviceId: state.deviceId || null, config: state.config, secret: state.secret, makePrimary: primary }, { success: `${entry.name} added` });
    if (res) router.push(`/erp/${res.id}`);
  };

  return (
    <>
      <PageHeader title={entry ? `Connect ${entry.name}` : "Add a system"} back={{ href: "/erp", label: "ERP & Accounting" }} subtitle={entry ? entry.description : "What accounting or ERP software do you use?"} />
      <DesktopNote />
      <div className="br-card pad" style={{ maxWidth: 760, display: "flex", flexDirection: "column", gap: 22 }}>
        {!entry ? (
          <ErpPicker exclude={existing} includeNone={false} onPick={pick} />
        ) : entry.availability === "threadflo" ? (
          <div className="br-form">
            <p className="br-muted">{entry.name} connects directly from Threadflo over the internet — no computer or Bridge needed. Connect it in Threadflo settings; it will show here as well.</p>
            <div className="br-actions">
              <a className="br-btn primary" href={`${appOrigin}/settings/integrations`} target="_blank" rel="noreferrer"><ArrowUpRight />Open Threadflo settings</a>
              <button type="button" className="br-btn" disabled={!!pending} onClick={connect}>Add to this list</button>
              <button type="button" className="br-btn ghost" onClick={() => setEntry(null)}>Choose another</button>
            </div>
          </div>
        ) : (
          <>
            <ConnectionFields entry={entry} state={state} setState={setState} devices={devices} folders={folders} />
            {hasConnections ? (
              <label className="br-title-row" style={{ gap: 10, cursor: "pointer" }}>
                <input type="checkbox" checked={primary} onChange={(e) => setPrimary(e.target.checked)} />
                <span>Make {entry.name} the primary system</span>
              </label>
            ) : (
              <p className="br-subtle"><Dot tone="brand" /> {entry.name} will be your primary system.</p>
            )}
            <div className="br-actions">
              <button type="button" className="br-btn primary" disabled={!!pending} onClick={connect}>{state.deviceId ? `Connect ${entry.name}` : "Save"}</button>
              <button type="button" className="br-btn ghost" onClick={() => setEntry(null)}>Choose another</button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
