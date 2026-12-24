"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/threadflo/ui";
import { useLabelCamera } from "@/components/scanner/useLabelCamera";
import type { SetupCheckView } from "@/lib/bridge/setup-check";
import type { CutOffSide } from "@/lib/bridge/setup-check-model";

const SIDES: { side: CutOffSide; label: string }[] = [
  { side: "left", label: "Left" }, { side: "right", label: "Right" }, { side: "top", label: "Top" }, { side: "bottom", label: "Bottom" },
];
const WAIT_MS = 60_000;

function movedText(nudge: { x: number; y: number }) {
  return [
    nudge.x ? `${Math.abs(nudge.x)} mm ${nudge.x < 0 ? "left" : "right"}` : "",
    nudge.y ? `${Math.abs(nudge.y)} mm ${nudge.y < 0 ? "up" : "down"}` : "",
  ].filter(Boolean).join(" and ");
}

function Step({ done, title, children }: { done: boolean; title: string; children?: React.ReactNode }) {
  return (
    <li className="tf-setup-step" data-done={done || undefined}>
      <span className="tf-setup-mark" aria-hidden="true">{done ? "✓" : ""}</span>
      <div><strong>{title}</strong>{children}</div>
    </li>
  );
}

/**
 * Proves the whole loop once: Threadflo → Bridge → printer → paper → back to
 * Threadflo. The owner prints one bordered label and reads its code back.
 */
export function SetupCheck({ initial }: { initial: SetupCheckView }) {
  const [view, setView] = useState(initial);
  const [open, setOpen] = useState(!initial.done);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [code, setCode] = useState("");
  const [borderOk, setBorderOk] = useState(false);
  const [cutOff, setCutOff] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [waitedTooLong, setWaitedTooLong] = useState(false);
  const submit = useRef<(value: string) => void>(() => {});
  const camera = useLabelCamera(scanning, Boolean(busy), (value) => submit.current(value));

  const call = useCallback(async (action: string, extra: Record<string, unknown> = {}) => {
    setBusy(action);
    setError("");
    try {
      const response = await fetch("/api/bridge/setup-check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, printerId: view.printer?.id, ...extra }),
      });
      const body = await response.json().catch(() => ({})) as SetupCheckView & { error?: string };
      if (!response.ok) throw new Error(body.error || "That didn't work. Try again.");
      setView(body);
      return body;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That didn't work. Try again.");
      return null;
    } finally {
      setBusy("");
    }
  }, [view.printer?.id]);

  // While the label is on its way, ask every two seconds for up to a minute.
  const waiting = view.label?.state === "waiting";
  const printerId = view.printer?.id;
  useEffect(() => {
    if (!waiting || !printerId) return;
    setWaitedTooLong(false);
    const started = Date.now();
    const timer = setInterval(async () => {
      if (Date.now() - started > WAIT_MS) { setWaitedTooLong(true); clearInterval(timer); return; }
      const response = await fetch(`/api/bridge/setup-check?printer=${printerId}`).catch(() => null);
      if (response?.ok) setView(await response.json());
    }, 2000);
    return () => clearInterval(timer);
  }, [waiting, printerId, view.label?.jobId]);

  // Until the computer and printer are ready, look again every five seconds.
  const ready = Boolean(view.computer?.online && view.printer);
  useEffect(() => {
    if (ready || !open) return;
    const timer = setInterval(async () => {
      if (document.hidden) return;
      const response = await fetch("/api/bridge/setup-check").catch(() => null);
      if (response?.ok) setView(await response.json());
    }, 5000);
    return () => clearInterval(timer);
  }, [ready, open]);

  const confirm = async (value: string) => {
    if (!view.label || busy) return;
    const result = await call("confirm", { jobId: view.label.jobId, code: value });
    if (result?.done) { setScanning(false); camera.stop(); }
  };
  submit.current = (value) => void confirm(value);

  const print = async () => {
    setBorderOk(false); setCutOff(false); setCode(""); setScanning(false);
    await call("print");
  };
  const nudge = async (side: CutOffSide) => {
    const moved = await call("nudge", { side });
    if (moved) { setCutOff(false); await print(); }
  };

  if (!open) {
    return (
      <div className="tf-card tf-setup" data-testid="setup-check">
        <div className="tf-setup-head">
          <div><strong>Setup check passed</strong><p>A test label printed on {view.printer?.name ?? "your printer"} and was read back.</p></div>
          <Button onClick={() => { setOpen(true); setView({ ...view, label: null, done: false }); }}>Check again</Button>
        </div>
      </div>
    );
  }

  const computerOk = Boolean(view.computer?.online);
  const printerOk = Boolean(view.printer);
  const label = view.label;
  const printed = label?.state === "printed" || (waiting && waitedTooLong);
  const moved = view.printer && (view.printer.nudge.x !== 0 || view.printer.nudge.y !== 0);

  return (
    <section className="tf-card tf-setup" aria-labelledby="setup-check-title" data-testid="setup-check">
      <h2 id="setup-check-title">Check your setup</h2>
      <p>Print one test label and read it back. It takes about a minute and proves labels will print from Threadflo.</p>
      <ol className="tf-setup-steps">
        <Step done={computerOk} title={view.computer ? `${view.computer.name} is ${computerOk ? "connected" : "offline"}` : "Connect a shop computer"}>
          {!computerOk ? <p>Turn the computer on and open Threadflo Bridge. This page updates by itself.</p> : null}
        </Step>
        <Step done={printerOk} title={view.printer ? `Label printer: ${view.printer.name}` : "Add your label printer"}>
          {!printerOk ? <p>On the shop computer, open Threadflo Bridge, choose Printers and add your label printer.</p> : null}
          {moved ? <p>Labels on this printer are moved {movedText(view.printer!.nudge)}.</p> : null}
        </Step>
        <Step done={Boolean(printed)} title="Print a test label">
          {!label ? <Button variant="primary" disabled={!computerOk || !printerOk} loading={busy === "print"} onClick={() => void print()}>Print test label</Button> : null}
          {waiting && !waitedTooLong ? <p role="status">Sending to {view.printer?.name}…</p> : null}
          {waiting && waitedTooLong ? <p role="status">The printer has not confirmed yet. If a label came out, carry on. If not, check the printer and print again.</p> : null}
          {label?.state === "failed" ? <p role="alert">{label.problem || "The label did not print."}</p> : null}
          {label && (label.state === "failed" || waitedTooLong || printed) && !view.done ? <Button loading={busy === "print"} onClick={() => void print()}>Print again</Button> : null}
        </Step>
        {printed && !view.done ? (
          <Step done={borderOk} title="Is the border complete on all four sides?">
            {!borderOk && !cutOff ? (
              <div className="tf-setup-actions">
                <Button variant="primary" onClick={() => setBorderOk(true)}>Yes, complete</Button>
                <Button onClick={() => setCutOff(true)}>No, a side is cut off</Button>
              </div>
            ) : null}
            {cutOff ? (
              <>
                <p>Which side is cut off? Threadflo moves the print 1 mm and prints another test label.</p>
                <div className="tf-setup-actions">
                  {SIDES.map(({ side, label: text }) => <Button key={side} loading={busy === "nudge"} onClick={() => void nudge(side)}>{text}</Button>)}
                </div>
              </>
            ) : null}
          </Step>
        ) : null}
        {printed && borderOk && !view.done ? (
          <Step done={false} title="Read the code on the label">
            <p>Scan the barcode with this phone, or type the six characters after TFCHECK.</p>
            {scanning ? (
              <div className="tf-setup-camera">
                <video ref={camera.video} autoPlay muted playsInline hidden={camera.state !== "active" && camera.state !== "starting"} />
                {camera.state === "idle" || camera.state === "interrupted" ? <Button variant="primary" onClick={() => void camera.start()}>Start camera</Button> : null}
                {camera.state === "denied" ? <p role="alert">Camera access is blocked. Type the code instead.</p> : null}
                {camera.state === "unsupported" ? <p role="alert">This device can&apos;t scan here. Type the code instead.</p> : null}
              </div>
            ) : <Button onClick={() => setScanning(true)}>Scan with camera</Button>}
            <form className="tf-setup-code" onSubmit={(event) => { event.preventDefault(); void confirm(code); }}>
              <input aria-label="Code on the label" value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="e.g. K7M2QX" autoCapitalize="characters" autoComplete="off" spellCheck={false} maxLength={16} />
              <Button type="submit" variant="primary" disabled={code.trim().length < 6} loading={busy === "confirm"}>Confirm</Button>
            </form>
          </Step>
        ) : null}
        {view.done ? <Step done title="Setup works">
          <p>Labels will print from Threadflo without anyone opening Bridge.</p>
        </Step> : null}
      </ol>
      {error ? <p className="tf-bridge-error" role="alert">{error}</p> : null}
    </section>
  );
}
