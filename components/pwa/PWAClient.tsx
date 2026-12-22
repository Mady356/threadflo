"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { InstallAppPrompt } from "@/components/pwa/InstallAppPrompt";
import { PWAAuthSlotContext } from "@/components/pwa/PWAAuthSlot";
import { OFFLINE_NOTES_ROUTE, PWAUpdateBanner } from "@/components/pwa/PWAUpdateBanner";
import { useOfflineNotes } from "@/components/pwa/useOfflineNotes";
import { useAuth } from "@/lib/auth";
import { hasRefreshActivity, subscribeRefreshActivity } from "@/lib/pwa-refresh";
import "./pwa.css";

// Transaction screens can have drafts or unresolved submissions that are not
// represented by a dirty input. Only these entry/settings screens can refresh.
const noActivity = () => false;
const REFRESH_ROUTES = new Set(["/", "/login", "/more", "/more/settings", "/more/settings/install", OFFLINE_NOTES_ROUTE]);

async function latestRelease(signal: AbortSignal) {
  const response = await fetch("/pwa/release", {
    cache: "no-store",
    credentials: "same-origin",
    redirect: "error",
    signal,
  });
  if (!response.ok || !response.headers.get("Content-Type")?.startsWith("application/json")) {
    throw new Error("Release check unavailable");
  }
  const { releaseId } = await response.json();
  if (typeof releaseId !== "string" || !releaseId) throw new Error("Missing release identifier");
  return releaseId;
}

function isStaticScript(target: EventTarget | null): target is HTMLScriptElement {
  if (!(target instanceof HTMLScriptElement) || !target.src) return false;
  const url = new URL(target.src);
  return url.origin === location.origin && url.pathname.startsWith("/_next/static/");
}

export function PWAClient({ children, releaseId }: { children: React.ReactNode; releaseId: string }) {
  const pathname = usePathname();
  const [authSlot, setAuthSlot] = useState<HTMLDivElement | null>(null);
  const operationInProgress = useSyncExternalStore(subscribeRefreshActivity, hasRefreshActivity, noActivity);
  const dirtyPath = useRef<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [latest, setLatest] = useState<string | null>(null);
  const [missingChunk, setMissingChunk] = useState(false);
  const [hiddenUpdate, setHiddenUpdate] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [failure, setFailure] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const refreshCheck = useRef<AbortController | null>(null);
  const { status, user } = useAuth();
  const signedInBusiness = status === "authenticated" ? user?.businessId ?? null : null;
  const { notes: offlineNotes } = useOfflineNotes(signedInBusiness);
  const [notesHiddenAt, setNotesHiddenAt] = useState<number | null>(null);

  useEffect(() => {
    dirtyPath.current = null;
    setDirty(false);
    const changed = (event: Event) => {
      if (!(event.target instanceof HTMLElement) || !event.target.closest("form, [contenteditable]")) return;
      dirtyPath.current = pathname;
      setDirty(true);
    };
    document.addEventListener("input", changed, true);
    document.addEventListener("submit", changed, true);
    return () => {
      document.removeEventListener("input", changed, true);
      document.removeEventListener("submit", changed, true);
    };
  }, [pathname]);

  useEffect(() => {
    let active = true;
    let pending: AbortController | null = null;
    const check = () => {
      if (!navigator.onLine || document.visibilityState !== "visible" || pending) return;
      const controller = new AbortController();
      pending = controller;
      const timeout = setTimeout(() => controller.abort(), 8000);
      void latestRelease(controller.signal).then((next) => {
        if (active) setLatest(next === releaseId ? null : next);
      }).catch(() => {
        // Keep the current release and any existing update notice until a check succeeds.
      }).finally(() => {
        clearTimeout(timeout);
        pending = null;
      });
    };
    const onOnline = () => { setOffline(false); check(); };
    const onOffline = () => { setOffline(true); };
    const onError = (event: ErrorEvent) => {
      if (isStaticScript(event.target) || event.error?.name === "ChunkLoadError") setMissingChunk(true);
    };
    const onChunkError = () => setMissingChunk(true);
    const onRejection = (event: PromiseRejectionEvent) => {
      if (event.reason?.name === "ChunkLoadError") setMissingChunk(true);
    };
    setOffline(!navigator.onLine);
    if (process.env.NODE_ENV === "production") {
      if ("serviceWorker" in navigator) {
        void navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" })
          .catch(() => { /* Online use remains available if installation fails. */ });
      }
      check();
    }
    const timer = process.env.NODE_ENV === "production" ? setInterval(check, 60_000) : null;
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("focus", check);
    window.addEventListener("error", onError, true);
    window.addEventListener("unhandledrejection", onRejection);
    window.addEventListener("threadflo:chunk-error", onChunkError);
    document.addEventListener("visibilitychange", check);
    return () => {
      active = false;
      pending?.abort();
      refreshCheck.current?.abort();
      if (timer) clearInterval(timer);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("focus", check);
      window.removeEventListener("error", onError, true);
      window.removeEventListener("unhandledrejection", onRejection);
      window.removeEventListener("threadflo:chunk-error", onChunkError);
      document.removeEventListener("visibilitychange", check);
    };
  }, [releaseId]);

  async function refresh() {
    if (refreshCheck.current || hasRefreshActivity() || offline || !navigator.onLine || !REFRESH_ROUTES.has(pathname)
      || dirtyPath.current === pathname || document.querySelector("dialog[open], [role='dialog'][aria-modal='true']")) return;

    const controller = new AbortController();
    refreshCheck.current = controller;
    const startUrl = location.href;
    const timeout = setTimeout(() => controller.abort(), 8000);
    setFailure(false);
    setRefreshing(true);
    try {
      await latestRelease(controller.signal);
      if (!hasRefreshActivity() && navigator.onLine && startUrl === location.href && dirtyPath.current !== pathname
        && !document.querySelector("dialog[open], [role='dialog'][aria-modal='true']")) {
        location.reload();
      }
    } catch {
      setFailure(true);
    } finally {
      clearTimeout(timeout);
      refreshCheck.current = null;
      setRefreshing(false);
    }
  }

  const notice = latest ?? (missingChunk ? "missing-chunk" : null);
  const banner = (
    <PWAUpdateBanner
      visible={Boolean(notice && notice !== hiddenUpdate)}
      missingChunk={missingChunk}
      blocked={dirty || operationInProgress || !REFRESH_ROUTES.has(pathname)}
      offline={offline}
      failure={failure}
      refreshing={refreshing}
      onRefresh={refresh}
      onDismiss={() => setHiddenUpdate(notice)}
      pendingNotes={pathname === OFFLINE_NOTES_ROUTE || offlineNotes.length === notesHiddenAt ? 0 : offlineNotes.length}
      onNotesLater={() => setNotesHiddenAt(offlineNotes.length)}
    />
  );
  return (
    <PWAAuthSlotContext.Provider value={setAuthSlot}>
      <InstallAppPrompt allowPrompt={pathname === "/" || pathname === "/login"} portal={authSlot}>
        {children}
        {authSlot ? createPortal(banner, authSlot) : banner}
      </InstallAppPrompt>
    </PWAAuthSlotContext.Provider>
  );
}
