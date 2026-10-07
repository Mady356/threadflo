"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Check, Copy, Laptop, Monitor, Pencil, Plus, Settings2, Trash2 } from "lucide-react";
import type { BridgeContext, DeviceView, LocationRow } from "@/lib/bridge/types";
import { AutoRefresh, Confirm, Dot, Empty, Menu, Modal, PageHeader, TimeAgo, useAction, useToast } from "../ui";

function useCountdown(expiresAt: string | null) {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!expiresAt) return;
    const tick = () => setLeft(Math.max(0, Math.round((new Date(expiresAt).getTime() - Date.now()) / 1000)));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [expiresAt]);
  return left;
}

/** Pairing code panel. Used in the Devices page modal and in first-time setup. */
export function PairingPanel({ locations, devices, onPaired, compact = false }: { locations: LocationRow[]; devices: DeviceView[]; onPaired?: (device: DeviceView) => void; compact?: boolean }) {
  const { run, pending } = useAction();
  const toast = useToast();
  const [location, setLocation] = useState(locations[0]?.id ?? "");
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const known = useRef(new Set(devices.map((d) => d.id)));
  const left = useCountdown(code?.expiresAt ?? null);
  const paired = code ? devices.find((d) => !known.current.has(d.id)) : undefined;

  useEffect(() => { if (paired) onPaired?.(paired); }, [paired, onPaired]);

  const create = async () => {
    const res = await run<{ code: string; expiresAt: string }>("/api/bridge/devices/pairing-codes", { locationId: location || null }, { key: "pair" });
    if (res) setCode(res);
  };

  if (paired) {
    return (
      <div className="br-callout" style={{ alignItems: "center" }}>
        <Check />
        <div><strong>{paired.name} is connected.</strong>It will pick up print jobs and ERP work in the background.</div>
      </div>
    );
  }

  return (
    <div className="br-form">
      {code ? <AutoRefresh ms={3000} /> : null}
      <ol className="br-steps">
        <li><span>Install Threadflo Bridge on the computer you want to connect. <Link className="br-link" href="/download">Get the installer</Link></span></li>
        <li>Open Bridge on that computer and enter the pairing code.</li>
        <li>It shows up here by itself — no passwords to share.</li>
      </ol>
      {!code ? (
        <>
          {locations.length && !compact ? (
            <label className="br-field"><span>Where is this computer?</span>
              <select className="br-select" value={location} onChange={(e) => setLocation(e.target.value)}>
                {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                <option value="">Somewhere else</option>
              </select>
            </label>
          ) : null}
          <div><button type="button" className="br-btn primary" onClick={create} disabled={!!pending}>Show pairing code</button></div>
        </>
      ) : left > 0 ? (
        <>
          <div>
            <span className="br-label">Pairing code</span>
            <div className="br-code" aria-live="polite" style={{ marginTop: 8 }}>{code.code}</div>
          </div>
          <div className="br-section-head">
            <span className="br-subtle">Expires in {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")} · works once</span>
            <button type="button" className="br-btn sm" onClick={async () => { await navigator.clipboard?.writeText(code.code).catch(() => undefined); toast("Code copied"); }}><Copy />Copy code</button>
          </div>
          <p className="br-subtle"><Dot tone="brand" /> Waiting for the computer…</p>
        </>
      ) : (
        <div className="br-callout watch"><div><strong>That code expired.</strong>Codes only last 10 minutes so they can&apos;t be reused.</div><button type="button" className="br-btn sm" onClick={create} disabled={!!pending}>New code</button></div>
      )}
    </div>
  );
}

function DeviceEdit({ device, locations, onClose }: { device: DeviceView; locations: LocationRow[]; onClose: () => void }) {
  const [name, setName] = useState(device.name);
  const [location, setLocation] = useState(device.locationId ?? "");
  const { run, pending } = useAction();
  return (
    <Modal title="Edit computer" onClose={onClose} footer={<>
      <button type="button" className="br-btn" onClick={onClose}>Cancel</button>
      <button type="button" className="br-btn primary" disabled={!!pending || !name.trim()} onClick={async () => { if (await run(`/api/bridge/devices/${device.id}`, { action: "update", name, locationId: location || null }, { success: "Saved" })) onClose(); }}>Save</button>
    </>}>
      <div className="br-form">
        <label className="br-field"><span>Name</span><input className="br-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} data-autofocus /></label>
        <label className="br-field"><span>Location</span>
          <select className="br-select" value={location} onChange={(e) => setLocation(e.target.value)}>
            <option value="">No location</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
      </div>
    </Modal>
  );
}

function DeviceIcon({ device }: { device: DeviceView }) {
  return device.os === "macos" ? <Laptop /> : <Monitor />;
}

function DeviceRow({ device, ctx, locations }: { device: DeviceView; ctx: BridgeContext; locations: LocationRow[] }) {
  const { run, pending } = useAction();
  const [editing, setEditing] = useState(false);
  const [revoking, setRevoking] = useState(false);
  return (
    <tr>
      <td>
        <div className="br-title-row" style={{ gap: 12, flexWrap: "nowrap" }}>
          <span className="br-item-icon" style={{ width: 36, height: 36 }}><DeviceIcon device={device} /></span>
          <div>
            <div className="br-row-title">{device.name}</div>
            <div className="br-row-meta">{device.osLabel}{device.bridgeVersion ? ` · Bridge ${device.bridgeVersion}` : ""}<span className="br-mobile-only">{device.locationName ? ` · ${device.locationName}` : ""}</span></div>
          </div>
        </div>
      </td>
      <td className="hide-sm br-muted">{device.locationName ?? "—"}</td>
      <td className="hide-sm br-muted">{device.tools.length ? device.tools.join(", ") : "—"}</td>
      <td>
        <span className="br-item-status">{device.online ? <Dot tone="healthy" /> : <Dot hollow />}{device.online ? "Online" : "Offline"}</span>
        {device.queuePending ? <div className="br-row-meta">{device.queuePending} waiting</div> : null}
      </td>
      <td className="hide-sm br-muted">{device.online ? "Now" : <TimeAgo iso={device.lastSeenAt} />}</td>
      <td className="end">
        {ctx.canManage ? (
          <Menu items={[
            { label: "Edit", icon: <Pencil />, onSelect: () => setEditing(true) },
            { label: "Remove from Bridge", icon: <Trash2 />, danger: true, onSelect: () => setRevoking(true) },
          ]} />
        ) : null}
        {editing ? <DeviceEdit device={device} locations={locations} onClose={() => setEditing(false)} /> : null}
        {revoking ? (
          <Confirm title={`Remove ${device.name}?`} danger confirmLabel="Remove computer" pending={!!pending} onClose={() => setRevoking(false)}
            body={<>It stops receiving work immediately and its access is revoked. Its {device.printerCount ? `${device.printerCount} printer${device.printerCount === 1 ? "" : "s"} and ` : ""}ERP connections move to “choose a computer”. You can pair it again any time.</>}
            onConfirm={async () => { await run(`/api/bridge/devices/${device.id}`, { action: "revoke" }, { success: `${device.name} removed` }); setRevoking(false); }} />
        ) : null}
      </td>
    </tr>
  );
}

export function DevicesView({ ctx, devices, locations, openPair }: { ctx: BridgeContext; devices: DeviceView[]; locations: LocationRow[]; openPair: boolean }) {
  const [pairing, setPairing] = useState(openPair && ctx.canManage);
  return (
    <>
      <AutoRefresh ms={15_000} />
      <PageHeader title="Devices" subtitle="Computers connected to this Bridge." actions={ctx.canManage ? <button type="button" className="br-btn" onClick={() => setPairing(true)}><Plus />Pair device</button> : null} />

      <div className="br-card" style={{ overflow: "hidden" }}>
        {devices.length ? (
          <div className="br-table-wrap">
            <table className="br-table stack">
              <thead><tr><th>Device name</th><th className="hide-sm">Location</th><th className="hide-sm">Tools</th><th>Status</th><th className="hide-sm">Last seen</th><th aria-label="Actions" /></tr></thead>
              <tbody>{devices.map((d) => <DeviceRow key={d.id} device={d} ctx={ctx} locations={locations} />)}</tbody>
            </table>
          </div>
        ) : (
          <Empty center icon={<Monitor />} title="No computers yet" action={ctx.canManage ? <button type="button" className="br-btn primary" onClick={() => setPairing(true)}>Pair a computer</button> : null}>
            Pair the computer your printers or accounting software are connected to. Bridge runs quietly in its system tray.
          </Empty>
        )}
      </div>

      <div className="br-card br-row" style={{ borderRadius: 14, maxWidth: 760 }}>
        <span className="br-stat-icon"><Settings2 /></span>
        <div className="br-row-main"><div className="br-row-title">Diagnostics & Settings</div><div className="br-row-meta">Check system status, manage permissions and configure local settings.</div></div>
        <Link className="br-btn sm" href="/settings">Open settings</Link>
      </div>


      {pairing ? (
        <Modal title="Pair Threadflo Bridge" onClose={() => setPairing(false)}>
          <PairingPanel locations={locations} devices={devices} />
        </Modal>
      ) : null}
    </>
  );
}
