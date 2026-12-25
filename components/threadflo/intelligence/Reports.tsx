"use client";
import { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowUp, ChevronRight, SlidersHorizontal, Plus } from "lucide-react";
import { Sheet, money } from "../ui";
import {
  REPORTS,
  GROUPS,
  SLOW_DEFAULTS,
  reportDefinition,
  type Definition,
  type ReportResult,
} from "@/lib/intelligence/reports";
import { api, IntelligenceError } from "./client";
import { ProductResults } from "./ProductResults";
import { ReportChart } from "./ReportChart";
type Saved = { id: string; title: string; definition: Definition };
export function ReportView({
  result: r,
  onAsk,
  onSave,
  onOpen,
}: {
  result: ReportResult;
  /** Absent while Ask is switched off: the report shows without the Ask button. */
  onAsk?: () => void;
  onSave?: () => void;
  onOpen?: () => void;
}) {
  const [chart, setChart] = useState(
      !["type", "category"].includes(r.definition?.group),
    ),
    [denied, setDenied] = useState(false),
    [sources, setSources] = useState(false),
    [rows, setRows] = useState(r.sources || []),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(false);
  // Historical answers retain their original metric and result shape. Do not
  // reinterpret an old answer as a current live snapshot or silently replay it.
  if (!r.definition?.version) {
    const legacy = r as unknown as {
      label: string;
      total: number;
      count: number;
      how: string;
      refreshedAt: string;
      groups: { label: string; total: number }[];
    };
    return (
      <section className="in-report">
        <h3>{legacy.label || "Historical recorded sales"}</h3>
        <strong className="in-total">{money(legacy.total)}</strong>
        <p>{legacy.count} recorded bills · historical metric version</p>
        <p className="in-muted">
          {legacy.refreshedAt} · preserved answer, not a fresh query
        </p>
        {legacy.groups?.map((g) => (
          <div className="in-row" key={g.label}>
            <span>{g.label}</span>
            <span>{money(g.total)}</span>
          </div>
        ))}
        <details>
          <summary>Original counting rules</summary>
          <p>{legacy.how}</p>
        </details>
        <p>Open Reports to run a new current definition.</p>
      </section>
    );
  }
  if (denied)
    return (
      <p role="alert">
        Access to this report was revoked. Its contents have been cleared.
      </p>
    );
  return (
    <section className="in-report">
      <p className="in-muted">
        {["stock", "jobs", "payments"].includes(r.definition.kind)
          ? "Current snapshot"
          : `${r.from} – ${r.to}`}{" "}
        · {r.timezone}
      </p>
      <p>{r.measure}</p>
      {r.definition.kind === "sales" && r.total !== null && <div className="in-metrics">
        <div><strong>{money(r.total)}</strong><span>Recorded sales</span></div>
        <div><strong>{r.count}</strong><span>Bills</span></div>
        <div><strong>{r.count ? money(r.total / r.count) : "—"}</strong><span>Avg. bill value</span></div>
      </div>}
      {r.definition.kind !== "sales" && <strong className="in-total">
        {r.total === null
          ? r.definition.kind === "stock"
            ? "Quantities by unit"
            : ["unsold", "slow"].includes(r.definition.kind)
              ? `${r.count} product${r.count === 1 ? "" : "s"}`
              : "Not available"
          : r.currency
            ? money(r.total)
            : r.total}
      </strong>}
      <p>
        {r.definition.kind !== "sales" && !["unsold", "slow"].includes(r.definition.kind) && `${r.count} record${r.count === 1 ? "" : "s"}`}
        {r.change !== null
          ? ` · ${r.change > 0 ? "+" : ""}${r.change}% vs previous period`
          : ""}
      </p>
      <small className="in-muted">
        As of {new Date(r.asOf).toLocaleString()} · saved snapshot
      </small>
      <div className="in-view-controls">
        <div className="in-segment">
          <button aria-pressed={chart} onClick={() => setChart(true)}>
            Chart
          </button>
          <button aria-pressed={!chart} onClick={() => setChart(false)}>
            Table
          </button>
        </div>
        <details>
          <summary>How we counted</summary>
          <p>{r.how}</p>
          <dl className="in-provenance">
            {r.entityName && <><dt>Branch</dt><dd>{r.entityName}</dd></>}
            <dt>Period</dt>
            <dd>{["stock", "jobs", "payments"].includes(r.definition.kind) ? `Current records as of ${new Date(r.asOf).toLocaleString()}` : `${r.from} – ${r.to}`}</dd>
            {r.previous !== null && <><dt>Compared with</dt><dd>{r.previousFrom} – {r.previousTo}{r.comparison ? ` (${r.comparison})` : ""}</dd></>}
            {!!r.filters?.length && <><dt>Filters</dt><dd>{r.filters.join(" · ")}</dd></>}
            <dt>Timezone</dt><dd>{r.timezone}</dd>
            <dt>Rules</dt><dd>{r.definition.version}{r.rules ? ` · ${r.rules}` : ""}</dd>
            <dt>Snapshot</dt><dd>{r.id.slice(0, 8)} · {r.sourceCount} contributing rows</dd>
          </dl>
        </details>
      </div>
      {r.partial && (
        <p className="in-alert">Partial coverage · see limitations below.</p>
      )}
      {!!r.findings?.length && (
        <section className="in-findings" aria-label="What stands out">
          <h4 className="in-eyebrow">What stands out</h4>
          <ul>
            {r.findings.map((f, i) => (
              <li key={i} data-kind={f.kind}>
                {f.kind === "limitation" ? "Limitation: " : f.kind === "review" ? "Review: " : ""}
                {f.text}
              </li>
            ))}
          </ul>
          <small className="in-muted">Calculated from this snapshot only. Contribution is arithmetic, not a cause.</small>
        </section>
      )}
      {r.definition.kind === "unsold" || r.definition.kind === "slow" ? <ProductResults result={r}/> : chart && r.groups.length && ["day","week"].includes(r.definition.group) ? <ReportChart result={r}/> : chart && r.groups.length ? (
        <div
          className={`in-bars ${["day", "week"].includes(r.definition.group) ? "in-time-bars" : ""}`}
          aria-label="Report chart"
        >
          {r.groups.map((g) => (
            <div key={g.label}>
              <span>{g.label}</span>
              <div>
                <i
                  style={
                    {
                      width: `${(Math.max(0, g.total) / Math.max(1, ...r.groups.map((g) => g.total))) * 100}%`,
                      "--bar-height": `${(Math.max(0, g.total) / Math.max(1, ...r.groups.map((g) => g.total))) * 100}%`,
                    } as React.CSSProperties
                  }
                  title={`${g.label}: ${money(g.total)}`}
                />
              </div>
              <strong>{money(g.total)}</strong>
            </div>
          ))}
        </div>
      ) : (
        <div className="in-table-scroll">
          <table>
            {!r.groups.length && r.sources.length < r.sourceCount && (
              <caption>
                First {r.sources.length} of {r.sourceCount} rows. Open
                contributing records below to load more; the headline counts all
                records.
              </caption>
            )}
            <thead>
              <tr>
                <th>{r.groups.length ? "Group" : "Record"}</th>
                <th>Current</th>
                {r.previous !== null && <th>Previous</th>}
              </tr>
            </thead>
            <tbody>
              {r.groups.length
                ? r.groups.map((g) => (
                    <tr key={g.label}>
                      <td>{g.label}</td>
                      <td>{money(g.total)}</td>
                      {r.previous !== null && (
                        <td>{g.previous === null ? "—" : money(g.previous)}</td>
                      )}
                    </tr>
                  ))
                : r.sources.map((s, i) => (
                    <tr key={s.id + i}>
                      <td>
                        {s.label}
                        <small>{s.detail}</small>
                      </td>
                      <td>
                        {s.quantity === undefined
                          ? "—"
                          : `${s.quantity} ${s.unit}`}
                      </td>
                    </tr>
                  ))}
            </tbody>
          </table>
        </div>
      )}
      {!r.count && r.total !== null && !r.partial && (
        <p>
          No matching records. This is an empty result, not a loading failure.
        </p>
      )}
      {r.warnings.map((w) => (
        <p key={w} className="in-muted">
          {w}
        </p>
      ))}
      <button className="in-row" onClick={() => setSources(!sources)}>
        <span>
          View {r.sourceCount} contributing{" "}
          {r.sourceCount === r.count ? "records" : "line allocations"}
          <small>{r.count} distinct records</small>
        </span>
        <ChevronRight size={18} />
      </button>
      {sources && (
        <div>
          {rows.map((s, i) => (
            <Link className="in-row" href={s.href} key={s.id + i}>
              <span>
                {s.label}
                <small>
                  {s.date} {s.detail}
                </small>
              </span>
              <span>
                {s.amount !== undefined
                  ? money(s.amount)
                  : s.quantity !== undefined
                    ? `${s.quantity} ${s.unit}`
                    : s.group}
              </span>
            </Link>
          ))}
          {rows.length < r.sourceCount && (
            <button
              disabled={loading}
              onClick={async () => {
                setLoading(true);
                try {
                  const v = await api<{ report: ReportResult }>({
                    view: "snapshot",
                    id: r.id,
                    offset: String(rows.length),
                  });
                  setRows([...rows, ...v.report.sources]);
                } catch (e) {
                  if (e instanceof IntelligenceError && e.status === 403) {
                    setRows([]);
                    setDenied(true);
                  }
                  setError((e as Error).message);
                } finally {
                  setLoading(false);
                }
              }}
            >
              Load more sources
            </button>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="in-actions">
        {r.id && (
          <a className="in-export" href={`/api/intelligence/workspace?view=export&id=${encodeURIComponent(r.id)}`} download>
            Export CSV
          </a>
        )}
        {onSave && <button onClick={onSave}>Save as report</button>}
        {onOpen && <button onClick={onOpen}>Open in Reports</button>}
        {onAsk && <button onClick={onAsk}>Ask about this report</button>}
      </div>
    </section>
  );
}
export function Reports({
  entity,
  locations,
  initial,
  onAsk,
}: {
  entity: string;
  locations: { id: string; name: string }[];
  initial?: ReportResult | null;
  onAsk?: (r: ReportResult, question?: string) => void;
}) {
  const [report, setReport] = useState<ReportResult | null>(initial || null),
    [saved, setSaved] = useState<Saved[]>([]),
    [loaded, setLoaded] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [editing, setEditing] = useState<Definition | null>(null),
    [selected, setSelected] = useState<Saved | null>(null),
    [save, setSave] = useState(false),
    [name, setName] = useState("");
  const [search, setSearch] = useState("");
  const [followup, setFollowup] = useState("");
  const [category, setCategory] = useState("All");
  const matchesCategory = (kind: string) => category === "All" || ({sales:"Sales",payments:"Sales",stock:"Stock",unsold:"Stock",slow:"Stock",purchases:"Purchases",suppliers:"Purchases",jobs:"Production"} as Record<string,string>)[kind] === category;
  const list = useCallback(async () => {
    try {
      const v = await api<{ reports: Saved[] }>({ view: "reports", entity });
      setSaved(v.reports);
      setLoaded(true);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [entity]);
  useEffect(() => {
    void list();
  }, [list]);
  async function run(definition: Definition) {
    setBusy(true);
    setError("");
    try {
      const v = await api<{ report: ReportResult }>(
        {},
        { action: "report", entity, definition },
      );
      setReport(v.report);
      setEditing(null);
    } catch (e) {
      if (e instanceof IntelligenceError && e.status === 403) setReport(null);
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function saveReport(action: string) {
    if (!report) return;
    setBusy(true);
    try {
      await api(
        {},
        {
          action,
          id: action === "save-report" ? crypto.randomUUID() : selected?.id,
          entity,
          title: name,
          definition: report.definition,
        },
      );
      setSave(false);
      await list();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="in-reports">
      {error && (
        <p role="alert" className="in-alert">
          {error}
          {report ? " Previous snapshot remains visible." : ""}
        </p>
      )}
      {busy && <p role="status">Loading authorised records…</p>}
      {report ? (
        <>
          <div className="in-report-body">
          <header className="in-report-heading">
            <button
              aria-label="Report library"
              onClick={() => {
                setReport(null);
                setSelected(null);
              }}
            >
              <ArrowLeft size={20} />
            </button>
            <h1>{selected?.title || report.title}</h1>
            <button
              aria-label="Report settings"
              onClick={() => setEditing({ ...report.definition })}
            >
              <SlidersHorizontal size={20} />
            </button>
          </header>
          <button
            className="in-pill"
            onClick={() => setEditing({ ...report.definition })}
          >
            {["stock", "jobs", "payments"].includes(report.definition.kind)
              ? "Current snapshot"
              : report.definition.period === "fixed"
                ? `${report.from} – ${report.to}`
                : {
                    last7: "Last 7 days",
                    last30: "Last 30 days",
                    last60: "Last 60 days",
                    month: "This month",
                    lastMonth: "Last month",
                  }[report.definition.period]}{" "}
            ·{" "}
            {report.definition.location
              ? locations.find((l) => l.id === report.definition.location)
                  ?.name || "Selected location"
              : "All locations"}{" "}
            · Edit
          </button>
          <ReportView
            key={report.id}
            result={report}
            onAsk={onAsk ? () => onAsk(report) : undefined}
            onSave={() => {
              setName(selected?.title || report.title);
              setSave(true);
            }}
          />
          <button disabled={busy} onClick={() => void run(report.definition)}>
            Refresh current data
          </button>
          </div>
          {onAsk && <form className="in-composer-wrap" onSubmit={e=>{e.preventDefault();if(followup.trim()){onAsk(report,followup.trim());setFollowup("");}}}>
            <div className="in-composer"><textarea aria-label="Ask about this report" placeholder="Ask about this report…" rows={1} value={followup} onChange={e=>setFollowup(e.target.value)}/><button type="submit" disabled={!followup.trim()} aria-label="Continue in chat"><ArrowUp size={18}/></button></div>
          </form>}
        </>
      ) : (
        <>
          <div className="in-report-library-header"><h1>Reports</h1><button className="in-primary" onClick={() => setEditing(reportDefinition({kind:"sales",period:"month"}))}><Plus size={16}/> New report</button></div>
          <p className="in-muted">Saved reports and common analyses.</p>
          <div className="in-categories">{["All","Sales","Stock","Purchases","Production"].map(c => <button key={c} aria-pressed={c === category} onClick={() => setCategory(c)}>{c}</button>)}</div>
          <input
            className="in-search"
            aria-label="Search reports"
            placeholder="Search reports"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <h2 className="in-eyebrow">Saved</h2>
          {!loaded ? (
            <p>Loading saved reports…</p>
          ) : !saved.length ? (
            <p className="in-muted">Save a report here to return to it.</p>
          ) : (
            saved
              .filter((s) =>
                s.title.toLowerCase().includes(search.toLowerCase()) && matchesCategory(s.definition.kind),
              )
              .map((s) => (
                <button
                  key={s.id}
                  className="in-row"
                  onClick={() => {
                    setSelected(s);
                    void run(s.definition);
                  }}
                >
                  <span>
                    {s.title}
                    <small>
                      {s.definition.period || "Fixed dates"} ·{" "}
                      {s.definition.group}
                    </small>
                  </span>
                  <ChevronRight size={18} />
                </button>
              ))
          )}
          <h2 className="in-eyebrow">All reports</h2>
          {REPORTS.filter((r) =>
            r.title.toLowerCase().includes(search.toLowerCase()) && matchesCategory(r.kind),
          ).map((r) => (
            <button
              key={r.kind}
              className="in-row"
              disabled={busy}
              onClick={() => {
                setSelected(null);
                void run(reportDefinition({ kind: r.kind }));
              }}
            >
              <span>
                {r.title}
                <small>{r.description}</small>
              </span>
              <ChevronRight size={18} />
            </button>
          ))}
        </>
      )}
      {editing && (
        <Sheet title="Report settings" onClose={() => setEditing(null)}>
          {error && (
            <p role="alert" className="in-alert">
              {error}
            </p>
          )}
          <div className="in-settings">
            <label>Report type<select aria-label="Report type" value={editing.kind} onChange={e => setEditing(reportDefinition({kind:e.target.value}))}>{REPORTS.map(r => <option key={r.kind} value={r.kind}>{r.title}</option>)}</select></label>
            {!["stock", "jobs", "payments"].includes(editing.kind) && (
              <label>
                Period
                <select
                  aria-label="Period"
                  value={editing.period}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      period: e.target.value as Definition["period"],
                    })
                  }
                >
                  {[
                    ["last7", "Last 7 days"],
                    ["last30", "Last 30 days"],
                    ["last60", "Last 60 days"],
                    ["month", "This month"],
                    ["lastMonth", "Last month"],
                    ["fixed", "Custom dates"],
                  ].map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {editing.period === "fixed" && (
              <>
                <label>
                  From
                  <input
                    type="date"
                    value={editing.from || report?.from || ""}
                    onChange={(e) =>
                      setEditing({ ...editing, from: e.target.value })
                    }
                  />
                </label>
                <label>
                  To
                  <input
                    type="date"
                    value={editing.to || report?.to || ""}
                    onChange={(e) =>
                      setEditing({ ...editing, to: e.target.value })
                    }
                  />
                </label>
              </>
            )}
            <label>
              Location
              <select
                aria-label="Location"
                value={editing.location || ""}
                onChange={(e) =>
                  setEditing({ ...editing, location: e.target.value || null })
                }
              >
                <option value="">All locations</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Group by
              <select
                aria-label="Group by"
                value={editing.group}
                onChange={(e) =>
                  setEditing({
                    ...editing,
                    group: e.target.value as Definition["group"],
                  })
                }
              >
                {GROUPS[editing.kind].map((g) => (
                  <option key={g}>{g}</option>
                ))}
              </select>
            </label>
            {["sales", "unsold", "slow"].includes(editing.kind) && (
              <label>
                Category (recorded label)
                <input
                  value={editing.category}
                  onChange={(e) =>
                    setEditing({ ...editing, category: e.target.value })
                  }
                />
              </label>
            )}
            {editing.kind === "payments" && (
              <label>
                Balances
                <select
                  value={editing.side}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      side: e.target.value as Definition["side"],
                    })
                  }
                >
                  <option value="both">
                    Customers and suppliers, separately
                  </option>
                  <option value="customers">Customers</option>
                  <option value="suppliers">Suppliers</option>
                </select>
              </label>
            )}
            {editing.kind === "slow" && (
              <>
                <label>
                  At least this many available (one unit)
                  <input type="number" min={1} step={1} value={editing.minStock ?? SLOW_DEFAULTS.minStock} onChange={(e) => setEditing({ ...editing, minStock: Number(e.target.value) })} />
                </label>
                <label>
                  At most this many sold in the period
                  <input type="number" min={0} step={1} value={editing.maxSold ?? SLOW_DEFAULTS.maxSold} onChange={(e) => setEditing({ ...editing, maxSold: Number(e.target.value) })} />
                </label>
                <p className="in-muted">A review list from recorded history, not a forecast. Only stock held for the whole period and sales in the same unit are compared.</p>
              </>
            )}
            {editing.kind === "payments" && (
              <label>
                <input type="checkbox" checked={editing.overdue} onChange={(e) => setEditing({ ...editing, overdue: e.target.checked })} />
                Only balances past a recorded due date
              </label>
            )}
            {editing.kind === "jobs" && (
              <label>
                <input
                  type="checkbox"
                  checked={editing.overdue}
                  onChange={(e) =>
                    setEditing({ ...editing, overdue: e.target.checked })
                  }
                />
                Overdue only
              </label>
            )}
            <p>{report?.measure}</p>
            {["sales", "purchases"].includes(editing.kind) && (
              <label>
                <input
                  type="checkbox"
                  checked={editing.compare}
                  onChange={(e) =>
                    setEditing({ ...editing, compare: e.target.checked })
                  }
                />{" "}
                Compare previous period
              </label>
            )}
            <div className="in-actions">
              <button onClick={() => setEditing(null)}>Cancel</button>
              <button
                className="in-primary"
                disabled={busy}
                onClick={() =>
                  void run({
                    ...editing,
                    ...(editing.period === "fixed"
                      ? {
                          from: editing.from || report?.from,
                          to: editing.to || report?.to,
                        }
                      : {}),
                  })
                }
              >
                Show results
              </button>
            </div>
          </div>
        </Sheet>
      )}
      {save && (
        <Sheet title="Save report" onClose={() => setSave(false)}>
          {error && (
            <p role="alert" className="in-alert">
              {error}
            </p>
          )}
          <div className="in-settings">
            <label>
              Name
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={160}
              />
            </label>
            <p>
              Save the definition, not frozen totals. Rolling periods stay
              rolling.
            </p>
            <div className="in-actions">
              <button
                disabled={busy || !name.trim()}
                onClick={() => void saveReport("save-report")}
              >
                Save a copy
              </button>
              {selected && (
                <button
                  disabled={busy || !name.trim()}
                  onClick={() => void saveReport("update-report")}
                >
                  Update report
                </button>
              )}
            </div>
            {selected && (
              <button
                disabled={busy}
                onClick={() => {
                  if (
                    window.confirm(
                      "Delete this saved report? Existing chat answers remain.",
                    )
                  )
                    void saveReport("delete-report");
                }}
              >
                Delete saved report
              </button>
            )}
          </div>
        </Sheet>
      )}
    </div>
  );
}
