"use client";
/* Internal Research Data Explorer. Founder/researcher tool; every number shown comes from the research API. */
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { LogisticsReports } from "./LogisticsReports";

type Any = any;
const API = "/api/internal/research";

async function get(params: Record<string, string | number | undefined>, signal?: AbortSignal) {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)]));
  const r = await fetch(`${API}?${q}`, { cache: "no-store", signal });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(body.error || `HTTP ${r.status}`), { status: r.status, code: body.code });
  return body;
}
/** A first-trial Zoho connection after identity enrollment holds only the settings grant; its second consent adds the approved dataset. */
export const identityOnlyTrial = (c: { provider: string; status: string; granted_permissions: string[] }) =>
  c.status === "active" && c.provider.startsWith("zoho.books.") && c.granted_permissions.length === 1 && c.granted_permissions[0] === "ZohoBooks.settings.READ";

async function post(body: Any) {
  const r = await fetch(API, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(out.error || `HTTP ${r.status}`), { status: r.status, code: out.code });
  return out;
}

const fmt = (d?: string | null) => (d ? new Date(d).toLocaleString() : "—");
const pct = (n: number, d: number) => (d ? `${((100 * n) / d).toFixed(1)}%` : "—");
const TABS = ["Connections", "Datasets", "Records", "Profiles", "Compare", "Documents", "Audit"] as const;
type Tab = (typeof TABS)[number];
const STATUS_TONE: Record<string, string> = { completed: "ok", succeeded: "ok", active: "ok", collecting: "info", processing: "info", waiting_for_source: "info", waiting_for_retry: "warn", running: "info", queued: "info", partially_completed: "warn", interrupted: "warn", authorization_required: "warn", failed: "bad", cancelled: "muted", disconnected: "muted", revoked: "muted" };

function Badge({ s }: { s: string }) { return <span className={`rx-badge rx-${STATUS_TONE[s] ?? "muted"}`}>{s.replace(/_/g, " ")}</span>; }
function ErrorBox({ e }: { e: Any }) {
  if (!e) return null;
  return <div className="rx-error" role="alert">{e.status === 403 ? "Permission denied: " : e.status === 401 ? "Sign-in required: " : ""}{e.message}</div>;
}

function JsonView({ value, highlight = [] }: { value: Any; highlight?: string[] }) {
  const hl = new Set(highlight.map((p) => p.replace(/^[+-]/, "")));
  const render = (v: Any, path: string, key?: string): JSX.Element => {
    const label = key !== undefined ? <span className="rx-key">{key}: </span> : null;
    const mark = hl.has(path) ? " rx-changed" : "";
    if (v && typeof v === "object" && "$rawNumber" in v && Object.keys(v).length === 1) return <div className={`rx-row${mark}`}>{label}<span className="rx-num" title="exact source number">{v.$rawNumber}</span> <span className="rx-exact">exact</span></div>;
    if (Array.isArray(v)) return <details open={v.length < 6} className={mark}><summary>{label}<span className="rx-type">array[{v.length}]</span></summary><div className="rx-indent">{v.map((x, i) => <div key={i}>{render(x, `${path}[${i}]`, String(i))}</div>)}</div></details>;
    if (v && typeof v === "object") { const ks = Object.keys(v); return <details open className={mark}><summary>{label}<span className="rx-type">object{"{"}{ks.length}{"}"}</span></summary><div className="rx-indent">{ks.map((k) => <div key={k}>{render(v[k], path ? `${path}.${k}` : k, k)}</div>)}</div></details>; }
    const cls = v === null ? "rx-null" : typeof v === "string" ? (String(v).startsWith("‹masked") ? "rx-masked" : "rx-str") : "rx-num";
    return <div className={`rx-row${mark}`}>{label}<span className={cls}>{v === null ? "null" : typeof v === "string" ? JSON.stringify(v) : String(v)}</span></div>;
  };
  return <div className="rx-json">{render(value, "")}</div>;
}

export function ResearchExplorer() {
  const [me, setMe] = useState<Any>(null);
  const [meErr, setMeErr] = useState<Any>(null);
  const [tenant, setTenant] = useState<string>("");
  const [tab, setTab] = useState<Tab>("Connections");
  const [ov, setOv] = useState<Any>(null);
  const [ovErr, setOvErr] = useState<Any>(null);
  const [providers, setProviders] = useState<Any[]>([]);
  const [dataset, setDataset] = useState<string>("");
  const [msg, setMsg] = useState<string>("");
  const [collector, setCollector] = useState<{ tenant: string; available: boolean | null }>();
  const available = collector?.tenant === tenant ? collector.available : null;
  const overviewRequest = useRef(0);

  useEffect(() => {
    get({ op: "whoami" }).then((m) => { setMe(m); setTenant((t) => t || m.tenants[0]?.id || ""); }).catch(setMeErr);
    get({ op: "providers" }).then(setProviders).catch(() => undefined);
  }, []);
  const refresh = useCallback(async () => {
    if (!tenant) return;
    const request = ++overviewRequest.current;
    try {
      const result = await get({ op: "overview", tenant });
      if (request === overviewRequest.current) { setOv(result); setOvErr(null); }
    } catch (e) { if (request === overviewRequest.current) { setOvErr(e); setOv(null); } }
  }, [tenant]);
  useEffect(() => {
    setOv(null); setDataset(""); void refresh();
    return () => { overviewRequest.current++; };
  }, [refresh]);
  useEffect(() => {
    if (!tenant) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function check() {
      let ready: boolean | null = null;
      try { ready = (await get({ op: "collector", tenant })).available === true; } catch { /* Status is temporarily unknown. */ }
      if (cancelled) return;
      setCollector({ tenant, available: ready });
      timer = setTimeout(check, 3_000);
    }
    void check();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [tenant]);
  const pending = (row: Any) => row.status === "queued" || row.status === "running";
  const live = ov?.runs?.some(pending) || ov?.operations?.some(pending);
  useEffect(() => {
    if (!live) return;
    void refresh();
    const timer = setInterval(refresh, available ? 2_000 : 8_000);
    return () => clearInterval(timer);
  }, [live, available, refresh]);

  const scopes: string[] = ov?.scopes ?? [];
  const can = (s: string) => scopes.includes(s);
  const act = async (fn: () => Promise<Any>, ok?: string) => {
    setMsg("");
    try { const r = await fn(); if (r?.operation && r.status === "queued") setMsg("Provider operation queued.");
      else if (ok) setMsg(ok); await refresh(); return r; } catch (e: Any) { setMsg(`⚠ ${e.message}`); }
  };

  if (meErr) return <Frame><ErrorBox e={meErr} /><p className="rx-muted">Research access requires an explicit research identity and per-business grant.</p></Frame>;
  if (!me) return <Frame><p className="rx-muted" role="status">Loading research access…</p></Frame>;
  return (
    <Frame>
      <header className="rx-head">
        <div><h1>Research Data Explorer</h1><p className="rx-muted">Source-native evidence. Read-only provider access. Internal use only.</p>{me.devIdentity ? <p className="rx-note" role="status">SYNTHETIC LOCAL RESEARCH — all provider identities, credentials and source records are simulated.</p> : null}</div>
        <div className="rx-head-right">
          {me.devIdentity ? <DevIdentity /> : null}
          <label>Business&nbsp;<select aria-label="Authorized business" value={tenant} onChange={(e) => setTenant(e.target.value)}>
            {me.tenants.length ? me.tenants.map((t: Any) => <option key={t.id} value={t.id}>{t.label}</option>) : <option value="">No authorized businesses</option>}
          </select></label>
          <span className="rx-muted">{me.researcher.display_name} · scopes: {scopes.join(", ") || "—"}</span>
        </div>
      </header>
      {!me.tenants.length ? <div className="rx-empty">You have no research grants. A grant must be issued explicitly per business (see docs/integrations/research/05-security.md).</div> : null}
      <nav className="rx-tabs" role="tablist">{TABS.map((t) => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "rx-on" : ""} onClick={() => { setTab(t); setMsg(""); }}>{t}</button>)}</nav>
      {tenant ? <p className="rx-muted" role="status">{available === true ? "Collector available" : available === false
        ? "Collector unavailable. Queued work waits for a session. Saved evidence remains available."
        : "Checking collector availability…"}</p> : null}
      {msg ? <div className={msg.startsWith("⚠") ? "rx-error" : "rx-note"} role="status">{msg}</div> : null}
      <ErrorBox e={ovErr} />
      {tenant && ov ? (
        <main>
          {tab === "Connections" && <><Connections ov={ov} providers={providers} tenant={tenant} can={can} act={act} devFaults={me.devIdentity} />
            <ConnectionOperations operations={ov.operations} /></>}
          {tab === "Datasets" && <Datasets ov={ov} can={can} act={act} open={(id: string, t: Tab) => { setDataset(id); setTab(t); }} />}
          {tab === "Records" && <Records key={dataset} ov={ov} dataset={dataset} setDataset={setDataset} can={can} act={act} providers={providers} />}
          {tab === "Profiles" && <Profiles key={dataset} ov={ov} dataset={dataset} setDataset={setDataset} />}
          {tab === "Compare" && <Compare ov={ov} tenant={tenant} />}
          {tab === "Documents" && <Documents tenant={tenant} can={can} consentReference={ov.tenant.consent_reference} fixture={me.devIdentity} onChanged={refresh} />}
          {tab === "Audit" && <Audit tenant={tenant} can={can} />}
        </main>
      ) : tenant && !ovErr ? <p className="rx-muted" role="status">Loading…</p> : null}
    </Frame>
  );
}

function DevIdentity() {
  const current = typeof document !== "undefined" ? document.cookie.match(/research_dev_user=([^;]+)/)?.[1] ?? "" : "";
  return <label className="rx-dev" title="Local development only">Dev identity&nbsp;<select value={current || "user-alice"} onChange={(e) => { document.cookie = `research_dev_user=${e.target.value}; path=/; samesite=strict`; location.reload(); }}>
    {["user-alice", "user-bob", "user-nobody"].map((u) => <option key={u}>{u}</option>)}</select></label>;
}

function Frame({ children }: { children: React.ReactNode }) {
  return <div className="rx-root"><style>{CSS}</style>{children}</div>;
}

function Connections({ ov, providers, tenant, can, act, devFaults }: Any) {
  const [provider, setProvider] = useState("");
  const [creds, setCreds] = useState<Record<string, string>>({});
  const [host, setHost] = useState("");
  const [consent, setConsent] = useState<Any>(null);
  const [connecting, setConnecting] = useState(false);
  const [open, setOpen] = useState<string>("");
  const p = providers.find((x: Any) => x.id === provider);
  const apiProviders = providers.filter((x: Any) => x.kind !== "file");
  const connect = async () => {
    if (connecting || !p) return;
    const submitted = creds;
    // Clear only the submitted values, before asynchronous completion can affect another provider's form.
    setCreds({}); setConnecting(true);
    try {
      if (p.auth.method === "oauth2") {
        const r = await act(() => post({ op: "oauth_begin", tenant, provider, host: host || undefined }));
        if (r?.url) setConsent(r);
      } else await act(() => post({ op: "connect", tenant, provider, credentials: submitted, host: host || undefined }), "Connected and validated.");
    } finally { setConnecting(false); }
  };
  const approveSimulated = (state: string) => { location.href = `${API}?op=oauth_callback&state=${encodeURIComponent(state)}&code=synthetic-auth-code`; };
  return <>
    {can("manage") ? <OAuthChoices tenant={tenant} act={act} /> : null}
    <section className="rx-card">
      <h2>Connected provider accounts</h2>
      {!ov.connections.length ? <div className="rx-empty">No connections yet.</div> : <table className="rx-table"><thead><tr><th>Provider</th><th>Account</th><th>Status</th><th>Auth</th><th>Permissions</th><th>Last validated</th><th>Last successful retrieval</th><th /></tr></thead><tbody>
        {ov.connections.map((c: Any) => { const m = providers.find((x: Any) => x.id === c.provider); const missing = (m?.auth.requiredPermissions ?? []).filter((x: string) => !c.granted_permissions.includes(x)); const extra = c.granted_permissions.filter((x: string) => !(m?.auth.requiredPermissions ?? []).includes(x)); return <Fragment key={c.id}>
          <tr><td>{m?.displayName ?? c.provider}{m?.synthetic || devFaults ? <span className="rx-badge rx-muted">synthetic</span> : null}</td><td><code>{c.external_account_id}</code><div className="rx-muted">{c.display_name}</div></td>
            <td><Badge s={c.status} />{c.status_reason ? <div className="rx-muted">{c.status_reason}</div> : null}{c.revoke_state ? <div className="rx-muted">provider revocation: {c.revoke_state}</div> : null}</td><td>{c.auth_method}</td>
            <td>{c.granted_permissions.join(", ") || "—"}{missing.length ? <div className="rx-warn-text">missing: {missing.join(", ")}</div> : null}{extra.length ? <div className="rx-warn-text">broader than needed: {extra.join(", ")}</div> : null}</td>
            <td>{fmt(c.last_validated_at)}</td><td>{fmt(c.last_success_at)}</td>
            <td className="rx-actions">{c.provider !== "file.upload" && c.status === "active" && can("import") ? <button onClick={() => act(() => post({ op: "health", connection: c.id }).then((h) => { if (h.operation) return h; alert(`${h.ok ? "Healthy" : "Unhealthy"}: ${h.detail}`); }))}>Health</button> : null}
              {(c.status === "authorization_required" || identityOnlyTrial(c)) && m?.auth.method === "oauth2" && can("manage") ? <button onClick={() => { setProvider(c.provider); act(() => post({ op: "oauth_begin", tenant, provider: c.provider, connection: c.id, host: c.account_host || undefined })).then((r: Any) => r && setConsent(r)); }}>{c.status === "authorization_required" ? "Reauthorize" : "Complete collection authorization"}</button> : null}
              {c.provider !== "file.upload" && c.status !== "disconnected" && can("manage") ? <button className="rx-danger" onClick={() => confirm("Disconnect, revoke where supported, and destroy stored credentials?") && act(() => post({ op: "disconnect", connection: c.id }), "Disconnected.")}>Disconnect</button> : null}
              <button onClick={() => setOpen(open === c.id ? "" : c.id)}>{open === c.id ? "Hide" : "Capabilities"}</button></td></tr>
          {open === c.id && m ? <tr><td colSpan={8}><Capabilities m={m} conn={c} ov={ov} can={can} act={act} /></td></tr> : null}
        </Fragment>; })}
      </tbody></table>}
    </section>
    {can("manage") ? <section className="rx-card"><h2>Connect a provider account</h2>
      <div className="rx-form"><select aria-label="Provider" value={provider} onChange={(e) => { setProvider(e.target.value); setCreds({}); setHost(""); setConsent(null); }}><option value="">Choose provider…</option>{apiProviders.map((x: Any) => <option key={x.id} value={x.id}>{x.displayName}{devFaults ? " · SYNTHETIC LOCAL" : ""}</option>)}</select>
        {p?.connectionHost ? <input placeholder={p.connectionHost.pattern} aria-label="Account host" value={host} onChange={(e) => setHost(e.target.value)} /> : null}
        {p && p.auth.method !== "oauth2" ? (p.auth.credentialFields ?? ["api_key"]).map((f: string) => <input key={f} type="password" autoComplete="off" placeholder={f} aria-label={f} value={creds[f] ?? ""} onChange={(e) => setCreds({ ...creds, [f]: e.target.value })} />) : null}
        {p ? <button className="rx-primary" disabled={connecting} onClick={connect}>{p.auth.method === "oauth2" ? "Start authorization" : "Validate and connect"}</button> : null}</div>
      {p ? <p className="rx-muted">Requests read permissions: {p.auth.requiredPermissions.join(", ") || "none"} · read-only credentials available: {p.auth.readOnlyCredentials}. {p.auth.notes}</p> : null}
      {consent ? <div className="rx-note">{consent.simulated ? <a className="rx-primary" href={consent.url}>Approve (synthetic)</a> : p?.synthetic ? <>Simulated provider consent screen: <button className="rx-primary" onClick={() => approveSimulated(consent.state)}>Approve (synthetic)</button></> : <a href={consent.url}>Continue to provider authorization →</a>}</div> : null}
    </section> : null}
    <Runs ov={ov} can={can} act={act} />
    {devFaults ? <DevFaults act={act} /> : null}
  </>;
}

function OAuthChoices({ tenant, act }: Any) {
  const [pending, setPending] = useState<Any[]>([]);
  const [error, setError] = useState<Any>(null);
  useEffect(() => {
    let current = true;
    get({ op: "oauth_accounts", tenant }).then((rows) => { if (current) { setPending(rows); setError(null); } }).catch((e) => { if (current) setError(e); });
    return () => { current = false; };
  }, [tenant]);
  if (!pending.length && !error) return null;
  return <section className="rx-card" aria-label="Authorized account selection"><h2>Select an authorized provider account</h2>
    <ErrorBox e={error} />
    {pending.map((selection) => <div key={selection.id}><p>{selection.provider} · choices returned by the authenticated provider · expires {fmt(selection.expires_at)}</p>
      <div className="rx-form">{selection.choices.map((choice: Any) => <button key={choice.id} onClick={() => act(() => post({ op: "oauth_select", selection: selection.id, choice: choice.id })).then((result: Any) => { if (result) setPending((rows) => rows.filter((row) => row.id !== selection.id)); })}>
        Select {choice.displayName} ({choice.externalAccountId})
      </button>)}</div></div>)}
  </section>;
}

function Capabilities({ m, conn, ov, can, act }: Any) {
  const [mode, setMode] = useState("full");
  const [since, setSince] = useState("");
  const [until, setUntil] = useState("");
  const [extId, setExtId] = useState("");
  return <div className="rx-caps">
    <p><b>{m.displayName}</b> adapter {m.adapterVersion} (contract v{m.contractVersion}) · auth {m.auth.method} · rate {m.rateLimit.requestsPerSecond}/s, {m.rateLimit.maxRetries} retries · {m.endpoints.length} declared endpoint(s){m.connectionHost ? ` · host ${conn.account_host}` : ""}</p>
    <details><summary>Declared endpoints and capabilities</summary><table className="rx-table rx-dense"><tbody>{m.endpoints.map((e: Any, i: number) => <tr key={i}><td>{e.method}</td><td><code>{e.host}{e.path}</code></td><td>{(e.query ?? []).join(", ")}</td><td>{e.purpose ?? "read"}{e.bodyCheck ? " · body checked" : ""}</td></tr>)}</tbody></table>
      <p>Declared vs implemented: {Object.keys(m.capabilities).map((k) => <span key={k} className={`rx-badge ${m.capabilities[k] === m.implemented?.[k] ? (m.capabilities[k] ? "rx-ok" : "rx-muted") : "rx-bad"}`}>{k}: {m.capabilities[k] ? "declared" : "not declared"}/{m.implemented?.[k] ? "implemented" : "absent"}</span>)}</p></details>
    <p>Capabilities: {Object.entries(m.capabilities).map(([k, v]) => <span key={k} className={`rx-badge ${v ? "rx-ok" : "rx-muted"}`}>{k}</span>)}</p>
    <table className="rx-table"><thead><tr><th>Dataset</th><th>Identity</th><th>Pagination</th><th>History</th><th>Incremental</th><th>Deletion</th><th>Consistency</th><th>Collect</th></tr></thead><tbody>
      {m.datasets.map((d: Any) => <tr key={d.key}><td>{d.label}</td><td>{d.identity.field}<div className="rx-muted">{d.identity.semantics}</div></td><td>{d.pagination.kind} ≤{d.pagination.maxPageSize}{d.pagination.reportsTotal ? ", totals" : ""}</td>
        <td>{d.history.note}</td><td>{d.incremental.supported ? `${d.incremental.kind}; deletions: ${d.incremental.deletions}` : "not supported"}</td><td>{d.deletion.semantics}</td><td>{d.consistency}</td>
        <td>{conn.status === "active" && can("import") ? mode === "range" && d.history.rangeSupported === false ? <span className="rx-muted">Date range unavailable</span> : <button onClick={() => act(() => post({ op: "import", connection: conn.id, dataset: d.key, mode, since: since || undefined, until: until || undefined, externalId: extId || undefined }), "Collection queued.")}>Collect ({mode})</button> : <span className="rx-muted">{conn.status !== "active" ? conn.status : "no import scope"}</span>}</td></tr>)}
    </tbody></table>
    {m.capabilities.discoverDatasets && conn.status === "active" && can("import") ? <div className="rx-form"><button onClick={() => act(() => post({ op: "discover", connection: conn.id }), "Account datasets discovered.")}>Discover account datasets</button>{(conn.discovered_datasets ?? []).length ? <span className="rx-muted">{conn.discovered_datasets.length} discovered: {conn.discovered_datasets.map((d: Any) => d.key).join(", ")}</span> : null}</div> : null}
    <div className="rx-form">Mode <select value={mode} onChange={(e) => setMode(e.target.value)}><option value="full">full scan</option><option value="incremental">incremental (since last complete)</option><option value="range">date range</option>{m.capabilities.fetchRecord ? <option value="single">single record</option> : null}</select>
      {mode === "range" ? <><input aria-label="Collection range start" placeholder="since (ISO date)" value={since} onChange={(e) => setSince(e.target.value)} /><input aria-label="Collection range end" placeholder="until (ISO date)" value={until} onChange={(e) => setUntil(e.target.value)} /></> : null}
      {mode === "single" ? <input placeholder="external id" value={extId} onChange={(e) => setExtId(e.target.value)} /> : null}</div>
    <p className="rx-muted">Limitations: {m.limitations.join(" ")}</p>
    {void ov}
  </div>;
}

function WorkStatus({ row }: { row: Any }) {
  const state = row.activity || row.status;
  const waiting = state === "waiting_for_retry" || state === "waiting_for_source";
  return <><Badge s={state === "succeeded" ? "completed" : state} />
    {waiting ? <div className="rx-muted">Eligible {fmt(row.next_attempt_at)}</div> : null}</>;
}

function ConnectionOperations({ operations }: { operations: Any[] }) {
  if (!operations.length) return null;
  return <section className="rx-card"><h2>Connection operations</h2>
    <table className="rx-table"><thead><tr><th>Provider</th><th>Operation</th><th>Status</th></tr></thead><tbody>
      {operations.map(row => <tr key={row.id}><td>{row.provider}</td><td>{row.kind.replace(/_/g, " ")}</td><td><WorkStatus row={row} /></td></tr>)}
    </tbody></table>
  </section>;
}

function Runs({ ov, can, act }: Any) {
  return <section className="rx-card"><h2>Collection runs</h2>
    {!ov.runs.length ? <div className="rx-empty">No collections yet.</div> : <table className="rx-table"><thead><tr><th>Dataset</th><th>Mode</th><th>Status</th><th>Retrieved</th><th>Distinct / expected</th><th>Pages</th><th>New versions</th><th>Issues</th><th>Requested</th><th>Finished</th><th /></tr></thead><tbody>
      {ov.runs.map((r: Any) => <tr key={r.id}><td>{r.dataset_key}</td><td>{r.mode}</td><td><WorkStatus row={r} />{r.attempt > 1 ? <div className="rx-muted">attempt {r.attempt}</div> : null}</td>
        <td>{r.retrieved_count}</td><td>{r.status === "running" ? "…" : r.distinct_count} / {r.expected_count ?? "not reported"}{r.status === "running" && r.expected_count ? <progress max={r.expected_count} value={r.retrieved_count} /> : null}</td><td>{r.pages}</td><td>{r.versions_created}</td>
        <td>{(r.issues ?? []).length ? <details><summary>{r.issues.length} issue(s)</summary><ul>{r.issues.map((i: Any, n: number) => <li key={n}><code>{i.code}</code> {i.detail}</li>)}</ul></details> : "—"}{r.error ? <div className="rx-warn-text">{r.error}</div> : null}</td>
        <td>{fmt(r.created_at)}</td><td>{fmt(r.finished_at)}</td>
        <td className="rx-actions">{can("import") && (r.status === "queued" || r.status === "running") ? <button onClick={() => act(() => post({ op: "cancel", run: r.id }), "Cancellation requested.")}>Cancel</button> : null}
          {can("import") && ["interrupted", "failed", "authorization_required"].includes(r.status) ? <button onClick={() => act(() => post({ op: "retry", run: r.id }), "Resuming from last checkpoint.")}>Resume</button> : null}</td></tr>)}
    </tbody></table>}
  </section>;
}

function DevFaults({ act }: Any) {
  const set = (faults: Any, label: string) => act(() => post({ op: "dev_faults", faults }), `Simulator fault set: ${label}`);
  return <section className="rx-card rx-devcard"><h2>Simulator faults (local development only)</h2><div className="rx-form">
    <button onClick={() => set({ storefront: { rateLimitNext: 2 } }, "2 rate limits")}>Storefront: 2× 429</button>
    <button onClick={() => set({ storefront: { rateLimitNext: 50 } }, "persistent rate limit")}>Storefront: persistent 429</button>
    <button onClick={() => set({ storefront: { truncateAfter: 1 } }, "truncation")}>Storefront: truncate</button>
    <button onClick={() => set({ storefront: { expireTokens: true } }, "expired authorization")}>Storefront: expire auth</button>
    <button onClick={() => set({ ledger: { skipPage: 2 } }, "missing page")}>Ledger: skip page 2</button>
    <button onClick={() => set({ scenario: { edited: true, interruptAfterCheckpoint: true }, logistics: { edited: true } }, "interrupt after the next durable checkpoint")}>Interrupt after checkpoint</button>
    <button onClick={() => set({ scenario: { edited: true }, logistics: { edited: true } }, "synthetic source revision 2")}>Apply synthetic source revision</button>
    <button onClick={() => set({ scenario: { edited: true }, logistics: { edited: true, rateLimit: true } }, "logistics rate limit")}>Logistics: persistent 429</button>
    <button onClick={() => set({ scenario: { edited: true }, logistics: { edited: true } }, "faults cleared, revised source retained")}>Clear faults</button></div></section>;
}

function Datasets({ ov, can, act, open }: Any) {
  if (!ov.datasets.length) return <div className="rx-empty">No datasets collected yet. Start a collection from Connections, or upload a file under Documents.</div>;
  const conn = (id: string) => ov.connections.find((c: Any) => c.id === id);
  return <section className="rx-card"><h2>Datasets</h2><table className="rx-table"><thead><tr><th>Dataset</th><th>Source</th><th>Records</th><th>Source history</th><th>Last run</th><th>Last complete scan</th><th>Absent from last complete</th><th>Limits</th><th /></tr></thead><tbody>
    {ov.datasets.map((d: Any) => { const c = conn(d.connection_id); return <tr key={d.id}><td><b>{d.descriptor.label ?? d.dataset_key}</b><div className="rx-muted"><code>{d.dataset_key}</code></div></td>
      <td>{c?.provider}<div className="rx-muted">{c?.external_account_id}</div>{c && c.status !== "active" ? <Badge s={c.status} /> : null}</td>
      <td>{d.records}{Number(d.non_present) ? <div className="rx-muted">{d.non_present} deleted/cancelled by source</div> : null}</td>
      <td>{d.earliest_source ? `${fmt(d.earliest_source)} → ${fmt(d.latest_source)}` : "no source timestamps"}</td>
      <td>{d.last_run ? <><Badge s={d.last_run.status} /><div className="rx-muted">{d.last_run.distinct_count}/{d.last_run.expected_count ?? "?"}</div></> : "—"}</td>
      <td>{d.last_complete_at ? fmt(d.last_complete_at) : <span className="rx-warn-text">no complete scan</span>}</td>
      <td>{d.last_complete_run_id ? d.absent_from_last_complete : "—"}<div className="rx-muted">not evidence of deletion</div></td>
      <td className="rx-muted">{d.descriptor.pagination?.kind} · consistency {d.descriptor.consistency} · incremental {d.descriptor.incremental?.supported ? "yes" : "no"}{(d.descriptor.warnings ?? []).length ? <div className="rx-warn-text">{d.descriptor.warnings.length} parse warning(s)</div> : null}</td>
      <td className="rx-actions"><button onClick={() => open(d.id, "Records")}>Browse</button><button onClick={() => open(d.id, "Profiles")}>Profile</button></td></tr>; })}
  </tbody></table>{void can}{void act}</section>;
}

function DatasetPicker({ ov, value, onChange, label = "Dataset" }: Any) {
  return <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}><option value="">{label}…</option>{ov.datasets.map((d: Any) => <option key={d.id} value={d.id}>{d.descriptor.label ?? d.dataset_key} ({ov.connections.find((c: Any) => c.id === d.connection_id)?.provider})</option>)}</select>;
}

function Records({ ov, dataset, setDataset, can, providers }: Any) {
  const [search, setSearch] = useState("");
  const [state, setState] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Any>(null);
  const [err, setErr] = useState<Any>(null);
  const [sel, setSel] = useState<string>("");
  useEffect(() => {
    const controller = new AbortController();
    setData(null); setErr(null);
    if (dataset) get({ op: "records", dataset, search, state, page, pageSize: 25 }, controller.signal).then((value) => { if (!controller.signal.aborted) setData(value); }).catch((error) => { if (!controller.signal.aborted) setErr(error); });
    return () => controller.abort();
  }, [dataset, search, state, page]);
  return <div className="rx-split">
    <section className="rx-card rx-grow"><div className="rx-form"><DatasetPicker ov={ov} value={dataset} onChange={(v: string) => { setDataset(v); setPage(1); setSel(""); }} />
      <input placeholder="Search id or content" aria-label="Search records" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
      <select aria-label="Source state" value={state} onChange={(e) => setState(e.target.value)}><option value="">any state</option><option>present</option><option>deleted</option><option>cancelled</option></select></div>
      <ErrorBox e={err} />
      {!dataset ? <div className="rx-empty">Choose a dataset.</div> : !data ? <p className="rx-muted">Loading…</p> : !data.records.length ? <div className="rx-empty">No records match.</div> : <>
        <table className="rx-table rx-click"><thead><tr><th>External id</th><th>Type</th><th>State</th><th>Current version</th><th>Versions</th><th>Source updated</th><th>Last seen</th></tr></thead><tbody>
          {data.records.map((r: Any) => <tr key={r.id} className={sel === r.id ? "rx-sel" : ""} onClick={() => setSel(r.id)}><td><code>{r.external_id}</code></td><td>{r.object_type}</td><td><Badge s={r.source_state === "present" ? "active" : r.source_state} /></td><td>v{r.version_no} · {r.completeness}</td><td>{r.versions}</td><td>{fmt(r.source_updated_at)}</td><td>{fmt(r.last_seen_at)}</td></tr>)}
        </tbody></table>
        {data.searchScope === "external_id_only" ? <p className="rx-muted">Search matched external ids only; searching record contents needs the sensitive scope.</p> : null}
        <div className="rx-pager"><button disabled={page <= 1} onClick={() => setPage(page - 1)}>‹ Prev</button> page {page} of {Math.max(1, Math.ceil(data.total / data.pageSize))} · {data.total} records <button disabled={page * data.pageSize >= data.total} onClick={() => setPage(page + 1)}>Next ›</button></div></>}
    </section>
    {sel ? <RecordDetail key={sel} id={sel} can={can} providers={providers} onClose={() => setSel("")} /> : null}
  </div>;
}

function RecordDetail({ id, can, providers, onClose }: Any) {
  const [unmask, setUnmask] = useState(false);
  const [d, setD] = useState<Any>(null);
  const [err, setErr] = useState<Any>(null);
  const [v, setV] = useState<number>(-1);
  const [msg, setMsg] = useState("");
  useEffect(() => { setD(null); setErr(null); get({ op: "record", record: id, unmask: unmask ? 1 : undefined }).then((x) => { setD(x); setV(x.versions.length - 1); }).catch(setErr); }, [id, unmask]);
  const m = d && providers.find((p: Any) => p.id === d.record.provider);
  const cur = d?.versions[v], prev = cur && d.versions.find((x: Any) => x.id === cur.previous_version_id);
  return <aside className="rx-card rx-detail" aria-label="Record detail"><div className="rx-detail-head"><h2>Record</h2><button onClick={onClose} aria-label="Close">✕</button></div>
    <ErrorBox e={err} />
    {!d ? (!err ? <p className="rx-muted">Loading…</p> : null) : <>
      <p><code>{d.record.external_id}</code> · {d.record.object_type} · <Badge s={d.record.source_state === "present" ? "active" : d.record.source_state} /></p>
      <p className="rx-muted">{d.record.provider} / {d.record.account} / {d.record.dataset_key} · first seen {fmt(d.record.first_seen_at)} · last seen {fmt(d.record.last_seen_at)}</p>
      <div className="rx-form">{d.masked ? <span className="rx-badge rx-info">sensitive fields masked</span> : <span className="rx-badge rx-warn">UNMASKED — access audited</span>}
        {can("sensitive") ? <button onClick={() => setUnmask(!unmask)}>{unmask ? "Mask again" : "Show unmasked (audited)"}</button> : null}
        {m?.capabilities.documents && can("import") ? <button onClick={() => post({ op: "fetch_document", record: id }).then((r) => setMsg(r ? "Document retrieved; see Documents." : "Provider has no document for this record.")).catch((e) => setMsg(`⚠ ${e.message}`))}>Retrieve source document</button> : null}</div>
      {msg ? <p className="rx-note">{msg}</p> : null}
      <h3>Version history</h3>
      <table className="rx-table rx-click"><thead><tr><th>v</th><th>Completeness</th><th>Source state</th><th>Source updated</th><th>First observed</th><th>Observations</th><th>Changed</th></tr></thead><tbody>
        {d.versions.map((x: Any, i: number) => <tr key={x.id} className={i === v ? "rx-sel" : ""} onClick={() => setV(i)}><td>{x.version_no}{x.id === d.record.current_version_id ? " ★" : ""}{x.out_of_order ? <span className="rx-badge rx-warn">out of order</span> : null}</td><td>{x.completeness}</td><td>{x.source_state}</td><td>{fmt(x.source_updated_at)}</td><td>{fmt(x.first_observed_at)}</td><td>{x.observations}</td><td>{x.changed_paths ? x.changed_paths.length : "initial"}</td></tr>)}
      </tbody></table>
      <p className="rx-muted">★ current evidence (richest completeness, latest source time). Versions show only states we observed; intermediate provider changes are not implied.</p>
      {cur ? <>{cur.changed_paths?.length ? <p>Changed vs v{prev?.version_no}: {cur.changed_paths.map((p: string) => <code key={p} className="rx-chip">{p}</code>)}</p> : null}
        <div className={prev ? "rx-sbs" : ""}>{prev ? <div><h4>v{prev.version_no}</h4><JsonView value={prev.payload} /></div> : null}<div><h4>v{cur.version_no} · hash {cur.payload_hash.slice(0, 12)}… · {cur.payload_bytes} B</h4><JsonView value={cur.payload} highlight={cur.changed_paths ?? []} /></div></div>
        <p className="rx-muted">Provenance: run {cur.first_run_id ?? "—"} · API {cur.api_version ?? "—"} {Object.keys(cur.provenance ?? {}).length ? JSON.stringify(cur.provenance) : ""}</p></> : null}
      {d.observation_history?.length ? <details><summary>Observation provenance ({d.observation_history.length}{d.observation_history_truncated ? "+" : ""})</summary>
        <p className="rx-muted">Each retrieval keeps its own source context, including when the content version is unchanged. Legacy observations without context are marked unavailable.</p>
        <table className="rx-table"><thead><tr><th>Observed</th><th>Run / version</th><th>API / source version</th><th>Context</th></tr></thead><tbody>
          {d.observation_history.map((observation: Any) => <tr key={observation.id}><td>{fmt(observation.observed_at)}</td><td><code>{observation.run_id ?? "—"}</code><br /><code>{observation.version_id}</code></td><td>{observation.api_version ?? "—"}<br />{observation.source_version ?? "—"}</td><td>{observation.metadata_state === "legacy_unavailable" ? "Legacy context unavailable" : <JsonView value={observation.provenance} />}</td></tr>)}
        </tbody></table>
      </details> : null}
      {d.documents.length ? <><h3>Documents</h3><ul>{d.documents.map((x: Any) => <li key={x.id}>{x.filename} ({x.extraction_status})</li>)}</ul></> : null}
    </>}
  </aside>;
}

function Profiles({ ov, dataset, setDataset }: Any) {
  const [list, setList] = useState<Any[] | null>(null);
  const [err, setErr] = useState<Any>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("");
  const load = useCallback(() => { if (dataset) get({ op: "profiles", dataset }).then(setList).catch(setErr); }, [dataset]);
  useEffect(() => { setList(null); load(); }, [load]);
  const run = async (sample?: number) => { setBusy(true); setErr(null); try { await post({ op: "profile", dataset, sampleLimit: sample }); load(); } catch (e) { setErr(e); } setBusy(false); };
  const p = list?.[0];
  const fields = (p?.paths?.fields ?? []).filter((f: Any) => f.path.toLowerCase().includes(filter.toLowerCase()));
  return <section className="rx-card"><div className="rx-form"><DatasetPicker ov={ov} value={dataset} onChange={setDataset} />{dataset ? <><button className="rx-primary" disabled={busy} onClick={() => run()}>{busy ? "Profiling…" : "Profile all records"}</button><button disabled={busy} onClick={() => run(500)}>Sample 500</button></> : null}<input placeholder="Filter paths" value={filter} onChange={(e) => setFilter(e.target.value)} /></div>
    <ErrorBox e={err} />
    {!dataset ? <div className="rx-empty">Choose a dataset.</div> : !list ? <p className="rx-muted">Loading…</p> : !p ? <div className="rx-empty">Not profiled yet.</div> : <>
      <p><span className={`rx-badge ${p.coverage === "full" ? "rx-ok" : "rx-warn"}`}>{p.coverage === "full" ? "entire dataset" : "SAMPLE — not exact for the dataset"}</span> {p.records_scanned} of {p.total_records} current records · computed {fmt(p.created_at)} in {p.duration_ms} ms</p>
      <p className="rx-muted">Denominators: top-level fields use records scanned; fields inside arrays (<code>[]</code>) use occurrences of the enclosing array element. Distinct counts marked ≈ are KMV estimates. Identifier candidates are observations, not approved matching rules.</p>
      {p.schema_diff ? <p>Schema change since previous profile: +{p.schema_diff.added.length} / −{p.schema_diff.removed.length} paths, {p.schema_diff.typeChanged.length} type changes {p.schema_diff.added.slice(0, 8).map((x: string) => <code key={x} className="rx-chip">+{x}</code>)}{p.schema_diff.removed.slice(0, 8).map((x: string) => <code key={x} className="rx-chip">−{x}</code>)}</p> : null}
      {p.paths.relationships?.length ? <details><summary>{p.paths.relationships.length} relationship candidate(s)</summary><ul>{p.paths.relationships.map((r: Any, i: number) => <li key={i}><code>{r.path}</code> ↔ {r.otherDataset}.<code>{r.otherPath}</code>: {r.overlap} shared values ({r.basis})</li>)}</ul></details> : null}
      <table className="rx-table rx-dense"><thead><tr><th>Path</th><th>Denominator</th><th>Populated</th><th>Missing</th><th>Null</th><th>Empty</th><th>Types</th><th>Distinct</th><th>Unique</th><th>Formats</th><th>Range</th><th>Identifier?</th><th>Common values</th></tr></thead><tbody>
        {fields.map((f: Any) => { const present = f.inArray ? f.occurrences : f.recordsPresent; return <tr key={f.path}><td><code>{f.path}</code>{f.sensitive ? <span className="rx-badge rx-info">sensitive</span> : null}</td><td>{f.denominator.value} {f.denominator.kind === "records" ? "records" : "elements"}</td>
          <td>{pct(present - f.nullCount, f.denominator.value)}</td><td>{f.missingCount}</td><td>{f.nullCount}</td><td>{f.emptyCount}</td><td>{Object.entries(f.types).map(([k, n]) => `${k}:${n}`).join(" ")}</td>
          <td>{f.distinct.exact ? "" : "≈"}{f.distinct.value}</td><td>{f.uniqueness === null ? "—" : f.uniqueness.toFixed(3)}</td><td className="rx-muted">{Object.entries(f.formats).slice(0, 3).map(([k, n]) => `${k}:${n}`).join(" ")}</td><td className="rx-muted">{f.min !== undefined ? `${f.min} … ${f.max}` : ""}{f.arrayLength ? `len ${f.arrayLength.min}–${f.arrayLength.max}` : ""}</td>
          <td>{f.identifierCandidate ?? ""}</td><td className="rx-muted">{f.topValues ? f.topValues.slice(0, 4).map((t: Any) => `${t.value} (${t.count})`).join(", ") : f.topValuesNote}</td></tr>; })}
      </tbody></table></>}
  </section>;
}

const NORMALIZERS = ["trim", "lowercase", "collapse_whitespace", "strip_hash_prefix", "digits_only", "strip_leading_zeros", "decimal_2"];
function Compare({ ov, tenant }: Any) {
  const [cfg, setCfg] = useState<Any>({ left: { datasetId: "", keyPath: "" }, right: { datasetId: "", keyPath: "" }, normalize: ["trim"], fields: [], basis: "current" });
  const [paths, setPaths] = useState<Record<string, string[]>>({});
  const [history, setHistory] = useState<Any[]>([]);
  const [cur, setCur] = useState<Any>(null);
  const [cat, setCat] = useState("");
  const [page, setPage] = useState(1);
  const [pair, setPair] = useState<Any>(null);
  const [err, setErr] = useState<Any>(null);
  const [busy, setBusy] = useState(false);
  const loadHistory = useCallback(() => get({ op: "comparisons", tenant }).then(setHistory).catch(setErr), [tenant]);
  useEffect(() => { loadHistory(); }, [loadHistory]);
  for (const side of ["left", "right"]) {
    const id = cfg[side].datasetId;
    if (id && !paths[id]) { paths[id] = []; get({ op: "profiles", dataset: id }).then((l) => setPaths((p) => ({ ...p, [id]: (l[0]?.paths?.fields ?? []).map((f: Any) => f.path) }))).catch(() => undefined); }
  }
  useEffect(() => { if (cur) get({ op: "comparison", comparison: cur.comparison?.id ?? cur.id, category: cat, page }).then(setCur).catch(setErr); }, [cat, page]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = async () => { setBusy(true); setErr(null); try { const r = await post({ op: "compare", config: cfg }); setCat(""); setPage(1); setCur(await get({ op: "comparison", comparison: r.id })); loadHistory(); } catch (e) { setErr(e); } setBusy(false); };
  const side = (s: "left" | "right") => <div className="rx-side"><h3>{s === "left" ? "Left" : "Right"}</h3><DatasetPicker ov={ov} value={cfg[s].datasetId} onChange={(v: string) => setCfg({ ...cfg, [s]: { ...cfg[s], datasetId: v } })} />
    <input list={`paths-${s}`} placeholder="key field path, e.g. name or line_items[].sku" value={cfg[s].keyPath} onChange={(e) => setCfg({ ...cfg, [s]: { ...cfg[s], keyPath: e.target.value } })} /><datalist id={`paths-${s}`}>{(paths[cfg[s].datasetId] ?? []).map((p) => <option key={p} value={p} />)}</datalist>
    {cfg[s].datasetId && !(paths[cfg[s].datasetId] ?? []).length ? <p className="rx-muted">Profile this dataset to get path suggestions.</p> : null}</div>;
  const summary = cur?.comparison?.summary;
  // Show the exact versions this comparison used, even if the records changed since.
  const open = async (row: Any) => setPair({ row, left: await Promise.all((row.left_version_ids ?? []).slice(0, 3).map((id: string) => get({ op: "version", version: id }))), right: await Promise.all((row.right_version_ids ?? []).slice(0, 3).map((id: string) => get({ op: "version", version: id }))) });
  return <>
    <section className="rx-card"><h2>Configure comparison (read-only)</h2><div className="rx-sbs">{side("left")}{side("right")}</div>
      <div className="rx-form">Compare <select aria-label="Comparison basis" value={cfg.basis} onChange={(e) => setCfg({ ...cfg, basis: e.target.value })}><option value="current">current evidence (one snapshot)</option><option value="last_complete_run">last complete scan of each dataset (reproducible)</option></select></div>
      <div className="rx-form">Normalize keys for comparison only: {NORMALIZERS.map((n) => <label key={n}><input type="checkbox" checked={cfg.normalize.includes(n)} onChange={(e) => setCfg({ ...cfg, normalize: e.target.checked ? [...cfg.normalize, n] : cfg.normalize.filter((x: string) => x !== n) })} /> {n}</label>)}</div>
      <div className="rx-form">Compare fields on unique matches: {cfg.fields.map((f: Any, i: number) => <span key={i} className="rx-chip">{f.left} ↔ {f.right} <button onClick={() => setCfg({ ...cfg, fields: cfg.fields.filter((_: Any, j: number) => j !== i) })}>×</button></span>)}
        <FieldPair onAdd={(f: Any) => setCfg({ ...cfg, fields: [...cfg.fields, f] })} /></div>
      <button className="rx-primary" disabled={busy || !cfg.left.datasetId || !cfg.right.datasetId || !cfg.left.keyPath || !cfg.right.keyPath} onClick={run}>{busy ? "Comparing…" : "Run comparison"}</button>
      <p className="rx-muted">Matches are research candidates. Nothing is merged, linked or assigned a source of truth. Distinct supplier-scoped designs remain separate products regardless of name similarity.</p>
      <ErrorBox e={err} /></section>
    {summary ? <section className="rx-card"><h2>Result</h2>
      <p className="rx-muted">Basis: {summary.basis === "last_complete_run" ? "each dataset's last complete scan" : "current evidence"} · snapshot {fmt(summary.snapshot?.at)}{summary.snapshot?.concurrentRuns?.length ? ` · ${summary.snapshot.concurrentRuns.length} import(s) were running; the snapshot excludes their later commits` : ""}{summary.sensitivity && (summary.sensitivity.leftKey || summary.sensitivity.rightKey || summary.sensitivity.keyValuesLookPersonal) ? " · keys are sensitive and masked without the sensitive scope" : ""}</p>
      <p className="rx-muted">Left {cur.comparison.left_marker.provider}/{cur.comparison.left_marker.dataset_key} ({cur.comparison.left_marker.total}) vs right {cur.comparison.right_marker.provider}/{cur.comparison.right_marker.dataset_key} ({cur.comparison.right_marker.total}) · normalize [{cur.comparison.config.normalize.join(", ")}] · {fmt(cur.comparison.created_at)}</p>
      <div className="rx-stats">{Object.entries(summary.counts).map(([k, n]: Any) => <button key={k} className={cat === k ? "rx-on" : ""} onClick={() => { setCat(cat === k ? "" : k); setPage(1); }}><b>{n}</b><span>{k.replace(/_/g, " ")}</span></button>)}</div>
      <p>Key coverage: left {summary.coverage.leftWithKey}/{summary.coverage.leftRecords} ({pct(summary.coverage.leftWithKey, summary.coverage.leftRecords)}), right {summary.coverage.rightWithKey}/{summary.coverage.rightRecords} ({pct(summary.coverage.rightWithKey, summary.coverage.rightRecords)}) · duplicate keys: left {summary.duplicates.left}, right {summary.duplicates.right}</p>
      {summary.fields.length ? <table className="rx-table"><thead><tr><th>Field pair</th><th>Compared</th><th>Equal</th><th>Different</th><th>Left missing</th><th>Right missing</th></tr></thead><tbody>{summary.fields.map((f: Any) => <tr key={f.left + f.right}><td>{f.left} ↔ {f.right}</td><td>{f.compared}</td><td>{f.equal}</td><td>{f.different}</td><td>{f.leftMissing}</td><td>{f.rightMissing}</td></tr>)}</tbody></table> : null}
      {pair ? <div className="rx-sbs rx-pair"><button className="rx-close" onClick={() => setPair(null)}>Close comparison ✕</button>{["left", "right"].map((s) => <div key={s}><h3>{s} ({pair.row[`${s}_record_ids`].length})</h3>{pair[s].map((v: Any) => <div key={v.id}><p><code>{v.external_id}</code> v{v.version_no} · {v.completeness} {v.isCurrent ? <span className="rx-badge rx-ok">still current</span> : <span className="rx-badge rx-warn">record changed since</span>}</p><JsonView value={v.payload} /></div>)}</div>)}</div> : null}
      <table className="rx-table rx-click"><thead><tr><th>#</th><th>Category</th><th>Key</th><th>Left</th><th>Right</th><th>Discrepancies</th></tr></thead><tbody>
        {cur.rows.map((r: Any) => <tr key={r.seq} onClick={() => open(r)}><td>{r.seq}</td><td>{r.category.replace(/_/g, " ")}</td><td><code>{r.match_key ?? "∅"}</code></td><td>{r.left_record_ids.length}</td><td>{r.right_record_ids.length}</td><td>{r.discrepancies ? r.discrepancies.map((d: Any) => `${d.left}: ${d.leftValue ?? "∅"} ≠ ${d.rightValue ?? "∅"}`).join("; ") : ""}</td></tr>)}
      </tbody></table>
      <div className="rx-pager"><button disabled={page <= 1} onClick={() => setPage(page - 1)}>‹ Prev</button> page {page} <button disabled={cur.rows.length < 50} onClick={() => setPage(page + 1)}>Next ›</button></div>
    </section> : null}
    <section className="rx-card"><h2>Previous comparisons</h2>{!history.length ? <div className="rx-empty">None yet.</div> : <table className="rx-table rx-click"><tbody>{history.map((h) => <tr key={h.id} onClick={() => { setCat(""); setPage(1); get({ op: "comparison", comparison: h.id }).then(setCur).catch(setErr); }}><td>{fmt(h.created_at)}</td><td>{h.left_marker.dataset_key}.{h.config.left.keyPath} ↔ {h.right_marker.dataset_key}.{h.config.right.keyPath}</td><td className="rx-muted">{Object.entries(h.summary.counts).filter(([, n]: Any) => n).map(([k, n]) => `${k}:${n}`).join(" ")}</td></tr>)}</tbody></table>}</section>
  </>;
}

function FieldPair({ onAdd }: Any) {
  const [l, setL] = useState(""); const [r, setR] = useState("");
  return <span><input placeholder="left path" value={l} onChange={(e) => setL(e.target.value)} /><input placeholder="right path" value={r} onChange={(e) => setR(e.target.value)} /><button disabled={!l || !r} onClick={() => { onAdd({ left: l, right: r, normalize: ["trim"] }); setL(""); setR(""); }}>Add</button></span>;
}

function Documents({ tenant, can, consentReference, fixture, onChanged }: Any) {
  const [docs, setDocs] = useState<Any[] | null>(null);
  const [err, setErr] = useState<Any>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Any>(null);
  const load = useCallback(() => get({ op: "documents", tenant }).then(setDocs).catch(setErr), [tenant]);
  useEffect(() => { load(); }, [load]);
  const upload = async (file: File) => {
    setBusy(true); setErr(null); setResult(null);
    const fd = new FormData(); fd.set("tenant", tenant); fd.set("file", file);
    const r = await fetch(API, { method: "POST", body: fd }); const body = await r.json().catch(() => ({}));
    if (!r.ok) setErr(Object.assign(new Error(body.error || `HTTP ${r.status}`), { status: r.status })); else { setResult(body); load(); onChanged(); }
    setBusy(false);
  };
  return <>
    <LogisticsReports key={tenant} tenant={tenant} consentReference={consentReference} canImport={can("import")} fixture={fixture === true} onChanged={() => { load(); onChanged(); }} />
    <section className="rx-card"><h2>Upload a source file</h2>
      {can("import") ? <input type="file" accept=".csv,.xlsx,.xlsm,.json,.pdf" disabled={busy} aria-label="Upload file" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} /> : <p className="rx-muted">Uploading needs the import scope.</p>}
      <p className="rx-muted">CSV, XLSX, JSON and PDF up to 25 MB. Rows are kept positionally with original headers and raw cell text; columns are not mapped to Threadflo fields. Formulas, macros and external links are never executed. PDFs are stored, not extracted.</p>
      {result ? <div className="rx-note">{result.duplicate ? "Identical file already ingested." : `Ingested as ${result.kind}: ${result.datasets.length} dataset(s), status ${result.status}.`} {(result.notes ?? []).join(" ")} {(result.sheetWarnings ?? []).flatMap((s: Any) => s.warnings.map((w: string) => `${s.sheet}: ${w}`)).slice(0, 6).join(" · ")}</div> : null}
      <ErrorBox e={err} /></section>
    <section className="rx-card"><h2>Documents</h2>{!docs ? <p className="rx-muted">Loading…</p> : !docs.length ? <div className="rx-empty">No documents.</div> : <table className="rx-table"><thead><tr><th>File</th><th>Origin</th><th>Type</th><th>Size</th><th>SHA-256</th><th>Extraction</th><th>Added</th><th /></tr></thead><tbody>
      {docs.map((d) => <tr key={d.id}><td>{d.filename}</td><td>{d.origin}{d.provenance?.external_id ? <div className="rx-muted">{d.provenance.provider} {d.provenance.external_id}</div> : null}</td><td>{d.media_type}</td><td>{d.byte_size.toLocaleString()} B</td><td><code>{d.sha256.slice(0, 16)}…</code></td><td>{d.extraction_status}{(d.extraction_notes ?? []).length ? <div className="rx-muted">{d.extraction_notes.join(" ")}</div> : null}</td><td>{fmt(d.created_at)}</td>
        <td>{can("export") ? <a href={`${API}/documents/${d.id}`}>Download original</a> : <span className="rx-muted">export scope needed</span>}</td></tr>)}
    </tbody></table>}</section>
    <section className="rx-card"><h2>Redacted research report</h2>{can("export") ? <div className="rx-form"><a className="rx-button" href={`${API}?op=export&tenant=${tenant}&format=json`}>Export JSON</a><a className="rx-button" href={`${API}?op=export&tenant=${tenant}&format=csv`}>Export field profiles CSV</a></div> : <p className="rx-muted">Exports need the export scope.</p>}<p className="rx-muted">Exports contain coverage, profiles and comparison summaries only; sensitive values are excluded and CSV cells are formula-safe. Every export is audited.</p></section>
  </>;
}

function Audit({ tenant, can }: Any) {
  const [rows, setRows] = useState<Any[] | null>(null);
  useEffect(() => { if (can("manage")) get({ op: "audit", tenant }).then(setRows).catch(() => setRows([])); }, [tenant, can]);
  if (!can("manage")) return <div className="rx-empty">The audit trail is visible to researchers with the manage scope.</div>;
  return <section className="rx-card"><h2>Audit trail</h2>{!rows ? <p className="rx-muted">Loading…</p> : <table className="rx-table rx-dense"><thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Target</th><th>Detail</th></tr></thead><tbody>{rows.map((r) => <tr key={r.id}><td>{fmt(r.at)}</td><td><code>{String(r.actor ?? "system").slice(0, 8)}</code></td><td>{r.action}</td><td><code>{String(r.target ?? "").slice(0, 12)}</code></td><td className="rx-muted">{JSON.stringify(r.detail)}</td></tr>)}</tbody></table>}</section>;
}

const CSS = `
.rx-root{position:fixed;inset:0;overflow:auto;z-index:40;background:var(--rx-bg);color:var(--rx-fg);font:13px/1.45 system-ui,-apple-system,Segoe UI,sans-serif;padding:16px 20px 60px;
 --rx-bg:#f7f7f5;--rx-card:#fff;--rx-fg:#1c1c1a;--rx-muted:#6b6b66;--rx-line:#e3e3de;--rx-ok:#1f7a3a;--rx-warn:#9a5b00;--rx-bad:#b42318;--rx-info:#1d5fa8;--rx-accent:#2c2c28}
@media (prefers-color-scheme: dark){.rx-root{--rx-bg:#151514;--rx-card:#1e1e1c;--rx-fg:#ecece7;--rx-muted:#a3a39c;--rx-line:#33332f;--rx-ok:#5cc27f;--rx-warn:#e0a43b;--rx-bad:#ff7b6b;--rx-info:#7fb2ff;--rx-accent:#ecece7}}
.rx-root h1,.rx-root h2,.rx-root h3,.rx-root h4{color:var(--rx-fg)!important;font-family:inherit;letter-spacing:0}.rx-root h1{font-size:20px;margin:0}.rx-root h2{font-size:15px;margin:0 0 10px}.rx-root h3{font-size:13px;margin:12px 0 6px}.rx-root h4{font-size:12px;margin:6px 0}
.rx-head{display:flex;justify-content:space-between;gap:16px;align-items:flex-start;flex-wrap:wrap;margin-bottom:10px}.rx-head-right{display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.rx-muted{color:var(--rx-muted)}.rx-tabs{display:flex;gap:4px;border-bottom:1px solid var(--rx-line);margin:8px 0 12px;overflow-x:auto}
.rx-tabs button{border:0;background:none;padding:8px 12px;cursor:pointer;color:var(--rx-muted);border-bottom:2px solid transparent;font:inherit}.rx-tabs .rx-on{color:var(--rx-fg);border-bottom-color:var(--rx-accent);font-weight:600}
.rx-card{background:var(--rx-card);border:1px solid var(--rx-line);border-radius:8px;padding:14px;margin-bottom:14px;overflow-x:auto}
.rx-table{border-collapse:collapse;width:100%}.rx-table th,.rx-table td{border-bottom:1px solid var(--rx-line);padding:6px 8px;text-align:left;vertical-align:top}.rx-table th{font-weight:600;color:var(--rx-muted);white-space:nowrap}
.rx-dense td,.rx-dense th{padding:3px 6px;font-size:12px}.rx-click tbody tr{cursor:pointer}.rx-click tbody tr:hover,.rx-sel{background:color-mix(in srgb,var(--rx-info) 10%,transparent)}
.rx-badge{display:inline-block;padding:1px 7px;border-radius:10px;font-size:11px;margin:0 4px 2px 0;border:1px solid currentColor;white-space:nowrap}
.rx-ok{color:var(--rx-ok)}.rx-warn{color:var(--rx-warn)}.rx-bad{color:var(--rx-bad)}.rx-info{color:var(--rx-info)}.rx-badge.rx-muted{color:var(--rx-muted)}.rx-warn-text{color:var(--rx-warn);font-size:12px}
.rx-root button,.rx-button,.rx-root select,.rx-root input:not([type=checkbox]){font:inherit;padding:5px 9px;border:1px solid var(--rx-line);border-radius:6px;background:var(--rx-card);color:var(--rx-fg);cursor:pointer;text-decoration:none}
.rx-root button:disabled{opacity:.5;cursor:default}.rx-primary{background:var(--rx-accent)!important;color:var(--rx-bg)!important;border-color:var(--rx-accent)!important}.rx-danger{color:var(--rx-bad)!important}
.rx-form{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:8px 0}.rx-actions{white-space:nowrap}.rx-actions button{margin-right:4px}
.rx-error{border:1px solid var(--rx-bad);color:var(--rx-bad);border-radius:6px;padding:8px 10px;margin:8px 0}.rx-note{border:1px solid var(--rx-info);border-radius:6px;padding:8px 10px;margin:8px 0}
.rx-empty{padding:24px;text-align:center;color:var(--rx-muted);border:1px dashed var(--rx-line);border-radius:8px}
.rx-split{display:flex;gap:14px;align-items:flex-start}.rx-grow{flex:1;min-width:0}.rx-detail{width:min(48%,720px);max-height:calc(100vh - 140px);overflow:auto;position:sticky;top:0}.rx-detail-head{display:flex;justify-content:space-between}
.rx-sbs{display:grid;grid-template-columns:1fr 1fr;gap:12px}.rx-side{display:flex;flex-direction:column;gap:6px}
.rx-json{font:12px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;background:color-mix(in srgb,var(--rx-line) 35%,transparent);padding:8px;border-radius:6px;overflow:auto;max-height:520px}
.rx-indent{padding-left:14px;border-left:1px dotted var(--rx-line)}.rx-key{color:var(--rx-muted)}.rx-str{color:var(--rx-ok)}.rx-num{color:var(--rx-info)}.rx-null{color:var(--rx-muted);font-style:italic}.rx-masked{color:var(--rx-warn)}.rx-type{color:var(--rx-muted)}
.rx-exact{font-size:10px;color:var(--rx-muted)}.rx-changed{background:color-mix(in srgb,var(--rx-warn) 18%,transparent)}.rx-chip{display:inline-block;margin:0 4px 2px 0;padding:0 5px;border:1px solid var(--rx-line);border-radius:4px}
.rx-stats{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0}.rx-stats button{display:flex;flex-direction:column;align-items:flex-start;min-width:110px}.rx-stats b{font-size:18px}.rx-stats .rx-on{border-color:var(--rx-accent)!important}
.rx-pair{position:relative;border:1px solid var(--rx-info);border-radius:8px;padding:28px 10px 10px;margin:10px 0}.rx-close{position:absolute;top:4px;right:6px}.rx-pager{display:flex;gap:8px;align-items:center;margin-top:8px}.rx-devcard{border-style:dashed}.rx-dev{color:var(--rx-warn)}
@media (max-width:900px){.rx-split{flex-direction:column}.rx-detail{width:100%;position:static;max-height:none}.rx-sbs{grid-template-columns:1fr}}
`;

export default ResearchExplorer;

