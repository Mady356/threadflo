"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Row, Screen } from "./ui";

type Status = {
  configured: boolean;
  connection: null | {
    status: string;
    organizationId: string | null;
    organizationName: string | null;
    lastSuccessfulSyncAt: string | null;
    lastErrorMessage: string | null;
    pending: number;
    failed: number;
    requiresReview: number;
  };
  issues?: Array<{
    id: string;
    eventType: string;
    entityType: string;
    entityId: string;
    status: string;
    lastError: string | null;
  }>;
};

function zohoLabel(connection: Status["connection"]) {
  if (!connection || connection.status === "disconnected") return "Not connected";
  if (connection.status === "connected" && connection.organizationId) return "Organization selected";
  if (connection.status === "connected") return "Authorization saved — organization not selected";
  return connection.status.replaceAll("_", " ");
}

export function AccountingSettings() {
  const [status, setStatus] = useState<Status | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const response = await fetch("/api/integrations/zoho/status");
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not load accounting status");
    setStatus(data);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("error")) setMessage(params.get("error"));
    if (params.get("connected") === "1") setMessage("Zoho authorization returned. Select an organization before any document is posted.");
    void load().catch((error: unknown) => {
      setMessage(error instanceof Error ? error.message : "Could not load accounting status");
    });
  }, [load]);

  const run = async (path: string, method = "POST") => {
    setBusy(true);
    try {
      const response = await fetch(path, { method });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || data.message || "Request failed");
      setMessage(data.message || "Updated");
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Request failed");
    } finally {
      setBusy(false);
    }
  };

  const connection = status?.connection;
  const ready = Boolean(connection && connection.status !== "disconnected");

  return (
    <Screen title="Accounting" back="/more/integrations" detail>
      {message ? <Alert title={message} /> : null}
      <div className="tf-list">
        <Row
          title="Zoho Books"
          meta={status ? zohoLabel(connection ?? null) : "Loading"}
          end={<Badge tone={connection?.organizationId ? "healthy" : "watch"}>{connection?.organizationId ? "Selected" : "Off"}</Badge>}
        />
        <Row title="TallyPrime" meta="Not paired. No vouchers are sent." end={<Badge>Off</Badge>} />
      </div>
      {connection?.organizationName ? <p className="tf-sub">Organization: {connection.organizationName}</p> : null}
      <p className="tf-sub">
        Pending {connection?.pending ?? 0} · Failed {connection?.failed ?? 0} · Review {connection?.requiresReview ?? 0}
      </p>
      <p className="tf-sub">
        Last successful sync: {connection?.lastSuccessfulSyncAt ? new Date(connection.lastSuccessfulSyncAt).toLocaleString() : "none"}
      </p>
      {connection?.lastErrorMessage ? <Alert title={connection.lastErrorMessage} tone="watch" /> : null}
      {!status?.configured ? (
        <Alert title="Zoho is not configured on this server" tone="watch">
          Set the server Zoho client id, secret, redirect, and token key. No live books are connected.
        </Alert>
      ) : (
        <div className="tf-stack">
          {!ready ? <a className="tf-button tf-primary" href="/api/integrations/zoho/connect">Connect Zoho Books</a> : null}
          {ready ? <Button variant="primary" disabled={busy} onClick={() => run("/api/integrations/zoho/test")}>Test connection</Button> : null}
          {ready ? <Button disabled={busy} onClick={() => run("/api/integrations/zoho/status")}>Retry pending</Button> : null}
          {ready ? <Button disabled={busy} onClick={() => run("/api/integrations/zoho/disconnect")}>Disconnect</Button> : null}
        </div>
      )}
      {status?.issues?.length ? (
        <div className="tf-list">
          {status.issues.map((issue) => (
            <Row
              key={issue.id}
              title={`${issue.entityType} ${issue.entityId}`}
              meta={`${issue.status}${issue.lastError ? ` · ${issue.lastError}` : ""}`}
              watch={issue.status !== "synced"}
            />
          ))}
        </div>
      ) : null}
    </Screen>
  );
}
