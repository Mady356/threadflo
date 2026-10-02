"use client";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/lib/auth";

export type Bootstrap = {
  user: { id: string; role: string };
  business: { id: string; name: string; is_demo?: boolean };
  entities: Array<{ id: string; name: string; entity_type?: string; gstin?: string }>;
  locations: Array<{ id: string; name: string; company_entity_id: string; location_type?: string }>;
  activeEntityId: string;
};
type Value = { data: Bootstrap | null; loading: boolean; error: string; setActiveEntityId: (id: string) => void; retry: () => void };
const Context = createContext<Value | null>(null);

export function WorkspaceBootstrapProvider({ children }: { children: React.ReactNode }) {
  const auth=useAuth();
  return <AccountBootstrapProvider key={`${auth.user?.id || ''}:${auth.user?.businessId || ''}`}>{children}</AccountBootstrapProvider>;
}

function AccountBootstrapProvider({ children }: { children: React.ReactNode }) {
  const auth = useAuth();
  const userId = auth.user?.id, businessId = auth.user?.businessId;
  const [data, setData] = useState<Bootstrap | null>(null), [error, setError] = useState(""), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (auth.status !== "authenticated" || !userId || !businessId) return;
    let live = true;
    setError("");
    void fetch("/api/workspace/bootstrap", { cache: "no-store", credentials: "include" })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error || "Workspace unavailable");
        if (!live) return;
        const key = `threadflo:active-entity:${userId}:${businessId}`;
        const remembered = sessionStorage.getItem(key);
        body.activeEntityId = body.entities.some((entity: { id: string }) => entity.id === remembered)
          ? remembered : body.activeEntityId;
        setData(body);
      })
      .catch((reason) => { if (live) setError(reason instanceof Error ? reason.message : "Workspace unavailable"); });
    return () => { live = false; };
  }, [auth.status, userId, businessId, attempt]);
  const value = useMemo<Value>(() => ({
    data,
    loading: auth.status === "authenticated" && !data && !error,
    error,
    setActiveEntityId: (id) => setData((current) => {
      if (!current || !current.entities.some((entity) => entity.id === id)) return current;
      try { sessionStorage.setItem(`threadflo:active-entity:${userId}:${businessId}`, id); } catch {}
      return { ...current, activeEntityId: id };
    }),
    retry: () => { setData(null); setAttempt((value) => value + 1); },
  }), [data, error, auth.status, userId, businessId]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useWorkspaceBootstrap() {
  const value = useContext(Context);
  if (!value) throw Error("useWorkspaceBootstrap must be used inside WorkspaceBootstrapProvider");
  return value;
}
