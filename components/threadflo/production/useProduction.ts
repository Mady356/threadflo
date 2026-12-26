"use client";
import { beginRefreshActivity } from "@/lib/pwa-refresh";
import { useStoreRecordRefresh } from "@/lib/use-store-record-refresh";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Job, Command, Stock } from "@/lib/production/workspace";
import { readCache, writeCache } from "@/lib/client-cache";
export type ProductionData = {
  account?: { advanceApplied?: number; recognised: number; paid: number; due: number; unknown: number } | null;
  directoryAvailable?: boolean;
  directoryWorkers?: any[];
  workTypes?: string[];
  draftCount?: number;
  requestCount?: number;
  requests?: any[];
  today?: string;
  timezone?: string;
  permissions?: { issue: boolean; receive: boolean; createWorker: boolean; account: boolean; recordPayment?: boolean; move?: boolean; approveRate?: boolean };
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
type HomeQuery = { query: string; filter: string; page: number; worker?: string; workType?: string; legacy?: boolean };
/** First page of a home view, cached per user, branch, filter and search. */
const homeCacheKey = (user: string, entity: string, page: HomeQuery) =>
  user && entity && page.page <= 1 ? `production-workers:v2:${user}:${entity}:${page.legacy ? "jobs" : "workers"}:${page.worker || ""}:${page.workType || "All"}:${page.filter}:${page.query}` : "";
export function useProduction(entity: string, user: string, home: HomeQuery) {
  const [data, setData] = useState<ProductionData | null>(null),
    [dataScope, setDataScope] = useState(""),
    [recovered, setRecovered] = useState<any>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [detailLoading, setDetailLoading] = useState(false),
    [uncertain, setUncertain] = useState(false),
    [status, setStatus] = useState("Loading…");
  const pending = useRef<{ entity: string; command: Command } | null>(null),
    lock = useRef(false),
    generation = useRef(0),
    focusedJob = useRef<string | null>(null),
    detailLoaded = useRef<string | null>(null),
    initializedScope = useRef(""),
    detailRequest = useRef(0),
    homeRef = useRef(home),
    lastHome = useRef("");
  homeRef.current = home;
  const cache = `threadflo:production-operation:v1:${user}:${entity}`;
  const load = useCallback(
    async (id?: string, requestedHome?: HomeQuery) => {
      const version = generation.current;
      focusedJob.current = id || null;
      const requestId = ++detailRequest.current;
      setDetailLoading(Boolean(id));
      if (!id) detailLoaded.current = null;
      const page = requestedHome || homeRef.current;
      try {
      const r = await fetch(
          id
            ? `/api/production/jobs/${encodeURIComponent(id)}?entity=${encodeURIComponent(entity)}`
            : `/api/production/home?entity=${encodeURIComponent(entity)}&filter=${encodeURIComponent(page.filter)}&q=${encodeURIComponent(page.query)}&cursor=${Math.max(0, page.page - 1) * 20}&view=${page.legacy ? "jobs" : "workers"}&worker=${encodeURIComponent(page.worker || "")}&type=${encodeURIComponent(page.workType || "All")}`,
          { cache: "no-store" },
        ),
        body = await r.json();
      if (!r.ok) throw Error(body.error || "Production unavailable");
      if (!id) writeCache(homeCacheKey(user, entity, page), body);
      if (version === generation.current && (id ? focusedJob.current === id : JSON.stringify(page) === JSON.stringify(homeRef.current))) {
        if (id) detailLoaded.current = id;
        setData((current) => {
          if (!id) {
            // A home request started before a job opened must not erase its custody/inspection rows.
            if (current && focusedJob.current && detailLoaded.current === focusedJob.current) {
              const active = current.jobs.find(job=>job.id===focusedJob.current);
              const jobs = [...body.jobs];
              if (active) { const index=jobs.findIndex(job=>job.id===active.id); if(index<0) jobs.push(active); else if(jobs[index].revision<=active.revision) jobs[index]=active; }
              const merge=(left:any[],right:any[])=>Array.from(new Map([...left,...right].map(row=>[row.id,row])).values());
              return {...current,...body,jobs,stocks:current.stocks,events:current.events,issues:current.issues,receipts:current.receipts,products:merge(current.products,body.products||[]),workers:merge(current.workers,body.workers||[])};
            }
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
            const directoryWorkers = new Map((current.directoryWorkers || []).map((worker: any) => [worker.id, worker]));
            for (const worker of body.directoryWorkers || []) directoryWorkers.set(worker.id, worker);
            return { ...current, ...body, jobs, directoryWorkers: Array.from(directoryWorkers.values()), workers: Array.from(workers.values()), products: Array.from(products.values()), stocks: Array.from(stocks.values()) };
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
      } finally { if(requestId === detailRequest.current) setDetailLoading(false); }
    },
    [entity, cache, user],
  );
  useStoreRecordRefresh(Boolean(entity && user && home.page <= 1), () => {
    if (!focusedJob.current && !lock.current && !pending.current && !status)
      void load().catch(() => { /* Keep the visible list until it can refresh. */ });
  });
  useEffect(() => {
    if (!entity || !user) {
      initializedScope.current = "";
      setData(null);
      setStatus("Opening workspace…");
      return;
    }
    const version = ++generation.current;
    // Suspense may replay effects when the camera chunk loads. Preserve the active job and form.
    if (initializedScope.current === cache) {
      void load(focusedJob.current || undefined).then(()=>{ if(version===generation.current) setStatus(""); }).catch(e=>{ if(version===generation.current) setError(e.message); });
      return ()=>{generation.current=version+1;};
    }
    initializedScope.current = cache;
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
    let live = true;
    const timer = window.setTimeout(() => {
      // A worker opened and closed within the debounce window starts no request.
      // Only show loading once the query actually starts.
      setStatus("Loading…");
      lastHome.current = key;
      void load(undefined, home).then(() => { if (live) setStatus(""); }).catch((e) => { if (live) { setStatus(""); setError(e.message); } });
    }, 200);
    return () => { live = false; window.clearTimeout(timer); };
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
  // One status read of the original operation, shortly after the failure so a request
  // still finishing on the server is not reported as unsaved.
  const savedOutcome = useCallback(async (body: { entity: string; command: Command }) => {
    try {
      await new Promise(resolve => setTimeout(resolve, 1200));
      const r = await fetch(`/api/production/workspace?entity=${encodeURIComponent(body.entity)}&operation=${encodeURIComponent(body.command.operationId)}`);
      const result = await r.json();
      return r.ok && (result.status === "committed" || result.status === "unresolved") ? result : { status: "unknown" };
    } catch {
      return { status: "unknown" };
    }
  }, []);
  // Reopened with an unconfirmed save: ask for its result once, before staff choose anything.
  const autoChecked = useRef("");
  useEffect(() => {
    const original = pending.current;
    if (!uncertain || !original || lock.current) return;
    const key = cache + ":" + original.command.operationId;
    if (autoChecked.current === key) return;
    autoChecked.current = key;
    const version = generation.current;
    setStatus("Checking whether it saved…");
    void savedOutcome(original).then((outcome) => {
      if (version !== generation.current || pending.current !== original) return;
      if (outcome.status === "committed") {
        pending.current = null;
        localStorage.removeItem(cache);
        setUncertain(false);
        setRecovered(outcome.result);
        setStatus("Saved");
        setError("");
        patchResult(outcome.result);
      } else {
        setStatus("Outcome uncertain");
        setError(outcome.status === "unresolved"
          ? "Not saved. Nothing from the earlier attempt was recorded. Retry identical request to send the same entry again."
          : "We could not confirm whether the earlier entry was saved. Check save status before doing anything else.");
      }
    });
  }, [uncertain, cache, savedOutcome, patchResult]);
  const activeScope = useRef(cache);
  activeScope.current = cache;
  const send = useCallback(
    async (body: { entity: string; command: Command }) => {
      if (lock.current) return null;
      lock.current = true;
      const endActivity = beginRefreshActivity();
      setBusy(true);
      setError("");
      setStatus("Saving…");
      // A posting outcome belongs to the business and user it was sent for. Reloading the same
      // workspace (a background refresh or an effect replayed when a lazy chunk such as the camera
      // loads) must never discard it: staff would be left on "Saving…" although the receipt was
      // recorded. Only a real scope change (another branch or user) drops the response.
      const sentScope = cache;
      const current = () => activeScope.current === sentScope;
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
        if (!current()) return null;
        if (!r.ok) {
          if (r.status >= 400 && r.status < 500) {
            pending.current = null;
            localStorage.removeItem(cache);
            setUncertain(false);
            setStatus("Not recorded");
            // Another screen changed the job first. Read it so staff are told what happened
            // and the view stops showing the old state.
            if (r.status === 409 && body.command.id) {
              const latest = await fetch(`/api/production/workspace?entity=${encodeURIComponent(body.entity)}&id=${encodeURIComponent(body.command.id)}`)
                .then((x) => (x.ok ? x.json() : null)).catch(() => null);
              const current = latest?.job || latest;
              if (current?.id === body.command.id) {
                await load(current.id).catch(() => undefined);
                throw Error(body.command.action === "receive" && current.status === "completed"
                  ? "Already received on another screen. Nothing was added by this attempt. Close this to see the recorded receipt."
                  : "This job was changed on another screen. Nothing was added by this attempt. Refresh the job and check the quantities before recording.");
              }
            }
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
        if (current()) {
          if (pending.current) {
            setUncertain(true);
            setStatus("Checking whether it saved…");
            autoChecked.current = cache + ":" + pending.current.command.operationId;
            // The connection failed or the server could not answer. Ask for the original
            // operation before telling staff anything, so they never guess.
            const outcome = await savedOutcome(pending.current);
            if (!current()) return null;
            if (outcome.status === "committed") {
              pending.current = null;
              localStorage.removeItem(cache);
              setUncertain(false);
              setRecovered(outcome.result);
              setStatus("Saved");
              setError("");
              patchResult(outcome.result);
              await load(outcome.result?.job?.id).catch((err)=>setError(`Saved, but current stock could not refresh: ${err.message}`));
              return outcome.result;
            }
            setStatus("Outcome uncertain");
            setError(outcome.status === "unresolved"
              ? "Not saved. Nothing from this attempt was recorded. Retry identical request to send the same entry again."
              : "Connection lost. We could not confirm whether this was saved. Check save status before doing anything else.");
          } else setError(e instanceof Error ? e.message : "Could not record");
        }
        return null;
      } finally {
        lock.current = false;
        endActivity();
        if (current()) setBusy(false);
      }
    },
    [cache, patchResult, load, savedOutcome],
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
          "Not saved yet. Nothing from the original attempt is recorded. Retry identical request to send the same entry again.",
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
    pendingCommand: pending.current?.command,
    error,
    busy,
    detailLoading,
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
