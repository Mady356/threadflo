/**
 * Client helpers for server-backed operational hydrate / demo persist.
 */
import type { TemporaryLocalData } from "@/services/data/temporaryLocalDataStore";

/** Browser-safe: only NEXT_PUBLIC_* is available. */
export function isServerBackedClient() {
  if (typeof window === "undefined") return false;
  if (process.env.NEXT_PUBLIC_OPERATIONAL_BACKEND === "supabase") return true;
  if (process.env.NEXT_PUBLIC_SATVASEEKR_APP_ENV === "demo") return true;
  return false;
}

export function isDemoClient() {
  return process.env.NEXT_PUBLIC_SATVASEEKR_APP_ENV === "demo";
}

async function fetchOperationalSnapshot(): Promise<{
  ok: boolean;
  source: "demo_snapshot" | "operational_query" | "none";
  data: TemporaryLocalData | null;
  complete?: boolean;
  error?: string;
}> {
  if (!isServerBackedClient()) return { ok: false, source: "none", data: null, error: "local_mode" };

  if (isDemoClient()) {
    const res = await fetch("/api/demo/seed?includePayload=1", { cache: "no-store", credentials: "include", signal: AbortSignal.timeout(30000) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, source: "demo_snapshot", data: null, error: String(json.error || res.statusText) };
    return { ok: true, source: "demo_snapshot", data: (json.payload as TemporaryLocalData) || null };
  }

  const res = await fetch("/api/operational/query", { cache: "no-store", credentials: "include", signal: AbortSignal.timeout(30000) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, source: "operational_query", data: null, error: String(json.error || res.statusText) };
  // Query route already maps to TemporaryLocalData-compatible snake_case fields.
  return {
    ok: true,
    source: "operational_query",
    data: (json.data as TemporaryLocalData) || null,
    complete: json.complete !== false,
  };
}

export async function persistDemoOperationalState(payload: TemporaryLocalData) {
  if (!isDemoClient()) return { ok: false as const, skipped: true as const };
  const res = await fetch("/api/demo/seed", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ action: "persist", payload }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false as const, error: String(json.error || "persist_failed") };
  return { ok: true as const, ...json };
}

export async function loadDemoSeedRemote(opts?: { force?: boolean }) {
  const res = await fetch("/api/demo/seed", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ action: "load", force: Boolean(opts?.force) }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false as const, error: String(json.error || "load_failed"), status: res.status };
  return { ok: true as const, ...json };
}

export async function resetDemoSeedRemote() {
  const res = await fetch("/api/demo/seed", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ action: "reset", confirm: true }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false as const, error: String(json.error || "reset_failed"), status: res.status };
  return { ok: true as const, ...json };
}

export async function validateDemoSeedRemote() {
  const res = await fetch("/api/demo/seed", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ action: "validate" }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false as const, error: String(json.error || "validate_failed") };
  return { ok: true as const, ...json };
}

export function clientOperationalMode(): "supabase" | "local" {
  return isServerBackedClient() ? "supabase" : "local";
}

type Snapshot=Awaited<ReturnType<typeof fetchOperationalSnapshot>>&{requestSeq:number};
const inFlight=new Map<string,Promise<Snapshot>>();
let requestSeq=0;
/**
 * Background loads for the same account share one request. A refresh after a commit passes
 * fresh: a request that started before the commit may not include it, so it is not reused.
 */
export function hydrateOperationalFromServer(scope="legacy",options?:{fresh?:boolean}) {
  let pending=options?.fresh?undefined:inFlight.get(scope);
  if(!pending){
    // Each request is numbered so a screen can ignore an answer older than one it already applied.
    const seq=++requestSeq;
    const request:Promise<Snapshot>=fetchOperationalSnapshot().then(result=>({...result,requestSeq:seq})).finally(()=>{if(inFlight.get(scope)===request)inFlight.delete(scope);});
    pending=request;inFlight.set(scope,request);
  }
  return pending;
}
