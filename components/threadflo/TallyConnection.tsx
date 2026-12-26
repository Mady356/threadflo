"use client";
import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { bridgeUrl } from "@/lib/bridge/host";
import type { ErpConnectionView } from "@/lib/bridge/types";
import type { TallyReasonView } from "@/lib/app-checks/tally-reason";
import { useCheck } from "@/lib/app-checks/use-check";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { CheckNotice } from "./checks/CheckViews";
import { useMoreConnections } from "./MoreConnections";
import { MoreSurface } from "./MoreSurface";
import { Button, DirectoryRecord } from "./ui";

export function TallyLookup() {
  const summary = useMoreConnections();
  const rows = summary.rows.filter((row) => row.provider === "tally");
  return (
    <MoreSurface
      operationalHeader
      title="TallyPrime"
      node={
        !summary.loading && !summary.error && !rows.length
          ? "2965:34027"
          : undefined
      }
      back="/more/integrations"
    >
      <div className="more-tally-status">
        {summary.loading ? (
          <p role="status">Checking connection…</p>
        ) : summary.error ? (
          <div role="alert">
            {summary.error}
            <Button onClick={summary.retry}>Check again</Button>
          </div>
        ) : rows.length ? (
          rows.map((row) => (
            <DirectoryRecord
              key={row.id}
              name={row.name}
              detail={row.company || ""}
              value={row.statusLabel}
              href={`/more/integrations/${encodeURIComponent(row.id)}?return=%2Fmore%2Fintegrations`}
            />
          ))
        ) : (
          <>
            <p className="more-tally-indicator">Not connected</p>
            <p className="more-caption">
              Open Threadflo Bridge on your Windows computer to connect your
              accounting company.
            </p>
          </>
        )}
      </div>
    </MoreSurface>
  );
}

export function TallyConnection({
  connection,
  back,
  refresh,
}: {
  connection: ErpConnectionView;
  back: string;
  refresh: () => void;
}) {
  const { user } = useAuth();
  const canReadInvoiceStatus = ["owner", "admin"].includes(user?.role || "");
  const summary = useMoreConnections();
  const sync = summary.rows.find((row) => row.id === connection.id)?.syncLabel;
  const company =
    typeof connection.config.company === "string"
      ? connection.config.company
      : "";
  const paired =
    connection.mode.startsWith("bridge_") && Boolean(connection.deviceId);
  const offline =
    paired &&
    !connection.deviceOnline &&
    ["connected", "needs_attention"].includes(connection.status);
  const entity = useWorkspaceBootstrap().data?.activeEntityId;
  const reason = useCheck<TallyReasonView>("tally-reason", offline ? entity : undefined, { connection: connection.id }).data;
  const connected = connection.status === "connected" && !offline;
  const disconnected = connection.status === "disconnected";
  const status = offline ? "Unavailable" : connection.statusLabel;
  const manage = bridgeUrl(`/erp/${encodeURIComponent(connection.id)}`);
  const check = () => {
    summary.retry();
    refresh();
  };
  return (
    <MoreSurface
      operationalHeader
      title="TallyPrime"
      context={company}
      back={back}
      node={
        offline
          ? "2965:33989"
          : connected
            ? "2965:33941"
            : disconnected
              ? "2965:34027"
              : undefined
      }
      footer={
        offline ? (
          <Button variant="primary" onClick={check}>
            Check again
          </Button>
        ) : undefined
      }
    >
      <section className="more-tally-status">
        <p className="more-tally-indicator" data-attention={!connected || undefined}>{status}</p>
        {disconnected ? (
          <p className="more-caption">
            Open Threadflo Bridge on your Windows computer to connect your
            accounting company.
          </p>
        ) : (
          <>
            <div className="more-fact">
              <span>Company</span>
              <strong>{company || "Not chosen yet"}</strong>
            </div>
            <div className="more-fact">
              <span>Computer</span>
              <strong>{connection.deviceName || "Not paired"}</strong>
            </div>
            {offline ? (
              <>
                {reason ? (
                  <CheckNotice title={reason.title}>{reason.message}</CheckNotice>
                ) : (
                  <p className="more-caption">
                    Open TallyPrime on the paired computer. Bridge reconnects
                    automatically.
                  </p>
                )}
                <DirectoryRecord
                  name="Waiting entries"
                  detail="Saved here, sent when Tally opens"
                  href={manage}
                />
              </>
            ) : connected ? (
              <>
                <h2>Accounting</h2>
                <div className="more-fact">
                  <span>Historical records</span>
                  <strong>Read-only</strong>
                </div>
                <div className="more-fact">
                  <span>New entries</span>
                  <strong>
                    {sync === "Sync enabled"
                      ? "Automatic"
                      : sync ||
                        (summary.loading ? "Checking…" : "Status unavailable")}
                  </strong>
                </div>
                <p className="more-caption">
                  Set up printers and Tally on Threadflo Bridge for Windows.
                </p>
                {canReadInvoiceStatus && <DirectoryRecord
                  name="Check accounting status"
                  detail="View delivery for a specific record"
                  href="/sales/history?issued=1&from=more"
                />}
              </>
            ) : null}
          </>
        )}
        {connection.error && (
          <p role="alert">
            {connection.error.title} · {connection.error.body}
          </p>
        )}
        {summary.error && <p role="alert">{summary.error}</p>}
        <details className="more-tally-options">
          <summary>Connection options</summary>
          <div className="more-fact">
            <span>Connection name</span>
            <strong>{connection.name}</strong>
          </div>
          <div className="more-fact">
            <span>Connection</span>
            <strong>
              {connection.statusLabel} · {connection.modeLabel}
            </strong>
          </div>
          {connection.facts
            .filter((fact) => !["Company", "Computer"].includes(fact.label))
            .map((fact) => (
              <div className="more-fact" key={fact.label}>
                <span>{fact.label}</span>
                <strong>{fact.value}</strong>
              </div>
            ))}
          <a className="more-connection-manage" href={manage}>
            Manage connection
          </a>
          <Link className="more-connection-manage" href="/more/settings/bridge">
            Bridge queues and recovery
          </Link>
          <Button onClick={check}>Refresh status</Button>
        </details>
      </section>
    </MoreSurface>
  );
}
