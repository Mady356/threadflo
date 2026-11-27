"use client";
import { useState } from "react";
import { REPORT_KINDS, reportFields, type LogisticsReportKind, type LogisticsProvider, type ReportMapping } from "@/lib/research/adapters/logistics-report-fields";

type Prepared = { original: { documentId: string; sha256: string; filename: string }; sheets: Array<{ index: number; name: string; rows: number; headers: Array<{ col: number; text: string }> }> };
type Summary = { summary: { compatibility: string; rows: number; usableRows: number; duplicateRows: number; invalidRows: number; missingMappedFields: string[]; cohortLimitation: string | null }; partitions: Array<{ index: number; total: number; count: number; coverage: string }> };
const API = "/api/internal/research/logistics-reports";
const label = (value: string) => value.replaceAll("_", " ");

export function LogisticsReports({ tenant, consentReference, canImport, fixture, onChanged }: { tenant: string; consentReference: string; canImport: boolean; fixture: boolean; onChanged: () => void }) {
  const [provider, setProvider] = useState<LogisticsProvider>("delhivery");
  const [kind, setKind] = useState<LogisticsReportKind>("shipment_history");
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [mapping, setMapping] = useState<ReportMapping>({});
  const [accountId, setAccountId] = useState("");
  const [clientName, setClientName] = useState("");
  const [from, setFrom] = useState(""); const [to, setTo] = useState("");
  const [timezone, setTimezone] = useState("Asia/Kolkata"); const [currency, setCurrency] = useState("INR");
  const [generatedAt, setGeneratedAt] = useState("");
  const [weightUnit, setWeightUnit] = useState<"" | "kg" | "g">("");
  const [dimensionUnit, setDimensionUnit] = useState<"" | "cm" | "mm">("");
  const [result, setResult] = useState<Summary | null>(null);
  const [partitionIndex, setPartitionIndex] = useState(1);
  const [token, setToken] = useState(""); const [exceptionRef, setExceptionRef] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [message, setMessage] = useState("");
  const sheet = prepared?.sheets[sheetIndex];
  const spec = () => ({ tenantId: tenant, documentId: prepared?.original.documentId, provider, kind, accountId, clientName: clientName || undefined, period: { from, to }, timezone, currency, generatedAt: generatedAt || null, sheetIndex, mapping, authorizationReference: consentReference, units: { weight: weightUnit || undefined, dimensions: dimensionUnit || undefined } });
  const resetInterpretation = () => { setResult(null); setMessage(""); };
  const post = async (body: unknown) => {
    const response = await fetch(API, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const value = await response.json();
    if (!response.ok) throw new Error(value.error || "Report operation failed");
    return value;
  };
  async function prepare(file: File) {
    setBusy(true); setError(""); setPrepared(null); setResult(null); setMapping({});
    try {
      const form = new FormData(); form.set("tenant", tenant); form.set("file", file);
      const response = await fetch(API, { method: "POST", body: form }); const value = await response.json();
      if (!response.ok) throw new Error(value.error || "Report preparation failed");
      setPrepared(value); setSheetIndex(0); onChanged();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Report preparation failed"); }
    finally { setBusy(false); }
  }
  async function interpret() {
    setBusy(true); setError("");
    try { setResult(await post({ op: "interpret", spec: spec() })); setMessage("Original and interpreted evidence saved. No operational records were created."); onChanged(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Interpretation failed"); }
    finally { setBusy(false); }
  }
  async function connectPartition() {
    setBusy(true); setError("");
    try {
      const connection = await post({ op: "connect_partition", spec: spec(), partitionIndex, apiToken: token, writeAccessExceptionReference: exceptionRef, synthetic: fixture });
      setMessage(connection.operation ? "Connection queued for the standard worker." : "Report partition connected by the standard worker. Open Connections to collect tracking."); onChanged();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Connection failed"); }
    finally { setToken(""); setBusy(false); }
  }
  return <section className="rx-card" aria-label="Logistics report interpretation">
    <h2>Logistics reports</h2>
    <p className="rx-muted">Preserve an authorized report, then map its actual columns for research. Exact provider-format compatibility remains unverified. PDFs and credit-note originals can also be retained with the source-file upload.</p>
    {canImport ? <>
      <label>Report file <input aria-label="Logistics report file" type="file" accept=".csv,.xlsx,.json" disabled={busy} onChange={event => { const file = event.target.files?.[0]; if (file) void prepare(file); }} /></label>
      {prepared ? <>
        <p>Original: {prepared.original.filename} · SHA-256 <code>{prepared.original.sha256}</code></p>
        <div className="rx-form">
          <label>Provider <select aria-label="Report provider" value={provider} onChange={e => { setProvider(e.target.value as LogisticsProvider); resetInterpretation(); }}><option value="delhivery">Delhivery</option><option value="shiprocket">Shiprocket</option></select></label>
          <label>Report type <select aria-label="Report type" value={kind} onChange={e => { setKind(e.target.value as LogisticsReportKind); setMapping({}); resetInterpretation(); }}>{REPORT_KINDS.map(value => <option key={value} value={value}>{label(value)}</option>)}</select></label>
          <label>Sheet <select aria-label="Report sheet" value={sheetIndex} onChange={e => { setSheetIndex(Number(e.target.value)); setMapping({}); resetInterpretation(); }}>{prepared.sheets.map(s => <option key={s.index} value={s.index}>{s.name} ({s.rows} rows)</option>)}</select></label>
          <label>Account ID <input aria-label="Report account ID" value={accountId} onChange={e => { setAccountId(e.target.value); resetInterpretation(); }} /></label>
          <label>Client name <input aria-label="Report client name" value={clientName} onChange={e => { setClientName(e.target.value); resetInterpretation(); }} /></label>
        </div>
        <div className="rx-form">
          <label>From <input aria-label="Report period from" type="date" value={from} onChange={e => { setFrom(e.target.value); resetInterpretation(); }} /></label>
          <label>Through <input aria-label="Report period to" type="date" value={to} onChange={e => { setTo(e.target.value); resetInterpretation(); }} /></label>
          <label>Time zone <input aria-label="Report time zone" value={timezone} onChange={e => { setTimezone(e.target.value); resetInterpretation(); }} /></label>
          <label>Currency <input aria-label="Report currency" value={currency} onChange={e => { setCurrency(e.target.value); resetInterpretation(); }} /></label>
          <label>Generated at, if present <input aria-label="Report generated timestamp" placeholder="ISO timestamp with offset" value={generatedAt} onChange={e => { setGeneratedAt(e.target.value); resetInterpretation(); }} /></label>
          <label>Weight unit <select aria-label="Report weight unit" value={weightUnit} onChange={e => { setWeightUnit(e.target.value as typeof weightUnit); resetInterpretation(); }}><option value="">Not supplied</option><option>kg</option><option>g</option></select></label>
          <label>Dimension unit <select aria-label="Report dimension unit" value={dimensionUnit} onChange={e => { setDimensionUnit(e.target.value as typeof dimensionUnit); resetInterpretation(); }}><option value="">Not supplied</option><option>cm</option><option>mm</option></select></label>
        </div>
        <details><summary>Map original columns ({Object.keys(mapping).length} selected)</summary><div className="rx-form">
          {reportFields(kind).map(field => <label key={field}>{label(field)} <select aria-label={`Map ${field}`} value={mapping[field]?.col ?? ""} onChange={e => {
            const column = sheet?.headers.find(h => h.col === Number(e.target.value));
            setMapping(current => { const next = { ...current }; if (e.target.value === "") delete next[field]; else if (column) next[field] = { header: column.text, col: column.col }; return next; }); resetInterpretation();
          }}><option value="">Unavailable / not mapped</option>{sheet?.headers.map(header => <option key={header.col} value={header.col}>{header.text} (column {header.col + 1})</option>)}</select></label>)}
        </div></details>
        <p className="rx-muted">Authorization uses the business consent already recorded in Research. Missing timestamps, account fields and unmapped columns remain explicit.</p>
        <button className="rx-primary" disabled={busy || !accountId || !from || !to || !Object.keys(mapping).length} onClick={() => void interpret()}>{busy ? "Working…" : "Interpret report"}</button>
      </> : null}
      {result ? <div className="rx-note">
        <b>Report interpretation saved</b><p>{result.summary.rows} source rows; {result.summary.usableRows} usable; {result.summary.duplicateRows} repeated; {result.summary.invalidRows} invalid. Compatibility: {result.summary.compatibility}.</p>
        {result.summary.missingMappedFields.length ? <p>Missing mapped fields: {result.summary.missingMappedFields.join(", ")}</p> : null}
        {result.summary.cohortLimitation ? <p>{result.summary.cohortLimitation}</p> : null}
        {result.partitions.length ? <><p>Tracking can enrich {result.partitions.length} selected report partition(s). This does not establish complete merchant history.</p>
          <div className="rx-form"><label>Partition <select aria-label="Tracking report partition" value={partitionIndex} onChange={e => setPartitionIndex(Number(e.target.value))}>{result.partitions.map(p => <option key={p.index} value={p.index}>{p.index} of {p.total} ({p.count} AWBs)</option>)}</select></label>
            <label>{fixture ? "Fixture API token" : "Authorized API token"} <input aria-label="Report tracking token" type="password" autoComplete="off" value={token} onChange={e => setToken(e.target.value)} /></label>
            <label>Approved broader-token exception reference <input aria-label="Report write access exception reference" value={exceptionRef} onChange={e => setExceptionRef(e.target.value)} /></label>
            <button disabled={busy || !token || !exceptionRef} onClick={() => void connectPartition()}>Connect report partition</button></div>
          <p className="rx-muted">Finish or cancel the current collection before selecting another partition. {fixture ? "Local fixture transport only." : "Live provider authorization gates apply."}</p></> : null}
      </div> : null}
    </> : <p className="rx-muted">Report interpretation requires the import scope.</p>}
    {error ? <p className="rx-error" role="alert">{error}</p> : null}{message ? <p role="status">{message}</p> : null}
  </section>;
}
