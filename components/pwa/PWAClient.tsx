"use client";

import { useEffect, useRef, useState } from "react";
import { InstallAppPrompt } from "@/components/pwa/InstallAppPrompt";
import { PWAUpdateBanner } from "@/components/pwa/PWAUpdateBanner";

export function PWAClient() {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const waitingWorkerRef = useRef<ServiceWorker | null>(null);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;

    let reloading = false;
    const onControllerChange = () => {
      if (reloading) return;
      reloading = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);

    navigator.serviceWorker.register("/sw.js").then((registration) => {
      if (registration.waiting && navigator.serviceWorker.controller) {
        waitingWorkerRef.current = registration.waiting;
        setUpdateAvailable(true);
      }
      registration.addEventListener("updatefound", () => {
        const newWorker = registration.installing;
        if (!newWorker) return;
        newWorker.addEventListener("statechange", () => {
          if (newWorker.state === "installed" && navigator.serviceWorker.controller) {
            waitingWorkerRef.current = newWorker;
            setUpdateAvailable(true);
          }
        });
      });
    }).catch(() => undefined);

    return () => navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
  }, []);

  const refresh = () => {
    if (!waitingWorkerRef.current) {
      window.location.reload();
      return;
    }
    waitingWorkerRef.current.postMessage({ type: "SKIP_WAITING" });
  };

  return (
    <>
      <InstallAppPrompt />
      <PWAUpdateBanner visible={updateAvailable} onRefresh={refresh} onDismiss={() => setUpdateAvailable(false)} />
    </>
  );
}
