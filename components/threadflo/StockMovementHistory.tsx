"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import {
  movementLabels,
  movementPlace,
  movementQuantity,
  safeMoreReturn,
  type MovementRow,
} from "@/lib/threadflo/more-stock";
import { MoreSurface } from "./MoreSurface";
import { Button, SearchInput, Sheet } from "./ui";
export function StockMovementHistory() {
  const auth = useAuth(),
    boot = useWorkspaceBootstrap(),
    entity = boot.data?.activeEntityId || "";
  return (
    <ScopedMovements
      key={`${auth.user?.businessId}:${auth.user?.id}:${entity}`}
      entity={entity}
    />
  );
}
function ScopedMovements({ entity }: { entity: string }) {
  const boot = useWorkspaceBootstrap(),
    params = useSearchParams(),
    [query, setQuery] = useState(params.get("q") || ""),
    [location, setLocation] = useState(params.get("location") || ""),
    [rows, setRows] = useState<MovementRow[]>([]),
    [next, setNext] = useState<number | null>(null),
    [offset, setOffset] = useState(0),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0),
    [detail, setDetail] = useState<MovementRow | null>(null);
  const locations = (boot.data?.locations || []).filter(
      (row) => row.company_entity_id === entity,
    ),
    product = params.get("product") || "";
  useEffect(() => {
    if (!entity) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const timer = setTimeout(() => {
      void fetch(
        `/api/workspace/stock?${new URLSearchParams({ view: "movements", entity, location, product, q: query, offset: String(offset) })}`,
        { cache: "no-store", signal: controller.signal },
      )
        .then(async (response) => {
          const body = await response.json();
          if (!response.ok)
            throw Error(body.error || "Movement history unavailable.");
          if (!controller.signal.aborted) {
            setRows((old) =>
              offset
                ? [
                    ...old,
                    ...body.rows.filter(
                      (row: MovementRow) =>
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
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [entity, location, product, query, offset, attempt]);
  function change(value: string, key: "location" | "q") {
    if (key === "location") setLocation(value);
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
  const context = `/more/stock-movements?${new URLSearchParams({ ...(query ? { q: query } : {}), ...(location ? { location } : {}), ...(product ? { product } : {}) })}`;
  return (
    <MoreSurface
      title="Stock movements"
      back={safeMoreReturn(params.get("return"), "/more")}
      node="2682:7601"
    >
      <label className="more-location-picker">
        <span className="sr-only">Filter location</span>
        <select
          aria-label="Filter location"
          value={location}
          onChange={(event) => change(event.target.value, "location")}
        >
          <option value="">All locations</option>
          {locations.map((row) => (
            <option key={row.id} value={row.id}>
              {row.name}
            </option>
          ))}
        </select>
      </label>
      <SearchInput
        value={query}
        onChange={(value) => change(value, "q")}
        placeholder="Search item or reference"
      />
      {boot.error ? (
        <p role="alert">
          {boot.error}
          <Button onClick={boot.retry}>Retry workspace</Button>
        </p>
      ) : null}
      {loading ? <p role="status">Loading stock movements…</p> : null}
      {error ? (
        <p role="alert">
          {error}
          <Button onClick={() => setAttempt((n) => n + 1)}>
            Retry history
          </Button>
        </p>
      ) : null}
      <div>
        {!error
          ? rows.map((row) => {
              const content = (
                <>
                  <span>
                    <strong>
                      {row.reference || "Source not recorded"} ·{" "}
                      {movementLabels[row.movement_type] ||
                        row.movement_type.replaceAll("_", " ")}
                    </strong>
                    <small>
                      {[
                        row.title,
                        [row.colour, row.size].filter(Boolean).join(" / "),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                    <small>
                      {movementQuantity(row)} · {movementPlace(row)}
                    </small>
                  </span>
                  <time dateTime={row.created_at}>
                    {new Date(row.created_at).toLocaleDateString("en-IN", {
                      day: "numeric",
                      month: "short",
                    })}
                  </time>
                  <span aria-hidden="true">›</span>
                </>
              );
              return row.href ? (
                <Link
                  className="more-record-row"
                  key={row.id}
                  href={`${row.href}${row.href.includes("?") ? "&" : "?"}return=${encodeURIComponent(context)}`}
                >
                  {content}
                </Link>
              ) : (
                <button
                  className="more-record-row"
                  key={row.id}
                  onClick={() => setDetail(row)}
                >
                  {content}
                </button>
              );
            })
          : null}
      </div>
      {!loading && !error && !rows.length ? (
        <p>No matching stock movements.</p>
      ) : null}
      {next !== null && !error ? (
        <Button disabled={loading} onClick={() => setOffset(next)}>
          Load earlier movements
        </Button>
      ) : null}
      {detail ? (
        <Sheet
          title={detail.reference || "Stock movement"}
          onClose={() => setDetail(null)}
        >
          <div className="more-body">
            <strong>{detail.title}</strong>
            <p>
              {movementQuantity(detail)} · {movementPlace(detail)}
            </p>
            <p>
              Recorded {new Date(detail.created_at).toLocaleString("en-IN")}
            </p>
            {detail.actor_id ? (
              <p>Recorded by account {detail.actor_id}</p>
            ) : (
              <p>Actor not available</p>
            )}
            {detail.href ? (
              <Link
                className="tf-button"
                href={`${detail.href}${detail.href.includes("?") ? "&" : "?"}return=${encodeURIComponent(context)}`}
              >
                Open original source
              </Link>
            ) : (
              <p>
                The original source link was not recorded for this movement.
              </p>
            )}
            <Link
              className="tf-button"
              href={`/more/products/${detail.product_id}/journey?return=${encodeURIComponent(context)}`}
            >
              Stock journey
            </Link>
          </div>
        </Sheet>
      ) : null}
    </MoreSurface>
  );
}
