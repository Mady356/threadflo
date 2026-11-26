"use client";
import { useEffect, useState } from "react";
import { Button, SearchInput } from "../ui";
import {
  productionOutputVariant,
  readProductionOutputMasters,
  type ProductionOutputVariant,
  type ProductionOutputMaster,
} from "@/lib/production/output-variant";
type Variant = ProductionOutputMaster;
/** Searches real authorised masters, not just products already present on the issue. */
export function OutputVariantPicker({
  entity,
  value,
  onChange,
}: {
  entity: string;
  value: string;
  onChange: (id: string, variant?: ProductionOutputVariant) => void;
}) {
  const [query, setQuery] = useState(""),
    [rows, setRows] = useState<Variant[]>([]),
    [offset, setOffset] = useState(0),
    [next, setNext] = useState<number | null>(null),
    [error, setError] = useState(""),
    [retry, setRetry] = useState(0),
    [loading, setLoading] = useState(true),
    [resolvedScope, setResolvedScope] = useState("");
  const requestScope = JSON.stringify([entity, query, offset, retry]),
    searching = loading || resolvedScope !== requestScope;
  useEffect(() => {
    const c = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      void fetch(
        `/api/production/products/search?${new URLSearchParams({ entity, q: query, offset: String(offset) })}`,
        { signal: c.signal, cache: "no-store" },
      )
        .then(async (r) => {
          const value = await r.json();
          if (!r.ok) throw Error(value.error || "Item search unavailable");
          const body = readProductionOutputMasters(value, offset);
          if (!c.signal.aborted) {
            setRows((old) =>
              offset
                ? [
                    ...old,
                    ...body.products.filter(
                      (p: Variant) => !old.some((o) => o.id === p.id),
                    ),
                  ]
                : body.products,
            );
            setNext(body.next);
            setError("");
          }
        })
        .catch((e) => {
          if (!c.signal.aborted) setError(e.message);
        })
        .finally(() => {
          if (!c.signal.aborted) {
            setLoading(false);
            setResolvedScope(requestScope);
          }
        });
    }, 200);
    return () => {
      clearTimeout(timer);
      c.abort();
    };
  }, [entity, query, offset, retry, requestScope]);
  return (
    <div className="pr-output-variant-picker">
      <SearchInput
        placeholder="Search Item Master variant"
        value={query}
        onChange={(q) => {
          setQuery(q);
          setOffset(0);
        }}
      />
      {searching ? <p role="status">Searching…</p> : null}
      {error && !searching ? (
        <p role="alert">
          {error}
          <Button onClick={() => setRetry((n) => n + 1)}>Retry search</Button>
        </p>
      ) : null}
      {!searching && !error && !rows.length ? (
        <p role="status">No matching Item Master variants.</p>
      ) : null}
      {rows.map((row) => (
        <button
          type="button"
          className="retail-row"
          key={row.id}
          disabled={searching || Boolean(error)}
          aria-pressed={row.id === value}
          onClick={() => {
            try {
              onChange(row.id, productionOutputVariant(row));
              setError("");
            } catch (reason) {
              setError(
                reason instanceof Error
                  ? reason.message
                  : "Selected variant could not be verified.",
              );
            }
          }}
        >
          <span>
            <strong>{row.title}</strong>
            <small>
              {row.business_product_code ||
                String(row.metadata?.business_product_code || "")}
            </small>
          </span>
        </button>
      ))}
      {next !== null ? (
        <Button
          disabled={searching || Boolean(error)}
          onClick={() => setOffset(next)}
        >
          Load more
        </Button>
      ) : null}
    </div>
  );
}
