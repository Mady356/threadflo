"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/threadflo/ui";

/** Small fetch helper: keeps the last good data during an outage instead of blanking the screen. */
export function useJson<T>(url: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(url));
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!url) return;
    const n = ++seq.current;
    setLoading(true);
    try {
      const res = await fetch(url, { cache: "no-store" });
      const body = await res.json().catch(() => ({}));
      if (n !== seq.current) return;
      if (!res.ok) setError(body.error || "Couldn't load. Try again.");
      else {
        setData(body as T);
        setError(null);
      }
    } catch {
      if (n === seq.current) setError("You're offline or the server can't be reached.");
    } finally {
      if (n === seq.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, ...deps]);
  useEffect(() => {
    void load();
  }, [load]);
  return { data, error, loading, reload: load, setData };
}

export async function post(url: string, body: unknown = {}, method = "POST") {
  const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || "Something went wrong. Try again.");
  return json;
}

export function timeAgo(iso: string | null | undefined) {
  if (!iso) return "";
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  const d = new Date(iso);
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

export function clock(iso: string) {
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

/** Provider delivery states. Separate from whether the shop has seen a message. */
export const DELIVERY: Record<string, { label: string; tone: "neutral" | "healthy" | "watch" | "urgent" }> = {
  received: { label: "Received", tone: "neutral" },
  queued: { label: "Waiting to send", tone: "neutral" },
  submitted: { label: "Accepted for delivery", tone: "neutral" },
  sent: { label: "Sent", tone: "neutral" },
  delivered: { label: "Delivered", tone: "healthy" },
  read: { label: "Read", tone: "healthy" },
  failed: { label: "Failed", tone: "urgent" },
  uncertain: { label: "Outcome uncertain", tone: "watch" },
  suppressed: { label: "Not sent", tone: "watch" },
};

export type ConnectionView = { state: string; label: string; detail: string | null; displayPhone: string | null };

export function ConnectionBadge({ connection }: { connection: ConnectionView | null | undefined }) {
  if (!connection) return null;
  const tone = connection.state === "live" || connection.state === "meta_test" ? "healthy" : connection.state === "error" ? "urgent" : "watch";
  return <Badge tone={tone}>{connection.label}</Badge>;
}

export function ErrorNote({ error, onRetry }: { error: string | null; onRetry?: () => void }) {
  if (!error) return null;
  return (
    <div className="tf-alert tf-watch" role="status">
      <strong>{error}</strong>
      {onRetry ? <button type="button" className="tf-link" style={{ justifyContent: "flex-start", minHeight: 32 }} onClick={onRetry}>Try again</button> : null}
    </div>
  );
}
