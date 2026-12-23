"use client";

import { useCallback, useEffect, useState } from "react";
import { chatName, claudeCodeCommand, readChatConnections, type ChatConnectionsView } from "@/lib/living-map/hq-chat-view";
import { relativeTime } from "@/lib/living-map/hq-work";
import { Glyph } from "./journey-icon";
import base from "./overview.module.css";
import work from "./hq-work.module.css";
import styles from "./logistics.module.css";

const endpoint = "/api/internal/hq-chat/connections";

function Copy({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return <div className={styles.copy}>
    <code>{value}</code>
    <button type="button" className={work.btn} aria-label={"Copy " + label}
      onClick={() => void navigator.clipboard?.writeText(value).then(() => setCopied(true), () => undefined)}>{copied ? "Copied" : "Copy"}</button>
  </div>;
}

/**
 * Connected chats, under Devices on Logistics: which Claude apps can add drafts to HQ and read it, for which founder,
 * when each was last used, Revoke, and how to connect one. See docs/architecture/hq-chat-connector.md.
 */
export function ConnectedChats({ tick }: { tick: unknown }) {
  const [state, setState] = useState<{ status: "loading" | "ready" | "failed"; view: ChatConnectionsView | null }>({ status: "loading", view: null });
  const [again, setAgain] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { cache: "no-store", signal: controller.signal }).then(async response => {
      const view = response.ok ? readChatConnections(await response.json()) : null;
      if (!view) throw new Error();
      if (!controller.signal.aborted) setState({ status: "ready", view });
    }).catch(() => { if (!controller.signal.aborted) setState(previous => previous.view ? previous : { status: "failed", view: null }); });
    return () => controller.abort();
  }, [tick, again]);
  const revoke = useCallback(async (connection: string) => {
    if (!window.confirm("Revoke this connection? That chat can no longer read, add to or run anything in HQ. What it already did stays.")) return;
    setBusy(true);
    const ok = await fetch(endpoint, { method: "POST", cache: "no-store", headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "revoke", connection }) }).then(response => response.ok || response.status === 404, () => false);
    setBusy(false);
    setProblem(!ok);
    setAgain(value => value + 1);
  }, []);
  const view = state.view;
  return <section className={base.card} aria-labelledby="logistics-chats" data-state={view?.state ?? state.status}>
    <h2 id="logistics-chats">Connected chats</h2>
    <small>Claude chats that can add drafts to HQ and read it. Those you allowed to can also queue and approve jobs. The Mac asks a person before a big job, and before a small one unless that is switched off there.</small>
    {state.status === "loading" ? <p>Loading…</p> : !view ? <p>Connected chats couldn’t be loaded.</p>
      : view.state === "unstored" ? <p role="status"><strong>Not set up yet.</strong> HQ’s database is missing the chat tables (migration 011).</p>
      : view.state === "unavailable" ? <p role="status">HQ can’t reach its database right now.</p>
      : <>
        {view.connections.length ? <ul className={styles.devices}>{view.connections.map(chat => <li key={chat.id}>
          <Glyph name="message-circle" />
          <span><strong>{chat.app} · {chat.mine ? "You" : chatName(chat.label)}</strong><small>{chat.runs ? "Can queue and approve" : "Drafts and reading only"} · {chat.lastUsedAt ? "Used " + relativeTime(chat.lastUsedAt) : "Not used yet"}</small></span>
          <button type="button" className={work.btn} data-danger disabled={busy} aria-label={"Revoke " + chat.app + " for " + (chat.mine ? "you" : chatName(chat.label))}
            onClick={() => void revoke(chat.id)}>Revoke</button>
        </li>)}</ul> : <p>No chat is connected yet.</p>}
        {problem && <p role="alert">HQ couldn’t revoke it. Try again.</p>}
        <details className={styles.optional} open={!view.connections.length}>
          <summary>Connect a chat</summary>
          <p><strong>Claude on the web, desktop or phone.</strong> On claude.ai open Customize → Connectors → Add → Add custom connector, paste this address, then sign in to HQ and choose what it may do. It then works in every Claude app you use.</p>
          <Copy value={view.url} label="the connector address" />
          <p><strong>Claude Code.</strong> Run this once, then type /mcp and sign in.</p>
          <Copy value={claudeCodeCommand(view.url)} label="the Claude Code command" />
        </details>
      </>}
  </section>;
}
