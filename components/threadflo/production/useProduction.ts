"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Job, Command, Stock } from "@/lib/production/workspace";
import { readCache, writeCache } from "@/lib/client-cache";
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
  counts?: Record<string, number>;
  total?: number;
  nextCursor?: string | null;
};
type HomeQuery = { query: string; filter: string; page: number };
/** First page of a home view, cached per user, branch, filter and search. */
const homeCacheKey = (user: string, entity: string, page: HomeQuery) =>
  user && entity && page.page <= 1 ? `production-home:${user}:${entity}:${page.filter}:${page.query}` : "";
export function useProduction(entity: string, user: string, home: HomeQuery) {
  const [data, setData] = useState<ProductionData | null>(null),
    [dataScope, setDataScope] = useState(""),
    [recovered, setRecovered] = useState<any>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [uncertain, setUncertain] = useState(false),
    [status, setStatus] = useState("Loading…");
  const pending = useRef<{ entity: string; command: Command } | null>(null),
    lock = useRef(false),
    generation = useRef(0),
    homeRef = useRef(home),
    lastHome = useRef("");
  homeRef.current = home;
  const cache = `threadflo:production-operation:v1:${user}:${entity}`;
  const load = useCallback(
    async (id?: string, requestedHome?: HomeQuery) => {
      const version = generation.current;
      const page = requestedHome || homeRef.current;
      const r = await fetch(
          id
            ? `/api/production/jobs/${encodeURIComponent(id)}?entity=${encodeURIComponent(entity)}`
            : `/api/production/home?entity=${encodeURIComponent(entity)}&filter=${encodeURIComponent(page.filter)}&q=${encodeURIComponent(page.query)}&cursor=${Math.max(0, page.page - 1) * 20}`,
          { cache: "no-store" },
        ),
        body = await r.json();
      if (!r.ok) throw Error(body.error || "Production unavailable");
      if (!id) writeCache(homeCacheKey(user, entity, page), body);
      if (version === generation.current) {
        setData((current) => {
          if (!id) {
            if (page.page <= 1 || !current) return body;
            const jobs = [...current.jobs];
            for (const row of body.jobs || []) {
              const index = jobs.findIndex((job) => job.id === row.id);
              if (index >= 0) jobs[index] = row;
              else jobs.push(row);
            }
            const workers = new Map(current.workers.map((worker) => [worker.id, worker]));
            for (const worker of body.workers || []) workers.set(worker.id, worker);
            const products = new Map(current.products.map((row) => [row.id, row]));
            for (const row of body.products || []) products.set(row.id, row);
            const stocks = new Map(current.stocks.map((row) => [row.id, row]));
            for (const row of body.stocks || []) stocks.set(row.id, row);
            return { ...current, ...body, jobs, workers: Array.from(workers.values()), products: Array.from(products.values()), stocks: Array.from(stocks.values()) };
          }
          if (!current) return body;
          const jobs = [...current.jobs];
          const index = jobs.findIndex((job) => job.id === body.job?.id);
          if (body.job && index >= 0) jobs[index] = body.job;
          else if (body.job) jobs.push(body.job);
          const merge = (left: any[], right: any[]) => {
            const rows = new Map(left.map((row) => [row.id, row]));
            right.forEach((row) => rows.set(row.id, row));
            return Array.from(rows.values());
          };
          return {
            ...current,
            ...body,
            jobs,
            products: merge(current.products, body.products || []),
            workers: merge(current.workers, body.workers || []),
            stocks: body.stocks || [],
          };
        });
        setDataScope(cache);
      }
      return body as ProductionData;
    },
    [entity, cache, user],
  );
  useEffect(() => {
    if (!entity || !user) {
      setData(null);
      setStatus("Opening workspace…");
      return;
    }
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
    const initial = homeRef.current;
    lastHome.current = JSON.stringify(initial);
    const cached = readCache<ProductionData>(homeCacheKey(user, entity, initial));
    if (cached) {
      // Usable immediately; the request below replaces it with current data.
      setData(cached);
      setDataScope(cache);
      setStatus("");
    }
    void load(undefined, initial)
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
  }, [cache, load, entity, user]);
  useEffect(() => {
    if (dataScope !== cache) return;
    const key = JSON.stringify(home);
    if (lastHome.current === key) return;
    const timer = window.setTimeout(() => {
      lastHome.current = key;
      setStatus("Loading…");
      void load(undefined, home).then(() => setStatus("")).catch((e) => setError(e.message));
    }, 200);
    return () => window.clearTimeout(timer);
  }, [cache, dataScope, home, load]);
  const patchResult = useCallback((result: any) => {
    setData((current) => {
      if (!current) return current;
      let jobs = [...current.jobs];
      if (result.job) {
        const index = jobs.findIndex((job) => job.id === result.job.id);
        if (result.job.status === "discarded") jobs = jobs.filter((job) => job.id !== result.job.id);
        else if (index >= 0) jobs[index] = result.job;
        else jobs.unshift(result.job);
      }
      const stocks = new Map(current.stocks.map((stock) => [stock.id, stock]));
      for (const change of result.stockChanges || []) stocks.set(change.after.id, change.after);
      const workers = result.worker
        ? [result.worker, ...current.workers.filter((worker) => worker.id !== result.worker.id)]
        : current.workers;
      return {
        ...current,
        jobs,
        workers,
        stocks: Array.from(stocks.values()),
        events: result.operation ? [...current.events.filter(event => event.id !== result.operationId), { id: result.operationId, event_type: result.operation.action, event_data: result.operation, created_at: result.recordedAt }] : current.events,
        receipts: result.receipt ? [...current.receipts, result.receipt] : current.receipts,
        issues: result.issue ? [...current.issues, result.issue] : current.issues,
        moves: result.action === "move" ? [result, ...(current.moves || [])].slice(0, 20) : current.moves,
      };
    });
  }, []);
  const search = useCallback(async (
    kind: "stock" | "workers" | "products",
    params: Record<string, string> = {},
  ) => {
    const version=generation.current;
    const query = new URLSearchParams({ entity, ...params });
    const response = await fetch(`/api/production/${kind}/search?${query}`, { cache: "no-store" });
    const body = await response.json();
    if (!response.ok) throw Error(body.error || "Search unavailable");
    if(version!==generation.current)return body;
    setData((current) => {
      if (!current) return current;
      const merge = (left: any[], right: any[]) => {
        const rows = new Map(left.map((row) => [row.id, row]));
        right.forEach((row) => rows.set(row.id, row));
        return Array.from(rows.values());
      };
      return {
        ...current,
        stocks: merge(current.stocks, body.stocks || []),
        products: merge(current.products, body.products || []),
        workers: merge(current.workers, body.workers || []),
      };
    });
    return body;
  }, [entity]);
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
        patchResult(result);
        // New RPC responses include authoritative stock effects. Older databases
        // still refresh for correctness; deploy migration 048 to remove this wait.
        if (!Array.isArray(result.stockChanges)) {
          await load(result.job?.id || undefined).catch((e)=>setError(`Saved, but current stock could not refresh: ${e.message}`));
          // A newly created worker is not in the paginated home projection until
          // a job references it. Retain the authoritative command result.
          if (result.worker) patchResult(result);
        }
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
    [cache, patchResult,load],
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
        patchResult(body.result);
        await load(body.result?.job?.id).catch((e)=>setError(`Saved, but current stock could not refresh: ${e.message}`));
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
    search,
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
