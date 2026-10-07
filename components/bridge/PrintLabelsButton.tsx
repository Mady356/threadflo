"use client";

import { useState } from "react";
import { bridgeUrl } from "@/lib/bridge/host";
import { requestBridgePrint, type BridgePrintRequest } from "@/lib/bridge/client";

/**
 * Drop-in "Print labels" action for Threadflo screens. Sends the job to
 * Threadflo Bridge, which prints it on the business's label printer in the
 * background — nobody needs to have Bridge open.
 */
export function PrintLabelsButton({ request, label = "Print labels", className = "tf-button tf-primary" }: { request: () => BridgePrintRequest | null; label?: string; className?: string }) {
  const [state, setState] = useState<{ kind: "idle" | "sending" | "sent" | "error"; message?: string; code?: string; jobId?: string }>({ kind: "idle" });
  const send = async () => {
    const input = request();
    if (!input) return;
    setState({ kind: "sending" });
    const res = await requestBridgePrint(input);
    if (res.ok) setState({ kind: "sent", jobId: res.data.id, message: res.data.status === "held" ? "Waiting for someone to press Print in Bridge." : res.data.duplicate ? "Already sent to the printer." : `${res.data.quantity} label${res.data.quantity === 1 ? "" : "s"} sent to the printer.` });
    else setState({ kind: "error", message: res.error, code: res.code });
  };
  return (
    <span style={{ display: "inline-flex", flexDirection: "column", gap: 4 }}>
      <button type="button" className={className} onClick={send} disabled={state.kind === "sending"}>{state.kind === "sending" ? "Sending…" : label}</button>
      {state.kind === "sent" ? <small role="status">{state.message} <a href={bridgeUrl(`/print-requests/${state.jobId}`)} target="_blank" rel="noreferrer" style={{ textDecoration: "underline" }}>Track</a></small> : null}
      {state.kind === "error" ? <small role="alert">{state.message}{state.code === "no_printer" ? <> <a href={bridgeUrl("/printers")} target="_blank" rel="noreferrer" style={{ textDecoration: "underline" }}>Set up a printer</a></> : null}</small> : null}
    </span>
  );
}
