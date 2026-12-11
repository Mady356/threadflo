"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { Decision } from "@/lib/intelligence/product-stock/cases";
import type { investigateCommercial } from "@/lib/intelligence/product-stock/investigation";
import type { Profile } from "@/lib/intelligence/product-stock/profile";

type Case = { condition_state?: "present" | "clear" | "unavailable"; id: string; revision: number; status: string; last_observed_at: string; snoozed_until: string | null; recommendation: Decision; evidence: Profile };
type Choice = { subject: string; title: string; unit: string };
type Location = { id: string; name: string };
type Run = { id: string; status: string; checked_count: number };
type Review = { revision: number; settings: Record<string, unknown> };
const attention = (row: Case) => row.condition_state !== "clear" && row.condition_state !== "unavailable" && row.status === "open";
type Event = { id: string; kind: string; created_at: string; payload: { reason?: string; recipient?: string; state?: string; condition?: string; learning?: string; observedSales?: number | null; availableBefore?: number | null; availableAfter?: number | null } };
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
  handoff: "Advertising review requested", condition: "Condition updated", handoff_response: "Advertising review response",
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
  const expected = profile.evaluation?.expected ?? forecast.expected;
  const interval = profile.evaluation ? profile.evaluation.interval : forecast.interval;
  const overdue = profile.commitmentCoverage?.overdueUnreserved ?? 0;
  const todayBalance = profile.projection?.expected?.days[0]?.balance;
  return <div className="in-stock-evidence">
    <p>{profile.authority.selection}. Evidence through {profile.to}. Sales coverage {profile.salesCoverage.replaceAll("_", " ")}.</p>
    {overdue > 0 && <p><strong>Overdue and still unreserved · {format(overdue)} {profile.unit}.</strong> Coverage is unverified.</p>}
    <p>Expected demand over {forecast.horizon} {forecast.horizon === 1 ? "day" : "days"} · {format(expected)} {expected === null ? "" : profile.unit}
      {interval && <> · empirical range {format(interval[0])}–{format(interval[1])}</>}
      {overdue === 0 && forecast.risk !== "unknown" && <> · stock risk {forecast.risk}</>}</p>
    {profile.product.href && <Link href={profile.product.href}>Open product</Link>}
    <details><summary>Calculations and source records</summary>
      {overdue > 0 && todayBalance !== undefined && <p>Stock-only balance for today · {format(todayBalance)} {profile.unit}. This figure excludes overdue unreserved order demand.</p>}
      {profile.projection?.expected && <p>{profile.projection.complete ? "Projected shortage" : "Stock-only projected shortage"} {profile.projection.expected.shortageOn ?? (profile.projection.complete ? "none in the expected scenario" : "coverage unverified")}.
        Next dated arrival {profile.projection.nextArrival ?? "unavailable"}.</p>}
      {profile.supplier && <p>{profile.supplier.samples} matched lead-time observations. {profile.supplier.medianDays !== null && <>Median {profile.supplier.medianDays} days. </>}{profile.supplier.basis}</p>}
      <p>{profile.evaluation?.method ?? forecast.method}. {forecast.daysObserved} whole days classified, {forecast.daysAvailable} verified available days.</p>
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
  const evidence = <>
    <p>{decision.investigation}</p><p><strong>{decision.advice}</strong></p>
    {decision.priorLearning && <p>{decision.priorLearning}</p>}
    {decision.quantity !== undefined && <p>Review {format(decision.quantity)} {row.evidence.unit}
      {decision.range && <> · range {format(decision.range[0])}–{format(decision.range[1])}</>}
      {decision.orderBy && <> · review by {decision.orderBy}</>}
      {decision.expenditureMinor !== undefined && <> · {format(decision.expenditureMinor)} {decision.currency} minor units</>}</p>}
    {decision.alternatives.length > 0 && <details><summary>Other options</summary><ul>{decision.alternatives.map(item => <li key={item}>{item}</li>)}</ul></details>}
    <ProfileDetails profile={row.evidence} />
  </>;
  return <article className="in-insight in-stock-card">
    <p>{row.condition_state === "clear" ? "Condition no longer observed" : row.condition_state === "unavailable" ? "Awaiting source evidence" : statusNames[row.status]}{row.snoozed_until && <> until {row.snoozed_until.slice(0, 10)}</>}</p>
    <h3>{row.evidence.product.title}{row.evidence.variant ? ` · ${row.evidence.variant}` : ""} — {decision.title}</h3>
    {row.condition_state === "clear" ? <details><summary>Previous recommendation and evidence</summary>{evidence}</details> : evidence}
    {canReview && <>
      {["open", "approved", "snoozed"].includes(row.status) && <label>Review reason
        <input maxLength={600} placeholder="Required for rejection, dismissal or resolution" value={reason} onChange={e => setReason(e.target.value)} />
      </label>}
      <div className="in-actions">
        {row.status === "open" && <>
          <button disabled={busy || !attention(row)} onClick={() => void review("approve")}>Approve recommendation</button>
          <button disabled={busy || !reason.trim()} onClick={() => void review("reject")}>Reject</button>
          <button disabled={busy} onClick={() => void review("snooze")}>Snooze 7 days</button>
        </>}
        {["open", "snoozed"].includes(row.status) && <button disabled={busy || !reason.trim()} onClick={() => void review("dismiss")}>Dismiss</button>}
        {["open", "approved", "snoozed"].includes(row.status) && <button disabled={busy || !reason.trim()} onClick={() => void review("resolve")}>Resolve</button>}
        {row.status === "approved" && (!row.condition_state || row.condition_state === "present") && decision.handoff && <button disabled={busy} onClick={() => void review("handoff")}>Request Advertising review</button>}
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
        {(event.payload.state || event.payload.condition) && <> · {(event.payload.state ?? event.payload.condition)?.replaceAll("_", " ")}</>}
        {event.payload.learning && <p>Recorded sales {format(event.payload.observedSales)}. Available stock {format(event.payload.availableBefore)} → {format(event.payload.availableAfter)}. {event.payload.learning}</p>}
      </li>)}</ol> : <p>Loading case history…</p>}
    </details>
  </article>;
}

function StockPolicy({ entity, subject = "*", recordedUnit, showError }: {
  entity: string; subject?: string; recordedUnit?: string; showError: (message: string) => void;
}) {
  const [review, setReview] = useState<Review>();
  const audience = subject === "*" ? "branch" : "product";
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const change = (key: string, value: unknown) => setReview(previous => {
    if (!previous) return previous;
    const settings = { ...previous.settings };
    if (value === "" || value === undefined) delete settings[key];
    else settings[key] = value;
    setSaved(false);
    return { ...previous, settings };
  });
  const load = async () => {
    if (review || busy) return;
    setBusy(true);
    try { setReview((await stockApi<{ policy: Review | null }>({ view: "policy", entity, audience, subject })).policy ?? { revision: 0, settings: recordedUnit ? { unit: recordedUnit } : {} }); }
    catch (error) { showError(error instanceof Error ? error.message : "Policy unavailable."); }
    finally { setBusy(false); }
  };
  return <details onToggle={event => { if (event.currentTarget.open) void load(); }}>
    <summary>{audience === "branch" ? "Review branch monitoring policy" : "Review product purchasing policy"}</summary>
    {review && <div className="in-stock-control">
      {audience === "branch" && <label><input type="checkbox" checked={review.settings.monitoring === true} onChange={e => change("monitoring", e.target.checked)} /> Allow periodic worker review</label>}
      <label>Recorded unit<input value={String(review.settings.unit ?? "")} onChange={e => change("unit", e.target.value.trimStart())} /></label>
      {([["minSlowAge", "Stock age in days"], ["minSlowAvailable", "Minimum available quantity"], ["maxSlowSold", "Maximum recorded sales"],
        ["safetyStock", "Safety stock"], ["minimum", "Minimum purchase quantity"], ["multiple", "Order multiple"],
        ["maxSpendMinor", "Spending limit in minor currency units"]] as const).map(([key, label]) =>
        <label key={key}>{label}<input type="number" min={0} step={1} value={String(review.settings[key] ?? "")}
          onChange={e => change(key, e.target.value ? Number(e.target.value) : undefined)} /></label>)}
      {audience === "product" && <>
        <label>Observed supplier lead times in days, separated by commas
          <input defaultValue={Array.isArray(review.settings.leadDays) ? review.settings.leadDays.join(", ") : ""} onBlur={e => {
            const values = e.target.value.split(",").map(v => v.trim()).filter(Boolean);
            change("leadDays", values.length ? values.map(Number) : undefined);
          }} />
        </label>
        <label>Verified cost per unit in minor currency units<input type="number" min={1} value={String(review.settings.unitCostMinor ?? "")}
          onChange={e => change("unitCostMinor", e.target.value ? Number(e.target.value) : undefined)} /></label>
        <label>Source authority<select aria-label="Source authority" value={JSON.stringify(review.settings.authority ?? null)}
          onChange={e => change("authority", e.target.value === "null" ? undefined : JSON.parse(e.target.value))}>
          <option value="null">Use current verified source policy</option>
          <option value={JSON.stringify({ stock: "threadflo", sales: "threadflo" })}>Threadflo stock and sales</option>
          <option value={JSON.stringify({ stock: "threadflo", sales: "shopify", onlineSalesScope: "account" })}>Threadflo stock, Shopify account sales</option>
          <option value={JSON.stringify({ stock: "shopify", sales: "shopify", onlineSalesScope: "account" })}>Shopify stock and account sales</option>
        </select></label>
        <PurchaseCommitments value={review.settings.commitments} onChange={value => change("commitments", value)} />
      </>}
      <label>Currency<input maxLength={3} value={String(review.settings.currency ?? "")} onChange={e => change("currency", e.target.value.toUpperCase())} /></label>
      <div className="in-actions"><button disabled={busy} onClick={() => void (async () => {
        setBusy(true);
        try {
          const result = await stockApi<{ revision: number }>({}, { action: "policy", entity, audience, subject, revision: review.revision, settings: review.settings });
          setReview({ ...review, revision: result.revision }); setSaved(true);
        } catch (error) { showError(error instanceof Error ? error.message : "Policy unavailable."); }
        finally { setBusy(false); }
      })()}>{audience === "branch" ? "Approve branch policy" : "Approve product policy"}</button></div>
      {saved && <p role="status">Policy revision {review.revision} recorded.</p>}
    </div>}
  </details>;
}

type ReviewedLot = { recordId: string; quantity: number; arrivesOn: string | null; originalPromiseOn?: string; latestOn?: string; committedOn?: string; certainty: string };
function PurchaseCommitments({ value, onChange }: { value: unknown; onChange: (value: ReviewedLot[] | undefined) => void }) {
  const records = Array.isArray(value) ? value as ReviewedLot[] : [];
  const patch = (index: number, values: Partial<ReviewedLot>) => onChange(records.map((row, i) => i === index ? { ...row, ...values } : row));
  return <details><summary>Review dated purchase commitments</summary>
    <label><input type="checkbox" checked={Array.isArray(value)} onChange={event => onChange(event.target.checked ? [] : undefined)} />
      Confirm the complete outstanding list for this unit</label>
    {Array.isArray(value) && <>
      {records.map((row, i) => <fieldset key={i}>
        <legend>Commitment {i + 1}</legend>
        <label>Exact purchase record ID<input value={row.recordId} onChange={event => patch(i, { recordId: event.target.value.trim() })} /></label>
        <label>Outstanding quantity<input type="number" min={1} value={row.quantity} onChange={event => patch(i, { quantity: Number(event.target.value) })} /></label>
        <label>Current expected arrival<input type="date" value={row.arrivesOn ?? ""} onChange={event => patch(i, { arrivesOn: event.target.value || null })} /></label>
        <label>Original promised date<input type="date" value={row.originalPromiseOn ?? ""} onChange={event => patch(i, { originalPromiseOn: event.target.value || undefined })} /></label>
        <label>Latest expected date<input type="date" value={row.latestOn ?? ""} onChange={event => patch(i, { latestOn: event.target.value || undefined })} /></label>
        <label>Date committed<input type="date" value={row.committedOn ?? ""} onChange={event => patch(i, { committedOn: event.target.value || undefined })} /></label>
        <label>Delivery basis<select value={row.certainty} onChange={event => patch(i, { certainty: event.target.value })}>
          <option value="confirmed">Confirmed</option><option value="expected">Expected</option><option value="planned">Planned</option><option value="cancelled">Cancelled</option>
        </select></label>
        <div className="in-actions"><button onClick={() => onChange(records.filter((_, index) => index !== i))}>Remove commitment</button></div>
      </fieldset>)}
      <div className="in-actions"><button disabled={records.length >= 30} onClick={() => onChange([...records, { recordId: "", quantity: 1, arrivesOn: null, certainty: "confirmed" }])}>Add commitment</button></div>
    </>}
  </details>;
}

export function ProductStock({ entity, canReview, canSetPolicy }: { entity: string; canReview: boolean; canSetPolicy: boolean }) {
  const [locations, setLocations] = useState<Location[]>([]);
  const [choices, setChoices] = useState<Choice[]>([]);
  const [location, setLocation] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [cases, setCases] = useState<Case[]>([]);
  const [profile, setProfile] = useState<Profile>();
  const [investigation, setInvestigation] = useState<ReturnType<typeof investigateCommercial>>();
  const [next, setNext] = useState<[string, string] | null>(null);
  const [run, setRun] = useState<Run>();
  const [observation, setObservation] = useState("unavailable_request");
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
      stockApi<{ products: Choice[]; next: [string, string] | null }>({ view: "choices", entity, location }, undefined, controller.signal),
      stockApi<{ cases: Case[] }>({ view: "cases", entity, location }, undefined, controller.signal),
      ...(canReview ? [stockApi<{ runs: Run[] }>({ view: "runs", entity, location }, undefined, controller.signal)] : []),
    ] as const).then(([choices, cases, runs]) => { setChoices(choices.products); setNext(choices.next); setCases(cases.cases); setRun(runs?.runs[0]); })
      .catch(err => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [entity, location, canReview]);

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
    setInvestigation(undefined);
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
        const nextLocation = e.target.value;
        if (nextLocation === location) return;
        sessionStorage.setItem(`threadflo:product-stock-location:${entity}`, nextLocation);
        setLocation(nextLocation); setSelected([]); setChoices([]); setCases([]); setProfile(undefined); setInvestigation(undefined); setRun(undefined); setNext(null); setError(""); setNotice(""); setLoading(true);
      }}>{locations.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
    </div>}
    {loading && <p role="status">Loading stock evidence…</p>}
    {error && <p className="in-alert" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!loading && !locations.length && !error && <p>No inventory locations are available in this store.</p>}
    {canReview && location && <div className="in-stock-control">
      <div className="in-actions">
        <button disabled={busy} onClick={() => void work(async () => {
          await stockApi({}, { action: "scan", entity, location });
          const data = await stockApi<{ runs: Run[] }>({ view: "runs", entity, location });
          setRun(data.runs[0]); await refresh();
        })}>{run?.status === "queued" ? "Continue location review" : "Review location catalogue"}</button>
      </div>
      {run && <p>Catalogue review {run.status} · {run.checked_count} scopes checked.</p>}
      {canSetPolicy && <StockPolicy entity={entity} showError={setError} />}
    </div>}
    {!!cases.length && <><h2>Stock cases</h2>{[...cases].sort((a, b) =>
      Number(attention(b)) - Number(attention(a)) || Number(b.recommendation.severity === "high") - Number(a.recommendation.severity === "high") ||
      (a.evidence.projection?.expected?.shortageOn ?? "9999").localeCompare(b.evidence.projection?.expected?.shortageOn ?? "9999")
    ).map(row => <CaseCard key={row.id + ":" + row.revision} row={row} canReview={canReview} busy={busy}
      onReview={(row, command, reason) => work(async () => {
        await stockApi({}, { action: "review", entity, location, id: row.id, revision: row.revision, command, reason });
        await refresh(); setNotice(command === "handoff" ? "Advertising review request saved." : "Case history updated.");
      })}
      onHistory={async id => {
        try { return (await stockApi<{ events: Event[] }>({ view: "history", entity, location, id })).events; }
        catch (err) { setError(err instanceof Error ? err.message : "Case history unavailable."); throw err; }
      }} />)}</>}
    {choices.length > 0 && <details className="in-stock-choose"><summary>Inspect selected products</summary>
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
        {next && <button disabled={busy} onClick={() => void work(async () => {
          const data = await stockApi<{ products: Choice[]; next: [string, string] | null }>({ view: "choices", entity, location, afterSubject: next[0], afterUnit: next[1] });
          setChoices(previous => [...previous, ...data.products]); setNext(data.next);
        })}>Load more products</button>}
        <button disabled={busy || !selected.length} onClick={() => void work(check)}>{canReview ? "Check stock" : "Inspect stock"}</button>
        {canReview && selected.length === 1 && <button disabled={busy} onClick={() => void work(async () => {
          const choice = choices.find(item => choiceKey(item) === selected[0])!;
          const result = await stockApi<{ profile: Profile; options: Decision[]; model: { kind: string; focus: string } | null; investigation: ReturnType<typeof investigateCommercial> }>({},
            { action: "investigate", entity, location, subject: choice.subject, unit: choice.unit });
          setProfile(result.profile); setInvestigation(result.investigation);
          const option = result.options.find(item => item.kind === result.model?.kind) ?? result.options[0];
          setNotice(option ? `${option.title}. ${option.advice}` : "The current evidence supports no additional investigation.");
        })}>Investigate evidence</button>}
      </div>
    </details>}
    {profile && <div className="in-stock-card in-insight"><h2>{profile.product.title}</h2>
      <p>Available to sell · {format(profile.metrics.available.value)} {profile.metrics.available.value !== null && profile.unit}</p>
      <ProfileDetails profile={profile} />
      {canSetPolicy && <StockPolicy key={profile.subject + profile.unit} entity={entity} subject={profile.subject} recordedUnit={profile.unit} showError={setError} />}
      {investigation && <details><summary>Possible explanations</summary><ul>{investigation.explanations.map(item =>
        <li key={item.kind}><strong>{item.kind.replaceAll("_", " ")}</strong> {[item.evidence, item.counterevidence, item.missing].filter(Boolean).join(" ")}</li>)}</ul></details>}
      <details><summary>Record a customer observation</summary><label>Observed situation<select value={observation} onChange={event => setObservation(event.target.value)}>
        <option value="unavailable_request">Requested an unavailable item</option><option value="preference">Stated a preference</option>
        <option value="product_question">Asked about the product</option><option value="declined">Gave a reason for deciding against purchase</option>
        <option value="alternative">Requested an alternative</option><option value="feedback">Gave product feedback</option>
      </select></label><div className="in-actions"><button disabled={busy} onClick={() => void work(async () => {
        await stockApi({}, { action: "observation", entity, location, subject: profile.subject, unit: profile.unit, kind: observation, requestId: crypto.randomUUID() });
        setNotice("Customer observation recorded.");
      })}>Save observation</button></div></details>
    </div>}
    {!loading && !!location && !cases.length && <p>No saved stock cases at this location.</p>}
  </section>;
}
