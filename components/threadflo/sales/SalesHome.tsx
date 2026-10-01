"use client";
import { useEffect, useState, useRef } from "react";
import Link from "next/link";
import { Plus } from "lucide-react";
import { useOSStore } from "@/lib/os-store";
import { useAuth } from "@/lib/auth";
import {
  visitLabel,
  visitTotals,
  meaningfulVisit,
  type SalesVisit,
  type VisitRecord,
} from "@/lib/threadflo/sales-visit";
import { Screen, SearchInput, Button, Empty, Sheet, money } from "../ui";
import "./sales.css";
export function SalesHome() {
  const s = useOSStore(),
    auth = useAuth(),
    [query, setQuery] = useState(""),
    [filter, setFilter] = useState("All"),
    [page, setPage] = useState(1),
    [draftsOpen, setDraftsOpen] = useState(false),
    [data, setData] = useState<{
      scope: string;
      visits: VisitRecord[];
      drafts: VisitRecord[];
      counts: Record<string, number>;
      total: number;
    } | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0);
  const scope =
      auth.user?.businessId + ":" + auth.user?.id + ":" + s.activeEntityId,
    current = data?.scope === scope ? data : null;
  const restoredScope = useRef("");
  useEffect(() => {
    if (!auth.user) return;
    try {
      const previous = JSON.parse(
        sessionStorage.getItem(`threadflo:sales:home:${scope}`) || "null",
      );
      setQuery(previous?.query || "");
      setFilter(previous?.filter || "All");
      setPage(previous?.page || 1);
    } catch {
      /* Browsing remains available without session storage. */
    }
    restoredScope.current = scope;
  }, [scope, auth.user]);
  useEffect(() => {
    if (restoredScope.current !== scope) return;
    try {
      sessionStorage.setItem(
        `threadflo:sales:home:${scope}`,
        JSON.stringify({ query, filter, page }),
      );
    } catch {}
  }, [scope, query, filter, page]);
  const [cachedDrafts, setCachedDrafts] = useState<{
    scope: string;
    rows: VisitRecord[];
  }>({ scope: "", rows: [] });
  useEffect(() => {
    if (!auth.user || !s.operationalHydrated) return;
    const prefix = `threadflo:sales:v3:${auth.user.businessId}:${auth.user.id}:`,
      rows: VisitRecord[] = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i)!;
        if (!key.startsWith(prefix) || key.endsWith(":operation")) continue;
        const v: SalesVisit = JSON.parse(localStorage.getItem(key) || "null");
        if (
          v?.status === "active" &&
          v.document.h.company_entity_id === s.activeEntityId &&
          meaningfulVisit(v)
        )
          rows.push({
            id: v.id,
            document: v,
            updated_at: v.updatedAt,
            status: v.status,
          } as VisitRecord);
      }
    } catch {
      /* Keep server records available when local cache is inaccessible. */
    }
    setCachedDrafts({ scope, rows });
  }, [scope, auth.user, s.operationalHydrated, s.activeEntityId]);
  useEffect(() => {
    if (!s.operationalHydrated || !auth.user) return;
    let live = true;
    setLoading(true);
    setError("");
    const timer = setTimeout(() => {
      void fetch(
        "/api/sales/visits?home=1&entity=" +
          encodeURIComponent(s.activeEntityId) +
          "&q=" +
          encodeURIComponent(query) +
          "&filter=" +
          encodeURIComponent(filter) +
          "&page=" +
          page,
      )
        .then(async (r) => {
          const b = await r.json();
          if (!r.ok) throw Error(b.error);
          if (live) setData({ ...b, scope });
        })
        .catch((e) => {
          if (live) setError(e.message);
        })
        .finally(() => {
          if (live) setLoading(false);
        });
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [
    s.operationalHydrated,
    s.activeEntityId,
    auth.user,
    scope,
    query,
    filter,
    page,
    attempt,
  ]);
  const drafts = [
      ...(current?.drafts || []),
      ...(cachedDrafts.scope === scope ? cachedDrafts.rows : []).filter(
        (r) =>
          !current?.drafts.some((v) => v.id === r.id) &&
          !current?.visits.some((v) => v.id === r.id),
      ),
    ],
    first = drafts[0];
  const draftRow = (r: VisitRecord) => (
    <div className="sv-draft-row" key={r.id}>
      <div>
        <strong>{visitLabel(r.document)}</strong>
        <p>
          {r.document.document.lines.length
            ? r.document.document.lines.length +
              " lines · " +
              money(visitTotals(r.document).net) +
              " in bill"
            : "No items yet · " +
              Object.values(r.document.reactions).filter((v) => v === "like")
                .length +
              " liked"}
        </p>
        <small>
          {new Date(r.updated_at).toLocaleString()} · {r.document.operator}
        </small>
      </div>
      <Link className="tf-button" href={"/sales/record-sale?visit=" + r.id}>
        Resume
      </Link>
    </div>
  );
  return (
    <div className="sv-home sv-reference">
      <Screen title="Sales">
        <SearchInput
          value={query}
          onChange={(v) => {
            setQuery(v);
            setPage(1);
          }}
          placeholder="Customer, mobile or bill number"
        />
        <div className="sv-home-actions">
          <Link className="sv-home-new" href="/sales/record-sale">
            <Plus />
            New sale
          </Link>
          <Link className="sv-home-return" href="/sales/sales-returns">
            Return
          </Link>
        </div>
        {error ? (
          <div className="sv-notice" role="alert">
            {error}
            <Button onClick={() => setAttempt((a) => a + 1)}>Retry</Button>
          </div>
        ) : null}
        {first ? (
          <>
            <div className="sv-draft-strip">{draftRow(first)}</div>
            {drafts.length > 1 ? (
              <button
                className="sv-text-link"
                onClick={() => setDraftsOpen(true)}
              >
                +{drafts.length - 1} more unfinished visits
              </button>
            ) : null}
          </>
        ) : null}
        {current && Object.values(current.counts).some(Boolean) ? (
          <div className="sv-filters">
            {["All", "To fulfil", "Payment due"].map((f) => (
              <button
                key={f}
                aria-pressed={filter === f}
                onClick={() => {
                  setFilter(f);
                  setPage(1);
                }}
              >
                {f}
                {f !== "All" ? " · " + (current.counts[f] || 0) : ""}
              </button>
            ))}
          </div>
        ) : null}
        {loading ? <p role="status">Loading sales…</p> : null}
        {!loading &&
          !error &&
          filter === "All" &&
          s.saleEntries
            .filter(
              (sale) =>
                sale.company_entity_id === s.activeEntityId &&
                !sale.sales_visit_id &&
                [sale.invoice_number, sale.customer_name]
                  .join(" ")
                  .toLowerCase()
                  .includes(query.toLowerCase()),
            )
            .map((sale) => (
              <article key={sale.id} className="sv-sale-row">
                <Link href={`/r/${sale.id}`}>
                  <strong>{sale.customer_name || "Earlier sale"}</strong>
                  <p>
                    {sale.invoice_number || sale.id} · {money(sale.total)}
                  </p>
                  <small>Earlier record · open original</small>
                </Link>
              </article>
            ))}
        {!loading &&
          !error &&
          current?.visits.map((r) => {
            const due = Math.max(0, r.total - r.returned - r.paid);
            return (
              <article className="sv-sale-row" key={r.id}>
                <Link href={"/sales/record-sale?visit=" + r.id}>
                  <div className="sv-line-heading">
                    <strong>{visitLabel(r.document)}</strong>
                    <b>{money(r.total)}</b>
                  </div>
                  <small>
                    {(r as VisitRecord & { invoice_number?: string })
                      .invoice_number ||
                      "SAL-" + r.id.slice(0, 8).toUpperCase()}
                  </small>
                  <p>
                    {r.document.document.lines.map((l) => l.name).join(" · ")}
                  </p>
                  <div className="sv-filters">
                    {!r.fulfilled ? (
                      <span className="sv-commitment">Items to fulfil</span>
                    ) : (
                      <span>All items collected</span>
                    )}
                    {due > 0 ? (
                      <span className="sv-commitment">
                        {money(due)} remaining
                      </span>
                    ) : (
                      <span>Paid</span>
                    )}
                  </div>
                </Link>
                <div className="sv-actions">
                  {!r.fulfilled ? (
                    <Link
                      className="tf-button"
                      href={
                        "/sales/record-sale?visit=" +
                        r.id +
                        "&action=collection"
                      }
                    >
                      Record collection
                    </Link>
                  ) : null}
                  {due > 0 ? (
                    <Link
                      className="tf-button"
                      href={
                        "/sales/record-sale?visit=" + r.id + "&action=payment"
                      }
                    >
                      Record payment
                    </Link>
                  ) : null}
                </div>
              </article>
            );
          })}
        {!loading && !error && !current?.visits.length ? (
          <Empty
            title={
              query || filter !== "All"
                ? "No matching sales"
                : drafts.length
                  ? "No confirmed sales yet"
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
            <Button disabled={page === 1} onClick={() => setPage((p) => p - 1)}>
              Previous
            </Button>
            <span>
              Page {page} of {Math.ceil(current.total / 20)}
            </span>
            <Button
              disabled={page * 20 >= current.total}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </Button>
          </div>
        ) : null}
        {draftsOpen ? (
          <Sheet title="Unfinished visits" onClose={() => setDraftsOpen(false)}>
            <p>Drafts and visits not yet closed</p>
            {drafts.map(draftRow)}
          </Sheet>
        ) : null}
      </Screen>
    </div>
  );
}
