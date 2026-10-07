"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { ArrowRight, Barcode, BookOpenText, Check, FileText, FolderSync } from "lucide-react";
import type { ErpCatalogEntry } from "@/lib/bridge/erp/catalog";
import type { BridgeContext, DeviceView, ErpConnectionView, LocationRow, OnboardingSelection } from "@/lib/bridge/types";
import { Wordmark } from "../Shell";
import { OptionCard, ToastProvider, useAction } from "../ui";
import { PairingPanel } from "./DevicesView";
import { ErpPicker } from "./ErpView";

type Step = "welcome" | "connect" | "erp" | "pair" | "done";

const CHOICES: { id: OnboardingSelection; title: string; description: string; icon: React.ReactNode }[] = [
  { id: "label_printer", title: "Barcode / label printer", description: "Zebra, TSC and other label printers", icon: <Barcode /> },
  { id: "document_printer", title: "Receipt / document printer", description: "Invoices, challans and receipts", icon: <FileText /> },
  { id: "erp", title: "ERP or accounting software", description: "TallyPrime, Success ERP and others", icon: <BookOpenText /> },
  { id: "files", title: "Local files / data imports", description: "Import and export folders", icon: <FolderSync /> },
];

function Setup({ ctx, devices, connections, locations, selection: initialSelection }: { ctx: BridgeContext; devices: DeviceView[]; connections: ErpConnectionView[]; locations: LocationRow[]; selection: OnboardingSelection[] }) {
  const router = useRouter();
  const { run, pending } = useAction();
  const [step, setStep] = useState<Step>("welcome");
  const [selection, setSelection] = useState<OnboardingSelection[]>(initialSelection);
  const [erp, setErp] = useState<ErpCatalogEntry | null>(null);
  const [paired, setPaired] = useState<DeviceView | null>(null);
  const steps: Step[] = ["welcome", "connect", ...(selection.includes("erp") ? (["erp"] as Step[]) : []), "pair", "done"];
  const index = steps.indexOf(step);
  const next = () => setStep(steps[Math.min(steps.length - 1, index + 1)]);
  const back = () => setStep(steps[Math.max(0, index - 1)]);

  const toggle = (id: OnboardingSelection) => setSelection((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const onPaired = useCallback((d: DeviceView) => setPaired(d), []);

  const saveSelection = async () => {
    await run("/api/bridge/onboarding", { selection }, { key: "selection" });
    next();
  };

  const chooseErp = async () => {
    if (erp && erp.id !== "none" && !connections.some((c) => c.provider === erp.id)) {
      // Created now; the computer is attached after pairing.
      await run("/api/bridge/erp", { provider: erp.id, mode: erp.defaultMode, makePrimary: true, config: erp.id === "tally" ? { port: 9000 } : {} }, { key: "erp" });
    }
    next();
  };

  const finish = async () => {
    const device = paired ?? devices[0];
    if (device) {
      // Attach the new computer to any connection still waiting for one.
      const fresh = await fetch("/api/bridge/erp", { credentials: "same-origin" }).then((r) => r.json()).catch(() => ({ connections: [] }));
      for (const c of (fresh.connections ?? []) as ErpConnectionView[]) {
        if (!c.deviceId && c.mode !== "vendor_api") await run(`/api/bridge/erp/${c.id}`, { action: "update", deviceId: device.id }, { key: "attach", silent: true }).catch(() => undefined);
      }
    }
    await run("/api/bridge/onboarding", { selection, complete: true }, { key: "finish" });
    const wantsPrinter = selection.includes("label_printer") || selection.includes("document_printer");
    router.replace(device && wantsPrinter ? "/printers/add" : "/");
  };

  const allDevices = paired && !devices.some((d) => d.id === paired.id) ? [...devices, paired] : devices;

  return (
    <div className="br-setup">
      <div className="br-setup-inner">
        <div className="br-setup-top">
          <Wordmark />
          {step !== "welcome" ? <span className="br-subtle">Step {index} of {steps.length - 1}</span> : <span className="br-subtle">{ctx.businessName}</span>}
        </div>
        {step !== "welcome" ? <div className="br-progress">{steps.slice(1).map((s, i) => <span key={s} data-on={i < index} />)}</div> : null}

        {step === "welcome" ? (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: 14, paddingTop: 40 }}>
              <span className="br-eyebrow">Threadflo Bridge</span>
              <h1 className="br-hero-title">Welcome to Threadflo Bridge</h1>
              <p className="br-sub" style={{ fontSize: 17 }}>Connect Threadflo to the tools already running inside your business.</p>
            </div>
            <div className="br-flow" aria-label="How Bridge works">
              <b>Threadflo</b><ArrowRight /><b>Bridge on your computer</b><ArrowRight /><b>Printers · barcodes · ERP</b>
            </div>
            <p className="br-muted">Set it up once. After that, printing and accounting sync happen quietly in the background — you&apos;ll only come back here if something needs you.</p>
            <div><button type="button" className="br-btn primary" style={{ height: 46, padding: "0 22px" }} onClick={next}>Get started</button></div>
          </>
        ) : null}

        {step === "connect" ? (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <h1 className="br-title">What do you want to connect?</h1>
              <p className="br-sub">Choose all that apply. You can add more later.</p>
            </div>
            <div className="br-options">
              {CHOICES.map((c) => <OptionCard key={c.id} kind="check" selected={selection.includes(c.id)} onSelect={() => toggle(c.id)} icon={c.icon} title={c.title} description={c.description} />)}
            </div>
            <div className="br-setup-foot">
              <button type="button" className="br-btn ghost" onClick={back}>Back</button>
              <button type="button" className="br-btn primary" disabled={!selection.length || !!pending} onClick={saveSelection}>Continue</button>
            </div>
          </>
        ) : null}

        {step === "erp" ? (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <h1 className="br-title">What accounting or ERP software do you use?</h1>
              <p className="br-sub">This becomes your primary system. You can connect others later.</p>
            </div>
            <ErpPicker onPick={setErp} selected={erp?.id ?? connections[0]?.provider ?? null} />
            <div className="br-setup-foot">
              <button type="button" className="br-btn ghost" onClick={back}>Back</button>
              <button type="button" className="br-btn primary" disabled={(!erp && !connections.length) || !!pending} onClick={chooseErp}>Continue</button>
            </div>
          </>
        ) : null}

        {step === "pair" ? (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <h1 className="br-title">Connect a computer</h1>
              <p className="br-sub">Choose the computer your {selection.includes("erp") && erp?.id === "tally" ? "TallyPrime and " : ""}printers are connected to. Bridge runs there in the background.</p>
            </div>
            {devices.length && !paired ? (
              <div className="br-callout"><Check /><div><strong>{devices.length === 1 ? `${devices[0].name} is already paired.` : `${devices.length} computers are already paired.`}</strong>You can pair another now or carry on.</div></div>
            ) : null}
            <div className="br-card pad"><PairingPanel locations={locations} devices={allDevices} onPaired={onPaired} /></div>
            <div className="br-setup-foot">
              <button type="button" className="br-btn ghost" onClick={back}>Back</button>
              <button type="button" className={`br-btn ${paired || devices.length ? "primary" : ""}`} onClick={next}>{paired || devices.length ? "Continue" : "I'll do this later"}</button>
            </div>
          </>
        ) : null}

        {step === "done" ? (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: 10, paddingTop: 24 }}>
              <h1 className="br-hero-title">You&apos;re set up.</h1>
              <p className="br-sub" style={{ fontSize: 16 }}>Keep working in Threadflo. When you print labels or post a sale, Bridge takes it from there.</p>
            </div>
            <div className="br-card br-list">
              {selection.includes("erp") ? <div className="br-row"><BookOpenText width={18} /><span className="br-row-main">{erp && erp.id !== "none" ? `${erp.name} is your primary system` : connections[0] ? `${connections[0].name} is your primary system` : "No ERP for now"}</span></div> : null}
              <div className="br-row"><Check width={18} /><span className="br-row-main">{paired ? `${paired.name} is connected` : devices.length ? `${devices.length} computer${devices.length === 1 ? "" : "s"} paired` : "Pair a computer any time from Devices"}</span></div>
              {selection.includes("label_printer") || selection.includes("document_printer") ? <div className="br-row"><Barcode width={18} /><span className="br-row-main">{paired || devices.length ? "Next: pick your printer" : "Add printers after pairing a computer"}</span></div> : null}
            </div>
            <div className="br-setup-foot">
              <button type="button" className="br-btn ghost" onClick={back}>Back</button>
              <button type="button" className="br-btn primary" disabled={!!pending} onClick={finish}>{(paired || devices.length) && (selection.includes("label_printer") || selection.includes("document_printer")) ? "Add a printer" : "Go to Bridge"}</button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}

export function SetupView(props: Parameters<typeof Setup>[0]) {
  return <ToastProvider><Setup {...props} /></ToastProvider>;
}
