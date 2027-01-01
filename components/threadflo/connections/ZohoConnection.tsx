"use client";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { MoreSurface } from "../MoreSurface";
import { Button } from "../ui";
import { ConnectField, DisconnectSheet, Heading, NavRow, Notice, RecordRow, Value, when } from "./parts";
import { TellsRow } from "../agents/slots";

type Status = {
  configured: boolean;
  writesLocked?: boolean;
  connection: null | { status: string; organizationId: string | null; organizationName: string | null; dataCenter: string | null; lastSuccessfulSyncAt: string | null; lastErrorMessage: string | null };
};
type Organisation = { id: string; name: string; currency_code?: string };
// Same keys as ZOHO_REGIONS on the server; India first for Threadflo's merchants.
const REGIONS: [string, string, string][] = [
  ["in", "India", "zoho.in"], ["us", "United States", "zoho.com"], ["eu", "Europe", "zoho.eu"], ["au", "Australia", "zoho.com.au"],
  ["jp", "Japan", "zoho.jp"], ["ca", "Canada", "zohocloud.ca"], ["sa", "Saudi Arabia", "zoho.sa"], ["ae", "United Arab Emirates", "zoho.ae"], ["cn", "China", "zoho.com.cn"],
];
const regionName = (dataCenter: string | null) => {
  if (!dataCenter) return "";
  const host = dataCenter.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const suffix = host.replace(/^www\.zohoapis\./, "").replace(/^zohoapis\./, "");
  const match = { in: "India", com: "United States", eu: "Europe", "com.au": "Australia", jp: "Japan", ca: "Canada", sa: "Saudi Arabia", ae: "United Arab Emirates", "com.cn": "China" }[suffix];
  return match || host;
};
const POSTING: Record<string, [string, string]> = {
  "Active for configured store": ["On", "On"],
  "Sync paused": ["Off", "Paused"],
  "Setup incomplete": ["Off", "Not started"],
};
const SETUP = "/more/settings/bridge/zoho";

/** Zoho Books: connect (Figma 3051:329) and connected with posting off (Figma 3051:372). */
export function ZohoConnection() {
  const params = useSearchParams();
  const [status, setStatus] = useState<Status | null>(null);
  const [sync, setSync] = useState<string | null>(null);
  const [loadError, setLoadError] = useState("");
  const [region, setRegion] = useState("in");
  const [organisations, setOrganisations] = useState<Organisation[] | null>(null);
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "error"; title: string; text: string } | null>(
    params.get("error") ? { tone: "error", title: "Zoho Books was not connected", text: "The sign-in did not finish. Nothing was connected. Try again." } : null,
  );

  const load = useCallback(async () => {
    setLoadError("");
    try {
      const [a, b] = await Promise.all([
        fetch("/api/integrations/zoho/status", { cache: "no-store" }),
        fetch("/api/bridge/status", { cache: "no-store" }),
      ]);
      const body = await a.json().catch(() => ({}));
      if (!a.ok) throw Error(a.status === 403 ? "Only an owner or admin can manage Zoho Books." : body.error || "Zoho Books could not be checked.");
      const bridge = b.ok ? await b.json().catch(() => ({})) : {};
      setStatus(body as Status);
      setSync(bridge?.zoho?.sync ?? null);
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : "Zoho Books could not be checked.");
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const connection = status?.connection && status.connection.status !== "disconnected" ? status.connection : null;
  const needsOrganisation = Boolean(connection && !connection.organizationId);
  useEffect(() => {
    if (!needsOrganisation) return;
    void fetch("/api/integrations/zoho/organizations", { cache: "no-store" })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw Error(body.error || "Zoho organisations could not be read.");
        setOrganisations(body.organizations || []);
      })
      .catch((cause) => setMessage({ tone: "error", title: "Zoho Books", text: cause.message }));
  }, [needsOrganisation]);

  const run = async (task: () => Promise<void>) => { setBusy(true); setMessage(null); try { await task(); } finally { setBusy(false); } };
  const json = async (url: string, body?: unknown) => {
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
    return { ok: response.ok, body: await response.json().catch(() => ({})) };
  };
  const test = () => run(async () => {
    const result = await json("/api/integrations/zoho/test");
    setMessage(result.ok && result.body.ok !== false
      ? { tone: "success", title: "Connection works", text: "Threadflo can read from Zoho Books." }
      : { tone: "error", title: "Connection test failed", text: result.body.error || result.body.message || "Zoho did not answer. Try again." });
    await load();
  });
  const choose = () => run(async () => {
    const organisation = organisations?.find((item) => item.id === choice);
    if (!organisation) return;
    const result = await json("/api/integrations/zoho/select-organization", { organizationId: organisation.id, organizationName: organisation.name });
    if (!result.ok || result.body.ok === false) setMessage({ tone: "error", title: "Organisation was not saved", text: result.body.error || "Zoho did not accept that organisation. Try again." });
    await load();
  });
  const disconnect = () => run(async () => {
    const result = await json("/api/bridge/zoho", { action: "disconnect" });
    if (!result.ok) setMessage({ tone: "error", title: "Zoho Books is still connected", text: result.body.error || "Disconnect did not finish. Try again." });
    setConfirm(false);
    await load();
  });

  const surface = (node: string | undefined, footer: React.ReactNode, children: React.ReactNode) => (
    <MoreSurface title="Zoho Books" back="/more/integrations" node={node} operationalHeader className="cx-screen" footer={footer}>
      {message ? <Notice tone={message.tone} title={message.title}>{message.text}</Notice> : null}
      {children}
      {confirm ? (
        <DisconnectSheet name="Zoho Books" busy={busy} onClose={() => setConfirm(false)} onConfirm={() => void disconnect()}>
          Threadflo stops reading from {connection?.organizationName || "Zoho Books"} and posting is turned off. What was already read stays in Threadflo. Your Zoho books are not changed.
        </DisconnectSheet>
      ) : null}
    </MoreSurface>
  );

  if (loadError) return surface(undefined, null, <><Notice tone="error" title="Zoho Books could not be checked">{loadError}</Notice><Button onClick={() => void load()}>Retry</Button></>);
  if (!status) return surface(undefined, null, <p className="cx-status" role="status">Checking Zoho Books…</p>);

  if (!connection) {
    const href = `/api/integrations/zoho/connect?from=connections&region=${encodeURIComponent(region)}`;
    return surface("3051:329",
      status.configured
        ? <a className="tf-button tf-action-primary tf-primary" href={href}>Continue to Zoho</a>
        : <Button variant="primary" disabled>Continue to Zoho</Button>, <>
      {status.configured ? null : <Notice tone="attention" title="Not available yet">Zoho sign-in is not switched on in Threadflo yet. Nothing is connected from this screen.</Notice>}
      <ConnectField label="Zoho region">
        <select value={region} onChange={(event) => setRegion(event.target.value)}>
          {REGIONS.map(([key, name, domain]) => <option key={key} value={key}>{name} · {domain}</option>)}
        </select>
      </ConnectField>
      <Heading>Threadflo will read</Heading>
      <Value label="Books" value="Organisation, accounts, taxes" />
      <Value label="Documents" value="Invoices, bills, credit notes" />
      <Value label="Money" value="Payments received and made" />
      {status.writesLocked
        ? <Notice title="Your books are not changed">Threadflo asks Zoho for read access only. Posting to Zoho is locked.</Notice>
        : <Notice tone="attention" title="Posting stays off">Zoho also asks you to allow creating invoices and bills. Threadflo sends nothing until you finish setup and turn posting on.</Notice>}
    </>);
  }

  if (needsOrganisation)
    return surface(undefined, <Button variant="primary" disabled={!choice} loading={busy} onClick={() => void choose()}>Use this organisation</Button>, <>
      <Notice tone="success" title="Signed in to Zoho">Choose the organisation for this business.</Notice>
      <Heading>Organisations you can open</Heading>
      {organisations === null ? <p className="cx-status" role="status">Reading organisations…</p>
        : organisations.length ? organisations.map((organisation) => (
          <RecordRow
            key={organisation.id}
            title={organisation.name}
            detail={[organisation.id, organisation.currency_code].filter(Boolean).join(" · ")}
            value={choice === organisation.id ? "Selected" : undefined}
            selected={choice === organisation.id}
            chevron={false}
            onClick={() => setChoice(organisation.id)}
          />
        )) : <Notice tone="attention" title="No organisations found">This Zoho sign-in has no Zoho Books organisation in the region you chose.</Notice>}
      <Heading>Manage</Heading>
      <Button variant="danger" onClick={() => setConfirm(true)}>Disconnect</Button>
    </>);

  const [posting, setup] = POSTING[sync || ""] || ["Off", "Not started"];
  const attention = connection.status === "error";
  return surface("3051:372", null, <>
    {attention
      ? <Notice tone="error" title="Needs attention">{connection.lastErrorMessage || "Zoho did not answer the last time Threadflo read from it."}</Notice>
      : <Notice tone="success" title="Connected">Reading from {connection.organizationName || "Zoho Books"}. {connection.lastSuccessfulSyncAt ? `Last read ${when(connection.lastSuccessfulSyncAt)}.` : "Not read yet."}</Notice>}
    <Value label="Organisation" value={connection.organizationName || connection.organizationId} />
    {regionName(connection.dataCenter) ? <Value label="Region" value={regionName(connection.dataCenter)} /> : null}
    <Value label="Reading" value={attention ? "Stopped" : "On"} />
    <Value label="Posting to Zoho" value={status.writesLocked ? "Locked" : posting} />
    <Heading>Next</Heading>
    <NavRow title={posting === "On" ? "Posting settings" : "Set up posting"} status={setup} href={SETUP} />
    <TellsRow connection="zoho_books" />
    <Heading>Manage</Heading>
    <Button loading={busy} onClick={() => void test()}>Test connection</Button>
    <Button variant="danger" onClick={() => setConfirm(true)}>Disconnect</Button>
  </>);
}
