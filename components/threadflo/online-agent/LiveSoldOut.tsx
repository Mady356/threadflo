"use client";
import { useCallback, useEffect, useState } from "react";
import { withMessaged, type SoldOut } from "@/lib/online-agent/asks";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { MoreSurface } from "../MoreSurface";
import { Notice } from "../connections/parts";
import { Button } from "../ui";
import { SoldOutPages, type Known } from "./SoldOut";

async function ask<T>(query = "", body?: Record<string, unknown>): Promise<T> {
  const response = await fetch(`/api/online-agent/sold-out${query}`, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), keepalive: true } : { cache: "no-store" }).catch(() => { throw Error("Check your internet connection and try again."); }), json = await response.json().catch(() => null);
  if (!response.ok || !json) throw Error(json?.error || "That did not work. Try again.");
  return json as T;
}
const known = (variant: string) => ask<Known>(`?facts=${encodeURIComponent(variant)}`);

/** Reads the shop's own list. Nothing here is asked for until the owner opens it. */
export function LiveSoldOut({ view, go, back }: { view: string; go: (view: string, replace?: boolean) => void; back: () => void }) {
  const branch = useWorkspaceBootstrap().data?.activeEntityId ?? "", [state, setState] = useState<SoldOut | null>(null), [error, setError] = useState("");
  const load = useCallback(() => { setError(""); ask<SoldOut>().then(setState, (e: Error) => setError(e.message)); }, []);
  useEffect(() => { load(); }, [load]);
  // WhatsApp has already opened by now, so a mark that could not be saved must not get in the owner's way. It is kept here for every page of this list.
  const opened = (id: string) => { setState((s) => s && withMessaged(s, id)); void ask("", { do: "messaged", id }).catch(() => undefined); };
  if (!state) return <MoreSurface title="Sold out pieces" onBack={back} operationalHeader className="cx-screen">{error ? <><Notice tone="error" title="It could not be opened">{error}</Notice><Button onClick={load}>Retry</Button></> : <p className="cx-status" role="status">Opening…</p>}</MoreSurface>;
  return <SoldOutPages state={state} view={view} go={go} back={back} known={known} opened={opened} makeHref={(variant, entity) => `/production?section=orders&entity=${encodeURIComponent(entity ?? branch)}&makeFor=${variant}`}
    act={async (body) => { const next = await ask<SoldOut>("", body); setState(next); return next; }} />;
}
