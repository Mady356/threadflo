"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { Decision } from "@/lib/intelligence/product-stock/cases";
import type { Profile } from "@/lib/intelligence/product-stock/profile";

type Case = { id: string; revision: number; status: string; last_observed_at: string; snoozed_until: string | null; recommendation: Decision; evidence: Profile };
type Choice = { subject: string; title: string; unit: string };
type Location = { id: string; name: string };
type Event = { id: string; kind: string; created_at: string; payload: { reason?: string; recipient?: string; learning?: string; observedSales?: number | null; availableBefore?: number | null; availableAfter?: number | null } };
const statusNames: Record<string, string> = { open: "Needs review", approved: "Approved for review", rejected: "Rejected", dismissed: "Dismissed", snoozed: "Snoozed", resolved: "Resolved" };
const metricNames: Record<keyof Profile["metrics"], string> = {
  physical: "Physical stock", available: "Available to sell", storefront: "Storefront availability",
  reserved: "Reserved", held: "Damaged or held", production: "In production", oldestAvailable: "Oldest available stock",
  gross: "Recorded units sold", returned: "Matched returns", net: "Net units sold", revenue: "Recorded revenue",
  netRevenue: "Net revenue", discount: "Recorded discounts", stockInvestment: "Stock investment", margin: "Margin",
  velocity: "Recorded sales per day", sellThrough: "Sell-through", turnover: "Turnover", coverageDays: "Estimated stock cover",
};
const eventNames: Record<string, string> = {
  detected: "Case detected", refreshed: "Evidence refreshed", approve: "Approved", reject: "Rejected",
  dismiss: "Dismissed", snooze: "Snoozed", resolve: "Resolved", reopen: "Reopened", outcome: "Outcome measured",
  handoff: "Advertising review requested",
};
const format = (value: number | null | undefined) => value == null ? "Unavailable" : new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value);
const choiceKey = (choice: Choice) => JSON.stringify([choice.subject, choice.unit]);

async function stockApi<T>(query: Record<string, string>, body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api/intelligence/product-stock?" + new URLSearchParams(query), {
    method: body ? "POST" : "GET", cache: "no-store", signal: signal ?? AbortSignal.timeout(55_000),
    headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "Product & Stock is unavailable.");
  return data;
}

function ProfileDetails({ profile }: { profile: Profile }) {
  const forecast = profile.forecast;
  return <div className="in-stock-evidence">
    <p>{profile.authority.selection}. Evidence through {profile.to}. Sales coverage {profile.salesCoverage.replaceAll("_", " ")}.</p>
    <p>Expected demand over {forecast.horizon} days · {format(forecast.expected)} {forecast.expected === null ? "" : profile.unit}
      {forecast.interval && <> · empirical range {format(forecast.interval[0])}–{format(forecast.interval[1])}</>}
      {forecast.risk !== "unknown" && <> · stock risk {forecast.risk}</>}</p>
    {profile.product.href && <Link href={profile.product.href}>Open product</Link>}
    <details><summary>Calculations and source records</summary>
      <p>{forecast.method}. {forecast.daysObserved} whole days classified, {forecast.daysAvailable} verified available days.</p>
      {[...profile.conflicts, ...profile.gaps].length > 0 && <ul>{[...profile.conflicts, ...profile.gaps].map(gap => <li key={gap}>{gap}</li>)}</ul>}
      <dl>{Object.entries(profile.metrics).map(([key, metric]) => <div key={key}>
        <dt>{metricNames[key as keyof Profile["metrics"]]} · {format(metric.value)} {metric.value !== null && metric.unit}</dt>
        <dd>{metric.formula}. {metric.source} · {metric.period.from} to {metric.period.to}. {metric.limitation}</dd>
      </div>)}</dl>
      {profile.sourceRecords.length ? <ul>{profile.sourceRecords.map(ref => <li key={JSON.stringify([ref.system, ref.kind, ref.id])}>
        {ref.href ? <Link href={ref.href}>{ref.kind.replaceAll("_", " ")} {ref.id}</Link> : <>{ref.kind.replaceAll("_", " ")} {ref.id}</>} · {ref.system}{ref.at && <> · {ref.at.slice(0, 10)}</>}
      </li>)}</ul> : <p>No matching source records.</p>}
    </details>
  </div>;
}

function CaseCard({ row, canReview, busy, onReview, onHistory }: {
  row: Case; canReview: boolean; busy: boolean;
  onReview: (row: Case, command: string, reason?: string) => Promise<void>;
  onHistory: (id: string) => Promise<Event[]>;
}) {
  const [events, setEvents] = useState<Event[]>();
  const [reason, setReason] = useState("");
  const [timelineOpen, setTimelineOpen] = useState(false);
  const decision = row.recommendation;
  const review = async (command: string) => { await onReview(row, command, reason); };
  return <article className="in-insight in-stock-card">
    <p>{statusNames[row.status]}{row.snoozed_until && <> until {row.snoozed_until.slice(0, 10)}</>}</p>
    <h3>{row.evidence.product.title}{row.evidence.variant ? ` · ${row.evidence.variant}` : ""} — {decision.title}</h3>
    <p>{decision.investigation}</p><p><strong>{decision.advice}</strong></p>
    {decision.priorLearning && <p>{decision.priorLearning}</p>}
    {decision.quantity !== undefined && <p>Review {format(decision.quantity)} {row.evidence.unit}
      {decision.range && <> · range {format(decision.range[0])}–{format(decision.range[1])}</>}
      {decision.orderBy && <> · review by {decision.orderBy}</>}
      {decision.expenditureMinor !== undefined && <> · {format(decision.expenditureMinor)} {decision.currency} minor units</>}</p>}
    {decision.alternatives.length > 0 && <details><summary>Other options</summary><ul>{decision.alternatives.map(item => <li key={item}>{item}</li>)}</ul></details>}
    <ProfileDetails profile={row.evidence} />
    {canReview && <>
      {["open", "approved", "snoozed"].includes(row.status) && <label>Review reason
        <input maxLength={600} placeholder="Required for rejection, dismissal or resolution" value={reason} onChange={e => setReason(e.target.value)} />
      </label>}
      <div className="in-actions">
        {row.status === "open" && <>
          <button disabled={busy} onClick={() => void review("approve")}>Approve recommendation</button>
          <button disabled={busy || !reason.trim()} onClick={() => void review("reject")}>Reject</button>
          <button disabled={busy} onClick={() => void review("snooze")}>Snooze 7 days</button>
        </>}
        {["open", "snoozed"].includes(row.status) && <button disabled={busy || !reason.trim()} onClick={() => void review("dismiss")}>Dismiss</button>}
        {["open", "approved", "snoozed"].includes(row.status) && <button disabled={busy || !reason.trim()} onClick={() => void review("resolve")}>Resolve</button>}
        {row.status === "approved" && decision.handoff && <button disabled={busy} onClick={() => void review("handoff")}>Request Advertising review</button>}
        {["approved", "rejected", "resolved"].includes(row.status) && <button disabled={busy} onClick={() => void review("outcome")}>Measure outcome</button>}
        {["rejected", "dismissed", "resolved", "snoozed"].includes(row.status) && <button disabled={busy} onClick={() => void review("reopen")}>Reopen</button>}
      </div>
    </>}
    <details open={timelineOpen} onToggle={e => {
      const open = e.currentTarget.open;
      setTimelineOpen(open);
      if (open && !events) void onHistory(row.id).then(setEvents).catch(() => setTimelineOpen(false));
    }}><summary>Case history</summary>
      {events ? <ol>{events.map(event => <li key={event.id}>
        {eventNames[event.kind] ?? event.kind} · {event.created_at.slice(0, 10)}
        {event.payload.reason && <> · {event.payload.reason}</>}
        {event.payload.learning && <p>Recorded sales {format(event.payload.observedSales)}. Available stock {format(event.payload.availableBefore)} → {format(event.payload.availableAfter)}. {event.payload.learning}</p>}
      </li>)}</ol> : <p>Loading case history…</p>}
    </details>
  </article>;
}

export function ProductStock({ entity, canReview }: { entity: string; canReview: boolean }) {
  const [locations, setLocations] = useState<Location[]>([]);
  const [choices, setChoices] = useState<Choice[]>([]);
  const [location, setLocation] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [cases, setCases] = useState<Case[]>([]);
  const [profile, setProfile] = useState<Profile>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    void stockApi<{ locations: Location[] }>({ view: "choices", entity }, undefined, controller.signal)
      .then(data => {
        setLocations(data.locations);
        const remembered = sessionStorage.getItem(`threadflo:product-stock-location:${entity}`);
        setLocation(data.locations.find(location => location.id === remembered)?.id ?? data.locations[0]?.id ?? "");
        if (!data.locations.length) setLoading(false);
      })
      .catch(err => { if (!controller.signal.aborted) { setError(err.message); setLoading(false); } });
    return () => controller.abort();
  }, [entity]);
  useEffect(() => {
    if (!location) return;
    const controller = new AbortController();
    void Promise.all([
      stockApi<{ products: Choice[] }>({ view: "choices", entity, location }, undefined, controller.signal),
      stockApi<{ cases: Case[] }>({ view: "cases", entity, location }, undefined, controller.signal),
    ]).then(([choices, cases]) => { setChoices(choices.products); setCases(cases.cases); })
      .catch(err => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [entity, location]);

  async function work(action: () => Promise<void>) {
    setError(""); setNotice(""); setBusy(true);
    try { await action(); }
    catch (err) { setError(err instanceof Error ? err.message : "Product & Stock is unavailable."); }
    finally { setBusy(false); }
  }
  async function refresh() {
    const data = await stockApi<{ cases: Case[] }>({ view: "cases", entity, location });
    setCases(data.cases);
  }
  async function check() {
    const scopes = choices.filter(choice => selected.includes(choiceKey(choice))).map(({ subject, unit }) => ({ entity, location, subject, unit }));
    if (canReview) {
      const result = await stockApi<{ checked: number; cases: string[] }>({}, { action: "monitor", scopes });
      await refresh();
      setNotice(result.cases.length ? `Checked ${result.checked} product scopes. Cases are up to date.` : "The selected stock checks found no conditions needing review.");
    }
    if (scopes.length === 1) setProfile((await stockApi<{ profile: Profile }>({ ...scopes[0], view: "profile" })).profile);
    else setProfile(undefined);
  }

  return <section className="in-reports in-stock" aria-label="Product & Stock">
    <h1>Product &amp; Stock</h1>
    {locations.length > 0 && <div className="in-stock-control"><label htmlFor="stock-location">Inventory location</label>
      <select id="stock-location" value={location} disabled={busy} onChange={e => {
        sessionStorage.setItem(`threadflo:product-stock-location:${entity}`, e.target.value);
        setLocation(e.target.value); setSelected([]); setChoices([]); setCases([]); setProfile(undefined); setError(""); setNotice(""); setLoading(true);
      }}>{locations.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
    </div>}
    {loading && <p role="status">Loading stock evidence…</p>}
    {error && <p className="in-alert" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!loading && !locations.length && !error && <p>No inventory locations are available in this store.</p>}
    {choices.length > 0 && <div className="in-stock-choose">
      <div className="in-stock-control">
        <label htmlFor="stock-products">{canReview ? "Products to check" : "Product to inspect"}</label>
        <select id="stock-products" multiple={canReview} size={canReview ? Math.min(4, choices.length) : undefined}
          value={canReview ? selected : selected[0] ?? ""} disabled={busy}
          onChange={e => setSelected([...e.target.selectedOptions].map(option => option.value).filter(Boolean).slice(0, 12))}>
          {!canReview && <option value="">Choose a product</option>}
          {choices.map(choice => <option key={choiceKey(choice)} value={choiceKey(choice)}>{choice.title} · {choice.unit}</option>)}
        </select>
      </div>
      <div className="in-actions">
        <button disabled={busy || !selected.length} onClick={() => void work(check)}>{canReview ? "Check stock" : "Inspect stock"}</button>
        {canReview && selected.length === 1 && <button disabled={busy} onClick={() => void work(async () => {
          const choice = choices.find(item => choiceKey(item) === selected[0])!;
          const result = await stockApi<{ profile: Profile; options: Decision[]; model: { kind: string; focus: string } | null }>({},
            { action: "investigate", entity, location, subject: choice.subject, unit: choice.unit });
          setProfile(result.profile);
          const option = result.options.find(item => item.kind === result.model?.kind) ?? result.options[0];
          setNotice(option ? `${option.title}. ${option.advice}` : "The current evidence supports no additional investigation.");
        })}>Investigate evidence</button>}
      </div>
    </div>}
    {profile && <div className="in-stock-card in-insight"><h2>{profile.product.title}</h2>
      <p>Available to sell · {format(profile.metrics.available.value)} {profile.metrics.available.value !== null && profile.unit}</p>
      <ProfileDetails profile={profile} />
    </div>}
    {!!cases.length && <><h2>Stock cases</h2>{[...cases].sort((a, b) =>
      Number(b.status === "open") - Number(a.status === "open") || Number(b.recommendation.severity === "high") - Number(a.recommendation.severity === "high")
    ).map(row => <CaseCard key={row.id + ":" + row.revision} row={row} canReview={canReview} busy={busy}
      onReview={(row, command, reason) => work(async () => {
        await stockApi({}, { action: "review", entity, location, id: row.id, revision: row.revision, command, reason });
        await refresh(); setNotice(command === "handoff" ? "Advertising review request saved." : "Case history updated.");
      })}
      onHistory={async id => {
        try { return (await stockApi<{ events: Event[] }>({ view: "history", entity, location, id })).events; }
        catch (err) { setError(err instanceof Error ? err.message : "Case history unavailable."); throw err; }
      }} />)}</>}
    {!loading && !!location && !cases.length && <p>No saved stock cases at this location.</p>}
  </section>;
}
