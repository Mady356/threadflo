"use client";

import { useState } from "react";
import {
  requestBridgePrint,
  type BridgePrintRequest,
} from "@/lib/bridge/client";

/**
 * Drop-in "Print labels" action for Threadflo screens. Sends the job to
 * Threadflo Bridge, which prints it on the business's label printer in the
 * background — nobody needs to have Bridge open.
 */
export function PrintLabelsButton({
  request,
  label = "Print labels",
  className = "tf-button tf-primary",
  disabled = false,
}: {
  request: () => BridgePrintRequest | null;
  label?: string;
  className?: string;
  disabled?: boolean;
}) {
  const [state, setState] = useState<{
    kind: "idle" | "sending" | "sent" | "error";
    message?: string;
    code?: string;
    jobId?: string;
  }>({ kind: "idle" });
  const send = async () => {
    const input = request();
    if (!input) return;
    setState({ kind: "sending" });
    const res = await requestBridgePrint(input);
    if (res.ok)
      setState({
        kind: "sent",
        jobId: res.data.id,
        message:
          res.data.status === "held"
            ? "Waiting for someone to press Print in Bridge."
            : res.data.duplicate
              ? "Already sent to the printer."
              : `${res.data.quantity} label${res.data.quantity === 1 ? "" : "s"} sent to the printer.`,
      });
    else setState({ kind: "error", message: res.error, code: res.code });
  };
  return (
    <span style={{ display: "inline-flex", flexDirection: "column", gap: 4 }}>
      <button
        type="button"
        className={className}
        onClick={send}
        disabled={disabled || state.kind === "sending"}
      >
        {state.kind === "sending" ? "Sending…" : label}
      </button>
      {state.kind === "sent" ? (
        <small role="status">
          {state.message} Check the queue in the installed Threadflo Bridge app.
        </small>
      ) : null}
      {state.kind === "error" ? (
        <small role="alert">
          {state.message}
          {state.code === "no_printer" ? (
            <>
              {" "}
              <a
                href="/more/settings/bridge"
                style={{ textDecoration: "underline" }}
              >
                Connect a shop computer
              </a>
              , then add its printer in Threadflo Bridge.
            </>
          ) : null}
        </small>
      ) : null}
    </span>
  );
}
