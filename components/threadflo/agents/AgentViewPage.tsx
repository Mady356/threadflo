"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { agentHref, type View, type ViewAction } from "@/lib/connection-agents/lines";
import { agentInfo } from "@/lib/connection-agents/registry";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { Heading, Notice, RecordRow, Value } from "../connections/parts";
import { MoreSurface } from "../MoreSurface";
import { ActionLink, Button } from "../ui";
import "./agents.css";

const MOST = 1_500_000;
/** One of an agent's own pages: a list or one record, as the server describes it. It reads; its buttons open, copy or save, and never send. */
export function AgentViewPage() {
  const params = useSearchParams(), entity = useWorkspaceBootstrap().data?.activeEntityId || "";
  const agent = params.get("agent") || "", view = params.get("view") || "", info = agentInfo(agent);
  const query = new URLSearchParams(params.toString());
  if (entity && !query.has("entity")) query.set("entity", entity);
  const address = "/api/connection-agents/view?" + query.toString();
  const [shown, setShown] = useState<View | null>(null), [error, setError] = useState(""), [note, setNote] = useState(""), [busy, setBusy] = useState(false), [attempt, setAttempt] = useState(0);
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!entity) return;
    const abort = new AbortController();
    setError(""); setShown(null);
    void fetch(address, { cache: "no-store", credentials: "include", signal: abort.signal })
      .then(async response => {
        const body = (await response.json().catch(() => null)) as (View & { error?: string }) | null;
        if (!response.ok || !body?.sections) throw Error(response.status === 404 ? "This is not switched on, or there is nothing here." : body?.error || "This could not be opened. Try again.");
        if (!abort.signal.aborted) setShown(body);
      })
      .catch(reason => { if (!abort.signal.aborted) setError((reason as Error).message); });
    return () => abort.abort();
  }, [address, entity, attempt]);

  const readFile = useCallback(async (file: File | undefined) => {
    if (!file) return;
    setNote("");
    if (file.size > MOST) { setNote("This file is too large to read."); return; }
    setBusy(true);
    try {
      const response = await fetch(address, { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: file.name, text: await file.text() }) });
      const body = (await response.json().catch(() => null)) as (View & { error?: string }) | null;
      if (!response.ok || !body?.sections) throw Error(body?.error || "This file could not be read.");
      setShown(body);
    } catch (reason) { setNote((reason as Error).message); }
    setBusy(false);
    if (picker.current) picker.current.value = "";
  }, [address]);
  const act = (action: ViewAction, primary: boolean) => {
    const variant = primary ? "primary" : "secondary";
    if (action.kind === "link") return action.external
      ? <a key={action.label} className={`tf-button ${primary ? "tf-primary" : ""}`} href={action.href} target="_blank" rel="noreferrer">{action.label}</a>
      : <ActionLink key={action.label} variant={variant} href={action.href}>{action.label}</ActionLink>;
    if (action.kind === "copy") return <Button key={action.label} variant={variant} onClick={() => { void navigator.clipboard.writeText(action.text).then(() => setNote("Copied."), () => setNote("Could not copy. Select the list and copy it yourself.")); }}>{action.label}</Button>;
    if (action.kind === "download") return <Button key={action.label} variant={variant} onClick={() => {
      const link = document.createElement("a"), url = URL.createObjectURL(new Blob([action.text], { type: "text/plain;charset=utf-8" }));
      link.href = url; link.download = action.name; link.click(); URL.revokeObjectURL(url); setNote("Saved to your downloads.");
    }}>{action.label}</Button>;
    return <Button key={action.label} variant={variant} loading={busy} onClick={() => picker.current?.click()}>{action.label}<input ref={picker} className="agent-file" type="file" accept={action.accept} tabIndex={-1} aria-hidden="true" onChange={event => void readFile(event.target.files?.[0])} /></Button>;
  };

  const back = shown?.back || (info ? agentHref(info.key, info.homes[0]) : "/more/integrations");
  return (
    <MoreSurface title={shown?.title ?? info?.name ?? "Threadflo"} context={shown?.context} back={back} operationalHeader className="cx-screen agent-view"
      footer={<>{(shown?.actions ?? []).map((action, index) => act(action, index === 0))}<ActionLink variant={shown?.actions?.length ? "secondary" : "primary"} href={back}>Done</ActionLink></>}>
      {error ? <><Notice tone="error" title="This could not be opened">{error}</Notice><Button onClick={() => setAttempt(n => n + 1)}>Retry</Button></> : !shown ? <p className="cx-status" role="status">Opening…</p> : <>
        {note ? <p className="cx-support" role="status">{note}</p> : null}
        {shown.status ? <p className="agent-view-status">{shown.status}</p> : null}
        {shown.top ? <p className="cx-support">{shown.top}</p> : null}
        {shown.sections.map((section, index) => <div key={index} className="agent-values">
          {section.heading ? <Heading>{section.heading}</Heading> : null}
          {(section.rows ?? []).map((row, at) => <RecordRow key={row.title + at} title={row.title} detail={row.detail} value={row.value} href={row.href} chevron={Boolean(row.href)} />)}
          {(section.values ?? []).map(([label, value]) => <Value key={label} label={label} value={value} />)}
        </div>)}
        {shown.bottom ? <p className="cx-support">{shown.bottom}</p> : null}
      </>}
    </MoreSurface>
  );
}
