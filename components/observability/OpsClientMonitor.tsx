"use client";

import { useEffect } from "react";

export function OpsClientMonitor() {
  useEffect(() => {
    let sent = 0;
    const report = (message: string) => {
      if (sent >= 3 || /ResizeObserver loop/i.test(message)) return;
      if (/postgres:\/\/|bearer\s+|eyJ[A-Za-z0-9_-]{8,}|@/.test(message)) return;
      sent += 1;
      void fetch("/api/observability/client-error", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: message.slice(0, 300), route: location.pathname, submissionId: crypto.randomUUID() }),
      }).catch(() => undefined);
    };
    const onError = (event: ErrorEvent) => report(String(event.message || "Something went wrong"));
    const onReject = (event: PromiseRejectionEvent) => report(event.reason instanceof Error ? event.reason.message : "Something went wrong");
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onReject);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onReject);
    };
  }, []);
  return null;
}
