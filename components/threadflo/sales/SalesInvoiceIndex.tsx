"use client";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { ApprovedIcon } from "../ApprovedIcon";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { readCache, writeCache } from "@/lib/client-cache";
import { useStoreRecordRefresh } from "@/lib/use-store-record-refresh";
import { invoiceDate } from "@/lib/threadflo/sales-invoice-display";
import {
  parseInvoiceIndex,
  type InvoiceIndex,
  type InvoiceIndexFilter as Filter,
} from "@/lib/threadflo/sales-invoice-index";
export type { InvoiceIndexRow } from "@/lib/threadflo/sales-invoice-index";
import {
  meaningfulVisit,
  visitLabel,
  type SalesVisit,
} from "@/lib/threadflo/sales-visit";
import { ActionLink, Button, DirectoryRecord, IconButton, SearchInput, TaskHeader, money } from "../ui";
import { HomeHeader } from "../foundation";
import { SalesNavigator } from "./SalesNavigator";
import "./sales-v2.css";
import "./invoice-index.css";

// V3 register states (More board 2965:33118).
const Scanner = dynamic(() => import("@/components/os/ProductCodeScannerDialog").then(m => m.ProductCodeScannerDialog));
const nodes = { All: "2965:33714", Outstanding: "2965:33764", Paid: "2965:33805" };
const shortDate = (value: string | null) =>
  value ? invoiceDate(value).replace(/ \d{4}$/, "") : "Date not recorded";

/** I01–I03, backed by an invoice-only, scope-checked read projection. */
export function SalesInvoiceIndex({ tab = false }: { tab?: boolean } = {}) {
  const fromRecords = useSearchParams().get("from") === "more";
  const [scanning,setScanning] = useState(false);
  const auth = useAuth(),
    workspace = useWorkspaceBootstrap(),
    actor = auth.user?.id || "",
    entity = workspace.data?.activeEntityId || "",
    scope = `${auth.user?.businessId}:${auth.user?.id}:${entity}`;
  const [filter, setFilter] = useState<Filter>(tab ? "Outstanding" : "All"),
    [query, setQuery] = useState(""),
    [page, setPage] = useState(1),
    [attempt, setAttempt] = useState(0),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [data, setData] = useState<{ key: string; value: InvoiceIndex } | null>(
      null,
    ),
    [localDrafts, setLocalDrafts] = useState<{
      scope: string;
      rows: SalesVisit[];
    }>({ scope: "", rows: [] });
  const typedQuery = useRef(""),
    cacheKey = `sales-invoice-index:v1:${scope}:${filter}:${query}:${page}`,
    current = data?.key === cacheKey ? data.value : null;
  useStoreRecordRefresh(Boolean(entity && auth.user && page === 1), () => {
    if (!loading) setAttempt((value) => value + 1);
  });
  useEffect(() => {
    setData(null);
    setPage(1);
    setQuery("");
    setFilter(tab ? "Outstanding" : "All");
    const rows: SalesVisit[] = [];
    try {
      const prefix = `threadflo:sales:v3:${auth.user?.businessId}:${auth.user?.id}:`;
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i)!;
        if (!key.startsWith(prefix) || key.endsWith(":operation")) continue;
        try {
          const visit = JSON.parse(
            localStorage.getItem(key) || "null",
          ) as SalesVisit;
          if (
            visit?.status === "active" &&
            visit.document?.h.company_entity_id === entity &&
            meaningfulVisit(visit)
          )
            rows.push(visit);
        } catch {
          /* A damaged local entry cannot hide other recoverable originals. */
        }
      }
    } catch {
      /* Server history remains available if local storage is denied. */
    }
    setLocalDrafts({ scope, rows });
  }, [scope, entity, auth.user?.businessId, auth.user?.id, tab]);
  useEffect(() => {
    if (!entity || !actor) return;
    const controller = new AbortController(),
      rawCache = readCache<unknown>(cacheKey);
    let cached: InvoiceIndex | undefined;
    try {
      if (rawCache) cached = parseInvoiceIndex(rawCache, filter);
    } catch {
      /* A malformed cache never becomes a rendered financial source. */
    }
    if (cached) setData({ key: cacheKey, value: cached });
    setLoading(!cached);
    setError("");
    const typing = typedQuery.current !== query;
    typedQuery.current = query;
    const timer = setTimeout(
      () => {
        const params = new URLSearchParams({
          entity,
          records: "invoices",
          filter,
          q: query,
          cursor: String((page - 1) * 20),
        });
        void fetch(`/api/sales/home?${params}`, {
          cache: "no-store",
          signal: controller.signal,
        })
          .then(async (response) => {
            const body = await response.json();
            if (!response.ok) {
              if ([401, 403].includes(response.status)) setData(null);
              throw Error(body.error || "Invoice history unavailable");
            }
            if (controller.signal.aborted) return;
            const source = parseInvoiceIndex(body, filter);
            writeCache(cacheKey, source);
            setData({ key: cacheKey, value: source });
          })
          .catch((reason) => {
            if (!controller.signal.aborted) setError(reason.message);
          })
          .finally(() => {
            if (!controller.signal.aborted) setLoading(false);
          });
      },
      typing ? 200 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [actor, entity, cacheKey, filter, query, page, attempt]);
  const count = current?.total ?? 0,
    searching = Boolean(query.trim()),
    heading = searching
      ? count === 0
        ? "No matching invoices"
        : `${count} matching ${count === 1 ? "invoice" : "invoices"}`
      : filter === "Outstanding"
        ? "To collect"
        : filter === "Paid"
          ? "Paid invoices"
          : "Recent invoices";
  function choose(next: Filter) {
    setFilter(next);
    setPage(1);
  }
  if (tab) {
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }),
      rows = current?.invoices || [],
      groups = [
        { title: "To collect", rows: rows.filter((row) => row.balance_due > 0) },
        { title: "Paid", rows: rows.filter((row) => !(row.balance_due > 0)) },
      ].filter((group) => group.rows.length);
    return (
      <section
        className="so-screen final-sales-orders sales-v2 sales-v2-invoices-tab"
        data-figma-node="2959:31143"
      >
        <HomeHeader title="Sales" />
        <div className="so-body so-worklist">
          <SalesNavigator active="invoices" />
          <SearchInput
            density="item"
            iconSrc="/approved/icons/invoice-search.svg"
            value={query}
            onChange={(value) => {
              setQuery(value);
              setPage(1);
            }}
            placeholder="Search invoice or customer"
          />
          <div className="sales-v2-index-filters tf-register-filters" aria-label="Invoice status">
            {(
              [
                ["Outstanding", "To collect"],
                ["All", "All"],
                ["Paid", "Paid"],
              ] as const
            ).map(([value, label]) => (
              <button
                type="button"
                key={value}
                aria-pressed={filter === value}
                onClick={() => choose(value)}
              >
                {label}
              </button>
            ))}
          </div>
          {error ? (
            <div role="alert">
              {error}
              <Button onClick={() => setAttempt((value) => value + 1)}>Retry</Button>
            </div>
          ) : null}
          {loading ? <p role="status">Loading invoices…</p> : null}
          {!error && current
            ? groups.map((group) => (
                <div className="so-order-group" key={group.title}>
                  <h3 className="tf-list-group-heading">{group.title}</h3>
                  {group.rows.map((row) => {
                    const due = row.balance_due > 0,
                      late =
                        due && row.due_date && row.due_date < today
                          ? Math.round((Date.parse(today) - Date.parse(row.due_date)) / 86400000)
                          : 0;
                    return (
                      <DirectoryRecord
                        key={row.id}
                        className={"so-order-row" + (late > 0 ? " tf-attention" : "")}
                        name={row.customer_name || "Walk-in"}
                        detail={
                          due
                            ? [
                                row.invoice_number || "Invoice",
                                `${money(row.balance_due)} of ${money(row.total)}`,
                                late > 0
                                  ? `${late} ${late === 1 ? "day" : "days"} overdue`
                                  : row.due_date
                                    ? `due ${shortDate(row.due_date)}`
                                    : "",
                              ]
                                .filter(Boolean)
                                .join(" · ")
                            : `${row.invoice_number || "Invoice"} · ${row.quantity} pcs · ${shortDate(row.date)}`
                        }
                        value={money(due ? row.balance_due : row.total)}
                        href={`/sales/record-sale?visit=${encodeURIComponent(row.id)}`}
                      />
                    );
                  })}
                </div>
              ))
            : null}
          {!loading && !error && current && count === 0 ? (
            <p className="sales-v2-orders-empty">
              {searching
                ? "No matching invoices."
                : filter === "Outstanding"
                  ? "Nothing to collect."
                  : "No invoices here yet."}
            </p>
          ) : null}
          {current && current.total > page * 20 ? (
            <Button disabled={loading} onClick={() => setPage((value) => value + 1)}>
              Next page
            </Button>
          ) : null}
          {page > 1 ? (
            <Button disabled={loading} onClick={() => setPage((value) => value - 1)}>
              Previous page
            </Button>
          ) : null}
        </div>
      </section>
    );
  }
  return (
    <section
      className={`sales-v2-invoice-index sales-v2-index-${filter.toLowerCase()}`}
      data-figma-node={
        searching ? (count === 0 ? "2965:33887" : "2965:33846") : fromRecords && filter==="All" ? "2959:31143" : nodes[filter]
      }
    >
      <TaskHeader
        title="Sales invoices"
        context={fromRecords ? "More · Records" : undefined}
        back="/more"
        backIcon="invoice-wholesale"
      />
      <div className="sales-v2-index-scroll">
        <div className="sales-v2-index-search">
          <SearchInput
            density="item"
            iconSrc="/approved/icons/invoice-search.svg"
            value={query}
            onChange={(value) => {
              setQuery(value);
              setPage(1);
            }}
            placeholder="Search invoice, customer or reference"
          />
          {fromRecords && !searching && <button type="button" className="invoice-index-scan" aria-label="Scan invoice reference" onClick={()=>setScanning(true)}><ApprovedIcon name="scan"/></button>}
          {/* The register's only "clear search" now lives in the field (2967:40735). */}
          {searching ? (
            <IconButton
              label="Clear search"
              icon="return-close"
              surface="inset"
              onClick={() => {
                setQuery("");
                setPage(1);
              }}
            />
          ) : null}
        </div>
        <div className="sales-v2-index-filters tf-register-filters" aria-label="Invoice status">
          {(
            [
              ["Outstanding", "To collect"],
              ["All", "All"],
              ["Paid", "Paid"],
            ] as const
          ).map(([value, label]) => (
            <button
              type="button"
              key={value}
              aria-pressed={filter === value}
              onClick={() => choose(value)}
            >
              {label}
            </button>
          ))}
        </div>
        {error ? (
          <div className="sales-v2-index-feedback" role="alert">
            <p>{error}</p>
            <Button onClick={() => setAttempt((value) => value + 1)}>
              Retry
            </Button>
          </div>
        ) : null}
        {loading ? (
          <p className="sales-v2-index-count" role="status">
            Loading invoices…
          </p>
        ) : current && !error ? (
          <h2 className="sales-v2-index-count" aria-live="polite">
            {heading}
          </h2>
        ) : null}
        {!error && current ? (
          <div className="sales-v2-index-rows">
            {current.invoices.map((row) => (
              <Link
                key={row.id}
                className="sales-v2-index-row"
                href={`/sales/record-sale?visit=${encodeURIComponent(row.id)}${fromRecords ? "&view=record" : ""}`}
              >
                <span>
                  <strong>
                    {row.invoice_number || "Invoice"} · {row.customer_name}
                  </strong>
                  <small>
                    {row.quantity} pcs · {shortDate(row.date)} ·{" "}
                    {row.returned > 0 ? `Returned ${money(row.returned)} · ` : ""}
                    {row.balance_due > 0
                      ? `${money(row.balance_due)} ${row.adjustment_reference ? `outstanding · ${row.adjustment_reference} applied` : row.due_date ? `due ${shortDate(row.due_date)}` : "outstanding"}`
                      : `${row.returned || row.adjusted ? "Settled" : "Paid"}${row.payment_modes ? ` · ${row.payment_modes}` : ""}`}
                  </small>
                </span>
                <b>{money(row.total)}</b>
                <img
                  src="/approved/icons/people-chevron.svg"
                  width="16"
                  height="16"
                  alt=""
                />
              </Link>
            ))}
            {!loading && count === 0 ? (
              <p className="sales-v2-index-empty">
                {searching
                  ? "Try another invoice number, customer name or filter."
                  : `No ${filter === "All" ? "issued" : filter.toLowerCase()} invoices here yet.`}
              </p>
            ) : null}
          </div>
        ) : null}
        {current && Math.max(current.total, current.legacyTotal) > 20 ? (
          <nav className="sales-v2-index-pages" aria-label="Invoice pages">
            <Button
              disabled={page === 1 || loading}
              onClick={() => setPage((value) => value - 1)}
            >
              Previous
            </Button>
            <span>
              Page {page} of{" "}
              {Math.ceil(Math.max(current.total, current.legacyTotal) / 20)}
            </span>
            <Button
              disabled={
                page * 20 >= Math.max(current.total, current.legacyTotal) ||
                loading
              }
              onClick={() => setPage((value) => value + 1)}
            >
              Next
            </Button>
          </nav>
        ) : null}
        {current?.legacy.length ? (
          <details className="sales-v2-index-recovery">
            <summary>Earlier source records ({current.legacyTotal})</summary>
            {current.legacy.map((row) => (
              <Link key={row.id} href={`/r/${row.id}`}>
                {row.invoice_number || "Source record"} ·{" "}
                {row.customer_name || "Customer not recorded"} ·{" "}
                {money(row.total)}
              </Link>
            ))}
          </details>
        ) : null}
        {localDrafts.scope === scope && localDrafts.rows.length ? (
          <details className="sales-v2-index-recovery">
            <summary>Recover a draft saved on this device</summary>
            {localDrafts.rows.map((visit) => (
              <Link
                key={visit.id}
                href={`/sales/record-sale?visit=${visit.id}`}
              >
                {visitLabel(visit)} · Resume / check saved status
              </Link>
            ))}
          </details>
        ) : null}
      </div>
      {fromRecords && <footer className="invoice-index-done"><ActionLink href="/more" variant="primary">Done</ActionLink></footer>}
      {scanning && <Scanner open title="Scan invoice reference" manualPlaceholder="Enter invoice reference" onClose={()=>setScanning(false)} onScanValue={async value=>{setQuery(value.trim());setPage(1);setScanning(false);return true;}}/>}
    </section>
  );
}
