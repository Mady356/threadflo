"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Monitor, Printer, RefreshCw, WifiOff } from "lucide-react";
import type { DeviceView, LocationRow, PrinterPurpose, PrinterView } from "@/lib/bridge/types";
import { DesktopNote } from "../Shell";
import { AutoRefresh, Dot, Empty, OptionCard, PageHeader, TimeAgo, useAction } from "../ui";
import { PURPOSE_OPTIONS } from "./PrintersView";

function suggestPurpose(systemName: string, driver?: string | null): PrinterPurpose {
  const t = `${systemName} ${driver ?? ""}`.toLowerCase();
  if (/zebra|zdesigner|tsc|te2\d\d|ttp|label|tvs lp|honeywell/.test(t)) return "labels";
  if (/tm-t|receipt|pos-|thermal/.test(t)) return "receipts";
  return "documents";
}

function friendlyName(systemName: string) {
  return systemName.replace(/^ZDesigner\s+/i, "Zebra ").replace(/-\d{3}dpi.*$/i, "").replace(/\s+(ZPL|EPL)$/i, "").slice(0, 60);
}

export function AddPrinterView({ devices, locations, printers }: { devices: DeviceView[]; locations: LocationRow[]; printers: PrinterView[] }) {
  const router = useRouter();
  const { run, pending } = useAction();
  const [deviceId, setDeviceId] = useState(() => (devices.find((d) => d.online && d.discoveredPrinters.length) ?? devices.find((d) => d.online) ?? devices[0])?.id ?? "");
  const device = devices.find((d) => d.id === deviceId);
  const added = useMemo(() => new Set(printers.filter((p) => p.deviceId === deviceId).map((p) => p.systemName)), [printers, deviceId]);
  const found = device?.discoveredPrinters ?? [];
  const [systemName, setSystemName] = useState<string | null>(null);
  const [purpose, setPurpose] = useState<PrinterPurpose>("labels");
  const [location, setLocation] = useState<string>(device?.locationId ?? "");
  const [name, setName] = useState("");
  const searching = !!device?.discoveryRequestedAt && (!device.discoveredAt || device.discoveredAt < device.discoveryRequestedAt);

  useEffect(() => { setLocation(device?.locationId ?? ""); setSystemName(null); }, [deviceId, device?.locationId]);

  const choose = (sys: string, driver?: string | null) => {
    setSystemName(sys);
    setPurpose(suggestPurpose(sys, driver));
    setName(friendlyName(sys));
  };

  const add = async () => {
    if (!systemName) return;
    const ok = await run("/api/bridge/printers", { deviceId, systemName, purpose, locationId: location || null, displayName: name }, { success: `${name || systemName} added` });
    if (ok) router.push("/printers");
  };

  if (!devices.length) {
    return (
      <>
        <PageHeader title="Add printer" back={{ href: "/printers", label: "Printers & Barcodes" }} />
        <div className="br-card"><Empty icon={<Monitor />} title="Pair a computer first" action={<Link className="br-btn primary" href="/devices?pair=1">Pair a computer</Link>}>Printers are added from the computer they&apos;re connected to.</Empty></div>
      </>
    );
  }

  return (
    <>
      {searching ? <AutoRefresh ms={2500} /> : null}
      <PageHeader title="Add printer" back={{ href: "/printers", label: "Printers & Barcodes" }} subtitle="Pick a printer your computer already has installed. No drivers or settings to enter." />
      <DesktopNote />

      <div className="br-form" style={{ maxWidth: 720 }}>
        {devices.length > 1 ? (
          <label className="br-field"><span>Computer</span>
            <select className="br-select" value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
              {devices.map((d) => <option key={d.id} value={d.id}>{d.name}{d.online ? "" : " (offline)"}</option>)}
            </select>
          </label>
        ) : null}

        <div className="br-card">
          <div className="br-card-head">
            <div>
              <div className="br-strong">Printers found on {device?.name ?? "this computer"}</div>
              <div className="br-subtle">{searching ? "Looking for printers…" : device?.discoveredAt ? <>Checked <TimeAgo iso={device.discoveredAt} /></> : "Not checked yet"}</div>
            </div>
            <button type="button" className="br-btn sm" disabled={!device?.online || searching || !!pending} onClick={() => run(`/api/bridge/devices/${deviceId}`, { action: "discover" }, { key: "discover" })}>
              <RefreshCw />{searching ? "Refreshing…" : "Refresh"}
            </button>
          </div>
          <div style={{ padding: 16 }} className="br-options">
            {!device?.online ? <div className="br-callout watch"><WifiOff /><div><strong>{device?.name} is offline.</strong>Open Threadflo Bridge on that computer to see its printers.</div></div> : null}
            {found.length ? found.map((p) => {
              const isAdded = added.has(p.systemName);
              return (
                <OptionCard key={p.systemName} selected={systemName === p.systemName} disabled={isAdded} onSelect={() => choose(p.systemName, p.driver)}
                  icon={<Printer />} title={p.systemName}
                  description={isAdded ? "Already added" : [p.isDefault ? "Default printer" : null, p.port, p.status === "offline" ? "Offline" : null].filter(Boolean).join(" · ") || undefined} />
              );
            }) : device?.online ? <p className="br-subtle">No printers found. Make sure the printer is installed on {device.name}, then press Refresh.</p> : null}
          </div>
        </div>

        {systemName ? (
          <>
            <div className="br-field">
              <span className="br-label">Printer purpose</span>
              <div className="br-options two">
                {PURPOSE_OPTIONS.map((o) => <OptionCard key={o.value} selected={purpose === o.value} onSelect={() => setPurpose(o.value)} icon={o.icon} title={o.label} />)}
              </div>
            </div>
            <div className="br-form-row">
              <label className="br-field"><span>Location</span>
                <select className="br-select" value={location} onChange={(e) => setLocation(e.target.value)}>
                  <option value="">No location</option>
                  {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </label>
              <label className="br-field"><span>Name in Threadflo</span>
                <input className="br-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
              </label>
            </div>
          </>
        ) : null}

        <div className="br-actions">
          <button type="button" className="br-btn primary" disabled={!systemName || !!pending} onClick={add}>Add printer</button>
          <Link className="br-btn ghost" href="/printers">Cancel</Link>
          {device ? <span className="br-subtle" style={{ alignSelf: "center" }}>{device.online ? <Dot tone="healthy" /> : <Dot hollow />} {device.name}</span> : null}
        </div>
      </div>
    </>
  );
}
