"use client";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { MoreSurface } from "./MoreSurface";
import { Button, DirectoryRecord, SearchInput } from "./ui";
type RecordRow = {
  id: string;
  kind: string;
  reference: string;
  title: string;
  status: string;
  at: string;
  href: string;
};
export function ProductionRecords() {
  const auth = useAuth(),
    boot = useWorkspaceBootstrap(),
    entity = boot.data?.activeEntityId || "";
  return (
    <ScopedRecords
      key={`${auth.user?.businessId}:${auth.user?.id}:${entity}`}
      entity={entity}
    />
  );
}
function ScopedRecords({ entity }: { entity: string }) {
  const params = useSearchParams(),
    [tab, setTab] = useState(
      ["orders", "issues", "transfers"].includes(params.get("tab") || "")
        ? params.get("tab")!
        : "orders",
    ),
    [query, setQuery] = useState(params.get("q") || ""),
    [rows, setRows] = useState<RecordRow[]>([]),
    [offset, setOffset] = useState(0),
    [next, setNext] = useState<number | null>(null),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!entity) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const timer = setTimeout(() => {
      void fetch(
        `/api/workspace/production-records?${new URLSearchParams({ entity, tab, q: query, offset: String(offset) })}`,
        { cache: "no-store", signal: controller.signal },
      )
        .then(async (response) => {
          const body = await response.json();
          if (!response.ok)
            throw Error(body.error || "Production records unavailable.");
          if (!controller.signal.aborted) {
            setRows((old) =>
              offset
                ? [
                    ...old,
                    ...body.rows.filter(
                      (row: RecordRow) =>
                        !old.some(
                          (prior) =>
                            prior.kind === row.kind && prior.id === row.id,
                        ),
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
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [entity, tab, query, offset, attempt]);
  function change(key: "tab" | "q", value: string) {
    if (key === "tab") setTab(value);
    else setQuery(value);
    setRows([]);
    setNext(null);
    setOffset(0);
    const url = new URL(window.location.href);
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
    window.history.replaceState(
      window.history.state,
      "",
      url.pathname + url.search,
    );
  }
  const context = `/more/production?${new URLSearchParams({ tab, ...(query ? { q: query } : {}) })}`;
  return (
    <MoreSurface title="Production records" node={tab === "orders" ? "2965:33537" : tab === "issues" ? "2965:33596" : "2965:33664"}>
      <div className="more-production-register">
      <SearchInput
        value={query}
        onChange={(value) => change("q", value)}
        placeholder={tab === "orders" ? "Search orders or item codes" : tab === "issues" ? "Search job, worker or item code" : "Search transfers or locations"}
      />
      <nav className="tf-register-filters" role="tablist" aria-label="Production records">
        {(
          [
            ["orders", "Orders"],
            ["issues", "Issues & receipts"],
            ["transfers", "Transfers"],
          ] as const
        ).map(([id, label]) => (
          <button
            role="tab"
            aria-selected={tab === id}
            key={id}
            onClick={() => change("tab", id)}
          >
            {label}
          </button>
        ))}
      </nav>
      <h2 className="production-register-heading">
        {tab === "orders"
          ? "Recent orders"
          : tab === "issues"
            ? "Recent job records"
            : "Recent transfers"}
      </h2>
      {loading ? <p role="status">Loading records…</p> : null}
      {error ? (
        <p role="alert">
          {error}
          <Button onClick={() => setAttempt((n) => n + 1)}>
            Retry records
          </Button>
        </p>
      ) : null}
      <div>
        {!error
          ? rows.map((row) => (
              <DirectoryRecord
                key={`${row.kind}:${row.id}`}
                href={["receipt","issue"].includes(row.kind)
                  ? `/more/production/source/${row.kind}/${row.id}?return=${encodeURIComponent(context)}`
                  : `${row.href}${row.href.includes("?") ? "&" : "?"}return=${encodeURIComponent(context)}`}
                name={[row.reference, row.title].filter(Boolean).join(" · ")}
                detail={[
                  row.kind === "receipt" ? "Receipt" : row.kind === "issue" ? "Issue" : "",
                  (row.status || "Recorded").replaceAll("_", " "),
                  new Date(row.at).toLocaleDateString("en-IN", {day: "numeric", month: "short"}),
                ].filter(Boolean).join(" · ")}
              />
            ))
          : null}
      </div>
      {!loading && !error && !rows.length ? <p>No matching records.</p> : null}
      {next !== null && !error ? (
        <Button disabled={loading} onClick={() => setOffset(next)}>
          Load earlier records
        </Button>
      ) : null}
      </div>
    </MoreSurface>
  );
}
