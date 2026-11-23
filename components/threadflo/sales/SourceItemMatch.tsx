"use client";
import { useEffect, useState } from "react";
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
    [bounded, setBounded] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setItems([]);
    setSelected("");
    void fetch(
      `/api/sales/fulfilment?${new URLSearchParams({ entity: order.entity, order: order.id, candidates: line.id })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (r) => {
        const b = await r.json();
        if (!r.ok) throw Error(b.error);
        if (!controller.signal.aborted) {
          setItems(b.pieces || []);
          setBounded(Boolean(b.hasMore));
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [order.entity, order.id, line.id, attempt]);
  const actual = items.find((p) => p.id === selected),
    place = (p: Actual) =>
      locations.find((l) => l.id === p.location_id)?.name || "Recorded godown";
  return (
    <section
      className="sales-v2-source-match"
      data-figma-node={review ? "2464:14422" : "2464:14390"}
    >
      <TaskHeader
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
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Code, design or barcode"
              />
            </label>
            {loading ? (
              <p role="status">Opening received items…</p>
            ) : error ? (
              <div role="alert">
                {error}
                <Button onClick={() => setAttempt((n) => n + 1)}>Retry</Button>
              </div>
            ) : null}
            {items
              .filter((p) =>
                `${p.name} ${p.code} ${p.barcode || ""}`
                  .toLowerCase()
                  .includes(search.trim().toLowerCase()),
              )
              .map((item) => (
                <button
                  key={item.id}
                  className="sales-v2-source-option"
                  aria-pressed={item.id === selected}
                  disabled={locked}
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
              <p>No eligible Purchase receipts yet.</p>
            ) : null}
            {bounded ? (
              <p>
                First 100 received items shown. Review the Purchase receipt
                before continuing.
              </p>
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
          disabled={locked || !actual}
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
