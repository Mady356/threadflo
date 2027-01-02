"use client";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/lib/auth";
import { readCache, writeCache } from "@/lib/client-cache";

export type Bootstrap = {
  user: { id: string; role: string };
  business: { id: string; name: string; is_demo?: boolean };
  entities: Array<{ id: string; name: string; entity_type?: string; gstin?: string; default_godown_id?: string | null }>;
  locations: Array<{ id: string; name: string; company_entity_id: string; location_type?: string }>;
  activeEntityId: string;
  /** Server-side switches. `ask` is true only when the server has Ask switched on; `startFromFiles` only when importing from the shop's own file is; `shopOrders` only when a connected online shop's orders are read. */
  flags?: { ask?: boolean; startFromFiles?: boolean; shopOrders?: boolean };
  /** Branches where the in-app checks are switched on. Absent means none. */
  checksOn?: string[];
  /** Agents on a shop's connections (lib/connection-agents). `on`: the ones switched on. `lists`: for an owner or admin, the connections that have a list of them. Absent means none is released. */
  agents?: { on: string[]; lists: string[] };
  /** Present only when this business has the WhatsApp part: which of the other parts it uses. */
  whatsapp?: { purchase: boolean; production: boolean; sales: boolean };
  /** True only when this business can send picks. */
  picks?: boolean;
  /** True for an owner or admin of a business that may have the online agent: an item then asks whether shoppers wanted it while it was sold out. */
  askedOnline?: boolean;
};
type Value = { data: Bootstrap | null; loading: boolean; error: string; setActiveEntityId: (id: string) => void; retry: () => void; refresh: () => void };
const Context = createContext<Value | null>(null);

type BootstrapResponse = { ok: boolean; status: number; body: any };
const readBootstrap = () => fetch("/api/workspace/bootstrap", { cache: "no-store", credentials: "include" })
  .then(async (response): Promise<BootstrapResponse> => ({ ok: response.ok, status: response.status, body: await response.json() }));
/**
 * A signed-in page load asks for its workspace while the session check is still running,
 * instead of after it. Nothing is shown from this answer until the session check has
 * identified the user, and it is used only if the server answered for that same user and
 * business. Any other answer, including a refused one, is dropped and asked again as before.
 */
let early: { at: number; response: Promise<BootstrapResponse | null> } | null = null;
if (typeof window !== "undefined") {
  try {
    const signedIn = /(?:^|;\s*)sb-[^=;]*-auth-token/.test(document.cookie);
    const authPage = /^\/(?:login|signup|auth|join|logout|legal|welcome)(?:\/|$)/.test(window.location.pathname);
    if (signedIn && !authPage) early = { at: Date.now(), response: readBootstrap().catch(() => null) };
  } catch { /* Cookies may be unavailable. */ }
}
function takeEarlyBootstrap() {
  const taken = early;
  early = null;
  return taken && Date.now() - taken.at < 15000 ? taken.response : null;
}

export function WorkspaceBootstrapProvider({ children }: { children: React.ReactNode }) {
  const auth=useAuth();
  return <AccountBootstrapProvider key={`${auth.user?.id || ''}:${auth.user?.businessId || ''}`}>{children}</AccountBootstrapProvider>;
}

function AccountBootstrapProvider({ children }: { children: React.ReactNode }) {
  const auth = useAuth();
  const userId = auth.user?.id, businessId = auth.user?.businessId;
  const { refreshSession } = auth;
  const verifyScope = auth.user?.source === "supabase";
  const cacheKey = userId && businessId ? `bootstrap:${userId}:${businessId}` : "";
  // Render the last known workspace for this account at once; the request below refreshes it.
  const [data, setData] = useState<Bootstrap | null>(() => {
    const cached = readCache<Bootstrap>(cacheKey);
    if (!cached) return null;
    try {
      const remembered = sessionStorage.getItem(`threadflo:active-entity:${userId}:${businessId}`);
      if (remembered && cached.entities.some((entity) => entity.id === remembered)) return { ...cached, activeEntityId: remembered };
    } catch {}
    return cached;
  }), [error, setError] = useState(""), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (auth.status !== "authenticated" || !userId || !businessId) return;
    let live = true;
    setError("");
    const handed = attempt === 0 && verifyScope ? takeEarlyBootstrap() : null;
    void (handed
      ? handed.then((answer) => answer?.ok && answer.body?.user?.id === userId && answer.body?.business?.id === businessId ? answer : readBootstrap())
      : readBootstrap())
      .then(async (response) => {
        const body = response.body;
        if (!response.ok) {
          // Revoked access must not leave a cached workspace on screen.
          if (live && (response.status === 401 || response.status === 403)) setData(null);
          throw Error(body.error || "Workspace unavailable");
        }
        if (!live) return;
        if (verifyScope && (body.user?.id !== userId || body.business?.id !== businessId)) {
          setData(null);
          void refreshSession();
          throw Error("The active workspace changed. Reopen the workspace to continue.");
        }
        writeCache(cacheKey, body);
        const key = `threadflo:active-entity:${userId}:${businessId}`;
        setData((current) => {
          let remembered: string | null = null;
          try { remembered = sessionStorage.getItem(key); } catch {}
          // Keep a branch chosen while the refresh was in flight, if it still exists.
          const wanted = current?.activeEntityId || remembered;
          const activeEntityId = body.entities.some((entity: { id: string }) => entity.id === wanted) ? wanted : body.activeEntityId;
          if (current && current.activeEntityId === activeEntityId && JSON.stringify(current) === JSON.stringify({ ...body, activeEntityId })) return current;
          return { ...body, activeEntityId };
        });
      })
      .catch((reason) => { if (live) setError(reason instanceof Error ? reason.message : "Workspace unavailable"); });
    return () => { live = false; };
  }, [auth.status, userId, businessId, attempt, cacheKey, refreshSession, verifyScope]);
  const value = useMemo<Value>(() => ({
    data,
    loading: auth.status === "authenticated" && !data && !error,
    // A failed background refresh keeps the cached workspace usable.
    error: data ? "" : error,
    setActiveEntityId: (id) => setData((current) => {
      if (!current || !current.entities.some((entity) => entity.id === id)) return current;
      try { sessionStorage.setItem(`threadflo:active-entity:${userId}:${businessId}`, id); } catch {}
      return { ...current, activeEntityId: id };
    }),
    retry: () => { setData(null); setAttempt((value) => value + 1); },
    refresh: () => setAttempt((value) => value + 1),
  }), [data, error, auth.status, userId, businessId]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useWorkspaceBootstrap() {
  const value = useContext(Context);
  if (!value) throw Error("useWorkspaceBootstrap must be used inside WorkspaceBootstrapProvider");
  return value;
}
