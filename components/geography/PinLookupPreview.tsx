"use client";

import { useState, type ReactNode } from "react";
import { Alert, Badge, Button } from "@/components/threadflo/ui";
import type { ImportCoverage, ImportReport, LookupStatus, OrderResolution, PinSource } from "@/lib/geography/india-pin";

const STATUS_LABEL: Record<LookupStatus, string> = {
  resolved: "One post office",
  several_localities: "Several localities, one district",
  spans_districts: "Spans districts",
  spans_states: "Spans states",
  unplaced: "No place in source",
  conflict: "Conflicts with order",
  not_found: "Not in source",
  outside_sample: "Outside imported sample",
  invalid: "Not a valid PIN",
};
const LEVEL_LABEL = { post_office: "Post office", district: "District", state: "State only", none: "No level" } as const;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : "–");
const title = (s?: string) => (s ? s.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : "");

type Result = OrderResolution & { demo: boolean };

export function PinLookupPreview({ source, coverage, importReport, demoCsv, children }: { source: PinSource; coverage: ImportCoverage; importReport: ImportReport; demoCsv: string; children?: ReactNode }) {
  const [csv, setCsv] = useState(demoCsv);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function resolve() {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/internal/geography/pin-lookup", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ csv }) });
      const body = await response.json();
      if (!response.ok) setError(body.error || "Lookup failed.");
      else setResult(body);
    } catch { setError("Lookup failed. Check the connection and try again."); }
    finally { setBusy(false); }
  }

  const total = result?.totals.orders ?? 0;
  return <section className="tf-screen"><div className="tf-safe-top" /><header className="tf-top"><h1>PIN geography</h1></header><div className="tf-body">
    <p className="tf-meta">Which places can these orders be grouped into with confidence, and which need review?</p>
    {source.provenance === "synthetic"
      ? <Alert title="Synthetic directory" tone="watch">Office names, coordinates and PIN assignments are invented test data in the official schema. Do not read them as facts about India Post.</Alert>
      : source.provenance === "mirror"
      ? <Alert title="Third-party mirror" tone="watch">{source.title}, version {source.version}. Licence and freshness are claims made by the uploader, not by India Post.</Alert>
      : <Alert title="Public source">{source.title}, version {source.version}.</Alert>}
    <div className="tf-card" data-testid="geo-source">
      <p className="tf-eyebrow">Source</p>
      <p><strong>{source.title}</strong> <Badge tone={source.provenance === "official" ? "healthy" : "watch"}>{source.provenance}</Badge></p>
      <p className="tf-meta">Version {source.version} · Coverage: PIN prefixes {coverage.pinPrefixes.join(", ") || "all"}{coverage.states.length ? ` · states ${coverage.states.map(title).join(", ")}` : ""}</p>
      <p className="tf-meta">{importReport.pins} PINs from {importReport.rowsKept} offices · {importReport.pinsWithSeveralOffices} PINs with several offices · {importReport.pinsSpanningDistricts} spanning districts · {plural(importReport.rejected.length, "row")} rejected · {plural(importReport.duplicateRowsDropped, "duplicate")} dropped</p>
    </div>

    <div className="tf-card">
      <label className="tf-eyebrow" htmlFor="geo-orders">Order sample · pin, orders, claimed_city, claimed_state</label>
      <textarea id="geo-orders" aria-label="Order sample CSV" rows={8} spellCheck={false} value={csv} onChange={(e) => setCsv(e.target.value)}
        style={{ display: "block", width: "100%", marginTop: 8, fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: 13, lineHeight: 1.5, padding: 10, border: "1px solid var(--tf-border)", borderRadius: 10, resize: "vertical", boxSizing: "border-box" }} />
    </div>
    <div className="tf-horizontal">
      <Button variant="primary" disabled={busy} onClick={() => void resolve()}>{busy ? "Resolving…" : "Resolve PINs"}</Button>
      <Button onClick={() => { setCsv(demoCsv); setResult(null); }}>Reset to synthetic demo</Button>
    </div>
    {error ? <Alert title="Could not resolve" tone="urgent">{error}</Alert> : null}

    {result ? <>
      <div className="tf-card" data-testid="geo-summary">
        <p className="tf-eyebrow">Resolution · synthetic order counts</p>
        <p><strong>{result.confident.orders} of {total} orders ({pct(result.confident.orders, total)})</strong> can be grouped to a district with confidence.</p>
        <p className="tf-meta">{result.totals.pins} distinct PINs from {result.totals.inputRows} rows.</p>
        {(Object.entries(result.byLevel) as [keyof typeof LEVEL_LABEL, { pins: number; orders: number }][]).filter(([, v]) => v.pins).map(([k, v]) =>
          <p key={k}>{LEVEL_LABEL[k]}: {v.orders} orders ({pct(v.orders, total)}) · {v.pins} PINs</p>)}
      </div>

      <div className="tf-card" data-testid="geo-groups">
        <p className="tf-eyebrow">Confident groups</p>
        {result.groups.length ? result.groups.map((g) => <p key={`${g.public.state}-${g.public.district}`}>
          <strong>{title(g.public.district)}, {title(g.public.state)}</strong> · {g.observed.orders} observed orders · PINs {g.observed.pins.join(", ")}
        </p>) : <p>No PIN resolved to a single district.</p>}
      </div>

      <div className="tf-card" data-testid="geo-review">
        <p className="tf-eyebrow">Needs review · {result.review.length}</p>
        {result.review.map((r) => <article key={`${r.observed.pin}-${r.status}-${r.observed.inputs.join("")}`}>
          <p><strong>{r.observed.pin}</strong> · {plural(r.observed.orders, "order")} <Badge tone={r.status === "conflict" || r.status === "invalid" ? "urgent" : "watch"}>{STATUS_LABEL[r.status]}</Badge></p>
          <p className="tf-meta">{r.reason}</p>
        </article>)}
      </div>

      <div className="tf-card">
        <p className="tf-eyebrow">Every PIN</p>
        {result.lookups.map((l) => <p key={`${l.input}-${l.status}`}>
          {l.pin ?? l.input} · {plural(l.observedOrders, "order")} · {STATUS_LABEL[l.status]} · {LEVEL_LABEL[l.level]}
          {l.place.postOffice ? ` · ${l.place.postOffice}` : ""}{l.place.district ? ` · ${title(l.place.district)}` : ""}{l.place.state ? ` · ${title(l.place.state)}` : ""}
          {l.offices.length > 1 ? <span className="tf-meta"> ({l.offices.map((o) => o.name).join(", ")})</span> : null}
        </p>)}
      </div>

      <div className="tf-card">
        <p className="tf-eyebrow">What this does not tell you</p>
        {result.limitations.map((l) => <p key={l} className="tf-meta">{l}</p>)}
      </div>
    </> : null}
    {children}
  </div></section>;
}
