"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { safeMoreReturn } from "@/lib/threadflo/more-stock";
import { useAuth } from "@/lib/auth";
import { bridgeUrl } from "@/lib/bridge/host";
import type { ErpConnectionView } from "@/lib/bridge/types";
import { MoreSurface } from "./MoreSurface";
import { Button } from "./ui";
export function ConnectionDetail({ id }: { id: string }) {
  const params = useSearchParams(),
    auth = useAuth(),
    scope = `${auth.user?.businessId}:${auth.user?.id}:${id}`;
  const [state, setState] = useState<{
      scope: string;
      connection: ErpConnectionView | null;
      error: string;
      loading: boolean;
    }>({ scope, connection: null, error: "", loading: true }),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setState({ scope, connection: null, error: "", loading: true });
    void fetch(`/api/bridge/erp/${encodeURIComponent(id)}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw Error(body.error || "Connection unavailable.");
        if (!controller.signal.aborted)
          setState({
            scope,
            connection: body.connection,
            error: "",
            loading: false,
          });
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setState({
            scope,
            connection: null,
            error: error.message,
            loading: false,
          });
      });
    return () => controller.abort();
  }, [id, scope, attempt]);
  const connection = state.scope === scope ? state.connection : null;
  return (
    <MoreSurface
      title={
        connection?.provider === "tally"
          ? "TallyPrime"
          : connection?.provider === "zoho_books"
            ? "Zoho Books"
            : "Connection"
      }
      node="2691:29094"
      back={safeMoreReturn(params.get("return"), "/more")}
    >
      {state.loading ? <p role="status">Checking connection…</p> : null}
      {state.error ? <p role="alert">{state.error}</p> : null}
      {connection ? (
        <>
          <div className="more-fact">
            <span>Connection</span>
            <strong>{connection.name}</strong>
          </div>
          <div className="more-fact">
            <span>Status</span>
            <strong>{connection.statusLabel}</strong>
          </div>
          {connection.deviceName ? (
            <div className="more-fact">
              <span>Bridge computer</span>
              <strong>
                {connection.deviceName} ·{" "}
                {connection.deviceOnline ? "Online" : "Offline"}
              </strong>
            </div>
          ) : null}
          {connection.facts.map((fact) => (
            <div className="more-fact" key={fact.label}>
              <span>{fact.label}</span>
              <strong>{fact.value}</strong>
            </div>
          ))}
          {connection.error ? (
            <p role="alert">
              {connection.error.title} · {connection.error.body}
            </p>
          ) : null}
          <a
            className="tf-button"
            href={bridgeUrl(`/erp/${encodeURIComponent(id)}`)}
          >
            Manage connection
          </a>
        </>
      ) : null}
      <Button onClick={() => setAttempt((n) => n + 1)}>Refresh status</Button>
      <Link className="more-connection-manage" href="/more/settings/bridge">
        Bridge queues and recovery
      </Link>
    </MoreSurface>
  );
}
