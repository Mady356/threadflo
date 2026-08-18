"use client";

import { useEffect, useState } from "react";

export type WorkerFormMode = "laptop" | "phone";

export const WORKER_FORM_MODE_STORAGE_KEY = "satvaseekr-worker-form-mode";
const WORKER_FORM_MODE_EVENT = "satvaseekr-worker-form-mode-change";

function normalizeWorkerFormMode(value: unknown): WorkerFormMode | null {
  return value === "phone" || value === "laptop" ? value : null;
}

function defaultWorkerFormMode(): WorkerFormMode {
  if (typeof window === "undefined") return "laptop";
  const stored = normalizeWorkerFormMode(window.localStorage.getItem(WORKER_FORM_MODE_STORAGE_KEY));
  if (stored) return stored;
  return window.matchMedia?.("(max-width: 767px)").matches ? "phone" : "laptop";
}

export function useWorkerFormMode() {
  const [mode, setModeState] = useState<WorkerFormMode>("laptop");
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setModeState(defaultWorkerFormMode());
    setHydrated(true);

    const sync = (event: Event) => {
      const next = event instanceof CustomEvent
        ? normalizeWorkerFormMode(event.detail)
        : normalizeWorkerFormMode(window.localStorage.getItem(WORKER_FORM_MODE_STORAGE_KEY));
      if (next) setModeState(next);
    };

    window.addEventListener(WORKER_FORM_MODE_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(WORKER_FORM_MODE_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const setMode = (next: WorkerFormMode) => {
    setModeState(next);
    try {
      window.localStorage.setItem(WORKER_FORM_MODE_STORAGE_KEY, next);
      window.dispatchEvent(new CustomEvent(WORKER_FORM_MODE_EVENT, { detail: next }));
    } catch {
      // Form mode is a UI preference. If storage is unavailable, the active session can still switch.
    }
  };

  return { mode, setMode, hydrated, isPhoneMode: mode === "phone" };
}
