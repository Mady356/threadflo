"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { MoreSurface } from "./MoreSurface";
import { Button, SearchInput, money } from "./ui";
type Invoice = {
  id: string;
  reference: string | null;
  customer: string;
  date: string;
  status: string;
  total: number;
  href: string;
};
export function SalesInvoices() {
  const auth = useAuth(),
    boot = useWorkspaceBootstrap(),
    entity = boot.data?.activeEntityId || "";
  return (
    <ScopedInvoices
      key={`${auth.user?.businessId}:${auth.user?.id}:${entity}`}
      entity={entity}
    />
  );
}
function ScopedInvoices({ entity }: { entity: string }) {
  const params = useSearchParams(),
    [query, setQuery] = useState(params.get("q") || ""),
    [rows, setRows] = useState<Invoice[]>([]),
    [offset, setOffset] = useState(0),
    [next, setNext] = useState<number | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!entity) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const timer = setTimeout(() => {
      void fetch(
        `/api/sales/invoices?${new URLSearchParams({ entity, q: query, offset: String(offset) })}`,
        { cache: "no-store", signal: controller.signal },
      )
        .then(async (response) => {
          const body = await response.json();
          if (!response.ok)
            throw Error(body.error || "Invoice history unavailable.");
          if (!controller.signal.aborted) {
            setRows((old) =>
              offset
                ? [
                    ...old,
                    ...body.rows.filter(
                      (row: Invoice) =>
                        !old.some((prior) => prior.id === row.id),
                    ),
                  ]
                : body.rows,
            );
            setNext(body.next ?? null);
          }
        })
        .catch((reason) => {
          if (!controller.signal.aborted) setError(reason.message);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [entity, query, offset, attempt]);
  const context = `/sales/history?${new URLSearchParams({ issued: "1", ...(query ? { q: query } : {}) })}`;
  return (
    <MoreSurface title="Sales invoices">
      <SearchInput
        value={query}
        onChange={(value) => {
          setQuery(value);
          setOffset(0);
          setRows([]);
          setNext(null);
          const url = new URL(window.location.href);
          if (value) url.searchParams.set("q", value);
          else url.searchParams.delete("q");
          window.history.replaceState(
            window.history.state,
            "",
            url.pathname + url.search,
          );
        }}
        placeholder="Search customer or invoice"
      />
      {loading ? <p role="status">Loading issued invoices…</p> : null}
      {error ? (
        <p role="alert">
          {error}
          <Button onClick={() => setAttempt((n) => n + 1)}>
            Retry invoices
          </Button>
        </p>
      ) : null}
      <div>
        {!error
          ? rows.map((row) => (
              <Link
                className="more-record-row"
                key={row.id}
                href={`${row.href}${row.href.includes("?") ? "&" : "?"}return=${encodeURIComponent(context)}`}
              >
                <span>
                  <strong>
                    {row.reference || "Invoice number not recorded"} ·{" "}
                    {row.customer}
                  </strong>
                  <small>
                    {row.date} · {money(row.total)} · {row.status}
                  </small>
                </span>
                <span aria-hidden="true">›</span>
              </Link>
            ))
          : null}
      </div>
      {!loading && !error && !rows.length ? (
        <p>No matching issued invoices.</p>
      ) : null}
      {next !== null && !error ? (
        <Button disabled={loading} onClick={() => setOffset(next)}>
          Load earlier invoices
        </Button>
      ) : null}
    </MoreSurface>
  );
}
