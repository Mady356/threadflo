"use client";
import { businessDateOf } from "@/lib/threadflo/business-calendar";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeftRight, ChevronRight } from "lucide-react";
import type { Stock } from "@/lib/production/workspace";
import type { ProductionData } from "./useProduction";
import { ApprovedIcon } from "../ApprovedIcon";
import { Button } from "../ui";

type Page = {
  stocks: Stock[];
  products: ProductionData["products"];
  next: number | null;
};
type Selected = { stock: Stock; name: string; quantity: string };
export type TransferPayload = {
  from: string;
  to: string;
  lines: {
    stockId: string;
    quantity: number;
    name?: string;
    code?: string;
    unit?: string;
  }[];
};

/** The existing atomic move command, composed directly on the Transfers tab. */
export function InlineTransfers({
  entity,
  data,
  disabled,
  canMove,
  record,
  openHistory,
  recoveredOperation,
  onCompose,
}: {
  entity: string;
  data: ProductionData;
  disabled: boolean;
  canMove: boolean;
  record: (payload: TransferPayload) => Promise<boolean>;
  openHistory: (move: any) => void;
  recoveredOperation?: string;
  onCompose?: (payload: TransferPayload) => void;
}) {
  const locations = data.locations.filter(
    (location) => location.company_entity_id === entity,
  );
  const [query, setQuery] = useState(""),
    [location, setLocation] = useState(""),
    [to, setTo] = useState("");
  const [page, setPage] = useState<Page>({
    stocks: [],
    products: [],
    next: null,
  });
  const [selected, setSelected] = useState<Selected[]>([]),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(""),
    [refresh, setRefresh] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false),
    [recording, setRecording] = useState(false);
  const generation = useRef(0),
    submitLock = useRef(false),
    moreLock = useRef(false);
  const from = selected[0]?.stock.location_id || "";
  const fetchPage = useCallback(
    async (offset: number, signal?: AbortSignal) => {
      const params = new URLSearchParams({
        entity,
        scope: "store",
        mode: "move",
        q: query,
        offset: String(offset),
      });
      if (location) params.set("location", location);
      const response = await fetch(`/api/production/stock/search?${params}`, {
        signal,
        cache: "no-store",
      });
      const body = await response.json();
      if (!response.ok) throw Error(body.error || "Inventory unavailable");
      return body as Page;
    },
    [entity, query, location],
  );
  useEffect(() => {
    const controller = new AbortController();
    ++generation.current;
    setLoading(true);
    setError("");
    setPage({ stocks: [], products: [], next: null });
    const timer = setTimeout(() => {
      void fetchPage(0, controller.signal)
        .then((result) => {
          if (!controller.signal.aborted) setPage(result);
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
  }, [fetchPage, refresh]);
  useEffect(() => {
    if (recoveredOperation) {
      setSelected([]);
      setTo("");
      setRefresh((value) => value + 1);
    }
  }, [recoveredOperation]);
  async function more() {
    if (moreLock.current || page.next === null) return;
    const version = generation.current;
    moreLock.current = true;
    setLoadingMore(true);
    setError("");
    try {
      const next = await fetchPage(page.next);
      if (version === generation.current)
        setPage((current) => ({
          stocks: Array.from(
            new Map(
              [...current.stocks, ...next.stocks].map((row) => [row.id, row]),
            ).values(),
          ),
          products: Array.from(
            new Map(
              [...current.products, ...next.products].map((row) => [
                row.id,
                row,
              ]),
            ).values(),
          ),
          next: next.next,
        }));
    } catch (reason) {
      if (version === generation.current) setError((reason as Error).message);
    } finally {
      moreLock.current = false;
      setLoadingMore(false);
    }
  }
  const valid =
    selected.length > 0 &&
    to &&
    to !== from &&
    selected.every(
      (row) =>
        Number.isFinite(Number(row.quantity)) &&
        Number(row.quantity) > 0 &&
        Number(row.quantity) <= row.stock.quantity,
    );
  async function move() {
    if (submitLock.current || disabled || !valid) return;
    submitLock.current = true;
    setRecording(true);
    try {
      if (
        await record({
          from,
          to,
          lines: selected.map((row) => ({
            stockId: row.stock.id,
            quantity: Number(row.quantity),
          })),
        })
      ) {
        setSelected([]);
        setTo("");
        setRefresh((value) => value + 1);
      }
    } finally {
      submitLock.current = false;
      setRecording(false);
    }
  }
  const locked = disabled || recording;
  return (
    <>
      <section className="pr-inline-transfers" aria-label="Transfer inventory">
        <div className="tf-approved-context-search">
          <ApprovedIcon name="search" />
          <input
            aria-label="Search transfer inventory"
            placeholder="Search item name, code or barcode"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <label className="pr-inline-location">
          Location
          <select
            aria-label="Filter inventory by location"
            value={location}
            onChange={(event) => setLocation(event.target.value)}
          >
            <option value="">All locations</option>
            {locations.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </select>
        </label>
        <div className="pr-inline-heading">
          <h2>Inventory</h2>
          <span>{selected.length} selected</span>
        </div>
        {selected.length ? (
          <p className="pr-muted">
            From {locations.find((row) => row.id === from)?.name}. Select items
            from one source location per move.
          </p>
        ) : null}
        {error ? (
          <p className="pr-warning" role="alert">
            {error}
            <Button onClick={() => setRefresh((value) => value + 1)}>
              Retry inventory
            </Button>
          </p>
        ) : null}
        {loading ? (
          <p role="status">Loading inventory…</p>
        ) : !page.stocks.length && !error ? (
          <p>No matching stock to move.</p>
        ) : null}
        <div className="pr-inline-inventory">
          {page.stocks
            .filter((stock) =>
              locations.some((row) => row.id === stock.location_id),
            )
            .map((stock) => {
              const item = selected.find((row) => row.stock.id === stock.id),
                name =
                  page.products.find(
                    (product) => product.id === stock.product_id,
                  )?.title || stock.sku;
              return (
                <div className="pr-inline-stock" key={stock.id}>
                  <label className="pr-inline-choice">
                    <input
                      type="checkbox"
                      aria-label={`Select ${stock.sku}`}
                      checked={Boolean(item)}
                      disabled={
                        locked ||
                        !canMove ||
                        Boolean(from && from !== stock.location_id)
                      }
                      onChange={(event) => {
                        if (event.target.checked)
                          setSelected((rows) => [
                            ...rows,
                            { stock, name, quantity: String(stock.quantity) },
                          ]);
                        else
                          setSelected((rows) =>
                            rows.filter((row) => row.stock.id !== stock.id),
                          );
                      }}
                    />
                    <span>
                      <strong>{name}</strong>
                      <small>
                        {stock.sku} · {stock.quantity}{" "}
                        {stock.metadata.unit || "pcs"} ·{" "}
                        {
                          locations.find((row) => row.id === stock.location_id)
                            ?.name
                        }
                      </small>
                      <small>
                        {stock.metadata.condition ||
                          stock.status.replaceAll("_", " ")}
                      </small>
                    </span>
                  </label>
                </div>
              );
            })}
        </div>
        {page.next !== null ? (
          <Button disabled={loading || loadingMore} onClick={() => void more()}>
            {loadingMore ? "Loading…" : "Show more inventory"}
          </Button>
        ) : null}
        {selected.length ? (
          <section className="pr-inline-selection" aria-label="Selected stock">
            <div className="pr-inline-heading">
              <h2>Move selected items</h2>
              <Button
                disabled={locked}
                onClick={() => {
                  setSelected([]);
                  setTo("");
                }}
              >
                Clear
              </Button>
            </div>
            {selected.map((row) => (
              <label className="pr-inline-quantity" key={row.stock.id}>
                <span>
                  {row.name}
                  <small>
                    {row.stock.sku} · up to {row.stock.quantity}{" "}
                    {row.stock.metadata.unit || "pcs"}
                  </small>
                </span>
                <input
                  aria-label={`Quantity to move for ${row.stock.sku}`}
                  type="number"
                  inputMode="decimal"
                  min="0"
                  max={row.stock.quantity}
                  step="any"
                  disabled={locked}
                  value={row.quantity}
                  onChange={(event) =>
                    setSelected((rows) =>
                      rows.map((item) =>
                        item.stock.id === row.stock.id
                          ? { ...item, quantity: event.target.value }
                          : item,
                      ),
                    )
                  }
                />
              </label>
            ))}
            <label className="pr-inline-location">
              Move to
              <select
                aria-label="Move to location"
                disabled={locked}
                value={to}
                onChange={(event) => setTo(event.target.value)}
              >
                <option value="">Choose destination</option>
                {locations
                  .filter((row) => row.id !== from)
                  .map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
              </select>
            </label>
            <p className="pr-muted">
              {onCompose
                ? "Review before dispatch. Goods stay unavailable in transit until arrival is confirmed. Held and reserved items keep their status."
                : "Confirm only after the goods have physically moved. Held and reserved items keep their status."}
            </p>
          </section>
        ) : null}
        {!canMove ? (
          <p className="pr-muted">
            Your role can view inventory but cannot move stock.
          </p>
        ) : null}
        {locations.length < 2 ? (
          <p className="pr-muted">
            Another authorised location is needed to move stock.
          </p>
        ) : null}
        <details className="pr-inline-history">
          <summary>
            {onCompose ? "Earlier completed moves" : "Recent transfers"}
          </summary>
          {data.moves?.length ? (
            data.moves.map((move) => (
              <button
                key={move.operationId}
                className="pr-prototype-row"
                onClick={() => openHistory(move)}
              >
                <span>
                  {locations.find((row) => row.id === move.event.payload.from)
                    ?.name || "Source"}{" "}
                  →{" "}
                  {locations.find((row) => row.id === move.event.payload.to)
                    ?.name || "Destination"}
                  <small>
                    {businessDateOf(move.recordedAt)} · Completed immediate move
                  </small>
                </span>
                <ChevronRight size={16} />
              </button>
            ))
          ) : (
            <p>No earlier completed moves.</p>
          )}
        </details>
      </section>
      <footer className="pr-home-dock">
        <Button
          variant="primary"
          disabled={locked || !canMove || !valid || loading}
          onClick={() => {
            if (onCompose)
              onCompose({
                from,
                to,
                lines: selected.map((row) => ({
                  stockId: row.stock.id,
                  quantity: Number(row.quantity),
                  name: row.name,
                  code: row.stock.sku,
                  unit: String(row.stock.metadata.unit || "pcs"),
                })),
              });
            else void move();
          }}
        >
          <ArrowLeftRight size={17} />
          {recording
            ? "Recording move…"
            : selected.length
              ? `${onCompose ? "Review transfer ·" : "Move"} ${selected.length} selected ${selected.length === 1 ? "item" : "items"}`
              : "Select items to move"}
        </Button>
      </footer>
    </>
  );
}
