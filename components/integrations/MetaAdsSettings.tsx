"use client";
import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Alert, Badge, Button, Empty, Row, Screen } from "@/components/threadflo/ui";
import "./meta-ads.css";

type Account = { id: string; name: string; currency: string; timezone_name: string; account_status: number; amount_spent?: string };
type Campaign = { id: string; name: string; objective: string; status: string; daily_budget?: string; lifetime_budget?: string };
type Day = { date_start: string; spend?: string; impressions?: string; clicks?: string };
type State =
  | { configured: false }
  | {
      configured: true;
      connection: null | { adAccountId: string | null; adAccountName: string | null; permissions: string[]; expiresAt: string | null; connectedAt: string };
      adAccounts?: Account[];
      account?: Account;
      campaigns?: Campaign[];
      insights?: Day[];
      range?: { since: string; until: string };
    };

const ERRORS: Record<string, string> = {
  authorization_cancelled: "You cancelled the Meta sign-in. Nothing was connected.",
  extra_permissions: "Meta granted more than read access, so Threadflo refused the connection. Connect again and allow only reading your ads.",
  ads_read_missing: "Threadflo needs permission to read your ads. Connect again and allow it.",
  not_configured: "Meta Ads is not set up on this server yet.",
  oauth_state_invalid: "The sign-in expired or was opened in another browser. Try again.",
  oauth_business_mismatch: "You switched business or user during sign-in. Try again.",
};
// Meta returns budgets in the currency's minor unit (paise for INR).
const minor = (v: string | undefined, currency: string) =>
  v ? new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(Number(v) / 100) : null;
const major = (v: string | undefined, currency: string) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(Number(v ?? 0));
const count = (v: string | undefined) => new Intl.NumberFormat("en-IN").format(Number(v ?? 0));
const ACCOUNT_STATUS: Record<number, string> = { 1: "Active", 2: "Disabled", 3: "Unsettled", 7: "Pending review", 9: "In grace period", 100: "Pending closure", 101: "Closed" };

export function MetaAdsSettings() {
  const params = useSearchParams();
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState<string | null>(params.get("error") ? ERRORS[params.get("error")!] ?? "Meta could not be connected. Try again." : null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/integrations/meta-ads/status", { cache: "no-store" });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) { setError(body.error ?? "Could not load Meta Ads"); setState(null); return; }
    setState(body as State);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const post = async (path: string, body?: unknown) => {
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/integrations/meta-ads/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) setError(json.error ?? "Request failed");
      await load();
    } finally { setBusy(false); }
  };

  const disconnect = () => {
    if (window.confirm("Disconnect Meta Ads? Threadflo will remove its access in Meta and delete the stored connection.")) void post("disconnect");
  };

  return (
    <Screen title="Meta Ads" back="/more/integrations/meta-ads" detail>
      {params.get("connected") ? <Alert title="Meta connected">Choose the ad account Threadflo should read.</Alert> : null}
      {error ? <Alert title="Meta Ads" tone="urgent">{error}</Alert> : null}
      {!state ? (error ? null : <p role="status">Checking Meta Ads…</p>)
        : !state.configured ? <Empty title="Meta Ads is not set up">This server has no Meta app configured yet.</Empty>
        : !state.connection ? (
          <div className="tf-stack">
            <Empty title="Connect your Meta ad account">
              See your campaigns and daily ad spend next to your orders and payments.
            </Empty>
            <ul className="tf-meta meta-ads-points">
              <li>Threadflo asks Meta for <strong>read-only</strong> access (ads_read). You choose which ad accounts to share.</li>
              <li>Threadflo reads account details, campaigns and daily spend, impressions and clicks.</li>
              <li>Threadflo never creates, changes, pauses or deletes ads, budgets or audiences.</li>
              <li>You can disconnect at any time here or in Facebook Settings → Business integrations.</li>
            </ul>
            <a className="tf-button tf-action-primary tf-primary" href="/api/integrations/meta-ads/connect">Connect with Facebook</a>
            <p className="tf-meta"><a href="/legal/privacy">Privacy policy</a> · <a href="/legal/data-deletion">Data deletion</a></p>
          </div>
        ) : !state.connection.adAccountId ? (
          <div className="tf-stack">
            <h2>Choose an ad account</h2>
            {state.adAccounts?.length ? state.adAccounts.map((a) => (
              <Row key={a.id} title={a.name} meta={`${a.id} · ${a.currency} · ${a.timezone_name}`}
                onClick={busy ? undefined : () => void post("select-account", { adAccountId: a.id })} />
            )) : <Empty title="No ad accounts shared">Reconnect and select at least one ad account in the Meta window.</Empty>}
            <Button variant="danger" onClick={disconnect} loading={busy}>Disconnect</Button>
          </div>
        ) : state.account ? (
          <div className="tf-stack">
            <Row title={state.account.name} meta={`${state.account.id} · ${state.account.currency} · ${state.account.timezone_name}`}
              end={<Badge tone={state.account.account_status === 1 ? "healthy" : "watch"}>{ACCOUNT_STATUS[state.account.account_status] ?? `Status ${state.account.account_status}`}</Badge>} />
            <p className="tf-meta">Read-only access · connected {new Date(state.connection.connectedAt).toLocaleDateString("en-IN")}
              {state.connection.expiresAt ? ` · reconnect by ${new Date(state.connection.expiresAt).toLocaleDateString("en-IN")}` : ""}</p>

            <h2>Daily performance{state.range ? ` (${state.range.since} to ${state.range.until})` : ""}</h2>
            {state.insights?.length ? (
              <table className="meta-ads-table">
                <thead><tr><th>Date</th><th>Spend</th><th>Impressions</th><th>Clicks</th></tr></thead>
                <tbody>{state.insights.map((d) => (
                  <tr key={d.date_start}><td>{d.date_start}</td><td>{major(d.spend, state.account!.currency)}</td><td>{count(d.impressions)}</td><td>{count(d.clicks)}</td></tr>
                ))}</tbody>
              </table>
            ) : <p className="tf-meta">No ad delivery in this period.</p>}

            <h2>Campaigns</h2>
            {state.campaigns?.length ? state.campaigns.map((c) => (
              <Row key={c.id} title={c.name}
                meta={[c.objective.replace(/^OUTCOME_/, "").toLowerCase(), minor(c.daily_budget, state.account!.currency) && `${minor(c.daily_budget, state.account!.currency)}/day`,
                  minor(c.lifetime_budget, state.account!.currency) && `${minor(c.lifetime_budget, state.account!.currency)} lifetime`].filter(Boolean).join(" · ")}
                end={<Badge tone={c.status === "ACTIVE" ? "healthy" : "neutral"}>{c.status.toLowerCase()}</Badge>} />
            )) : <p className="tf-meta">No campaigns in this ad account.</p>}

            <p className="tf-meta">Threadflo only displays this data. Changes to your ads are made in Meta Ads Manager.</p>
            <Button variant="danger" onClick={disconnect} loading={busy}>Disconnect Meta Ads</Button>
          </div>
        ) : null}
    </Screen>
  );
}
