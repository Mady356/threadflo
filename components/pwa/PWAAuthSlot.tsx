"use client";

import { createContext, useContext } from "react";

export const PWAAuthSlotContext = createContext<((node: HTMLDivElement | null) => void) | null>(null);

export function PWAAuthSlot() {
  const setSlot = useContext(PWAAuthSlotContext);
  return setSlot ? <div className="tf-auth-pwa" ref={setSlot} /> : null;
}
