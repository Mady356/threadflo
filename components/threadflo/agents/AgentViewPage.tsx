"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { viewFoot } from "@/lib/connection-agents/foot";
import { agentHref, type View, type ViewAction } from "@/lib/connection-agents/lines";
import { agentInfo } from "@/lib/connection-agents/registry";
import { openedFrom } from "@/lib/threadflo/online-orders";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { Heading, NavRow, Notice, RecordRow, Value } from "../connections/parts";
import { MoreSurface } from "../MoreSurface";
import { ActionLink, Button } from "../ui";
import "../sales/online-orders.css";
import "./agents.css";

const MOST = 1_500_000;
type Act = (action: ViewAction) => void;
/** At most one main button, and Done. Without a main button Done is the one that stands out. */
export function ViewFoot({ main, back, busy, act }: { main: ViewAction | null; back: string; busy: boolean; act: Act }) {
  return <>
    {!main ? null : main.kind === "link" ? main.external
      ? <a className="tf-button tf-primary" href={main.href} target="_blank" rel="noreferrer">{main.label}</a>
      : <ActionLink variant="primary" href={main.href}>{main.label}</ActionLink>
      : <Button variant="primary" loading={main.kind === "file" && busy} onClick={() => act(main)}>{main.label}</Button>}
    <ActionLink variant={main ? "secondary" : "primary"} href={back}>Done</ActionLink>
  </>;
}
/** The status line, as the online order screen draws its own. */
export function ViewStatus({ view }: { view: Pick<View, "status" | "open"> }) {
  return view.status ? <p className="online-order-status" data-status={view.open ? "to_send" : undefined}>{view.status}</p> : null;
}
/** Whatever else can be opened, copied, saved or chosen: the last rows on the page. */
export function ViewMore({ more, busy, act }: { more: ViewAction[]; busy: boolean; act: Act }) {
  if (!more.length) return null;
  return <><Heading>More</Heading>{more.map(action => action.kind === "link" ? <NavRow key={action.label} title={action.label} href={action.href} />
    : <NavRow key={action.label} title={action.label} status={action.kind === "file" && busy ? "Reading…" : undefined} onClick={() => { if (!busy) act(action); }} />)}</>;
}

/** One of an agent's own pages: a list or one record, as the server describes it. It reads; what it offers opens, copies or saves, and never sends. */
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
  const act = (action: ViewAction) => {
    if (action.kind === "copy") void navigator.clipboard.writeText(action.text).then(() => setNote("Copied."), () => setNote("Could not copy. Select the list and copy it yourself."));
    if (action.kind === "download") {
      const link = document.createElement("a"), url = URL.createObjectURL(new Blob([action.text], { type: "text/plain;charset=utf-8" }));
      link.href = url; link.download = action.name; link.click(); URL.revokeObjectURL(url); setNote("Saved to your downloads.");
    }
    if (action.kind === "file") picker.current?.click();
  };

  const back = shown?.back || (info ? agentHref(info.key, info.homes[0]) : "/more/integrations"), foot = viewFoot(shown), file = [foot.main, ...foot.more].find(action => action?.kind === "file");
  return (
    <MoreSurface title={shown?.title ?? info?.name ?? "Threadflo"} context={shown?.context} back={back} operationalHeader className="cx-screen agent-view"
      footer={<ViewFoot main={foot.main} back={back} busy={busy} act={act} />}>
      {error ? <><Notice tone="error" title="This could not be opened">{error}</Notice><Button onClick={() => setAttempt(n => n + 1)}>Retry</Button></> : !shown ? <p className="cx-status" role="status">Opening…</p> : <>
        {note ? <p className="cx-support" role="status">{note}</p> : null}
        <ViewStatus view={shown} />
        {shown.top ? <p className="cx-support">{shown.top}</p> : null}
        {shown.sections.map((section, index) => <div key={index} className="agent-values">
          {section.heading ? <Heading>{section.heading}</Heading> : null}
          {(section.rows ?? []).map((row, at) => <RecordRow key={row.title + at} title={row.title} detail={row.detail} value={row.value} href={row.href && openedFrom(row.href, "/more/integrations/tells/view?" + params)} chevron={Boolean(row.href)} />)}
          {(section.values ?? []).map(([label, value]) => <Value key={label} label={label} value={value} />)}
        </div>)}
        {shown.bottom ? <p className="cx-support">{shown.bottom}</p> : null}
        <ViewMore more={foot.more} busy={busy} act={act} />
        {file?.kind === "file" ? <input ref={picker} className="agent-file" type="file" accept={file.accept} tabIndex={-1} aria-hidden="true" onChange={event => void readFile(event.target.files?.[0])} /> : null}
      </>}
    </MoreSurface>
  );
}
