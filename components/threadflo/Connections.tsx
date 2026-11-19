"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { bridgeUrl } from "@/lib/bridge/host";
import { Button } from "./ui";
type Status = {
  online: boolean;
  canManage: boolean;
  attention: number;
  erp: {
    name: string;
    status: string;
    label: string;
    lastSyncAt: string | null;
  } | null;
  deviceDetails: {
    id: string;
    name: string;
    osLabel: string;
    online: boolean;
    lastSeenAt: string | null;
  }[];
  company: {
    name: string;
    facts: { label: string; value: string }[];
    deviceName: string | null;
    error: { title: string; body: string; action: string } | null;
  } | null;
  jobs: { pending: number; running: number; failed: number };
  failures: {
    id: string;
    title: string;
    status: string;
    error: { title: string; body: string; action: string } | null;
  }[];
};
export function Connections() {
  const auth = useAuth(),
    [status, setStatus] = useState<Status | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setStatus(null);
    setError("");
    void fetch("/api/bridge/status", {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok)
          throw Error(
            response.status === 403
              ? "You do not have permission to view these connections."
              : body.error || "Connection status unavailable.",
          );
        if (!controller.signal.aborted) setStatus(body);
      })
      .catch((reason) => {
        if (!controller.signal.aborted) setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [auth.user?.businessId, auth.user?.id, attempt]);
  return (
    <section
      className="wf-master-screen wf-connections"
      data-figma-node="2188:12613"
    >
      <header className="wf-task-header">
        <Link className="wf-back" href="/more" aria-label="Back to More">
          <img src="/approved/icons/back.svg" width="20" height="20" alt="" />
        </Link>
        <div>
          <h1>Connections</h1>
          <small>Tally &amp; Threadflo Bridge</small>
        </div>
      </header>
      <div className="wf-master-body">
        {loading ? <p role="status">Checking connections…</p> : null}
        {error ? (
          <section role="alert" className="wf-review-card">
            {error}
            <Button onClick={() => setAttempt((value) => value + 1)}>
              Retry connection status
            </Button>
          </section>
        ) : null}
        {status ? (
          <>
            <span className="wf-status">
              {status.company ? "Paired" : "Not paired"} · Bridge{" "}
              {status.online ? "online" : "offline"}
            </span>
            <Link className="wf-review-card" href="/more/settings/bridge">
              <strong>
                {status.erp?.name || "Accounting company not connected"}
              </strong>
              <small>
                {status.erp?.label || "Set up a company in Threadflo Bridge"}
                {status.company?.deviceName
                  ? ` · ${status.company.deviceName}`
                  : ""}
              </small>
              {status.company?.facts.map((fact) => (
                <small key={fact.label}>
                  {fact.label} · {fact.value}
                </small>
              ))}
            </Link>
            {status.deviceDetails.map((device) => (
              <section className="wf-review-card" key={device.id}>
                <strong>{device.name}</strong>
                <small>
                  {device.osLabel} · {device.online ? "Online" : "Offline"}
                </small>
                <small>
                  {device.lastSeenAt
                    ? `Last seen ${new Date(device.lastSeenAt).toLocaleString()}`
                    : "Not yet seen"}
                </small>
              </section>
            ))}
            <section className="wf-review-card">
              <strong>Accounting &amp; print queue</strong>
              <small>
                {status.jobs.pending} queued · {status.jobs.running} running ·{" "}
                {status.jobs.failed} failed
              </small>
              {status.erp?.lastSyncAt ? (
                <small>
                  Last sync {new Date(status.erp.lastSyncAt).toLocaleString()}
                </small>
              ) : null}
            </section>
            {status.company?.error ? (
              <a className="wf-review-card" href={bridgeUrl("/erp")}>
                <strong>{status.company.error.title}</strong>
                <small>{status.company.error.body}</small>
                <span>{status.company.error.action} ›</span>
              </a>
            ) : null}
            {status.failures.map((failure) => (
              <a
                className="wf-review-card"
                href={bridgeUrl("/jobs")}
                key={failure.id}
              >
                <strong>
                  {failure.title} · {failure.status}
                </strong>
                <small>
                  {failure.error?.body ||
                    "Open Bridge for the recorded error and recovery action."}
                </small>
              </a>
            ))}
            {status.canManage ? (
              <Link
                className="tf-button tf-primary"
                href="/more/settings/bridge"
              >
                View connection
              </Link>
            ) : (
              <p className="wf-caption">
                Ask an owner or administrator to pair or manage devices.
                Operational work does not depend on messaging connections.
              </p>
            )}
            <Button onClick={() => setAttempt((value) => value + 1)}>
              Refresh status
            </Button>
          </>
        ) : null}
      </div>
    </section>
  );
}
