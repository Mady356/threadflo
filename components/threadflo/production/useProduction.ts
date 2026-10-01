"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Job, Command, Stock } from "@/lib/production/workspace";
export type ProductionData = {
  jobs: Job[];
  legacy: { id: string; stage: string; status: string; product_id?: string }[];
  stocks: Stock[];
  products: any[];
  workers: any[];
  locations: any[];
  entities: any[];
  events: any[];
  moves: any[];
  receipts: any[];
  issues: any[];
};
export function useProduction(entity: string, user: string) {
  const [data, setData] = useState<ProductionData | null>(null),
    [dataScope, setDataScope] = useState(""),
    [recovered, setRecovered] = useState<any>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [uncertain, setUncertain] = useState(false),
    [status, setStatus] = useState("Loading…");
  const pending = useRef<{ entity: string; command: Command } | null>(null),
    lock = useRef(false),
    generation = useRef(0);
  const cache = `threadflo:production-operation:v1:${user}:${entity}`;
  const load = useCallback(
    async (id?: string) => {
      const version = generation.current;
      const r = await fetch(
          `/api/production/workspace?entity=${encodeURIComponent(entity)}${id ? `&id=${id}` : ""}`,
          { cache: "no-store" },
        ),
        body = await r.json();
      if (!r.ok) throw Error(body.error || "Production unavailable");
      if (version === generation.current) {
        setData(body);
        setDataScope(cache);
      }
      return body as ProductionData;
    },
    [entity, cache],
  );
  useEffect(() => {
    const version = ++generation.current;
    setData(null);
    setError("");
    setRecovered(null);
    setStatus("Loading…");
    try {
      pending.current = JSON.parse(localStorage.getItem(cache) || "null");
    } catch {
      pending.current = null;
    }
    setUncertain(Boolean(pending.current));
    void load()
      .then(() => {
        if (version === generation.current) setStatus("");
      })
      .catch((e) => {
        if (version !== generation.current) return;
        setError(e.message);
        setStatus("Unavailable");
      });
    return () => {
      generation.current = version + 1;
    };
  }, [cache, load]);
  const send = useCallback(
    async (body: { entity: string; command: Command }) => {
      if (lock.current) return null;
      lock.current = true;
      setBusy(true);
      setError("");
      setStatus("Saving…");
      const version = generation.current;
      try {
        // Persist the exact identity/body before sending; never a financial offline queue.
        localStorage.setItem(cache, JSON.stringify(body));
        pending.current = body;
        const r = await fetch("/api/production/workspace", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }),
          result = await r.json();
        if (version !== generation.current) return null;
        if (!r.ok) {
          if (r.status >= 400 && r.status < 500) {
            pending.current = null;
            localStorage.removeItem(cache);
            setUncertain(false);
            setStatus("Not recorded");
          } else {
            setUncertain(true);
            setStatus("Outcome uncertain");
          }
          throw Error(result.error || "Could not record");
        }
        pending.current = null;
        localStorage.removeItem(cache);
        setUncertain(false);
        setStatus("Saved");
        await load(result.job?.id).catch((e) =>
          setError(`Recorded, but refreshing failed: ${e.message}`),
        );
        return result;
      } catch (e) {
        if (version === generation.current) {
          if (pending.current) {
            setUncertain(true);
            setStatus("Outcome uncertain");
          }
          setError(e instanceof Error ? e.message : "Could not record");
        }
        return null;
      } finally {
        lock.current = false;
        if (version === generation.current) setBusy(false);
      }
    },
    [cache, load],
  );
  async function command(c: Command) {
    if (pending.current) {
      setError("Check the original save before submitting edited information.");
      return null;
    }
    if (!navigator.onLine) {
      setError("Not sent. Reconnect and try again; your entries are retained.");
      setStatus("Not sent");
      return null;
    }
    return send({ entity, command: c });
  }
  async function check() {
    if (!pending.current) return;
    const version = generation.current;
    setBusy(true);
    try {
      const r = await fetch(
          `/api/production/workspace?entity=${entity}&operation=${pending.current.command.operationId}`,
        ),
        body = await r.json();
      if (!r.ok) throw Error(body.error);
      if (version !== generation.current) return;
      if (body.status === "committed") {
        setRecovered(body.result);
        pending.current = null;
        localStorage.removeItem(cache);
        setUncertain(false);
        setStatus("Saved");
        setError("");
        await load(body.result.job?.id);
      } else
        setError(
          "No committed result yet. This does not prove failure. Check again or retry the identical operation.",
        );
      return body;
    } catch (e) {
      if (version === generation.current)
        setError(e instanceof Error ? e.message : "Status unavailable");
    } finally {
      if (version === generation.current) setBusy(false);
    }
  }
  return {
    data: dataScope === cache ? data : null,
    recovered,
    error,
    busy,
    uncertain,
    status,
    load,
    command,
    check,
    retry: async () => {
      const snapshot = pending.current;
      if (!snapshot) return null;
      const status = await check();
      if (!status || status.status === "committed")
        return status?.result || null;
      const result = await send(snapshot);
      if (result) setRecovered(result);
      return result;
    },
  };
}
