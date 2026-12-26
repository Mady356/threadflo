"use client";
import { shortRefs } from "@/lib/threadflo/short-reference";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SalesOrder, SalesOrderLine } from "@/lib/threadflo/sales-order";
import { Button, RecordIdentity, SearchInput, TaskHeader } from "../ui";
import type { SalesOrderFulfilmentState } from "@/lib/threadflo/sales-fulfilment";
import type { SalesSourceMatch } from "@/lib/threadflo/sales-source-match";
import { SourceOrderOverview } from "./SourceOrderOverview";
import {
  readReceivedSourcePage,
  type ReceivedSourceItem,
} from "@/lib/threadflo/sales-source-match";
import "./source-order.css";
const Scanner = dynamic(() =>
  import("@/components/os/ProductCodeScannerDialog").then(
    (mod) => mod.ProductCodeScannerDialog,
  ),
);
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
  advances,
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
  advances: SalesOrderFulfilmentState["advances"];
  pieces: SalesOrderFulfilmentState["pieces"];
  onInvoice: () => void;
}) {
  const [scanning, setScanning] = useState(false);
  const [items, setItems] = useState<Actual[]>([]),
    [selected, setSelected] = useState(""),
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
        advances={advances}
        pieces={pieces}
        locked={locked}
        choose={() => setChoosing(true)}
        invoice={onInvoice}
        back={onBack}
      />
    );
  return (
    <section
      className="sales-v2-source-match source-order-native source-mixed-picker"
      data-figma-node="2957:28539"
    >
      <TaskHeader
        context={shortRefs(order.reference) + " · " + line.name}
        title="Choose received item"
        onBack={() => setChoosing(false)}
        disabled={busy}
      />
      <div className="source-order-scroll">
        <SearchInput
          value={search}
          maxLength={120}
          onChange={(value) => {
            if (!locked) {
              setSearch(value);
              setSelected("");
            }
          }}
          placeholder="Search or scan received item"
          onScan={locked ? undefined : () => setScanning(true)}
          scanLabel="Scan received item"
        />
        {loading ? (
          <p role="status">Opening received items…</p>
        ) : error ? (
          <div role="alert">
            {error}
            <Button
              onClick={() =>
                items.length && next ? void more() : setAttempt((n) => n + 1)
              }
            >
              Retry
            </Button>
          </div>
        ) : null}
        {items.map((item) => (
          <button
            type="button"
            key={item.id}
            className="tf-directory-row source-mixed-option"
            aria-pressed={selected === item.id}
            disabled={locked || loading || query !== search.trim()}
            onClick={() => setSelected(item.id)}
          >
            <span className="source-mixed-radio" aria-hidden="true" />
            <RecordIdentity
              name={item.code}
              detail={"Received · " + place(item)}
            />
            <span className="tf-directory-value">
              {item.quantity} {item.quantity === 1 ? "pc" : "pcs"}
            </span>
          </button>
        ))}
        {!loading && !error && !items.length ? (
          <p className="source-mixed-note">
            {query
              ? "No matching received items."
              : "Nothing has arrived from the supplier yet."}
          </p>
        ) : null}
        {next ? (
          <Button
            disabled={locked || loading || moreBusy || query !== search.trim()}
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
            className="tf-directory-row source-mixed-option"
            aria-disabled="true"
          >
            <RecordIdentity name={item.code} detail="Out of stock" />
            <span className="tf-directory-value">0 pcs</span>
          </div>
        ))}
        {unavailableNext ? (
          <Button
            disabled={
              locked || loading || unavailableBusy || query !== search.trim()
            }
            onClick={() => void moreUnavailable()}
          >
            {unavailableBusy
              ? "Opening more out-of-stock items…"
              : "Show more out-of-stock items"}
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
              Retry
            </Button>
          </div>
        ) : null}
        <p className="source-mixed-note">
          It may differ from the customer’s reference photo.
        </p>
      </div>
      <footer className="source-order-footer">
        <Button
          variant="primary"
          disabled={locked || loading || query !== search.trim() || !actual}
          onClick={() => actual && commit(actual)}
        >
          {busy ? "Saving…" : "Use this item"}
        </Button>
        <Button
          variant="secondary"
          disabled={busy}
          onClick={() => setChoosing(false)}
        >
          Cancel
        </Button>
      </footer>
      {scanning && (
        <Scanner
          open
          title="Scan received item"
          manualPlaceholder="Type the received barcode"
          onClose={() => setScanning(false)}
          onScanValue={async (value) => {
            if (locked) return false;
            setSelected("");
            setSearch(value.trim());
            setScanning(false);
            return true;
          }}
        />
      )}
    </section>
  );
}
