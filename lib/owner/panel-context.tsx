"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export type OwnerPanelKind = "product" | "customer" | "supplier" | "worker" | "job" | null;

export type OwnerPanelState = {
  kind: OwnerPanelKind;
  id: string | null;
};

type OwnerPanelContextValue = {
  panel: OwnerPanelState;
  openProduct: (id: string) => void;
  openCustomer: (id: string) => void;
  openSupplier: (id: string) => void;
  openWorker: (id: string) => void;
  openJob: (id: string) => void;
  closePanel: () => void;
};

const OwnerPanelContext = createContext<OwnerPanelContextValue | null>(null);

export function OwnerPanelProvider({ children }: { children: ReactNode }) {
  const [panel, setPanel] = useState<OwnerPanelState>({ kind: null, id: null });

  const openProduct = useCallback((id: string) => setPanel({ kind: "product", id }), []);
  const openCustomer = useCallback((id: string) => setPanel({ kind: "customer", id }), []);
  const openSupplier = useCallback((id: string) => setPanel({ kind: "supplier", id }), []);
  const openWorker = useCallback((id: string) => setPanel({ kind: "worker", id }), []);
  const openJob = useCallback((id: string) => setPanel({ kind: "job", id }), []);
  const closePanel = useCallback(() => setPanel({ kind: null, id: null }), []);

  const value = useMemo(
    () => ({ panel, openProduct, openCustomer, openSupplier, openWorker, openJob, closePanel }),
    [panel, openProduct, openCustomer, openSupplier, openWorker, openJob, closePanel],
  );

  return <OwnerPanelContext.Provider value={value}>{children}</OwnerPanelContext.Provider>;
}

export function useOwnerPanel() {
  const ctx = useContext(OwnerPanelContext);
  if (!ctx) {
    return {
      panel: { kind: null, id: null } as OwnerPanelState,
      openProduct: (_id: string) => undefined,
      openCustomer: (_id: string) => undefined,
      openSupplier: (_id: string) => undefined,
      openWorker: (_id: string) => undefined,
      openJob: (_id: string) => undefined,
      closePanel: () => undefined,
    };
  }
  return ctx;
}
