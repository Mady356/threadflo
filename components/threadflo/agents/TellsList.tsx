"use client";
import { useEffect, useState } from "react";
import { agentHref } from "@/lib/connection-agents/lines";
import { CONNECTION_NAMES, CONNECTION_PAGES, type Connection } from "@/lib/connection-agents/registry";
import type { ListedAgent } from "@/lib/connection-agents/use-lines";
import { Heading, NavRow, Notice } from "../connections/parts";
import { MoreSurface } from "../MoreSurface";
import { ActionLink, Button } from "../ui";

/** "What Threadflo tells you" for one connection. Figma AC1 (proposed): a row for each agent, off until the owner turns it on. */
export function TellsList({ connection }: { connection: Connection }) {
  const [agents, setAgents] = useState<ListedAgent[] | null>(null), [error, setError] = useState(""), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setError("");
    void fetch("/api/connection-agents?connection=" + connection, { cache: "no-store", credentials: "include", signal: abort.signal })
      .then(async response => {
        const body = (await response.json().catch(() => null)) as { agents?: ListedAgent[]; error?: string } | null;
        if (!response.ok || !body?.agents) throw Error(body?.error || "This list could not be opened. Try again.");
        if (!abort.signal.aborted) setAgents(body.agents);
      })
      .catch(reason => { if (!abort.signal.aborted) setError((reason as Error).message); });
    return () => abort.abort();
  }, [connection, attempt]);
  const back = CONNECTION_PAGES[connection], on = agents?.filter(agent => agent.on).length ?? 0;
  return (
    <MoreSurface title="What Threadflo tells you" context={CONNECTION_NAMES[connection]} back={back} operationalHeader className="cx-screen" footer={<ActionLink variant="primary" href={back}>Done</ActionLink>}>
      {error ? <><Notice tone="error" title="This list could not be opened">{error}</Notice><Button onClick={() => setAttempt(n => n + 1)}>Retry</Button></> : !agents ? <p className="cx-status" role="status">Opening…</p> : !agents.length
        ? <><Heading>Nothing to turn on yet</Heading><p className="cx-support">Threadflo has not switched any of these on for your business.</p></>
        : <>
          <p className="cx-support">Each one adds a line to a screen you already use, and only when there is something to say.</p>
          <Heading>{on ? `${on} of ${agents.length} on` : `${agents.length} to choose from`}</Heading>
          {agents.map(agent => <NavRow key={agent.key} title={agent.name} status={agent.on ? agent.count ?? "On" : "Off"} href={agentHref(agent.key, connection)} />)}
          <p className="cx-support">All are off until you turn them on. Turning one off takes its lines away.</p>
        </>}
    </MoreSurface>
  );
}
