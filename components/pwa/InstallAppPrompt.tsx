"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Download, X } from "lucide-react";
import { readStorageWithLegacy } from "@/lib/branding";

type InstallEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const DISMISS_KEY = "threadflo:install-dismissed";
const InstallContext = createContext<{
  available: boolean;
  installed: boolean;
  instructions: string;
  install: () => Promise<void>;
} | null>(null);

export function InstallAppPrompt({ children, allowPrompt, portal }: { children: React.ReactNode; allowPrompt: boolean; portal: HTMLDivElement | null }) {
  const [event, setEvent] = useState<InstallEvent | null>(null);
  const [dismissed, setDismissed] = useState(true);
  const [installed, setInstalled] = useState(false);
  const [platform, setPlatform] = useState<"apple" | "android" | "desktop">("desktop");

  useEffect(() => {
    const display = window.matchMedia("(display-mode: standalone)");
    const appleStandalone = (navigator as Navigator & { standalone?: boolean }).standalone;
    const sync = () => setInstalled(display.matches || Boolean(appleStandalone));
    const didInstall = () => { setInstalled(true); setEvent(null); };
    const beforeInstall = (next: Event) => {
      next.preventDefault();
      setEvent(next as InstallEvent);
    };
    const apple = /iPhone|iPad|iPod/i.test(navigator.userAgent)
      || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    setPlatform(apple ? "apple" : /Android/i.test(navigator.userAgent) ? "android" : "desktop");
    setDismissed(readStorageWithLegacy(DISMISS_KEY, ["satvaseekr-install-dismissed"]) === "true");
    sync();
    display.addEventListener("change", sync);
    window.addEventListener("beforeinstallprompt", beforeInstall);
    window.addEventListener("appinstalled", didInstall);
    return () => {
      display.removeEventListener("change", sync);
      window.removeEventListener("beforeinstallprompt", beforeInstall);
      window.removeEventListener("appinstalled", didInstall);
    };
  }, []);

  function dismiss() {
    setDismissed(true);
    try { localStorage.setItem(DISMISS_KEY, "true"); } catch { /* Storage is optional. */ }
  }

  async function install() {
    if (!event) return;
    setEvent(null);
    dismiss();
    try {
      await event.prompt();
      if ((await event.userChoice).outcome === "accepted") setInstalled(true);
    } catch {
      // The settings page continues to show the browser's installation steps.
    }
  }

  const instructions = platform === "apple"
    ? "Open this page in Safari. Tap Share, then Add to Home Screen. Turn on Open as Web App if shown, then tap Add."
    : platform === "android"
      ? "In Chrome, open the ⋮ menu, then tap Install app or Add to Home screen and follow the prompts."
      : "In Chrome or Edge, use the install icon in the address bar or open the browser menu and look for Install this site as an app.";

  const panel = allowPrompt && !dismissed && !installed && (event || platform === "apple") ? (
    <aside aria-label="Install threadflo" className="tf-pwa-panel tf-pwa-install max-w-sm rounded-2xl bg-card p-3 shadow-soft ring-1 ring-border">
      <div className="flex items-start gap-3">
        <div aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-sageSoft text-sageDark"><Download size={17} /></div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink">Install threadflo</p>
          <p className="mt-0.5 text-xs font-medium leading-5 text-muted">
            {event ? "Open threadflo from your home screen or desktop." : instructions}
          </p>
          {event && <button type="button" onClick={install} className="tf-button tf-primary mt-2">Install app</button>}
        </div>
        <button type="button" onClick={dismiss} aria-label="Dismiss install prompt" className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-surface text-muted ring-1 ring-border/60"><X size={15} /></button>
      </div>
    </aside>
  ) : null;

  return (
    <InstallContext.Provider value={{ available: Boolean(event), installed, instructions, install }}>
      {children}
      {portal ? createPortal(panel, portal) : panel}
    </InstallContext.Provider>
  );
}

export function InstallAppSettings() {
  const install = useContext(InstallContext);
  if (!install) return null;
  return (
    <div className="space-y-3 px-4 py-4">
      <p>{install.installed ? "threadflo is installed." : install.instructions}</p>
      {!install.installed && install.available &&
        <button type="button" onClick={install.install} className="tf-button tf-primary">Install app</button>}
    </div>
  );
}
