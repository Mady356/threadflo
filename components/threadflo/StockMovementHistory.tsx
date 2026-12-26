"use client";
import { shortRefs } from "@/lib/threadflo/short-reference";
import { useEffect, useRef, useState } from "react";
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
import { useCatalogueContext } from "@/lib/use-catalogue-context";
import { StockSearch } from "./StockSearch";
import { MoreSelect, MoreSurface } from "./MoreSurface";
import { Button, Sheet } from "./ui";
export function StockMovementHistory() {
  const auth = useAuth(),
    boot = useWorkspaceBootstrap(),
    entity = boot.data?.activeEntityId || "",
    route = useSearchParams();
  return (
    <ScopedMovements
      key={`${auth.user?.businessId}:${auth.user?.id}:${entity}:${route.get("product") || ""}:${route.get("family") || ""}`}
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
    pageAfter = useRef(new Map<number, Record<string, string>>()),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0),
    [detail, setDetail] = useState<MovementRow | null>(null);
  const locations = (boot.data?.locations || []).filter(
      (row) => row.company_entity_id === entity,
    ),
    product = params.get("product") || "",
    family = params.get("family") || "";
  const catalogue = useCatalogueContext(family);
  const ids = family
    ? catalogue.data?.variants
        .filter(
          (row) =>
            row.id !== catalogue.data?.id &&
            row.id !== catalogue.data?.parentId,
        )
        .map((row) => row.id)
        .sort()
        .join(",") ||
      catalogue.data?.id ||
      ""
    : product;
  const hasCatalogue = Boolean(catalogue.data);
  useEffect(() => {
    if (!entity || (family && !hasCatalogue)) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const timer = setTimeout(() => {
      // Keyset: each product's next page starts after the last movement already
      // shown for it, so new movements cannot push an older one off a page.
      if (!offset) pageAfter.current.clear();
      const cursors = pageAfter.current.get(offset) || {};
      void Promise.all(
        (ids ? ids.split(",") : [""]).map((product) =>
          offset && !cursors[product]
            ? Promise.resolve({ rows: [], next: null, after: null })
            : fetch(
            `/api/workspace/stock?${new URLSearchParams({ view: "movements", entity, location, product, q: query, offset: String(offset), keyset: "1", ...(offset ? { after: cursors[product] } : {}) })}`,
            { cache: "no-store", signal: controller.signal },
          ).then(async (response) => {
            const body = await response.json();
            if (!response.ok)
              throw Error(body.error || "Movement history unavailable.");
            return { ...body, product };
          }),
        ),
      )
        .then((pages) => {
          const following: Record<string, string> = {};
          for (const page of pages) if ("product" in page && page.after) following[page.product as string] = page.after;
          if (Object.keys(following).length) pageAfter.current.set(offset + 40, following);
          return pages;
        })
        .then((pages) => ({
          ok: true,
          json: async () => ({
            rows: pages
              .flatMap((page) => page.rows)
              .sort(
                (a, b) =>
                  b.created_at.localeCompare(a.created_at) ||
                  b.id.localeCompare(a.id),
              ),
            next: pages.some((page) => page.next !== null) ? offset + 40 : null,
          }),
        }))
        .then(async (response) => {
          const body = await response.json();
          if (!controller.signal.aborted) {
            setRows((old) =>
              offset
                ? [
                    ...old,
                    ...body.rows.filter(
                      (row: MovementRow) =>
                        !old.some((prior) => prior.id === row.id),
                    ),
                  ].sort(
                    (a, b) =>
                      b.created_at.localeCompare(a.created_at) ||
                      b.id.localeCompare(a.id),
                  )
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
  }, [entity, location, ids, family, hasCatalogue, query, offset, attempt]);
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
  const context = `/more/stock-movements?${new URLSearchParams({ ...(query ? { q: query } : {}), ...(location ? { location } : {}), ...(product ? { product } : {}), ...(family ? { family } : {}) })}`;
  return (
    <MoreSurface
      title="Stock movements"
      back={safeMoreReturn(params.get("return"), "/more")}
      node="2965:38481"
      className="more-stock-register"
      operationalHeader
    >
      <div className="more-location-picker">
        <MoreSelect
          label="Filter location"
          value={location}
          options={[
            { value: "", label: "All locations" },
            ...locations.map((row) => ({ value: row.id, label: row.name })),
          ]}
          onChange={(value) => change(value, "location")}
        />
      </div>
      {family && !catalogue.data && !catalogue.error ? (
        <p role="status">Loading linked variants…</p>
      ) : null}
      {family && catalogue.error ? (
        <p role="alert">
          {catalogue.error}
          <Button onClick={catalogue.reload}>Retry family</Button>
        </p>
      ) : null}
      <StockSearch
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
                      {shortRefs(row.reference) || "Source not recorded"} ·{" "}
                      {movementLabels[row.movement_type] ||
                        row.movement_type.replaceAll("_", " ")}
                    </strong>
                    <small>
                      {[
                        row.title,
                        [row.colour, row.size].filter(Boolean).join(" / "),
                        movementQuantity(row),
                        movementPlace(row),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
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
      {(!family || hasCatalogue) &&
      !catalogue.error &&
      !loading &&
      !error &&
      !rows.length ? (
        <p className="more-stock-empty">No matching stock movements.</p>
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
