"use client";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { MoreSurface } from "../MoreSurface";
import { Button } from "../ui";
import { DisconnectSheet, Heading, NavRow, Notice, RecordRow, Value, day, when } from "./parts";
import { TellsRow } from "../agents/slots";
import { useProviderStates } from "./useProviderStates";

type Account = { id: string; name: string; currency: string; timezone_name: string };
type Status = {
  configured: boolean;
  connection?: null | { adAccountId: string | null; adAccountName: string | null; expiresAt: string | null; connectedAt: string };
  adAccounts?: Account[];
  account?: Account;
};
const ERRORS: Record<string, string> = {
  authorization_cancelled: "You cancelled the Meta sign-in. Nothing was connected.",
  extra_permissions: "Meta granted more than read access, so Threadflo refused the connection. Sign in again and allow only reading your ads.",
  ads_read_missing: "Threadflo needs permission to read your ads. Sign in again and allow it.",
  not_configured: "Meta Ads is not set up in Threadflo yet.",
  oauth_state_invalid: "The sign-in expired or was opened in another browser. Try again.",
  oauth_business_mismatch: "You switched business or user during sign-in. Try again.",
};
const CONNECT = "/api/integrations/meta-ads/connect";

/** Meta Ads: connect, choose the ad account (Figma 3051:283), connected, and sign in again (Figma 3051:487). */
export function MetaConnection() {
  const params = useSearchParams();
  const stored = useProviderStates();
  const state = stored.data?.meta_ads;
  const [status, setStatus] = useState<Status | null>(null);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState(params.get("error") ? ERRORS[params.get("error")!] || "Meta could not be connected. Try again." : "");
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);

  // Only a live connection is read from Meta; an expired one would fail there.
  const live = state?.state === "choose_account" || state?.state === "connected";
  const load = useCallback(async () => {
    setFailed(false);
    const response = await fetch("/api/integrations/meta-ads/status", { cache: "no-store" });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) { setFailed(true); setStatus(null); return; }
    setStatus(body as Status);
  }, []);
  useEffect(() => { if (live) void load(); }, [live, load]);

  const post = async (path: string, body?: unknown) => {
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/integrations/meta-ads/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) { setError(json.error || "Meta did not accept that. Try again."); return false; }
      setStatus(null); setChoice(""); stored.retry();
      return true;
    } finally { setBusy(false); }
  };
  const sheet = confirm ? (
    <DisconnectSheet name="Meta Ads" busy={busy} onClose={() => setConfirm(false)} onConfirm={async () => { await post("disconnect"); setConfirm(false); }}>
      Threadflo removes its access in Meta and stops reading your ads. What was already read stays in Threadflo. Your ads are not changed.
    </DisconnectSheet>
  ) : null;
  const surface = (node: string | undefined, footer: React.ReactNode, children: React.ReactNode) => (
    <MoreSurface title="Meta Ads" back="/more/integrations" node={node} operationalHeader className="cx-screen" footer={footer}>
      {error ? <Notice tone="error" title="Meta Ads">{error}</Notice> : null}
      {children}
      {sheet}
    </MoreSurface>
  );

  if (stored.loading || (live && !status && !failed))
    return surface(undefined, null, <p className="cx-status" role="status">Checking Meta Ads…</p>);
  if (stored.error || !state)
    return surface(undefined, null, <><Notice tone="error" title="Meta Ads could not be checked">{stored.error || "Try again."}</Notice><Button onClick={stored.retry}>Retry</Button></>);

  if (state.state === "expired" || failed)
    return surface("3051:487", <a className="tf-button tf-action-primary tf-primary" href={CONNECT}>Sign in to Meta again</a>, <>
      <Notice tone="error" title={state.state === "expired" ? "Meta sign-in expired" : "Meta could not be read"}>
        {state.state === "expired"
          ? "Meta ends access after 60 days. Your earlier ad data is kept. Sign in again to keep it up to date."
          : "Threadflo could not read this ad account just now. Your earlier ad data is kept. Sign in again if this continues."}
      </Notice>
      <Value label="Ad account" value={[state.adAccountName, state.adAccountId].filter(Boolean).join(" · ") || "Not chosen"} />
      <Value label="Last read" value={when(state.updatedAt)} />
      <Value label="Access" value="Read only" />
      <Heading>Manage</Heading>
      <Button variant="danger" onClick={() => setConfirm(true)}>Disconnect</Button>
    </>);

  if (state.state === "choose_account") {
    const accounts = status?.adAccounts || [];
    return surface("3051:283",
      <Button variant="primary" disabled={!choice} loading={busy} onClick={() => void post("select-account", { adAccountId: choice })}>Use this account</Button>, <>
      <Notice tone="success" title="Signed in to Meta">Choose the ad account for this business.</Notice>
      <Heading>Ad accounts you manage</Heading>
      {accounts.length ? accounts.map((account) => (
        <RecordRow
          key={account.id}
          title={account.name}
          detail={`${account.id} · ${account.currency} · ${account.timezone_name}`}
          value={choice === account.id ? "Selected" : undefined}
          selected={choice === account.id}
          chevron={false}
          onClick={() => setChoice(account.id)}
        />
      )) : <Notice tone="attention" title="No ad accounts were shared">Sign in again and choose at least one ad account in the Meta window.</Notice>}
      <Notice title="Read access only">Threadflo reads campaigns and spend. It cannot create, edit or pause ads.</Notice>
    </>);
  }

  if (state.state === "connected") {
    const account = status?.account;
    return surface(undefined, null, <>
      <Notice tone="success" title="Connected">Read access only. {status?.connection?.expiresAt ? `Sign in again by ${day(status.connection.expiresAt)}.` : ""}</Notice>
      <Value label="Ad account" value={[account?.name || state.adAccountName, account?.id || state.adAccountId].filter(Boolean).join(" · ")} />
      <Value label="Access" value="Read only" />
      <Value label="Connected" value={day(status?.connection?.connectedAt)} />
      <Heading>Next</Heading>
      <NavRow title="Ad spend and campaigns" href="/more/integrations/meta-ads/performance" />
      <TellsRow connection="meta_ads" />
      <Heading>Manage</Heading>
      <Button variant="danger" onClick={() => setConfirm(true)}>Disconnect</Button>
    </>);
  }

  const available = state.state === "not_connected";
  return surface(undefined,
    available
      ? <a className="tf-button tf-action-primary tf-primary" href={CONNECT}>Continue to Meta</a>
      : <Button variant="primary" disabled>Continue to Meta</Button>, <>
    {available ? null : <Notice tone="attention" title="Not available yet">Meta sign-in is not switched on in Threadflo yet. Nothing is connected from this screen.</Notice>}
    <Heading>Threadflo will read</Heading>
    <Value label="Ad account" value="Name, currency, status" />
    <Value label="Campaigns" value="Names, budgets, status" />
    <Value label="Results" value="Daily spend, views, clicks" />
    <Notice title="Read access only">Threadflo reads campaigns and spend. It cannot create, edit or pause ads. You sign in on Meta&rsquo;s page; Threadflo never sees your password.</Notice>
  </>);
}
