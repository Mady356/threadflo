"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SalesOrder, SalesOrderLine } from "@/lib/threadflo/sales-order";
import { Button, TaskHeader } from "../ui";
import type { SalesOrderFulfilmentState } from "@/lib/threadflo/sales-fulfilment";
import type { SalesSourceMatch } from "@/lib/threadflo/sales-source-match";
import { SourceOrderOverview } from "./SourceOrderOverview";
import {
  readReceivedSourcePage,
  type ReceivedSourceItem,
} from "@/lib/threadflo/sales-source-match";
import "./source-order.css";
type Actual = ReceivedSourceItem;
export function SourceItemMatch({
  order,
  line,
  locations,
  locked,
  busy,
  commit,
  onBack,
  matches,
  pieces,
  onInvoice,
}: {
  order: SalesOrder;
  line: SalesOrderLine;
  locations: { id: string; name: string }[];
  locked: boolean;
  busy: boolean;
  commit: (actual: Actual) => void;
  onBack: () => void;
  matches: SalesSourceMatch[];
  pieces: SalesOrderFulfilmentState["pieces"];
  onInvoice: () => void;
}) {
  const [items, setItems] = useState<Actual[]>([]),
    [selected, setSelected] = useState(""),
    [review, setReview] = useState(false),
    [choosing, setChoosing] = useState(false),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [attempt, setAttempt] = useState(0),
    [search, setSearch] = useState(""),
    [query, setQuery] = useState(""),
    [next, setNext] = useState<string | null>(null),
    [moreBusy, setMoreBusy] = useState(false),
    [unavailableItems, setUnavailableItems] = useState<Actual[]>([]),
    [unavailableNext, setUnavailableNext] = useState<string | null>(null),
    [unavailableIssue, setUnavailableIssue] = useState(""),
    [unavailableBusy, setUnavailableBusy] = useState(false);
  const pageRequest = useRef<AbortController | null>(null),
    unavailableRequest = useRef<AbortController | null>(null),
    unavailableLock = useRef(false),
    pageLock = useRef(false);
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const readPage = useCallback(
    async (signal: AbortSignal, after?: string, unavailable = false) => {
      const r = await fetch(
          `/api/sales/fulfilment?${new URLSearchParams({ entity: order.entity, order: order.id, candidates: line.id, query, ...(after ? { after } : {}), ...(unavailable ? { unavailable: "1" } : {}) })}`,
          { cache: "no-store", signal },
        ),
        b = await r.json();
      if (!r.ok)
        throw Error(
          b.error || "Received items unavailable. Retry this search.",
        );
      return readReceivedSourcePage(b, after, unavailable);
    },
    [order.entity, order.id, line.id, query],
  );
  useEffect(() => {
    const controller = new AbortController();
    pageRequest.current?.abort();
    unavailableRequest.current?.abort();
    pageLock.current = false;
    unavailableLock.current = false;
    setLoading(true);
    setMoreBusy(false);
    setError("");
    setItems([]);
    setSelected("");
    setNext(null);
    setUnavailableItems([]);
    setUnavailableNext(null);
    setUnavailableIssue("");
    setUnavailableBusy(false);
    void Promise.allSettled([
      readPage(controller.signal),
      readPage(controller.signal, undefined, true),
    ])
      .then(([eligible, unavailable]) => {
        if (controller.signal.aborted) return;
        if (eligible.status === "fulfilled") {
          setItems(eligible.value.pieces);
          setNext(eligible.value.next);
        } else
          setError(
            eligible.reason instanceof Error
              ? eligible.reason.message
              : "Received-item search unavailable.",
          );
        if (unavailable.status === "fulfilled") {
          setUnavailableItems(unavailable.value.pieces);
          setUnavailableNext(unavailable.value.next);
        } else
          setUnavailableIssue(
            "Unavailable-item comparisons could not be read. Eligible received stock remains separately checked.",
          );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
      pageRequest.current?.abort();
      unavailableRequest.current?.abort();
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
  async function moreUnavailable() {
    if (
      !unavailableNext ||
      locked ||
      unavailableLock.current ||
      loading ||
      query !== search.trim()
    )
      return;
    const controller = new AbortController();
    unavailableRequest.current = controller;
    unavailableLock.current = true;
    setUnavailableBusy(true);
    setUnavailableIssue("");
    try {
      const page = await readPage(controller.signal, unavailableNext, true);
      if (!controller.signal.aborted) {
        setUnavailableItems((items) => [
          ...new Map(
            [...items, ...page.pieces].map((item) => [item.id, item]),
          ).values(),
        ]);
        setUnavailableNext(page.next);
      }
    } catch {
      if (!controller.signal.aborted)
        setUnavailableIssue(
          "Unavailable-item comparisons could not be read. Retry this page.",
        );
    } finally {
      if (!controller.signal.aborted) {
        unavailableLock.current = false;
        setUnavailableBusy(false);
      }
    }
  }
  const actual = items.find((p) => p.id === selected),
    place = (p: Actual) =>
      locations.find((l) => l.id === p.location_id)?.name || "Recorded godown";
  if (!choosing)
    return (
      <SourceOrderOverview
        order={order}
        line={line}
        matches={matches}
        pieces={pieces}
        locations={locations}
        locked={locked}
        choose={() => setChoosing(true)}
        invoice={onInvoice}
        back={onBack}
      />
    );
  return (
    <section
      className="sales-v2-source-match source-order-native"
      data-figma-node={review ? "2464:14422" : "2464:14390"}
    >
      <TaskHeader
        backIcon="invoice"
        title={review ? "Confirm actual item" : "Choose an item"}
        onBack={review ? () => setReview(false) : () => setChoosing(false)}
        disabled={busy}
      />
      <div className="source-order-scroll">
        <div className="source-order-context">
          <strong>
            {order.reference} · {review ? "Custom line" : line.name}
          </strong>
          <small>
            {review ? "Different article code" : "Available stock only"}
          </small>
        </div>
        {review && actual ? (
          <>
            <div className="source-order-detail">
              <strong>Customer reference</strong>
              <small>
                {line.code || "Reference not recorded"}
                {line.referenceAssets?.length ? " · reference photo" : ""}
              </small>
              <span>Requested article</span>
            </div>
            <div className="source-order-detail">
              <strong>Actual item received</strong>
              <small>
                {actual.code} · {actual.quantity}{" "}
                {Number(actual.quantity) === 1 ? "piece" : "pieces"}
              </small>
              <span>{place(actual)}</span>
            </div>
            <div className="source-order-instructions">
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
            <label className="source-order-search">
              <small>Search Item Master</small>
              <input
                value={search}
                maxLength={120}
                disabled={locked}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setSelected("");
                }}
                placeholder="Code, design or barcode ⌕"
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
              <Button
                key={item.id}
                variant="contextual"
                className="sales-v2-source-option source-order-option"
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
              </Button>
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
            {unavailableItems.map((item) => (
              <div
                key={item.id}
                className="source-order-detail"
                aria-disabled="true"
              >
                <strong>
                  {item.code} · {item.name}
                </strong>
                <small>0 available · not selectable</small>
                <span>Out of stock</span>
              </div>
            ))}
            {unavailableNext ? (
              <Button
                disabled={
                  locked ||
                  loading ||
                  unavailableBusy ||
                  query !== search.trim()
                }
                onClick={() => void moreUnavailable()}
              >
                {unavailableBusy
                  ? "Reading more unavailable items…"
                  : "Show more unavailable items"}
              </Button>
            ) : null}
            {unavailableIssue ? (
              <div role="alert">
                {unavailableIssue}
                <Button
                  disabled={locked || loading || unavailableBusy}
                  onClick={() =>
                    unavailableNext
                      ? void moreUnavailable()
                      : setAttempt((value) => value + 1)
                  }
                >
                  Retry unavailable items
                </Button>
              </div>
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
      <footer className="source-order-footer">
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
          onClick={review ? () => setReview(false) : () => setChoosing(false)}
        >
          {review ? "Choose another" : "Back to order"}
        </Button>
      </footer>
    </section>
  );
}
