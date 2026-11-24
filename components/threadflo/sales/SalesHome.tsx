"use client";
import {invoiceBalance} from '@/lib/threadflo/sales-finance';
import { useStoreRecordRefresh } from "@/lib/use-store-record-refresh";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Plus, ScanLine } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { readCache, writeCache } from "@/lib/client-cache";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import {
  visitLabel,
  visitTotals,
  meaningfulVisit,
  type SalesVisit,
  type VisitRecord,
} from "@/lib/threadflo/sales-visit";
import { Screen, SearchInput, Button, Empty, Photo, money } from "../ui";
import { WorkflowBrand } from "../WorkflowBrand";
import "./sales.css";
import "../workflows.css";
import dynamic from "next/dynamic";
// Loaded when scanning starts; the dialog depends on the operational store.
const ProductCodeScannerDialog = dynamic(() =>
  import("@/components/os/ProductCodeScannerDialog").then((m) => m.ProductCodeScannerDialog),
);

type Home = {
  scope: string;
  visits: VisitRecord[];
  legacy: {
    id: string;
    invoice_number?: string;
    customer_name?: string;
    total: number;
  }[];
  counts: Record<string, number>;
  total: number;
  photos: Record<string, string | null>;
};
export function SalesHome() {
  const auth = useAuth(),
    workspace = useWorkspaceBootstrap();
  const entity = workspace.data?.activeEntityId || "";
  const scope = [auth.user?.businessId, auth.user?.id, entity].join(":");
  const [query, setQuery] = useState(""),
    [filter, setFilter] = useState("In progress"),
    [page, setPage] = useState(1);
  const [data, setData] = useState<Home | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  const typedQuery = useRef(""),
    [attempt, setAttempt] = useState(0),
    [scan, setScan] = useState(false);
  useStoreRecordRefresh(Boolean(entity && auth.user && page === 1), () => {
    if (!loading) setAttempt((n) => n + 1);
  });
  const current = data?.scope === scope ? data : null;
  const [localDrafts, setLocalDrafts] = useState<{
    scope: string;
    rows: SalesVisit[];
  }>({ scope: "", rows: [] });
  useEffect(() => {
    const rows: SalesVisit[] = [];
    if (auth.user) {
      const prefix = `threadflo:sales:v3:${auth.user.businessId}:${auth.user.id}:`;
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i)!;
          if (!key.startsWith(prefix) || key.endsWith(":operation")) continue;
          try {
            const v = JSON.parse(
              localStorage.getItem(key) || "null",
            ) as SalesVisit;
            if (
              v?.status === "active" &&
              v.document?.h.company_entity_id === entity &&
              meaningfulVisit(v)
            )
              rows.push(v);
          } catch {
            /* One damaged cache entry must not hide other recoverable drafts. */
          }
        }
      } catch {
        /* Server records remain available when browser storage is unavailable. */
      }
    }
    setLocalDrafts({ scope, rows });
  }, [auth.user, entity, scope]);
  useEffect(() => {
    setData(null);
    setPage(1);
    setQuery("");
  }, [scope]);
  useEffect(() => {
    if (!entity || !auth.user) return;
    const controller = new AbortController();
    const cacheKey = `sales-home:v2:${scope}:${filter}:${query}:${page}`;
    const cached = readCache<Omit<Home, "scope">>(cacheKey);
    // Show the last result for this exact view immediately, then refresh it.
    if (cached) setData({ ...cached, scope });
    setLoading(!cached);
    setError("");
    // Debounce typing only; opening the screen, filters and paging load at once.
    const typing = typedQuery.current !== query;
    typedQuery.current = query;
    const timer = setTimeout(() => {
      const params = new URLSearchParams({
        entity,
        q: query,
        filter,
        cursor: String((page - 1) * 20),
      });
      void fetch("/api/sales/home?" + params, {
        signal: controller.signal,
        cache: "no-store",
      })
        .then(async (r) => {
          const body = await r.json();
          if (!r.ok) {
            if (r.status === 401 || r.status === 403) setData(null);
            throw Error(body.error || "Sales unavailable");
          }
          if (controller.signal.aborted) return;
          writeCache(cacheKey, body);
          setData({ ...body, scope });
        })
        .catch((e) => {
          if (!controller.signal.aborted) setError(e.message);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, typing ? 200 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [entity, auth.user, scope, query, filter, page, attempt]);

  return (
    <div className="sv-home sv-reference">
      <WorkflowBrand />
      <Screen
        title="Sales history"
        action={
          <Link className="tf-button tf-primary" href="/sales">
            <Plus size={16} />
            Inventory
          </Link>
        }
      >
        <div className="wf-search">
          <SearchInput
            value={query}
            onChange={(v) => {
              setQuery(v);
              setPage(1);
            }}
            placeholder="Customer, mobile or bill number"
          />
          <Button
            aria-label="Scan invoice reference"
            onClick={() => setScan(true)}
          >
            <ScanLine />
          </Button>
        </div>
        <div className="sv-filters" aria-label="Sale status">
          {["In progress", "Completed"].map((f) => (
            <button
              key={f}
              aria-pressed={filter === f}
              onClick={() => {
                setFilter(f);
                setPage(1);
              }}
            >
              {f}
              {current ? " " + (current.counts[f] || 0) : ""}
            </button>
          ))}
        </div>
        {error ? (
          <div role="alert" className="sv-notice">
            {error}
            <Button onClick={() => setAttempt((n) => n + 1)}>Retry</Button>
          </div>
        ) : null}
        {loading ? <p role="status">Loading sales…</p> : null}
        {filter !== "Completed" &&
        localDrafts.scope === scope &&
        localDrafts.rows.length ? (
          <details>
            <summary>Recover a draft saved on this device</summary>
            {localDrafts.rows.map((v) => (
              <Link
                className="sv-sale-row"
                href={"/sales/record-sale?visit=" + encodeURIComponent(v.id)}
                key={v.id}
              >
                {visitLabel(v)} · Resume / check saved status
              </Link>
            ))}
          </details>
        ) : null}
        {filter === "All" ? (
          <p role="status">Searching both In progress and Completed sales.</p>
        ) : null}
        {!loading &&
          !error &&
          current?.visits.map((r) => {
            const visit = r.document,
              lines = visit.document.lines,
              total = r.status === "active" ? visitTotals(visit).net : r.total;
            const due = invoiceBalance(r),
              href = "/sales/record-sale?visit=" + encodeURIComponent(r.id);
            const completed = r.lifecycle === "Completed",
              draft = r.status === "active";
            const action = draft
              ? "Continue"
              : completed
                ? "View sale"
                : !r.fulfilled
                  ? "Record collection"
                  : due > 0
                    ? "Record payment"
                    : "View sale";
            const actionHref =
              href +
              (action === "Record collection"
                ? "&action=collection"
                : action === "Record payment"
                  ? "&action=payment"
                  : "");
            return (
              <article className="wf-sale-card" key={r.id}>
                <Link href={href}>
                  <strong>{visitLabel(visit)}</strong>
                  <small>
                    {r.invoice_number ||
                      "SAL-" + r.id.slice(0, 8).toUpperCase()}{" "}
                    ·{" "}
                    <span className="wf-status">
                      {draft ? "My draft" : r.lifecycle}
                    </span>
                  </small>
                  <div className="wf-cart">
                    {lines.slice(0, 3).map((l) => (
                      <Photo
                        key={l.id}
                        src={current.photos?.[l.pid || ""] || l.photo || null}
                      />
                    ))}
                    {lines.length > 3 ? <span>+{lines.length - 3}</span> : null}
                    <div className="wf-cart-summary">
                      {lines
                        .slice(0, 2)
                        .map((l) => l.qty + " " + l.name)
                        .join(" · ")}
                      {!lines.length ? "Items not selected yet" : null}
                    </div>
                    <b>{money(total)}</b>
                  </div>
                </Link>
                <div className="wf-card-footer">
                  <span>
                    {draft
                      ? "Unconfirmed bill"
                      : !r.fulfilled
                        ? "Collection / work pending"
                        : due > 0
                          ? money(due) + " on account"
                          : "All items collected · Paid"}
                  </span>
                  <Link className="tf-button tf-primary" href={actionHref}>
                    {action}
                  </Link>
                </div>
              </article>
            );
          })}
        {!loading && !error && !current?.visits.length ? (
          <Empty
            title={
              query
                ? "No matching sales"
                : filter === "Completed"
                  ? "No completed sales yet"
                  : "No sales recorded here yet."
            }
          >
            <p>
              {query
                ? "Try another customer, mobile or bill number."
                : "Start a new sale to show items or scan them into a bill."}
            </p>
          </Empty>
        ) : null}
        {current && current.total > 20 ? (
          <div className="sv-actions">
            <Button
              disabled={page === 1 || loading}
              onClick={() => setPage((p) => p - 1)}
            >
              Previous
            </Button>
            <span>
              Page {page} of {Math.ceil(current.total / 20)}
            </span>
            <Button
              disabled={page * 20 >= current.total || loading}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </Button>
          </div>
        ) : null}
        {current?.legacy.length ? (
          <details>
            <summary>Earlier sale records</summary>
            {current.legacy.map((s) => (
              <Link className="sv-sale-row" key={s.id} href={"/r/" + s.id}>
                {s.customer_name || "Walk-in"} · {s.invoice_number || s.id} ·{" "}
                {money(s.total)}
              </Link>
            ))}
          </details>
        ) : null}
        {scan ? (
          <ProductCodeScannerDialog
            open
            title="Scan invoice reference"
            manualPlaceholder="Enter invoice reference or sale link"
            onClose={() => setScan(false)}
            onScanValue={async (value) => {
              // Home scans invoices, never adds a product to an unrelated bill.
              let term = value.trim();
              try {
                const url = new URL(term);
                if (
                  url.pathname === "/sales/record-sale" &&
                  url.searchParams.get("visit")
                )
                  term = url.searchParams.get("visit")!;
              } catch {}
              setQuery(term.replace(/^THREADFLO (?:SALE|INVOICE) /i, ""));
              setFilter("All");
              setPage(1);
              setScan(false);
              return true;
            }}
            onResolved={() => setScan(false)}
          />
        ) : null}
      </Screen>
    </div>
  );
}
