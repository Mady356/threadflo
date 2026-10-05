"use client";
import { useEffect, useRef } from "react";
export type AnalysisStatus = {
  id: string;
  status: string;
  stage: string;
  workerAvailable?:boolean;
  suggestionCount?:number;
  reviewedCount?:number;
  current_profile_revision?: number;
  result?: { stages?: { id: string; status: string; error?: string }[] };
};
/** Status-only polling; never starts inference and never replaces editor state. */
export function useAnalysisStatus(
  runId: string | undefined,
  onStatus: (status: AnalysisStatus) => void,
  onError: (error: Error) => void,
  retry = 0,
) {
  const callbacks = useRef({ onStatus, onError });
  callbacks.current = { onStatus, onError };
  useEffect(() => {
    if (!runId) return;
    let disposed = false,
      inFlight = false,
      terminal = false,
      delay = 1500,
      timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const poll = async () => {
      if (
        disposed ||
        inFlight ||
        terminal ||
        document.hidden ||
        !navigator.onLine
      )
        return;
      inFlight = true;
      try {
        const r = await fetch(
          `/api/capture/runs/${encodeURIComponent(runId)}`,
          { cache: "no-store", signal: controller.signal },
        );
        if (!r.ok)
          throw Error("Analysis status unavailable. Your photo is retained.");
        const status = (await r.json()) as AnalysisStatus;
        if (disposed) return;
        if (typeof status.status !== "string")
          throw Error("Invalid analysis status");
        terminal = ["completed", "failed", "stale", "cancelled"].includes(
          status.status,
        );
        callbacks.current.onStatus(status);
      } catch (e) {
        if (!disposed)
          callbacks.current.onError(
            e instanceof Error ? e : Error("Status unavailable"),
          );
      } finally {
        inFlight = false;
        if (!disposed && !terminal) {
          delay = Math.min(10000, Math.round(delay * 1.5));
          timer = setTimeout(() => void poll(), delay);
        }
      }
    };
    const resume = () => {
      clearTimeout(timer);
      void poll();
    };
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);
    void poll();
    return () => {
      disposed = true;
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [runId, retry]);
}
