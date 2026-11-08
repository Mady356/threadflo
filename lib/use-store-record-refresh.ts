"use client";

import { useEffect, useRef } from "react";

const REFRESH_INTERVAL_MS = 30_000;

/** Revalidate shared lists when a device returns or while the list is open. */
export function useStoreRecordRefresh(enabled: boolean, refresh: () => void) {
  const callback = useRef(refresh);
  useEffect(() => { callback.current = refresh; }, [refresh]);

  useEffect(() => {
    if (!enabled) return;
    let lastRefresh = Date.now();
    function revalidate() {
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      const now = Date.now();
      if (now - lastRefresh < 1000) return;
      lastRefresh = now;
      callback.current();
    }

    const interval = window.setInterval(revalidate, REFRESH_INTERVAL_MS);
    window.addEventListener("focus", revalidate);
    window.addEventListener("online", revalidate);
    window.addEventListener("pageshow", revalidate);
    document.addEventListener("visibilitychange", revalidate);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", revalidate);
      window.removeEventListener("online", revalidate);
      window.removeEventListener("pageshow", revalidate);
      document.removeEventListener("visibilitychange", revalidate);
    };
  }, [enabled]);
}
