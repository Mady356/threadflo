import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { Frame } from "@/components/research/ResearchFrame";
import { whoami } from "@/lib/research/service";
import { requireResearcher } from "@/lib/research/access";
import { isHostedInspection } from "@/lib/research/inspection-access";
import { calculateReports, reportWindow } from "@/lib/provider-normalizers/report-reader";
import { encodeCanonical, hydrateRelationalState } from "@/lib/provider-normalizers/postgres-destination";
import { currentRecords } from "@/lib/provider-normalizers/projection-worker";
import { SYNTHETIC_HUMAN_DECISIONS } from "@/lib/provider-normalizers/fixtures/scenario";
import sample from "@/lib/provider-normalizers/fixtures/inspection.json";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Intelligence inspection | Threadflo", robots: { index: false, follow: false } };

const sections = [
  ["coverage", "Datasets and coverage"], ["sources", "Original records"], ["entities", "Normalized entities"],
  ["relationships", "Relationships"], ["reports", "Reports"], ["missing", "Missing information"],
] as const;

function fieldPaths(value: unknown, path = ""): string[] {
  if (Array.isArray(value)) return value.length ? value.flatMap((item) => fieldPaths(item, `${path}[]`)) : [path];
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) => fieldPaths(item, path ? `${path}.${key}` : key));
  }
  return [path];
}

function Data({ value }: { value: unknown }) {
  return <pre className="rx-json">{JSON.stringify(encodeCanonical(value), null, 2)}</pre>;
}

function Detail({ label, value, id }: { label: string; value: unknown; id?: string }) {
  return <details id={id}><summary>{label}</summary><Data value={value} /></details>;
}

type Query = { from?: string; to?: string; section?: string };

export default async function IntelligenceInspection({ searchParams }: { searchParams: Promise<Query> }) {
  if (!isHostedInspection((await headers()).get("host"))) {
    if (process.env.NODE_ENV !== "development" || process.env.VERCEL_ENV) notFound();
    try {
      const { db, actor } = await requireResearcher();
      const { tenants } = await whoami(db, actor);
      if (!tenants.some((tenant) => (tenant.scopes as string[]).includes("read"))) notFound();
    } catch { notFound(); }
  }

  const query = await searchParams;
  const section = sections.find(([key]) => key === query.section)?.[0] ?? "coverage";
  let window = sample.window;
  let dateError = false;
  if (query.from || query.to) {
    try {
      if (!query.from || !query.to || !/^\d{4}-\d{2}-\d{2}$/.test(query.from) || !/^\d{4}-\d{2}-\d{2}$/.test(query.to)) throw new Error("invalid");
      window = reportWindow(query.from, query.to);
      if (window.from.slice(0, 10) !== query.from || window.to.slice(0, 10) !== query.to) throw new Error("invalid");
    } catch { window = sample.window; dateError = true; }
  }
  if (sample.synthetic !== true) notFound();
  const businessId = "11111111-1111-4111-8111-111111111111";
  const state = hydrateRelationalState(sample.projection as Parameters<typeof hydrateRelationalState>[0], businessId, "synthetic_isolated");
  const entities = currentRecords(state);
  const labels = new Map(entities.map(({ subject, record }) => [subject.identityId, `${record.kind} · ${record.identity?.externalId} · ${record.providerAccountId}`]));
  const { recon, sales, inventory, identity, payments, settlements, shipping } = calculateReports(state, window, sample.capturedAt, SYNTHETIC_HUMAN_DECISIONS);
  const reports = [
    ["Product sales", sales], ["Inventory health", inventory], ["Product identity", identity],
    ["Order and payment reconciliation", payments.orders], ["Gateway settlements", settlements],
    ["Courier delivery performance", shipping.delivery], ["Unresolved shipments", shipping.unresolvedShipments],
    ["Cash on delivery exposure", shipping.codExposure], ["Shipping costs", shipping.shippingCost],
  ] as const;
  const gaps = reports.flatMap(([label, report]) => report.missing.map((gap) => ({ label, gap })));
  const from = window.from.slice(0, 10), to = window.to.slice(0, 10);
  const link = (key: string) => `?section=${key}&from=${from}&to=${to}`;

  return <Frame>
    <header className="rx-head">
      <div><h1>Intelligence inspection</h1><p className="rx-note">Synthetic sample data · Shopify, Razorpay and Shiprocket fixtures</p>
        <p className="rx-muted">Collected and projected in a disposable database on {sample.capturedAt.slice(0, 10)} UTC.</p></div>
      {process.env.RESEARCH_EXPLORER_ENABLED === "1" ? <a className="rx-button" href="/internal/research">Research Data Explorer</a> : null}
    </header>
    <nav className="rx-tabs" aria-label="Inspection sections">
      {sections.map(([key, label]) => <a key={key} className="rx-button" aria-current={section === key ? "page" : undefined} href={link(key)}>{label}</a>)}
    </nav>
    <main className="rx-card">
      {section === "coverage" && <>
        <h2>Datasets, fields and collection coverage</h2>
        <table className="rx-table"><thead><tr><th scope="col">Dataset</th><th scope="col">Collection</th><th scope="col">Coverage</th><th scope="col">Last collected (UTC)</th><th scope="col">Observed fields</th></tr></thead>
          <tbody>{sample.runs.map((run, index) => {
            const rows = sample.records.filter((record) => record.provider === run.provider && record.account === run.account && record.dataset === run.dataset);
            const fields = [...new Set(rows.flatMap((row) => fieldPaths(row.payload)))].sort();
            return <tr key={index}><td>{run.provider} · {run.dataset}<div className="rx-muted">{run.account}</div></td>
              <td>{run.status} · {run.mode}{run.params.since ? <div>{run.params.since} to {run.params.until}</div> : null}</td>
              <td>{run.distinct} distinct / {run.expected ?? "total unavailable"}<div>{run.retrieved} retrieved</div></td>
              <td>{run.finishedAt ? new Date(run.finishedAt).toISOString().replace("T", " ").slice(0, 19) : "Unavailable"}</td>
              <td><details><summary>{fields.length} fields</summary><ul>{fields.map((field) => <li key={field}><code>{field}</code></li>)}</ul></details></td></tr>;
          })}</tbody>
        </table>
      </>}
      {section === "sources" && <><h2>Original provider records</h2>
        {sample.records.map((row) => <Detail key={row.versionId} id={row.versionId} label={`${row.provider} · ${row.dataset} · ${row.nativeId}`} value={row} />)}
      </>}
      {section === "entities" && <><h2>Normalized entities</h2>
        {entities.map(({ subject, record, selection }) => <details key={subject.identityId}>
          <summary>{labels.get(subject.identityId)} · {subject.sourceState}</summary>
          <a href={`${link("sources")}#${record.sourceVersionId}`}>Open original record</a>
          <Data value={{ identity: subject.identityId, selection, record }} />
        </details>)}
      </>}
      {section === "relationships" && <>
        {(["verified", "candidate"] as const).map((status) => <section key={status}>
          <h2>{status === "verified" ? "Verified relationships" : "Candidate relationships"}</h2>
          {recon.links.filter((item) => item.status === status).map((item) =>
            <Detail key={item.id} label={`${item.relation} · ${labels.get(item.left.id)} → ${labels.get(item.right.id)}`} value={item} />)}
        </section>)}
      </>}
      {section === "reports" && <>
        <h2>Calculated reports</h2>
        <form method="get" className="rx-form">
          <input type="hidden" name="section" value="reports" />
          <label>From (UTC) <input type="date" name="from" defaultValue={from} required /></label>
          <label>Before (UTC) <input type="date" name="to" defaultValue={to} required /></label>
          <button type="submit">Apply window</button>
          {dateError && <p role="alert">Enter a valid date range. The sample window is shown.</p>}
        </form>
        {reports.map(([label, report]) => <Detail key={label} label={`${label} · ${report.rows.length} rows · ${report.status.replaceAll("_", " ")}`} value={report} />)}
      </>}
      {section === "missing" && <><h2>Missing information</h2>
        <ul>{gaps.map(({ label, gap }) => <li key={`${label}:${gap}`}>{label} · {gap.replaceAll("_", " ")}</li>)}</ul>
        <Detail label={`Unresolved references · ${recon.unresolvedReferences.length}`} value={recon.unresolvedReferences} />
        <Detail label={`Conflicting inventory observations · ${recon.stockConflicts.length}`} value={recon.stockConflicts} />
      </>}
    </main>
  </Frame>;
}
