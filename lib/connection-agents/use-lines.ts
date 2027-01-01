"use client";
import { useEffect, useState } from "react";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import type { AgentLine } from "./lines";
import { AGENTS, type Connection, type Slot } from "./registry";

const NONE: AgentLine[] = [];
/**
 * The lines the switched-on agents add to one screen. Off, loading, refused and "nothing to say" all look the same to
 * a screen: an empty list, and the screen shows what it showed before. While no agent that speaks here is on, nothing
 * is asked of the server at all. `params.entity` names the store when the screen is not about the active one.
 */
export function useAgentLines(slot: Slot, params: Record<string, string> = {}, ready = true): AgentLine[] {
  const { data } = useWorkspaceBootstrap(), on = data?.agents?.on;
  const speaks = Boolean(on?.length) && AGENTS.some(info => info.slots.includes(slot) && on!.includes(info.key));
  const entity = params.entity || data?.activeEntityId || "";
  const key = speaks && ready && entity ? new URLSearchParams({ ...params, slot, entity }).toString() : "";
  const [state, setState] = useState<{ key: string; lines: AgentLine[] }>({ key: "", lines: NONE });
  useEffect(() => {
    if (!key) return;
    const abort = new AbortController();
    void fetch("/api/connection-agents/lines?" + key, { cache: "no-store", credentials: "include", signal: abort.signal })
      .then(async response => {
        if (!response.ok) throw Error("unavailable");
        const body = (await response.json()) as { lines?: AgentLine[] };
        if (!abort.signal.aborted) setState({ key, lines: Array.isArray(body.lines) ? body.lines : NONE });
      })
      .catch(() => { if (!abort.signal.aborted) setState({ key, lines: NONE }); });
    return () => abort.abort();
  }, [key]);
  // An answer for another record is never shown on this one.
  return key && state.key === key ? state.lines : NONE;
}

export type ListedAgent = { key: string; number: number; name: string; on: boolean; count: string | null };
/**
 * For a connection's own screen: whether to show the row "What Threadflo tells you", and what to say beside it.
 * `show` is false unless Threadflo released something for this business on this connection and the person is an owner or admin.
 */
export function useTellsRow(connection: Connection): { show: boolean; status?: string } {
  const show = Boolean(useWorkspaceBootstrap().data?.agents?.lists?.includes(connection));
  const [status, setStatus] = useState<string | undefined>();
  useEffect(() => {
    if (!show) return;
    const abort = new AbortController();
    void fetch("/api/connection-agents?connection=" + connection, { cache: "no-store", credentials: "include", signal: abort.signal })
      .then(response => (response.ok ? response.json() : null))
      .then((body: { agents?: ListedAgent[] } | null) => { if (body?.agents && !abort.signal.aborted) setStatus(listStatus(body.agents)); })
      .catch(() => { /* the row still opens the list */ });
    return () => abort.abort();
  }, [show, connection]);
  return { show, status };
}
export const listStatus = (agents: ListedAgent[]) => {
  const on = agents.filter(agent => agent.on).length;
  return on ? `${on} of ${agents.length} on` : "All off";
};
