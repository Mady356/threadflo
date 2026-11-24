"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SalesOrder, SalesOrderLine } from "@/lib/threadflo/sales-order";
import { Button, TaskHeader } from "../ui";
type Actual = {
  id: string;
  product_id: string;
  location_id: string;
  barcode: string | null;
  quantity: number;
  colour: string;
  revision: number;
  name: string;
  code: string;
};
export function SourceItemMatch({
  order,
  line,
  locations,
  locked,
  busy,
  commit,
  onBack,
}: {
  order: SalesOrder;
  line: SalesOrderLine;
  locations: { id: string; name: string }[];
  locked: boolean;
  busy: boolean;
  commit: (actual: Actual) => void;
  onBack: () => void;
}) {
  const [items, setItems] = useState<Actual[]>([]),
    [selected, setSelected] = useState(""),
    [review, setReview] = useState(false),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [attempt, setAttempt] = useState(0),
    [search, setSearch] = useState(""),
    [query, setQuery] = useState(""),
    [next, setNext] = useState<string | null>(null),
    [moreBusy, setMoreBusy] = useState(false);
  const pageRequest = useRef<AbortController | null>(null),
    pageLock = useRef(false);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const readPage = useCallback(
    async (signal: AbortSignal, after?: string) => {
      const r = await fetch(
          `/api/sales/fulfilment?${new URLSearchParams({ entity: order.entity, order: order.id, candidates: line.id, query, ...(after ? { after } : {}) })}`,
          { cache: "no-store", signal },
        ),
        b = await r.json();
      if (!r.ok)
        throw Error(
          b.error || "Received items unavailable. Retry this search.",
        );
      if (
        !Array.isArray(b.pieces) ||
        b.pieces.length > 100 ||
        (b.hasMore && !b.nextCursor)
      )
        throw Error("Received-item search needs its reviewed database update.");
      return {
        pieces: b.pieces as Actual[],
        next: b.hasMore ? String(b.nextCursor) : null,
      };
    },
    [order.entity, order.id, line.id, query],
  );
  useEffect(() => {
    const controller = new AbortController();
    pageRequest.current?.abort();
    pageLock.current = false;
    setLoading(true);
    setMoreBusy(false);
    setError("");
    setItems([]);
    setSelected("");
    setNext(null);
    void readPage(controller.signal)
      .then((b) => {
        if (!controller.signal.aborted) {
          setItems(b.pieces);
          setNext(b.next);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
      pageRequest.current?.abort();
    };
  }, [readPage, attempt]);
  async function more() {
    if (
      !next ||
      locked ||
      pageLock.current ||
      loading ||
      query !== search.trim()
    )
      return;
    const controller = new AbortController();
    pageRequest.current = controller;
    pageLock.current = true;
    setMoreBusy(true);
    setError("");
    try {
      const b = await readPage(controller.signal, next);
      if (!controller.signal.aborted) {
        setItems((items) => [
          ...new Map(
            [...items, ...b.pieces].map((item) => [item.id, item]),
          ).values(),
        ]);
        setNext(b.next);
      }
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message);
    } finally {
      if (!controller.signal.aborted) {
        pageLock.current = false;
        setMoreBusy(false);
      }
    }
  }
  const actual = items.find((p) => p.id === selected),
    place = (p: Actual) =>
      locations.find((l) => l.id === p.location_id)?.name || "Recorded godown";
  return (
    <section
      className="sales-v2-source-match"
      data-figma-node={review ? "2464:14422" : "2464:14390"}
    >
      <TaskHeader
        backIcon="invoice"
        title={review ? "Confirm actual item" : "Choose an item"}
        onBack={review ? () => setReview(false) : onBack}
        disabled={busy}
      />
      <div className="sales-v2-source-scroll">
        <div className="sales-v2-source-context">
          <strong>
            {order.reference} · {line.name}
          </strong>
          <small>
            {review ? "Different article code" : "Available stock only"}
          </small>
        </div>
        {review && actual ? (
          <>
            <div className="sales-v2-source-detail">
              <strong>Customer reference</strong>
              <small>{line.code || "Reference not recorded"}</small>
              <span>Requested article</span>
            </div>
            <div className="sales-v2-source-detail">
              <strong>Actual item received</strong>
              <small>
                {actual.code} · {actual.quantity}{" "}
                {Number(actual.quantity) === 1 ? "piece" : "pieces"}
              </small>
              <span>
                {place(actual)} · {actual.barcode || "Recorded lot"}
              </span>
            </div>
            <div className="sales-v2-source-instructions">
              <small>Customer instructions</small>
              <p>{line.instructions || "None recorded"}</p>
            </div>
            <aside>
              <strong>These codes may differ</strong>
              <p>
                Match the eligible actual variant to the SO line, keeping the
                reference and request history intact.
              </p>
            </aside>
          </>
        ) : (
          <>
            <label className="sales-v2-source-search">
              <small>Search Item Master</small>
              <input
                value={search}
                maxLength={120}
                disabled={locked}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setSelected("");
                }}
                placeholder="Code, design or barcode"
              />
            </label>
            {loading ? (
              <p role="status">Opening received items…</p>
            ) : error ? (
              <div role="alert">
                {error}
                <Button
                  onClick={() =>
                    items.length && next
                      ? void more()
                      : setAttempt((n) => n + 1)
                  }
                >
                  Retry
                </Button>
              </div>
            ) : null}
            {items.map((item) => (
              <button
                key={item.id}
                className="sales-v2-source-option"
                aria-pressed={item.id === selected}
                disabled={locked || loading || query !== search.trim()}
                onClick={() => setSelected(item.id)}
              >
                <strong>
                  {item.code} · {item.name}
                </strong>
                <small>
                  {item.quantity} available · {place(item)} · received
                </small>
              </button>
            ))}
            {!loading && !error && !items.length ? (
              <p>
                {query
                  ? "No matching received items."
                  : "No eligible Purchase receipts yet."}
              </p>
            ) : null}
            {next ? (
              <Button
                disabled={
                  locked || loading || moreBusy || query !== search.trim()
                }
                onClick={() => void more()}
              >
                {moreBusy
                  ? "Opening more received items…"
                  : "Show more received items"}
              </Button>
            ) : null}
            <aside>
              <strong>Only actual received stock is eligible</strong>
              <p>
                A supplier invoice draft or unreceived line cannot fulfil an
                order.
              </p>
            </aside>
          </>
        )}
      </div>
      <footer className="sales-v2-source-footer">
        <Button
          variant="primary"
          disabled={locked || loading || query !== search.trim() || !actual}
          onClick={() => (review && actual ? commit(actual) : setReview(true))}
        >
          {busy
            ? "Saving…"
            : review
              ? "Confirm item for order"
              : actual
                ? `Use ${actual.code}`
                : "Choose a received item"}
        </Button>
        <Button
          variant="secondary"
          disabled={busy}
          onClick={review ? () => setReview(false) : onBack}
        >
          {review ? "Choose another" : "Back to order"}
        </Button>
      </footer>
    </section>
  );
}
