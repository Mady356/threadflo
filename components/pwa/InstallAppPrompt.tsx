"use client";

import { useEffect, useState } from "react";
import { Download, X } from "lucide-react";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const DISMISS_KEY = "satvaseekr-install-dismissed";

function isStandalone() {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(display-mode: standalone)").matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
}

function isIosDevice() {
  if (typeof navigator === "undefined") return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

export function InstallAppPrompt() {
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [showIosHint, setShowIosHint] = useState(false);
  const [dismissed, setDismissed] = useState(true);

  useEffect(() => {
    const storedDismissed = window.localStorage.getItem(DISMISS_KEY) === "true";
    const standalone = isStandalone();
    setDismissed(storedDismissed || standalone);
    setShowIosHint(!storedDismissed && !standalone && isIosDevice());

    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      if (window.localStorage.getItem(DISMISS_KEY) === "true" || isStandalone()) return;
      setInstallEvent(event as BeforeInstallPromptEvent);
      setDismissed(false);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
  }, []);

  const dismiss = () => {
    window.localStorage.setItem(DISMISS_KEY, "true");
    setDismissed(true);
  };

  const install = async () => {
    if (!installEvent) return;
    await installEvent.prompt();
    const choice = await installEvent.userChoice;
    if (choice.outcome === "accepted" || choice.outcome === "dismissed") dismiss();
    setInstallEvent(null);
  };

  if (dismissed || (!installEvent && !showIosHint)) return null;

  return (
    <aside className="fixed bottom-4 right-4 z-40 max-w-sm rounded-2xl bg-card p-3 shadow-soft ring-1 ring-border">
      <div className="flex items-start gap-3">
        <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-sageSoft text-sageDark"><Download size={17} /></div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink">Install Satvaseekr</p>
          <p className="mt-0.5 text-xs font-medium leading-5 text-muted">
            {installEvent ? "Open Satvaseekr from your home screen or desktop." : "On iPhone/iPad, open Safari, tap Share, then Add to Home Screen."}
          </p>
          {installEvent && <button type="button" onClick={install} className="mt-2 min-h-9 rounded-xl bg-sage px-3 text-xs font-semibold text-white">Install app</button>}
        </div>
        <button type="button" onClick={dismiss} aria-label="Dismiss install prompt" className="grid h-8 w-8 place-items-center rounded-xl bg-surface text-muted ring-1 ring-border/60"><X size={15} /></button>
      </div>
    </aside>
  );
}
