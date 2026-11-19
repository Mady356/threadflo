"use client";
import { useEffect, useRef, useState } from "react";
import { retainedOrderRequestMatches } from "@/lib/threadflo/sales-order-fulfilment";
type Retained = {
  path: "/api/sales/orders/matches" | "/api/sales/visits";
  body: Record<string, unknown>;
};
/** Retains the exact consequential request before submission, including refresh. */
export function useOrderOperation(
  key: string,
  entity: string,
  order: string,
  onSuccess: (request: Retained, result: any) => void,
) {
  const [pending, setPending] = useState<Retained | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [ready, setReady] = useState(false);
  const lock = useRef(false),
    live = useRef(true),
    activeKey = useRef(key),
    success = useRef(onSuccess);
  activeKey.current = key;
  success.current = onSuccess;
  useEffect(() => {
    live.current = true;
    setReady(false);
    setPending(null);
    setError("");
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const saved = JSON.parse(raw);
        if (!retainedOrderRequestMatches(saved, entity, order)) throw Error();
        setPending(saved);
      }
      setReady(true);
    } catch {
      setError(
        "The original request could not be read. Resolve it before making another change.",
      );
    }
    return () => {
      live.current = false;
    };
  }, [key, entity, order]);
  async function run(next?: Retained) {
    if (lock.current || !ready || !live.current) return;
    const request = pending || next;
    if (!request) return;
    if (!retainedOrderRequestMatches(request, entity, order)) {
      setError("This request does not belong to the current order and store.");
      return;
    }
    const isCurrent = () => live.current && activeKey.current === key;
    try {
      localStorage.setItem(key, JSON.stringify(request));
    } catch {
      setError("Could not retain this request. Nothing was submitted.");
      return;
    }
    lock.current = true;
    setBusy(true);
    setPending(request);
    setError("");
    try {
      const response = await fetch(request.path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request.body),
        signal: AbortSignal.timeout(30000),
      });
      const body = await response.json();
      if (!response.ok) {
        if (
          body.outcome === "not_applied" ||
          [400, 401, 403].includes(response.status)
        ) {
          localStorage.removeItem(key);
          if (isCurrent()) setPending(null);
        }
        throw Error(body.error || "The result could not be confirmed.");
      }
      localStorage.removeItem(key);
      if (isCurrent()) {
        setPending(null);
        success.current(request, body);
      }
    } catch (e) {
      if (isCurrent())
        setError(
          e instanceof Error ? e.message : "The result could not be confirmed.",
        );
    } finally {
      lock.current = false;
      if (isCurrent()) setBusy(false);
    }
  }
  return { pending, busy, error, ready, run };
}
