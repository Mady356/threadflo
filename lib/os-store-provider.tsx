"use client";
import { Fragment, createContext, useCallback, useEffect, useState, type ComponentType } from "react";
import { useAuth } from "@/lib/auth";

/**
 * Lightweight host for the operational store. The store implementation
 * (lib/os-store.tsx with its seed data and domain logic) is loaded as a separate
 * chunk after sign-in instead of shipping with every page, including login.
 * Screens that call useOSStore() suspend until it is ready; screens that do not
 * use it render without waiting.
 */
export const OSStoreContext = createContext<unknown>(null);

type Runtime = ComponentType<{ onValue: (value: unknown) => void }>;
let resolveReady: () => void = () => undefined;
export const storeReady = new Promise<void>((resolve) => { resolveReady = resolve; });
let requestLoad: (() => void) | null = null;
let loadRequested = false;

/** Called by a screen that needs the store before the background load started. */
export function requestStoreLoad() {
  loadRequested = true;
  requestLoad?.();
}

export function OSStoreProvider({ children }: { children: React.ReactNode }) {
  const auth = useAuth();
  const [runtime, setRuntime] = useState<Runtime | null>(null);
  const [published, publish] = useState<{scope:string;value:unknown}|null>(null);
  const account = `${auth.user?.id || auth.status}:${auth.user?.businessId || ''}`;
  const value = published?.scope === account ? published.value : null;
  const setValue = useCallback((value:unknown)=>publish({scope:account,value}),[account]);
  useEffect(() => {
    let live = true;
    const load = () => {
      void import("@/lib/os-store").then((module) => {
        if (live) setRuntime(() => module.OSStoreRuntime as Runtime);
      });
    };
    requestLoad = load;
    if (loadRequested || auth.status === "authenticated") load();
    return () => {
      live = false;
      if (requestLoad === load) requestLoad = null;
    };
  }, [auth.status]);
  useEffect(() => {
    if (value) resolveReady();
  }, [value]);
  const Runtime = runtime;
  // Keyed like the previous provider so screens reset when the account changes.

  return (
    <OSStoreContext.Provider value={value}>
      <Fragment key={`screens:${account}`}>{children}</Fragment>
      {Runtime ? <Runtime key={`store:${account}`} onValue={setValue} /> : null}
    </OSStoreContext.Provider>
  );
}
