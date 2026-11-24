"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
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
import { Button, IconButton, SearchInput, TaskHeader, money } from "../ui";
import "./sales-v2.css";
import "./invoice-index.css";

const nodes = { All: "2475:9096", Outstanding: "2475:9134", Paid: "2475:9172" };
const shortDate = (value: string | null) =>
  value ? invoiceDate(value).replace(/ \d{4}$/, "") : "Date not recorded";

/** I01–I03, backed by an invoice-only, scope-checked read projection. */
export function SalesInvoiceIndex() {
  const auth = useAuth(),
    router = useRouter(),
    workspace = useWorkspaceBootstrap(),
    actor = auth.user?.id || "",
    entity = workspace.data?.activeEntityId || "",
    scope = `${auth.user?.businessId}:${auth.user?.id}:${entity}`;
  const [filter, setFilter] = useState<Filter>("All"),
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
    setFilter("All");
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
  }, [scope, entity, auth.user?.businessId, auth.user?.id]);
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
    countLabel =
      query.trim() && count === 0
        ? "No matching invoices"
        : filter === "Outstanding"
          ? `${count} ${count === 1 ? "invoice needs" : "invoices need"} collection`
          : filter === "Paid"
            ? `${count} paid ${count === 1 ? "invoice" : "invoices"}`
            : `${count} ${query.trim() ? "matching" : "recent"} ${count === 1 ? "invoice" : "invoices"}`,
    footerLabel = !current
      ? "Invoice records"
      : filter === "Outstanding"
        ? `${money(current.outstandingTotal)} awaiting collection`
        : filter === "Paid"
          ? countLabel
          : count === 0
            ? "0 invoices"
            : `${count} ${count === 1 ? "invoice" : "invoices"} · ${money(current.outstandingTotal)} outstanding`;
  function choose(next: Filter) {
    setFilter(next);
    setPage(1);
  }
  const search = filter === "All" && Boolean(query.trim()),
    oneSearchResult =
      search && count === 1 && current?.invoices.length === 1
        ? current.invoices[0]
        : null;
  return (
    <section
      className={`sales-v2-invoice-index sales-v2-index-${filter.toLowerCase()}`}
      data-figma-node={
        filter === "All"
          ? query.trim()
            ? count === 0
              ? "2548:13456"
              : "2548:13248"
            : "2548:13218"
          : nodes[filter]
      }
    >
      <TaskHeader title="Invoices" back="/more" backIcon="invoice-wholesale" />
      <div className="sales-v2-index-scroll">
        <header>
          <p>RECORDS · SALES</p>
          <h2>Sales invoices</h2>
        </header>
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
          {query.trim() && current && count > 0 ? (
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
        <div className="sales-v2-index-filters" aria-label="Invoice status">
          {(["All", "Outstanding", "Paid"] as const).map((value) => (
            <button
              type="button"
              key={value}
              aria-pressed={filter === value}
              onClick={() => choose(value)}
            >
              {value}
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
          <p className="sales-v2-index-count" role="status">
            {countLabel}
          </p>
        ) : null}
        {!error && current ? (
          <div className="sales-v2-index-rows">
            {current.invoices.map((row) => (
              <Link
                key={row.id}
                className="sales-v2-index-row"
                href={`/sales/record-sale?visit=${encodeURIComponent(row.id)}`}
              >
                <strong>
                  {row.invoice_number || "Invoice"} · {row.customer_name}
                </strong>
                <b>{money(row.total)}</b>
                <small>
                  {row.sale_type} · {row.quantity} pcs · {shortDate(row.date)}
                </small>
                <small>
                  {row.balance_due > 0
                    ? `${money(row.balance_due)} outstanding${row.adjustment_reference ? ` · ${row.adjustment_reference} applied` : row.due_date ? ` · Due ${shortDate(row.due_date)}` : ""}`
                    : `${row.returned || row.adjusted ? "Settled" : "Paid"}${row.payment_modes ? ` · ${row.payment_modes}` : ""}`}
                </small>
              </Link>
            ))}
            {!loading && count === 0 && !query.trim() ? (
              <p className="sales-v2-index-empty">
                {query
                  ? "No matching invoices. Try another invoice, customer or reference."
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
        <p className="sales-v2-index-note">
          Issued invoices cannot be edited here. Payments and adjustments remain
          linked records.
        </p>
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
      <footer className="sales-v2-service-record-footer sales-v2-record-task-footer">
        <strong>{footerLabel}</strong>
        <Button
          variant="primary"
          disabled={loading || Boolean(error) || !current}
          onClick={() => {
            if (search && count === 0) {
              setQuery("");
              setPage(1);
            } else if (oneSearchResult)
              router.push(
                `/sales/record-sale?visit=${encodeURIComponent(oneSearchResult.id)}`,
              );
            else choose(filter === "All" ? "Outstanding" : "All");
          }}
        >
          {search && count === 0
            ? "Clear search"
            : oneSearchResult
              ? "Open invoice"
              : filter === "All"
                ? "Show outstanding"
                : "View all invoices"}
        </Button>
        <small>Records are immutable · linked financial events only</small>
      </footer>
    </section>
  );
}
