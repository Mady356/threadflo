"use client";
import "./bridge.css";
import { BridgeAction, BridgeRow, ScreenTitle } from "./desktop/Chrome";
import { useCallback, useEffect, useRef, useState } from "react";
import { accountingToday } from "../../lib/threadflo/accounting-date";
import type { DesktopAdapter } from "./desktop/adapter";
// Import types only: native source parsing and hashing stay on the server.
import type { ShopDataset } from "@/lib/bridge/erp/tally-shop";
const labels: Record<ShopDataset, string> = {
  company: "Company",
  groups: "Account groups",
  ledgers: "Parties and accounts",
  items: "Items and stock",
  godowns: "Godowns",
  units: "Units",
  stock_groups: "Stock groups",
  stock_categories: "Stock categories",
  voucher_types: "Voucher types",
  cost_centres: "Cost centres",
  vouchers: "Transaction history",
  bills: "Outstanding bills",
  batches: "Batches and locations",
};
type Row = {
  source_id: string;
  source_version: string;
  dataset: string;
  name: string;
  data: Record<string, unknown>;
  kind?: string;
};
type Report = {
  hash: string;
  historical?: {
    sales: number;
    purchases: number;
    other: number;
    duplicates: number;
  };
  coverage?: {
    balances: number;
    inventory: number;
    links: number;
    issues: number;
  };
  blocking: number;
  counts: Record<string, number>;
  balances: {
    sourceId: string;
    name: string;
    kind: string;
    closing: number | null;
    billTotal: number;
    onAccount: number | null;
  }[];
  inventory: {
    sourceId: string;
    name: string;
    closing: number | null;
    unit: string | null;
    batches: number;
    threadfloStock?: number | null;
    difference?: number | null;
  }[];
  links: { remoteId: string; state: string }[];
  issues: { sourceId: string; message: string; blocking: boolean }[];
};
type State = {
  sourceMigrationEnabled?: boolean;
  company?: string;
  run: {
    id: string;
    status: string;
    as_of: string;
    from_date?: string | null;
    issue: string | null;
    report: Report | null;
  } | null;
  runs: {
    id: string;
    status: string;
    as_of: string;
    from_date?: string | null;
  }[];
  progress?: { total: number; completed: number };
  tasks: { status: string }[];
  rows: Row[];
  next: string | null;
  branches?: { id: string; name: string }[];
};
function sourceText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value))
    return value.map(sourceText).filter(Boolean).join(", ");
  if (value && typeof value === "object") {
    const v = value as Record<string, unknown>;
    return sourceText(v["#text"] ?? v.ADDRESS ?? "");
  }
  return "";
}
function SourceSummary({ row }: { row: Row }) {
  const d = row.data,
    fields: [string, string][] = [
      ["Account group", sourceText(d.PARENT)],
      ["GSTIN", sourceText(d.PARTYGSTIN ?? d.GSTREGISTRATIONNUMBER)],
      ["Phone", sourceText(d.LEDGERMOBILE ?? d.LEDGERPHONE ?? d.PHONENUMBER)],
      ["Email", sourceText(d.EMAIL)],
      ["Address", sourceText(d["ADDRESS.LIST"])],
      ["State", sourceText(d.LEDSTATENAME ?? d.STATENAME)],
      ["Postcode", sourceText(d.PINCODE)],
      ["Base unit", sourceText(d.BASEUNITS)],
      ["Alternate unit", sourceText(d.ADDITIONALUNITS)],
      ["Opening balance", sourceText(d.OPENINGBALANCE)],
      ["Closing balance", sourceText(d.CLOSINGBALANCE)],
      ["Closing stock value", sourceText(d.CLOSINGVALUE)],
      ["Voucher type", sourceText(d.VOUCHERTYPENAME)],
      ["Date", sourceText(d.DATE ?? d.BILLDATE)],
      ["Party", sourceText(d.PARTYLEDGERNAME)],
      ["Amount", sourceText(d.AMOUNT)],
      ["Godown", sourceText(d.GODOWNNAME)],
      ["Batch", sourceText(d.BATCHNAME)],
      ["Cancelled", sourceText(d.ISCANCELLED)],
    ];
  return (
    <>
      <dl>
        {fields
          .filter(([, value]) => value)
          .map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd style={{ marginLeft: 0, overflowWrap: "anywhere" }}>
                {value}
              </dd>
            </div>
          ))}
      </dl>
      <details>
        <summary>Original Tally fields and allocations</summary>
        <pre
          style={{
            maxHeight: 360,
            overflow: "auto",
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
          }}
        >
          {JSON.stringify(d, null, 2)}
        </pre>
      </details>
    </>
  );
}
export function ShopImport({
  id,
  adapter,
  onSkip,
  onBack,
}: {
  id: string;
  onSkip?: () => void;
  onBack?: () => void;
  adapter?: DesktopAdapter;
}) {
  const [state, setState] = useState<State | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [asOf, setAsOf] = useState(accountingToday),
    [fromDate, setFromDate] = useState(() => {
      const [year, month] = accountingToday().split("-").map(Number);
      return `${month < 4 ? year - 1 : year}-04-01`;
    }),
    [rangeSelected, setRangeSelected] = useState(false),
    [dataset, setDataset] = useState<ShopDataset>("ledgers"),
    [runId, setRunId] = useState(""),
    [after, setAfter] = useState(""),
    [row, setRow] = useState<Row | null>(null),
    [confirmed, setConfirmed] = useState(false),
    [sourceDetails, setSourceDetails] = useState(false),
    [entity, setEntity] = useState(""),
    [search, setSearch] = useState(""),
    [choices, setChoices] = useState<{ id: string; name: string }[]>([]),
    [target, setTarget] = useState("");
  const [term, setTerm] = useState(""),
    [recordSearch, setRecordSearch] = useState("");
  const rowRequest = useRef("");
  const lock = useRef(false),
    key = `threadflo:shop-scan:v1:${id}`;
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "null");
      if (saved?.asOf) setAsOf(saved.asOf);
      if (saved?.fromDate) {
        setFromDate(saved.fromDate);
        setRangeSelected(true);
      }
    } catch {
      // A read can proceed even when the device cannot retain a scan identity.
    }
  }, [key]);
  const invoke = useCallback(
    async (operation: string, payload: Record<string, unknown> = {}) => {
      if (adapter) {
        if (!adapter.tallyReview)
          throw Error("Update Bridge to review shop data.");
        return adapter.tallyReview(id, operation, JSON.stringify(payload));
      }
      const read = operation === "shopRead",
        url =
          `/api/bridge/erp/${id}/shop` +
          (read
            ? "?" +
              new URLSearchParams(
                Object.fromEntries(
                  Object.entries(payload).map(([k, v]) => [
                    k === "runId" ? "run" : k,
                    String(v),
                  ]),
                ),
              )
            : "");
      const response = await fetch(
        url,
        read
          ? { cache: "no-store" }
          : {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                ...payload,
                action:
                  operation === "shopScan"
                    ? "scan"
                    : operation === "shopApprove"
                      ? "approve"
                      : operation === "shopMaster"
                        ? "master"
                        : "unknown",
              }),
            },
      );
      const result = await response.json();
      if (!response.ok) throw Error(result.error || "Shop import unavailable");
      return result;
    },
    [adapter, id],
  );
  const refresh = useCallback(async () => {
    const next = (await invoke("shopRead", {
      runId,
      dataset,
      after,
      search: recordSearch,
    })) as State;
    setState(next);
  }, [invoke, runId, dataset, after, recordSearch]);
  useEffect(() => {
    let live = true;
    void invoke("shopRead", { runId, dataset, after, search: recordSearch })
      .then((v) => {
        if (live) {
          setState(v as State);
          setError("");
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [invoke, runId, dataset, after, recordSearch]);
  useEffect(() => {
    if (state?.run?.status !== "reading") return;
    const timer = setTimeout(
      () => void refresh().catch((e) => setError(e.message)),
      3000,
    );
    return () => clearTimeout(timer);
  }, [state, refresh]);
  async function action(operation: string, payload: Record<string, unknown>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await invoke(operation, payload);
      if (operation === "shopScan") {
        const started = result as { id: string };
        localStorage.removeItem(key);
        setRunId(started.id);
        setAfter("");
        setState(
          (await invoke("shopRead", {
            runId: started.id,
            dataset,
            after: "",
            search: recordSearch,
          })) as State,
        );
      } else await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Shop import failed");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const validRange = Boolean(
    fromDate && asOf && fromDate <= asOf && asOf <= accountingToday(),
  );
  async function scan(ranged: boolean) {
    const lowerBound = ranged ? fromDate : undefined;
    if (ranged && !validRange) return;
    let requestId: string;
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "null");
      requestId =
        saved?.asOf === asOf && saved?.fromDate === lowerBound
          ? saved.requestId
          : crypto.randomUUID();
      localStorage.setItem(
        key,
        JSON.stringify({ requestId, asOf, fromDate: lowerBound }),
      );
    } catch {
      setError(
        "Could not retain the import identity on this device. No scan was started.",
      );
      return;
    }
    setRunId("");
    setAfter("");
    setConfirmed(false);
    await action("shopScan", { requestId, asOf, fromDate: lowerBound });
  }
  const report = state?.run?.report,
    kind =
      row?.dataset === "items"
        ? "product"
        : row?.dataset === "godowns"
          ? "location"
          : row?.kind || report?.balances.find((b) => b.sourceId === row?.source_id)?.kind;
  const dateFields = (
    <>
      <label className="bd-field bd-history-date">
        From date
        <input
          aria-label="From date"
          type="date"
          value={fromDate}
          max={asOf || accountingToday()}
          onChange={(e) => setFromDate(e.target.value)}
          disabled={busy || state?.run?.status === "reading"}
        />
      </label>
      <label className="bd-field bd-history-date">
        To date
        <input
          aria-label="To date"
          type="date"
          value={asOf}
          min={fromDate || undefined}
          max={accountingToday()}
          onChange={(e) => setAsOf(e.target.value)}
          disabled={busy || state?.run?.status === "reading"}
        />
      </label>
      {fromDate && asOf && !validRange && (
        <p role="alert">
          Choose an end date from the start date through today.
        </p>
      )}
    </>
  );
  const useRange = Boolean(onBack || rangeSelected);
  const scanControls = (
    <div className="br-actions bd-actions">
      {!onBack && (
        <label>
          <input
            type="checkbox"
            checked={rangeSelected}
            disabled={busy || state?.run?.status === "reading"}
            onChange={(e) => setRangeSelected(e.target.checked)}
          />{" "}
          Select a historical date range
        </label>
      )}
      {useRange ? (
        dateFields
      ) : (
        <label>
          Snapshot date{" "}
          <input
            aria-label="Shop snapshot date"
            type="date"
            value={asOf}
            max={accountingToday()}
            onChange={(e) => setAsOf(e.target.value)}
            disabled={busy || state?.run?.status === "reading"}
          />
        </label>
      )}
      <button
        className="br-btn"
        disabled={
          busy || state?.run?.status === "reading" || (useRange && !validRange)
        }
        onClick={() => void scan(useRange)}
      >
        Read existing shop
      </button>
      {onSkip && state && !state.run && !state.runs.length && !error && (
        <button className="br-btn" disabled={busy} onClick={onSkip}>
          Skip for now
        </button>
      )}
      <button
        className="br-btn"
        disabled={busy}
        onClick={() => void refresh().catch((e) => setError(e.message))}
      >
        Refresh shop data
      </button>
    </div>
  );
  const readyReview = Boolean(
    onBack && state?.run?.status === "ready" && report,
  );
  const rangedReview = Boolean(
    onBack && state?.run?.from_date && report?.historical,
  );
  const approvalControls = state?.run?.status === "ready" && report && (
    <>
      {!rangedReview && (
        <label>
          <input
            aria-label="Reviewed shop snapshot"
            type="checkbox"
            checked={confirmed}
            onChange={(event) => setConfirmed(event.target.checked)}
          />{" "}
          I reviewed the source counts, balances and stock.
        </label>
      )}
      <div className="bd-actions">
        <BridgeAction
          role="primary"
          className="bd-wide"
          disabled={
            busy || (!rangedReview && !confirmed) || report.blocking > 0
          }
          onClick={() => {
            if (
              rangedReview &&
              !window.confirm(
                "Import the reviewed historical records? Existing exact duplicates will be skipped.",
              )
            )
              return;
            void action("shopApprove", {
              runId: state.run!.id,
              reportHash: report.hash,
              confirm: true,
            });
          }}
        >
          {onBack ? "Import records" : "Import reviewed snapshot"}
        </BridgeAction>
        {onBack && (
          <BridgeAction
            className="bd-outlined"
            disabled={busy}
            onClick={onBack}
          >
            Cancel
          </BridgeAction>
        )}
      </div>
    </>
  );
  if (onBack && !state?.run) {
    return (
      <section className="bd-screen" aria-label="Existing shop import">
        <ScreenTitle title="Import historical records" back={onBack} />
        <p className="bd-muted">
          Imported historical records are read-only in Threadflo.
        </p>
        {dateFields}
        <BridgeRow
          title="Sales and purchases"
          detail="Historical vouchers"
          status="Included"
        />
        <BridgeRow
          title="Existing inventory"
          detail="Does not create piece barcodes"
          status="Not imported as stock"
        />
        {error && <p role="alert">{error}</p>}
        <div className="bd-actions">
          <BridgeAction
            role="primary"
            className="bd-wide"
            disabled={busy || !state || !validRange}
            onClick={() => void scan(true)}
          >
            Review import
          </BridgeAction>
          {onSkip && state && !state.runs.length && !error && (
            <BridgeAction
              className="bd-wide bd-outlined"
              onClick={onSkip}
              disabled={busy}
            >
              Skip for now
            </BridgeAction>
          )}
          {error && (
            <BridgeAction
              disabled={busy}
              onClick={() =>
                void refresh()
                  .then(() => setError(""))
                  .catch((e) => setError(e.message))
              }
            >
              Refresh shop data
            </BridgeAction>
          )}
        </div>
      </section>
    );
  }
  if (readyReview && onBack && state?.run && report && !sourceDetails)
    return (
      <section className="bd-screen" aria-label="Existing shop import">
        <ScreenTitle title="Review import" back={onBack} />
        {rangedReview ? (
          <button
            type="button"
            className="bd-history-details"
            aria-label="Review balances and source records"
            title="Review balances and source records"
            onClick={() => setSourceDetails(true)}
          >
            Preview · {state.company || "Selected Tally company"}
          </button>
        ) : (
          <p className="bd-muted">Snapshot · {state.run.as_of}</p>
        )}
        {rangedReview && report.historical ? (
          <>
            <BridgeRow
              title="Sales vouchers"
              detail="Historical records"
              status={String(report.historical.sales)}
            />
            <BridgeRow
              title="Purchase vouchers"
              detail="Historical records"
              status={String(report.historical.purchases)}
            />
            <BridgeRow
              title="Existing records"
              detail="Duplicates will be skipped"
              status={String(report.historical.duplicates)}
            />
            {report.historical.other > 0 && (
              <BridgeRow
                title="Other vouchers"
                detail="Historical records"
                status={String(report.historical.other)}
              />
            )}
          </>
        ) : (
          Object.entries(report.counts).map(([dataset, count]) => (
            <BridgeRow
              key={dataset}
              title={labels[dataset as ShopDataset] || dataset}
              detail="Source records"
              status={String(count)}
            />
          ))
        )}
        <p className="bd-muted">
          No new physical garment IDs or stock balances will be created.
        </p>
        {state.run.issue && <p role="alert">{state.run.issue}</p>}
        {report.issues.map((issue, index) => (
          <p key={index} role={issue.blocking ? "alert" : undefined}>
            {issue.message}
          </p>
        ))}
        {error && <p role="alert">{error}</p>}
        {approvalControls}
        {!rangedReview && (
          <>
            <BridgeAction
              role="contextual"
              onClick={() => setSourceDetails(true)}
            >
              Review balances and source records
            </BridgeAction>
            <details>
              <summary>Scan another snapshot</summary>
              {scanControls}
            </details>
          </>
        )}
      </section>
    );
  return (
    <section
      style={{
        minWidth: 0,
        maxWidth: "100%",
        minHeight: 0,
        padding: onBack ? 0 : 16,
      }}
      className="br-root br-form bd-review"
      aria-label="Existing shop import"
    >
      {onBack && (
        <ScreenTitle
          title={readyReview ? "Snapshot details" : "Historical records"}
          back={readyReview ? () => setSourceDetails(false) : onBack}
        />
      )}
      <h3>Existing shop data</h3>
      <p>
        Read Tally masters, history, balances and stock into a reviewed
        snapshot. Historical vouchers retain their original identities.
        Importing a snapshot does not repost stock or payments.
      </p>
      {error && <p role="alert">{error}</p>}
      {readyReview ? (
        <details>
          <summary>Scan another snapshot</summary>
          {scanControls}
        </details>
      ) : (
        scanControls
      )}
      {state?.run && (
        <>
          <p role="status">
            Snapshot {state.run.from_date && `${state.run.from_date} – `}
            {state.run.as_of} · {state.run.status} ·{" "}
            {state.progress?.completed ??
              state.tasks.filter((t) =>
                ["completed", "split"].includes(t.status),
              ).length}{" "}
            of {state.progress?.total ?? state.tasks.length} read checks
            finished
          </p>
          {state.run.issue && <p role="alert">{state.run.issue}</p>}
          <label>
            Saved scan{" "}
            <select
              aria-label="Saved shop scan"
              value={runId || state.run.id}
              onChange={(e) => {
                setRunId(e.target.value);
                setAfter("");
                setConfirmed(false);
              }}
            >
              {state.runs.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.from_date && `${r.from_date} – `}
                  {r.as_of} · {r.status} · {r.id.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
          {report && (
            <>
              <p>
                {Object.entries(report.counts)
                  .map(([k, n]) => `${labels[k as ShopDataset] || k}: ${n}`)
                  .join(" · ")}
              </p>
              {report.historical && (
                <p>
                  Sales vouchers {report.historical.sales} · Purchase vouchers{" "}
                  {report.historical.purchases}
                  {report.historical.other > 0 &&
                    ` · Other vouchers ${report.historical.other}`}{" "}
                  · {report.historical.duplicates} exact duplicates{" "}
                  {state.run.status === "approved" ? "skipped" : "to skip"}
                </p>
              )}
              {report.coverage && (
                <p>
                  Reconciliation covers {report.coverage.balances} party
                  balances, {report.coverage.inventory} items and{" "}
                  {report.coverage.links} original vouchers. Up to 100 examples
                  per section are shown here; use Shop data to search every
                  imported source record.
                </p>
              )}
              <details>
                <summary>Balances and stock reconciliation</summary>
                {report.balances.map((b) => (
                  <p key={b.sourceId}>
                    {b.name}: closing {b.closing ?? "unavailable"} · bills{" "}
                    {b.billTotal} · on account {b.onAccount ?? "unavailable"}
                  </p>
                ))}
                {report.inventory.map((i) => (
                  <p key={i.sourceId}>
                    {i.name}: {i.closing ?? "unavailable"} {i.unit} ·{" "}
                    {i.batches} batch/location rows · Threadflo{" "}
                    {i.threadfloStock ?? "not linked"}
                    {i.difference != null
                      ? ` · difference ${i.difference}`
                      : ""}
                  </p>
                ))}
                {report.links.map((l) => (
                  <p key={l.remoteId}>
                    {l.remoteId}: {l.state}
                  </p>
                ))}
              </details>
              {report.issues.map((i, n) => (
                <p
                  key={`${i.sourceId}:${n}`}
                  role={i.blocking ? "alert" : undefined}
                >
                  {i.message}
                </p>
              ))}
              {approvalControls}
            </>
          )}
          <label>
            Shop data{" "}
            <select
              aria-label="Shop dataset"
              value={dataset}
              onChange={(e) => {
                setDataset(e.target.value as ShopDataset);
                setAfter("");
                setRow(null);
              }}
            >
              {Object.entries(labels).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <p>
            Names, dates and native Tally fields are preserved. Missing fields
            stay unavailable; verify taxes and stock before operational cutover.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setRecordSearch(term);
              setAfter("");
            }}
          >
            <label>
              Find a source record{" "}
              <input
                aria-label="Search shop records"
                value={term}
                maxLength={100}
                onChange={(e) => setTerm(e.target.value)}
              />
            </label>
            <button className="br-btn" type="submit">
              Search shop data
            </button>
          </form>
          <div className="br-list">
            {state.rows.map((r) => (
              <button
                style={{
                  height: "auto",
                  minHeight: 40,
                  padding: "10px 16px",
                  whiteSpace: "normal",
                  overflowWrap: "anywhere",
                  maxWidth: "100%",
                }}
                className="br-btn"
                key={r.source_id}
                onClick={() => {
                  const marker = `${state.run!.id}:${dataset}:${r.source_id}`;
                  rowRequest.current = marker;
                  setRow(null);
                  setChoices([]);
                  setTarget("");
                  setSearch(r.name);
                  void invoke("shopRead", {
                    runId: state.run!.id,
                    dataset,
                    recordId: r.source_id,
                  })
                    .then((value) => {
                      if (rowRequest.current === marker) {
                        const detail = (value as State).rows[0];
                        if (!detail?.data)
                          throw Error("Source detail is unavailable.");
                        setRow(detail);
                      }
                    })
                    .catch((e) => setError(e.message));
                }}
              >
                {r.name} · {r.source_id}
              </button>
            ))}
          </div>
          {state.next && (
            <button
              className="br-btn"
              disabled={busy}
              onClick={() => setAfter(state.next!)}
            >
              Next 100 records
            </button>
          )}
          {after && (
            <button className="br-btn" onClick={() => setAfter("")}>
              First records
            </button>
          )}
          {row && (
            <details open>
              <summary>{row.name}</summary>
              <SourceSummary row={row} />
              {state.run.status === "approved" &&
                kind &&
                ["customer", "supplier", "product", "location"].includes(
                  kind,
                ) && (
                  <div>
                    <p>
                      {state?.sourceMigrationEnabled && kind === "product" ? "Verify the actual item classification in Item Master, then link that existing item. Historical stock items are not automatically classified as garments." : `Link a verified existing ${kind}, or import a new master.`}
                    </p>
                    <label>
                      Branch{" "}
                      <select
                        aria-label="Master import branch"
                        value={entity}
                        onChange={(e) => setEntity(e.target.value)}
                      >
                        <option value="">Choose branch</option>
                        {state.branches?.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    {(
                      <>
                        <input
                          aria-label="Find existing shop master"
                          value={search}
                          onChange={(e) => setSearch(e.target.value)}
                        />
                        <button
                          className="br-btn"
                          disabled={busy}
                          onClick={() =>
                            void (async () => {
                              try {
                                const result = adapter
                                  ? await adapter.tallyReview!(
                                      id,
                                      "search",
                                      JSON.stringify({ kind, query: search }),
                                    )
                                  : await fetch(
                                      `/api/bridge/identities/search?kind=${kind}&q=${encodeURIComponent(search)}`,
                                    ).then(async (r) => {
                                      const b = await r.json();
                                      if (!r.ok) throw Error(b.error);
                                      return b;
                                    });
                                setChoices(result as typeof choices);
                              } catch (e) {
                                setError(String(e));
                              }
                            })()
                          }
                        >
                          Find existing
                        </button>
                        <select
                          aria-label="Existing shop master"
                          value={target}
                          onChange={(e) => setTarget(e.target.value)}
                        >
                          <option value="">
                            {state?.sourceMigrationEnabled && kind === "product" ? "Choose a reviewed Item Master" : "Import as new (only when no existing match)"}
                          </option>
                          {choices.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name} · {c.id}
                            </option>
                          ))}
                        </select>
                      </>
                    )}
                    <button
                      className="br-btn"
                      disabled={busy || !entity || state?.sourceMigrationEnabled && kind === "product" && !target}
                      onClick={() => {
                        if (
                          window.confirm(
                            `Confirm the verified ${kind} identity for ${row.name}? Historical stock and money will not be posted.`,
                          )
                        )
                          void action("shopMaster", {
                            runId: state.run!.id,
                            dataset: row.dataset,
                            sourceId: row.source_id,
                            kind,
                            target: target || null,
                            entity,
                            confirm: true,
                          });
                      }}
                    >
                      Save verified master
                    </button>
                  </div>
                )}
              <button
                className="br-btn"
                onClick={() => {
                  rowRequest.current = "";
                  setRow(null);
                }}
              >
                Close source details
              </button>
            </details>
          )}
        </>
      )}
    </section>
  );
}
