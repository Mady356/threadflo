"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { SoftCard } from "@/components/os/SoftCard";
import { useOSStore } from "@/lib/os-store";
import { SYNTHETIC_DEMO_BUSINESS_ID } from "@/lib/demo/synthetic-tenant";

type IntegrationStatus = {
  provider: "zoho_books";
  configured: boolean;
  connection: null | {
    id: string;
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
    createdAt: string;
  }>;
};

type Org = { id: string; name: string; currency_code?: string | null };

export default function IntegrationsSettingsPage() {
  const store = useOSStore();
  const demoBlocked = store.isSyntheticDemo || store.businessGroup.is_demo || store.businessGroup.id === SYNTHETIC_DEMO_BUSINESS_ID;
  const [status, setStatus] = useState<IntegrationStatus | null>(null);
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [selectOrg, setSelectOrg] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/integrations/zoho/status");
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Failed to load");
      setStatus(data);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Failed to load integration status");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("error")) setMessage(params.get("error"));
    if (params.get("connected") === "1") setMessage("Zoho connected. Select an organization.");
    if (params.get("select_org") === "1") setSelectOrg(true);
    void load();
  }, [load]);

  useEffect(() => {
    if (!selectOrg && status?.connection?.status === "connected" && !status.connection.organizationId) {
      setSelectOrg(true);
    }
  }, [selectOrg, status]);

  const loadOrgs = async () => {
    setBusy(true);
    try {
      const response = await fetch("/api/integrations/zoho/organizations");
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Failed to load organizations");
      setOrgs(data.organizations || []);
      setSelectOrg(true);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Failed to load organizations");
    } finally {
      setBusy(false);
    }
  };

  const selectOrganization = async (org: Org) => {
    setBusy(true);
    try {
      const response = await fetch("/api/integrations/zoho/select-organization", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId: org.id, organizationName: org.name }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Failed to select organization");
      setMessage(data.test?.ok ? "Organization selected and connection verified." : data.test?.message || "Selected");
      setSelectOrg(false);
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Selection failed");
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    if (!window.confirm("Disconnect Zoho Books? Historical sync links are kept for audit.")) return;
    setBusy(true);
    try {
      const response = await fetch("/api/integrations/zoho/disconnect", { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Disconnect failed");
      setMessage("Disconnected");
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Disconnect failed");
    } finally {
      setBusy(false);
    }
  };

  const syncNow = async () => {
    setBusy(true);
    try {
      const response = await fetch("/api/integrations/zoho/status", { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Sync failed");
      setMessage(`Processed ${data.result?.processed ?? 0} · synced ${data.result?.synced ?? 0} · failed ${data.result?.failed ?? 0}`);
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Sync failed");
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    try {
      const response = await fetch("/api/integrations/zoho/test", { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || data.message || "Test failed");
      setMessage(data.message || (data.ok ? "Connection OK" : "Connection failed"));
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Test failed");
    } finally {
      setBusy(false);
    }
  };

  const conn = status?.connection;

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <div className="mb-6 flex items-center justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-muted">
            <Link href="/settings" className="hover:text-ink">Settings</Link>
            {" · "}
            Integrations
          </p>
          <h1 className="mt-1 font-display text-3xl text-ink">Accounting</h1>
          <p className="mt-2 text-sm text-muted">
            threadflo remains the operational system of record. Zoho Books receives accounting consequences after sales and purchases are finalized.
          </p>
        </div>
      </div>

      {demoBlocked ? (
        <SoftCard className="mb-4 border border-amber-700/30 bg-amber-50/70">
          <p className="text-sm font-black text-amber-950">Synthetic demo tenant — integrations blocked</p>
          <p className="mt-1 text-sm text-ink/65">
            Accounting sync, payment posting and commercial reporting enqueue are disabled for {SYNTHETIC_DEMO_BUSINESS_ID}. Demo records stay out of real merchant books.
          </p>
        </SoftCard>
      ) : null}

      {message ? (
        <p className="mb-4 rounded-xl bg-white px-4 py-3 text-sm font-medium text-ink shadow-sm ring-1 ring-border">
          {message}
        </p>
      ) : null}

      <SoftCard>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-black text-ink">Zoho Books</h2>
            {loading ? (
              <p className="mt-2 text-sm text-muted">Loading…</p>
            ) : !status?.configured ? (
              <p className="mt-2 text-sm text-muted">Not configured</p>
            ) : !conn || conn.status === "disconnected" ? (
              <p className="mt-2 text-sm text-muted">Not connected</p>
            ) : (
              <div className="mt-2 space-y-1 text-sm">
                <p className="font-semibold text-sageDark">
                  {conn.status === "connected" && conn.organizationId
                    ? "Organization selected"
                    : conn.status === "connected"
                      ? "Authorization saved — organization not selected"
                      : conn.status.replaceAll("_", " ")}
                </p>
                {conn.organizationName ? (
                  <p className="text-muted">Organization: {conn.organizationName}</p>
                ) : (
                  <p className="text-muted">Organization: not selected</p>
                )}
                <p className="text-muted">
                  Last sync: {conn.lastSuccessfulSyncAt ? new Date(conn.lastSuccessfulSyncAt).toLocaleString() : "—"}
                </p>
                <p className="text-muted">
                  Pending: {conn.pending} · Failed: {conn.failed} · Needs review: {conn.requiresReview}
                </p>
                {conn.lastErrorMessage ? (
                  <p className="text-red-700">{conn.lastErrorMessage}</p>
                ) : null}
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {!status?.configured ? null : !conn || conn.status === "disconnected" ? (
              <a
                href="/api/integrations/zoho/connect"
                className="inline-flex min-h-10 items-center rounded-full bg-sage px-4 text-sm font-black text-white"
              >
                Connect
              </a>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={syncNow}
                  className="inline-flex min-h-10 items-center rounded-full bg-sage px-4 text-sm font-black text-white disabled:opacity-50"
                >
                  Sync Now
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={test}
                  className="inline-flex min-h-10 items-center rounded-full bg-white px-4 text-sm font-black text-ink ring-1 ring-border disabled:opacity-50"
                >
                  Test
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={loadOrgs}
                  className="inline-flex min-h-10 items-center rounded-full bg-white px-4 text-sm font-black text-ink ring-1 ring-border disabled:opacity-50"
                >
                  Organizations
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={disconnect}
                  className="inline-flex min-h-10 items-center rounded-full bg-white px-4 text-sm font-black text-ink ring-1 ring-border disabled:opacity-50"
                >
                  Disconnect
                </button>
              </>
            )}
          </div>
        </div>

        {!status?.configured ? (
          <p className="mt-4 text-sm text-muted">
            Set ZOHO_CLIENT_ID, ZOHO_CLIENT_SECRET, ZOHO_REDIRECT_URI, and ZOHO_TOKEN_ENCRYPTION_KEY on the server.
            Apply migration 008, then return here to connect.
          </p>
        ) : null}
      </SoftCard>

      {selectOrg ? (
        <SoftCard className="mt-4">
          <h3 className="text-lg font-black text-ink">Select Zoho organization</h3>
          <p className="mt-1 text-sm text-muted">Choose the Books organization that should receive threadflo accounting posts.</p>
          {!orgs.length ? (
            <button
              type="button"
              disabled={busy}
              onClick={loadOrgs}
              className="mt-4 inline-flex min-h-10 items-center rounded-full bg-sage px-4 text-sm font-black text-white"
            >
              Load organizations
            </button>
          ) : (
            <ul className="mt-4 space-y-2">
              {orgs.map((org) => (
                <li key={org.id}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => selectOrganization(org)}
                    className="flex w-full items-center justify-between rounded-xl bg-white px-4 py-3 text-left ring-1 ring-border hover:bg-sageSoft"
                  >
                    <span className="font-semibold text-ink">{org.name}</span>
                    <span className="text-xs text-muted">{org.currency_code || org.id}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </SoftCard>
      ) : null}

      <SoftCard className="mt-4">
        <h2 className="text-xl font-black text-ink">TallyPrime</h2>
        <p className="mt-2 text-sm text-muted">Not paired. No vouchers are sent, and live Tally compatibility has not been verified.</p>
        <p className="mt-2 text-sm text-muted">
          A local bridge must connect outward to threadflo. Tally&apos;s HTTP port stays on the shop network. Until a test company is paired, download is the only import path.
        </p>
      </SoftCard>

      {status?.issues && status.issues.length > 0 ? (
        <SoftCard className="mt-4">
          <h3 className="text-lg font-black text-ink">Issues</h3>
          <ul className="mt-3 space-y-2">
            {status.issues.map((issue) => (
              <li key={issue.id} className="rounded-xl bg-white px-4 py-3 text-sm ring-1 ring-border">
                <p className="font-semibold text-ink">
                  {issue.entityType} · {issue.entityId}
                </p>
                <p className="text-muted">{issue.status} · {issue.eventType}</p>
                {issue.lastError ? <p className="mt-1 text-red-700">{issue.lastError}</p> : null}
              </li>
            ))}
          </ul>
        </SoftCard>
      ) : null}
    </div>
  );
}
