/**
 * Persist Worker vs Owner workspace preference (independent of laptop/phone form mode).
 */
"use client";

import { useEffect, useState } from "react";

export type SatvaseekrWorkspace = "worker" | "owner";

export const WORKSPACE_STORAGE_KEY = "satvaseekr-workspace";
const WORKSPACE_EVENT = "satvaseekr-workspace-change";

function normalize(value: unknown): SatvaseekrWorkspace | null {
  return value === "worker" || value === "owner" ? value : null;
}

function defaultWorkspace(pathname?: string): SatvaseekrWorkspace {
  if (typeof window === "undefined") return "worker";
  if (pathname === "/owner" || pathname?.startsWith("/owner/")) return "owner";
  if (pathname === "/" || pathname?.startsWith("/my-work")) return "worker";
  const stored = normalize(window.localStorage.getItem(WORKSPACE_STORAGE_KEY));
  if (stored) return stored;
  return "worker";
}

export function useSatvaseekrWorkspace(pathname?: string) {
  const [workspace, setWorkspaceState] = useState<SatvaseekrWorkspace>("worker");
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setWorkspaceState(defaultWorkspace(pathname));
    setHydrated(true);
    const sync = (event: Event) => {
      const next = event instanceof CustomEvent
        ? normalize(event.detail)
        : normalize(window.localStorage.getItem(WORKSPACE_STORAGE_KEY));
      if (next) setWorkspaceState(next);
    };
    window.addEventListener(WORKSPACE_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(WORKSPACE_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, [pathname]);

  const setWorkspace = (next: SatvaseekrWorkspace) => {
    setWorkspaceState(next);
    try {
      window.localStorage.setItem(WORKSPACE_STORAGE_KEY, next);
      window.dispatchEvent(new CustomEvent(WORKSPACE_EVENT, { detail: next }));
    } catch {
      // preference only
    }
  };

  return { workspace, setWorkspace, hydrated, isOwnerWorkspace: workspace === "owner" };
}
