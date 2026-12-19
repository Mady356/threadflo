"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useAuth } from "@/lib/auth";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import {
  connectionPresentation,
  type MoreConnection,
} from "@/lib/threadflo/more-connections";
import { Button } from "./ui";

export function useMoreConnections() {
  const auth = useAuth(),
    workspace = useWorkspaceBootstrap();
  const scope = `${auth.user?.businessId}:${auth.user?.id}:${workspace.data?.activeEntityId}`;
  const [state, setState] = useState<{
    scope: string;
    rows: MoreConnection[];
    loading: boolean;
    error: string;
  }>({ scope, rows: [], loading: true, error: "" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setState({ scope, rows: [], loading: true, error: "" });
    void fetch("/api/bridge/status", {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok)
          throw Error(
            response.status === 403
              ? "Connections are not available to your role."
              : body.error || "Connection status unavailable.",
          );
        if (!Array.isArray(body.connections))
          throw Error("Connection status unavailable. Refresh to retry.");
        const rows: MoreConnection[] = body.connections;
        const zoho = body.zoho;
        const current = zoho
          ? [
              ...rows.filter((row) => row.provider !== "zoho_books"),
              {
                id: "zoho-books",
                name: "Zoho Books",
                provider: "zoho_books",
                status: zoho.label,
                statusLabel: zoho.label,
                company: zoho.company,
                syncLabel: zoho.sync,
                deviceName: null,
                manageHref: "/more/settings/bridge/zoho",
              },
            ]
          : rows;
        if (!controller.signal.aborted)
          setState({
            scope,
            rows: current,
            loading: false,
            error: "",
          });
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setState({ scope, rows: [], loading: false, error: error.message });
      });
    return () => controller.abort();
  }, [scope, attempt]);
  return {
    ...(state.scope === scope ? state : { rows: [], loading: true, error: "" }),
    retry: () => setAttempt((n) => n + 1),
  };
}
export function ConnectionRows({
  rows,
  back,
  compact = false,
}: {
  rows: MoreConnection[];
  back?: string;
  compact?: boolean;
}) {
  return (
    <>
      {rows.map((row) => (
        <Link
          key={row.id}
          className={compact ? "tf-row more-compact-connection" : "more-connection-row"}
          href={
            row.manageHref ||
            `/more/integrations/${encodeURIComponent(row.id)}${back ? `?return=${encodeURIComponent(back)}` : ""}`
          }
        >
          {compact ? <>
            <span className="tf-grow tf-name">{row.name}</span><small>{row.statusLabel || "Status not recorded"}</small>
          </> : <span>
            <strong>{row.name}</strong>
            <small>{[row.company, row.statusLabel, row.syncLabel].filter(Boolean).join(" · ") || "Status not recorded"}</small>
          </span>}
          {compact || ["tally", "zoho_books"].includes(row.provider) ? (
            <Image
              src="/approved/icons/people-chevron.svg"
              width={compact ? 16 : 20}
              height={compact ? 16 : 20}
              alt=""
              unoptimized
            />
          ) : (
            <span aria-hidden="true">›</span>
          )}
        </Link>
      ))}
    </>
  );
}
export function InlineConnections() {
  const connections = useMoreConnections();
  const [expanded, setExpanded] = useState(false);
  const mode = connectionPresentation(connections.rows.length);
  if (mode === "directory")
    return (
      <Link className="tf-row" href="/more/integrations">
        <span className="tf-grow tf-name">Connections</span>
        <img src="/approved/icons/people-chevron.svg" width="16" height="16" alt="" className="tf-chevron" />
      </Link>
    );
  return (
    <>
      <button
        className="tf-row"
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
      >
        <span className="tf-grow tf-name">Connections</span>
        {/* Compact navigation row 2965:33105 Down/Up assets. */}
        <img src={`/approved/icons/compact-nav-${expanded ? "up" : "down"}.svg`} width="16" height="16" alt="" className="tf-chevron" />
      </button>
      {expanded ? (
        <div className={mode === "inline" && !connections.loading && !connections.error ? "more-inline-providers" : "more-inline-connections"}>
          {connections.loading ? (
            <p role="status">Checking connections…</p>
          ) : connections.error ? (
            <div role="alert">
              {connections.error}
              <Button onClick={connections.retry}>Retry</Button>
            </div>
          ) : mode === "empty" ? (
            <><p>No connections configured.</p><Link href="/more/integrations/tally-status">TallyPrime · Not connected</Link></>
          ) : (
            <ConnectionRows rows={connections.rows} compact />
          )}
          {(mode === "empty" || connections.error) && <Link className="more-connection-manage" href="/more/settings/bridge">
            Manage Threadflo Bridge
          </Link>}
        </div>
      ) : null}
    </>
  );
}
