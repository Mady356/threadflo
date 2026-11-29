"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { safeMoreReturn } from "@/lib/threadflo/more-stock";
import { useAuth } from "@/lib/auth";
import { bridgeUrl } from "@/lib/bridge/host";
import type { ErpConnectionView } from "@/lib/bridge/types";
import { MoreDisclosure, MoreSurface } from "./MoreSurface";
import { TallyConnection } from "./TallyConnection";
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
    [attempt, setAttempt] = useState(0),
    [options, setOptions] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setOptions(false);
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
  const company =
    typeof connection?.config?.company === "string"
      ? connection.config.company
      : connection?.facts.find((fact) => fact.label === "Company")?.value;
  if (connection?.provider === "tally")
    return <TallyConnection connection={connection} back={safeMoreReturn(params.get("return"), "/more")} refresh={() => setAttempt(n => n + 1)} />;
  return (
    <MoreSurface
      title={
        connection?.provider === "zoho_books"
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
            <span>Company</span>
            <strong>
              {company ||
                (connection.provider === "tally"
                  ? "Not chosen yet"
                  : "Not recorded")}
            </strong>
          </div>
          <div className="more-fact">
            <span>Connection</span>
            <strong>
              {connection.status === "connected" &&
              connection.mode?.startsWith("bridge_") &&
              connection.deviceName
                ? "Paired via Threadflo Bridge"
                : [connection.statusLabel, connection.modeLabel]
                    .filter(Boolean)
                    .join(" · ")}
            </strong>
          </div>
          <div className="more-fact">
            <span>Paired device</span>
            <strong>{connection.deviceName || "Not paired"}</strong>
          </div>
          <p className="more-caption">
            Manage company and item mappings in Threadflo Bridge.
          </p>
          {connection.error ? (
            <p role="alert">
              {connection.error.title} · {connection.error.body}
            </p>
          ) : null}
          <a
            className="more-menu-row"
            href={bridgeUrl(`/erp/${encodeURIComponent(id)}`)}
          >
            <span>
              <strong>Invoice accounting</strong>
              <small>View recorded invoice activity</small>
            </span>
            <span aria-hidden="true">›</span>
          </a>
        </>
      ) : null}
      <MoreDisclosure
        title="Connection options"
        open={options}
        onToggle={() => setOptions((value) => !value)}
      >
        {connection ? (
          <>
            <div className="more-fact">
              <span>Connection name</span>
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
            {connection.facts
              .filter((fact) => !["Company", "Computer"].includes(fact.label))
              .map((fact) => (
                <div className="more-fact" key={fact.label}>
                  <span>{fact.label}</span>
                  <strong>{fact.value}</strong>
                </div>
              ))}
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
      </MoreDisclosure>
    </MoreSurface>
  );
}
