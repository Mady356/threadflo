"use client";
import { useEffect, useState } from "react";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";

/** True only when the server switched the checks on for this branch. */
export function useChecksOn(entity: string | undefined): boolean {
  const { data } = useWorkspaceBootstrap();
  return Boolean(entity && data?.checksOn?.includes(entity));
}

/**
 * Reads one check. Off, loading, refused and "nothing to say" all look the same
 * to a screen: `data` is null and the screen shows what it showed before.
 * `failed` lets an opened check page offer Try again.
 */
export function useCheck<T>(check: string, entity: string | undefined, params: Record<string, string>) {
  const on = useChecksOn(entity);
  const query = new URLSearchParams({ ...params, entity: entity || "" }).toString();
  const key = on ? `${check}?${query}` : "";
  const [state, setState] = useState<{ key: string; data: T | null; failed: boolean }>({ key: "", data: null, failed: false });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!key) return;
    const abort = new AbortController();
    void fetch(`/api/checks/${key}`, { cache: "no-store", credentials: "include", signal: abort.signal })
      .then(async (response) => {
        if (!response.ok) throw Error("Check unavailable");
        const body = (await response.json()) as { result: T | null };
        if (!abort.signal.aborted) setState({ key, data: body.result, failed: false });
      })
      .catch(() => { if (!abort.signal.aborted) setState({ key, data: null, failed: true }); });
    return () => abort.abort();
  }, [key, attempt]);
  // An answer for another record is never shown on this one.
  const current = state.key === key && Boolean(key);
  return { on, data: current ? state.data : null, failed: current && state.failed, loading: Boolean(key) && !current, retry: () => setAttempt((n) => n + 1) };
}
