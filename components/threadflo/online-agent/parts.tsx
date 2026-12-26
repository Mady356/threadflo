"use client";
/** What the online agent's screens share: the frame, one action at a time, and how the block is put on a store. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { MoreSurface } from "../MoreSurface";
import { Notice } from "../connections/parts";
import "./online-agent.css";

/** Runs one step at a time, and says what went wrong. */
export function useAct<S>(act: (body: Record<string, unknown>) => Promise<S>) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), held = useRef(false);
  const run = async (body: Record<string, unknown>, then?: () => void) => {
    if (held.current) return; held.current = true; setBusy(true); setError("");
    try { await act(body); then?.(); } catch (e) { setError((e as Error).message); } finally { held.current = false; setBusy(false); }
  };
  return { busy, error, run, setError };
}
export function Frame({ title, context, back, footer, error, children }: { title: string; context?: string; back: () => void; footer?: ReactNode; error?: string; children: ReactNode }) {
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => { if (error) top.current?.scrollIntoView({ block: "center" }); }, [error]);
  return <MoreSurface title={title} context={context} onBack={back} operationalHeader className="cx-screen oa" footer={footer}>{error ? <div ref={top}><Notice tone="error" title="Not done">{error}</Notice></div> : null}{children}</MoreSurface>;
}
/** One block on the store carries both the chat and the box for sold out pieces. Each is switched on here on its own. */
export function OnStore({ editor, back, children }: { editor: string | null; back: () => void; /** Said while its own switch is off. */ children?: ReactNode }) {
  return <Frame title="Put it on my store" back={back} footer={editor ? <a className="tf-button tf-action-primary tf-primary" href={editor} target="_blank" rel="noreferrer">Open Shopify’s theme editor</a> : undefined}>
    {editor ? null : <Notice tone="attention" title="Not available yet">Threadflo’s Shopify app is not set up on this server.</Notice>}
    <ol className="oa-steps"><li>Open Shopify’s theme editor with the button below. It opens on App embeds.</li><li>Switch on <b>Online agent</b>. You can choose its colour and side there.</li><li>Press <b>Save</b> in Shopify.</li></ol>
    <Notice title="Your theme stays yours">Threadflo never edits your theme. Switch it off there, or here, at any time, and nothing is left behind.</Notice>
    {children}
  </Frame>;
}
