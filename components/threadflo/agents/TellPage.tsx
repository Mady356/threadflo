"use client";
import { useCallback, useEffect, useState } from "react";
import { tellsHref, viewHref } from "@/lib/connection-agents/lines";
import type { AgentInfo, Connection } from "@/lib/connection-agents/registry";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { Heading, NavRow, Notice, RecordRow } from "../connections/parts";
import { MoreSurface } from "../MoreSurface";
import { Button } from "../ui";
import "./agents.css";

type Page = { info: AgentInfo; on: boolean; settings: Record<string, number>; count: string | null; canChange: boolean };
/** One agent's own page. Figma AC1 (proposed): an example, what it reads, what it never does, and its switch. */
export function TellPage({ agentKey, connection }: { agentKey: string; connection: Connection }) {
  const { refresh } = useWorkspaceBootstrap();
  const [page, setPage] = useState<Page | null>(null), [error, setError] = useState(""), [saveError, setSaveError] = useState(""), [busy, setBusy] = useState(false), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setError("");
    void fetch("/api/connection-agents?key=" + encodeURIComponent(agentKey), { cache: "no-store", credentials: "include", signal: abort.signal })
      .then(async response => {
        const body = (await response.json().catch(() => null)) as (Page & { error?: string }) | null;
        if (!response.ok || !body?.info) throw Error(body?.error || "This could not be opened. Try again.");
        if (!abort.signal.aborted) setPage(body);
      })
      .catch(reason => { if (!abort.signal.aborted) setError((reason as Error).message); });
    return () => abort.abort();
  }, [agentKey, attempt]);
  const save = useCallback(async (on: boolean, settings?: Record<string, number>) => {
    setBusy(true); setSaveError("");
    try {
      const response = await fetch("/api/connection-agents", { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: agentKey, on, ...(settings && { settings }) }) });
      const body = (await response.json().catch(() => null)) as { on?: boolean; settings?: Record<string, number>; error?: string } | null;
      if (!response.ok || typeof body?.on !== "boolean") throw Error(body?.error || "This could not be saved. Try again.");
      setPage(old => old && { ...old, on: body.on!, settings: body.settings ?? old.settings, count: body.on ? old.count : null });
      // The screens learn which agents are on from the workspace's first answer.
      refresh();
    } catch (reason) { setSaveError((reason as Error).message); }
    setBusy(false);
  }, [agentKey, refresh]);

  const back = tellsHref(connection), info = page?.info;
  return (
    <MoreSurface title={info?.name ?? "What Threadflo tells you"} context={page ? (page.on ? "On" : "Off") : undefined} back={back} operationalHeader className="cx-screen agent-page"
      footer={page?.canChange ? <Button variant={page.on ? "secondary" : "primary"} loading={busy} onClick={() => void save(!page.on)}>{page.on ? "Turn it off" : "Turn it on"}</Button> : null}>
      {error ? <><Notice tone="error" title="This could not be opened">{error}</Notice><Button onClick={() => setAttempt(n => n + 1)}>Retry</Button></> : !page || !info ? <p className="cx-status" role="status">Opening…</p> : <>
        {saveError ? <Notice tone="error" title="Not saved">{saveError}</Notice> : null}
        <Heading>What you will see</Heading>
        <p className="cx-support">An example from a made-up shop. It shows on {info.where}.</p>
        <RecordRow title={info.example.title} detail={info.example.detail} value={info.example.value || undefined} chevron={false} />
        {page.on && info.mainView ? <NavRow title="Open it" status={page.count ?? undefined} href={info.page ?? viewHref(info.key, info.mainView)} /> : null}
        {page.on && info.settings?.length ? <>
          {info.settings.map(one => <label key={one.key} className="tf-review-value agent-setting"><span>{one.label}</span>
            <select aria-label={one.label} disabled={busy || !page.canChange} value={page.settings[one.key]} onChange={event => void save(true, { ...page.settings, [one.key]: Number(event.target.value) })}>
              {Array.from({ length: one.max - one.min + 1 }, (_, i) => one.min + i).map(value => <option key={value} value={value}>{one.unit === "days" ? `${value} ${value === 1 ? "day" : "days"}` : `₹${value.toLocaleString("en-IN")}`}</option>)}
            </select></label>)}
          <p className="cx-support">Starting numbers of ours. Change them to suit your shop.</p>
        </> : null}
        <Heading>What it reads</Heading>
        <p className="cx-support">{info.reads}</p>
        <Notice title="It never does these">{info.never}</Notice>
        {!page.canChange ? <p className="cx-support">Only an owner or admin can turn this on or off.</p> : null}
      </>}
    </MoreSurface>
  );
}
