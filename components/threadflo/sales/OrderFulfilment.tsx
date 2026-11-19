"use client";
import { useEffect, useState, useRef, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import {
  type SalesOrder,
  type SalesOrderLine,
} from "@/lib/threadflo/sales-order";
import {
  orderInvoiceLines,
  orderQuantityLabel,
  type OrderFulfilment,
  type OrderItemMatch,
} from "@/lib/threadflo/sales-order-fulfilment";
import { newSaleDocument } from "@/lib/threadflo/sales-document";
import { stagePiece, type RetailPiece } from "@/lib/threadflo/retail-workflow";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import type { VoucherLine } from "@/lib/threadflo/voucher-config";
import {
  ActionLink,
  Button,
  Sheet,
  TaskHeader,
  money,
  SearchInput,
  SelectionCheckbox,
} from "../ui";
import { PiecePicker } from "../retail/PiecePicker";
import {
  catalogueLine,
  lookupCatalogue,
  type CatalogueItem,
} from "./useSalesCatalogue";
import { useOrderOperation } from "./useOrderOperation";
import "./order-fulfilment.css";

const remaining = (line: SalesOrderLine) =>
  Math.max(0, line.quantity - line.invoiced - line.cancelled);
const dateLabel = (value: string) =>
  value
    ? new Date(`${value}T12:00:00`).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "";
async function read<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { cache: "no-store", signal });
  const body = await response.json();
  if (!response.ok) throw Error(body.error || "Could not load order items.");
  return body;
}

export function OrderDetails({
  order,
  scope,
  updated,
  locked = false,
  message = "",
  retry,
}: {
  order: SalesOrder;
  scope: string;
  updated: (order: SalesOrder) => void;
  locked?: boolean;
  message?: string;
  retry?: () => void;
}) {
  const router = useRouter(),
    [state, setState] = useState<OrderFulfilment | null>(null),
    [error, setError] = useState(""),
    [attempt, setAttempt] = useState(0);
  const [matching, setMatching] = useState<SalesOrderLine | null>(null),
    [invoice, setInvoice] = useState(false);
  const operation = useOrderOperation(
    `threadflo:order-fulfilment:v1:${scope}:${order.id}`,
    order.entity,
    order.id,
    (request, result) => {
      if (request.path === "/api/sales/visits") {
        localStorage.removeItem(
          `threadflo:order-invoice-selection:v1:${scope}:${order.id}`,
        );
        router.push(`/sales?visit=${result.id}`);
        return;
      }
      updated(result.order);
      setMatching(null);
      setAttempt((n) => n + 1);
    },
  );
  useEffect(() => {
    const c = new AbortController();
    setError("");
    void read<OrderFulfilment>(
      `/api/sales/orders/matches?entity=${order.entity}&order=${order.id}`,
      c.signal,
    )
      .then((value) => {
        if (!c.signal.aborted) setState(value);
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(e.message);
      });
    return () => c.abort();
  }, [order.entity, order.id, order.revision, attempt]);
  const ready = order.lines.filter((l) => l.kind === "ready"),
    custom = order.lines.filter((l) => l.kind === "custom");
  const unmatched = order.lines.filter(
    (line) =>
      remaining(line) > 0 &&
      !state?.matches.some(
        (m) => m.lineId === line.id && m.quantity > m.invoiced,
      ),
  );
  const available = (state?.matches || []).reduce(
    (sum, m) => sum + m.available,
    0,
  );
  const partiallyInvoiced =
    order.status === "open" && order.lines.some((line) => line.invoiced > 0);
  const orderLocked =
    locked || operation.busy || Boolean(operation.pending) || !operation.ready;
  const blocked = orderLocked || Boolean(error) || !state;
  if (invoice && state)
    return (
      <InvoiceSelection
        order={order}
        state={state}
        scope={scope}
        operation={operation}
        back={() => setInvoice(false)}
      />
    );
  const background = (
    <section
      className="so-screen so-details"
      data-figma-node={partiallyInvoiced ? "2188:24921" : "2188:23232"}
    >
      <TaskHeader layout="order" title="Order details" back="/sales/orders" />
      <div className="so-body">
        {message ? (
          <p role="alert">
            {message}
            {retry ? (
              <Button onClick={retry}>Check original order save</Button>
            ) : null}
          </p>
        ) : null}
        {error ? (
          <p role="alert">
            {error}
            <Button onClick={() => setAttempt((n) => n + 1)}>Retry</Button>
          </p>
        ) : !state ? (
          <p role="status">Checking order items…</p>
        ) : null}
        {operation.error ? <p role="alert">{operation.error}</p> : null}
        {operation.pending ? (
          <div role="status">
            <p>Check the original request before making another change.</p>
            <Button
              loading={operation.busy}
              onClick={() => void operation.run()}
            >
              Check original request
            </Button>
          </div>
        ) : null}
        <header className="so-record-heading">
          <div>
            <h2>{order.reference}</h2>
            <span>
              {order.status === "open"
                ? partiallyInvoiced
                  ? "Partially invoiced"
                  : "Open"
                : order.status === "completed"
                  ? "Completed"
                  : "Cancelled"}
            </span>
          </div>
          <p>
            {order.customer.name}
            {order.customer.phone
              ? ` · •••• ${order.customer.phone.slice(-4)}`
              : ""}
          </p>
          {order.neededBy ? (
            <small>Requested {dateLabel(order.neededBy)}</small>
          ) : null}
        </header>
        {partiallyInvoiced && state ? (
          <OrderProgress order={order} state={state} />
        ) : (
          <>
            <div className="so-section-heading">
              <h2>Items</h2>
              <span>{orderQuantityLabel(order.lines, true)} ordered</span>
            </div>
            {ready.length ? (
              <button
                className="so-line so-ready-line"
                disabled={blocked || order.status !== "open"}
                onClick={() =>
                  setMatching(
                    ready.find(
                      (l) =>
                        remaining(l) > 0 &&
                        l.quantity - l.cancelled >
                          (state?.matches
                            .filter((m) => m.lineId === l.id)
                            .reduce((sum, m) => sum + m.quantity, 0) || 0),
                    ) || ready[0],
                  )
                }
              >
                <span className="so-neutral-preview">
                  {orderQuantityLabel(ready, true)}
                </span>
                <span className="so-line-description">
                  <strong>Ready-made</strong>
                  <small>
                    {ready.length} designs · {orderQuantityLabel(ready)}
                  </small>
                  <small>
                    {ready.every((l) =>
                      state?.matches.some(
                        (m) => m.lineId === l.id && m.available > 0,
                      ),
                    )
                      ? "Available now · invoice separately"
                      : "Not reserved"}
                  </small>
                </span>
                <span>
                  <strong>
                    {money(
                      ready.reduce(
                        (s, l) => s + l.quantity * l.estimatedRate,
                        0,
                      ),
                    )}
                  </strong>
                </span>
              </button>
            ) : null}
            {custom.map((line) => {
              const matches =
                state?.matches.filter((m) => m.lineId === line.id) || [];
              return (
                <button
                  className="so-line"
                  key={line.id}
                  disabled={
                    blocked || order.status !== "open" || !remaining(line)
                  }
                  onClick={() => setMatching(line)}
                >
                  <span className="so-neutral-preview">REF</span>
                  <span className="so-line-description">
                    <strong>{line.name}</strong>
                    <small>
                      {matches.length
                        ? matches
                            .map(
                              (m) =>
                                `${m.snapshot.actual.code} · ${m.quantity} ${line.unit}`,
                            )
                            .join(", ")
                        : `${line.colour ? line.colour + " · " : ""}${line.quantity} ${line.unit}`}
                    </small>
                    <small>
                      {matches.length
                        ? `Matched to ${line.code || "reference"}`
                        : line.fulfilment === "Make"
                          ? "Needs Production"
                          : line.fulfilment === "Source"
                            ? "Awaiting item"
                            : "Later"}
                    </small>
                  </span>
                  <span>
                    <strong>{money(line.quantity * line.estimatedRate)}</strong>
                  </span>
                </button>
              );
            })}
            <button
              className="so-summary-row"
              disabled={blocked || !available || order.status !== "open"}
              onClick={() => setInvoice(true)}
            >
              <span>
                <small>INVOICE ELIGIBILITY</small>
                <span>
                  {orderQuantityLabel(
                    (state?.matches || []).map((m) => ({
                      quantity: m.available,
                      unit:
                        order.lines.find((l) => l.id === m.lineId)?.unit ||
                        "pcs",
                    })),
                  )}{" "}
                  can be selected
                </span>
              </span>
              <span>Select ›</span>
            </button>
            <div className="so-summary-row">
              <span>
                <small>ALREADY INVOICED</small>
                <span>
                  {orderQuantityLabel(
                    order.lines.map((l) => ({
                      unit: l.unit,
                      quantity: l.invoiced,
                    })),
                    true,
                  )}{" "}
                  of {orderQuantityLabel(order.lines)}
                </span>
              </span>
            </div>
            {state?.invoices.map((item) => (
              <Link
                className="so-summary-row"
                href={`/sales?visit=${item.id}`}
                key={item.id}
              >
                <span>{item.reference}</span>
                <span>{money(item.total)} ›</span>
              </Link>
            ))}
          </>
        )}
      </div>
      {order.status === "open" ? (
        <footer className="so-footer">
          <strong>
            {order.reference} ·{" "}
            {orderQuantityLabel(
              order.lines.map((l) => ({
                unit: l.unit,
                quantity: remaining(l),
              })),
            )}{" "}
            {partiallyInvoiced ? "remaining" : "not yet invoiced"}
          </strong>
          {available ? (
            <Button
              variant="primary"
              disabled={blocked}
              onClick={() => setInvoice(true)}
            >
              {partiallyInvoiced ? "Invoice remaining items" : "Create invoice"}
            </Button>
          ) : unmatched.some(
              (l) => l.kind === "custom" && l.fulfilment === "Make",
            ) ? (
            <ActionLink
              variant="primary"
              href={`/production?section=orders&sourceOrder=${order.id}&entity=${order.entity}`}
            >
              Start production
            </ActionLink>
          ) : (
            <Button
              variant="primary"
              disabled={blocked || !state || !unmatched.length}
              onClick={() => setMatching(unmatched[0])}
            >
              Choose received item
            </Button>
          )}
          <small>
            {partiallyInvoiced
              ? "Prior invoice is preserved · no automatic replacement work"
              : available
                ? "Stock and prices will be checked at invoice issue"
                : "Sales Order saved · no stock moved"}
          </small>
        </footer>
      ) : null}
    </section>
  );
  return matching ? (
    <MatchItem
      background={background}
      order={order}
      line={matching}
      state={state}
      disabled={blocked}
      submitting={operation.busy}
      message={operation.error}
      retry={operation.pending ? () => void operation.run() : undefined}
      close={() => setMatching(null)}
      confirm={(stock, qty, colour) =>
        void operation.run({
          path: "/api/sales/orders/matches",
          body: {
            entity: order.entity,
            order: order.id,
            revision: order.revision,
            operation: crypto.randomUUID(),
            request: {
              action: "match",
              lineId: matching.id,
              stockId: stock,
              quantity: qty,
              pieceColour: colour,
            },
          },
        })
      }
    />
  ) : (
    background
  );
}

/** 24921: progress is based on issued invoice links, never a saved proposal. */
function OrderProgress({
  order,
  state,
}: {
  order: SalesOrder;
  state: OrderFulfilment;
}) {
  const outstanding = order.lines.filter((line) => remaining(line) > 0);
  return (
    <>
      <div className="so-section-heading">
        <h2>Order progress</h2>
        <span>{orderQuantityLabel(order.lines, true)} ordered</span>
      </div>
      {state.invoices.map((invoice) => (
        <Link
          className="so-progress-invoice"
          href={`/sales?visit=${invoice.id}`}
          key={invoice.id}
        >
          <span>
            <strong>
              {invoice.reference} · {orderQuantityLabel(invoice.items || [])}{" "}
              invoiced
            </strong>
            <small>
              {invoice.items
                ?.map(
                  (item) =>
                    `${item.kind === "custom" ? item.code : item.name} × ${item.quantity}`,
                )
                .join(" · ") || "View issued invoice"}
            </small>
          </span>
          <span>View ›</span>
        </Link>
      ))}
      <div className="so-outstanding">
        <strong>
          Remaining ·{" "}
          {orderQuantityLabel(
            outstanding.map((line) => ({
              quantity: remaining(line),
              unit: line.unit,
            })),
          )}
        </strong>
        <small>
          {outstanding
            .map((line) => `${line.name} × ${remaining(line)}`)
            .join(" · ")}
        </small>
        <small>
          Quote value{" "}
          {money(
            outstanding.reduce(
              (sum, line) => sum + remaining(line) * line.estimatedRate,
              0,
            ),
          )}{" "}
          · current availability rechecked
        </small>
      </div>
      <div className="so-summary-row">
        <span>
          <small>ORDER STATUS</small>
          <span>
            {orderQuantityLabel(
              order.lines.map((line) => ({
                quantity: line.invoiced,
                unit: line.unit,
              })),
              true,
            )}{" "}
            invoiced ·{" "}
            {orderQuantityLabel(
              outstanding.map((line) => ({
                quantity: remaining(line),
                unit: line.unit,
              })),
              true,
            )}{" "}
            remaining ·{" "}
            {orderQuantityLabel(
              order.lines.map((line) => ({
                quantity: line.cancelled,
                unit: line.unit,
              })),
              true,
            )}{" "}
            cancelled
          </span>
        </span>
      </div>
    </>
  );
}

function MatchItem({
  background,
  order,
  line,
  state,
  disabled,
  submitting,
  message,
  retry,
  close,
  confirm,
}: {
  background: React.ReactNode;
  order: SalesOrder;
  line: SalesOrderLine;
  state: OrderFulfilment | null;
  disabled: boolean;
  submitting: boolean;
  message: string;
  retry?: () => void;
  close: () => void;
  confirm: (stock: string, quantity: number, colour: string) => void;
}) {
  const boot = useWorkspaceBootstrap();
  const locations = useMemo(
    () =>
      boot.data?.locations.filter(
        (l) => l.company_entity_id === order.entity,
      ) || [],
    [boot.data?.locations, order.entity],
  );
  const [location, setLocation] = useState(locations[0]?.id || ""),
    [query, setQuery] = useState(""),
    [items, setItems] = useState<CatalogueItem[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(true),
    [attempt, setAttempt] = useState(0),
    [cursor, setCursor] = useState(0),
    [next, setNext] = useState<number | null>(null);
  const [chosen, setChosen] = useState<{
      item: CatalogueItem;
      line: VoucherLine;
    } | null>(null),
    [piece, setPiece] = useState<VoucherLine | null>(null);
  const allocated =
    state?.matches
      .filter((m) => m.lineId === line.id)
      .reduce((sum, m) => sum + m.quantity, 0) || 0;
  const max = Math.max(0, line.quantity - line.cancelled - allocated),
    [qty, setQty] = useState(Math.min(1, max));
  useEffect(() => {
    if (!location && locations.length) setLocation(locations[0].id);
  }, [location, locations]);
  useEffect(() => {
    if (!location) {
      setBusy(false);
      return;
    }
    const c = new AbortController();
    setBusy(true);
    setError("");
    const timer = setTimeout(
      () => {
        void read<{ items: CatalogueItem[]; next?: number | null }>(
          `/api/sales/catalogue?${new URLSearchParams({ entity: order.entity, location, q: query, cursor: String(cursor), ...(line.kind === "ready" ? { ids: line.productId || "" } : {}) })}`,
          c.signal,
        )
          .then((body) => {
            if (!c.signal.aborted) {
              const rows = body.items.filter(
                (i) => line.kind !== "ready" || i.product.id === line.productId,
              );
              setItems((old) =>
                cursor
                  ? Array.from(
                      new Map(
                        [...old, ...rows].map((row) => [row.product.id, row]),
                      ).values(),
                    )
                  : rows,
              );
              setNext(body.next ?? null);
            }
          })
          .catch((e) => {
            if (!c.signal.aborted) setError(e.message);
          })
          .finally(() => {
            if (!c.signal.aborted) setBusy(false);
          });
      },
      query ? 200 : 0,
    );
    return () => {
      clearTimeout(timer);
      c.abort();
    };
  }, [
    order.entity,
    location,
    query,
    line.kind,
    line.productId,
    attempt,
    cursor,
  ]);
  if (chosen && !piece)
    return (
      <>
        <div inert aria-hidden="true">
          {background}
        </div>
        <PiecePicker
          line={chosen.line}
          entity={order.entity}
          location={location}
          existing={[]}
          onSelect={(value) => setPiece(value)}
          onClose={() => setChosen(null)}
        />
      </>
    );
  if (!piece || !chosen)
    return (
      <section
        className="so-screen so-item-picker"
        data-figma-node="2188:23211"
      >
        <TaskHeader layout="order" title="Item master" onBack={close} />
        <div className="so-body">
          <h2>Choose an existing item</h2>
          {locations.length > 1 ? (
            <label className="so-location">
              Godown
              <select
                aria-label="Matching godown"
                value={location}
                onChange={(e) => {
                  setLocation(e.target.value);
                  setItems([]);
                  setCursor(0);
                }}
              >
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <SearchInput
            density="order"
            value={query}
            onChange={(value) => {
              setQuery(value);
              setItems([]);
              setCursor(0);
            }}
            placeholder="Search items or code"
          />
          {error ? (
            <p role="alert">
              {error}
              <Button onClick={() => setAttempt((n) => n + 1)}>Retry</Button>
            </p>
          ) : null}
          {busy ? <p role="status">Checking received items…</p> : null}
          {!busy && !error && !items.some((item) => item.stock.here > 0) ? (
            <p>
              {location
                ? "No matching items."
                : "No authorised godown is available for matching."}
            </p>
          ) : null}
          {max <= 0 ? (
            <p>All requested quantities are already matched.</p>
          ) : (
            items
              .filter((item) => item.stock.here > 0)
              .map((item) => (
                <button
                  className="so-master-choice"
                  disabled={disabled}
                  key={item.product.id}
                  onClick={() => setChosen({ item, line: catalogueLine(item) })}
                >
                  <strong>
                    {item.line.code || "Code not set"} · {item.line.name}
                  </strong>
                  <small>
                    {item.stock.here} {item.line.unit} ·{" "}
                    {locations.find((l) => l.id === location)?.name} · Available
                  </small>
                  <span>Select item ›</span>
                </button>
              ))
          )}
          {next !== null ? (
            <Button disabled={busy} onClick={() => setCursor(next)}>
              Load more items
            </Button>
          ) : null}
        </div>
        <footer className="so-picker-footer">
          Showing available items at{" "}
          {locations.find((l) => l.id === location)?.name}
        </footer>
      </section>
    );
  return (
    <>
      <div inert aria-hidden="true">
        {background}
      </div>
      <Sheet
        className="so-finished-item-sheet"
        title="Finished item"
        onClose={close}
        paused={submitting}
      >
        <div className="so-edit-fields">
          <small className="so-caption">
            For {order.reference} · {line.name}
          </small>
          {message ? <p role="alert">{message}</p> : null}
          {retry ? (
            <Button loading={submitting} onClick={retry}>
              Check original request
            </Button>
          ) : null}
          <div className="so-match-choice">
            <span className="so-neutral-preview">
              {chosen.item.line.code.slice(0, 2) || "EX"}
            </span>
            <div>
              <strong>
                {chosen.item.line.code} · {chosen.item.line.name}
              </strong>
              <small>
                {qty} {line.unit} ·{" "}
                {locations.find((l) => l.id === location)?.name}
              </small>
            </div>
          </div>
          {max > 1 && !piece.pieceSerialized ? (
            <label>
              Quantity
              <input
                aria-label="Match quantity"
                type="number"
                min="0.001"
                max={max}
                step="any"
                value={qty}
                onChange={(e) => setQty(Number(e.target.value))}
              />
            </label>
          ) : null}
          <Button
            variant="primary"
            loading={submitting}
            disabled={disabled || qty <= 0 || qty > max}
            onClick={() =>
              confirm(
                String(piece.stockId),
                qty,
                String(piece.pieceColour || ""),
              )
            }
          >
            Use this item
          </Button>
          <Button
            onClick={() => {
              setPiece(null);
              setChosen(null);
            }}
          >
            Choose another item
          </Button>
        </div>
      </Sheet>
    </>
  );
}

function InvoiceSelection({
  order,
  state,
  scope,
  operation,
  back,
}: {
  order: SalesOrder;
  state: OrderFulfilment;
  scope: string;
  operation: ReturnType<typeof useOrderOperation>;
  back: () => void;
}) {
  const boot = useWorkspaceBootstrap(),
    auth = useAuth();
  const locations = Array.from(
    new Set(
      state.matches.filter((m) => m.available > 0).map((m) => m.locationId),
    ),
  );
  const selectionKey = `threadflo:order-invoice-selection:v1:${scope}:${order.id}`;
  const [retained] = useState(() => {
    try {
      const value = JSON.parse(localStorage.getItem(selectionKey) || "null");
      return value?.revision === order.revision &&
        locations.includes(value.location) &&
        value.selected &&
        typeof value.selected === "object"
        ? value
        : null;
    } catch {
      return null;
    }
  });
  const [location, setLocation] = useState<string>(
      retained?.location || locations[0] || "",
    ),
    [selected, setSelected] = useState<Record<string, number>>(
      retained?.selected || {},
    ),
    [error, setError] = useState(""),
    [preparing, setPreparing] = useState(false);
  const preparingLock = useRef(false),
    live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(
        selectionKey,
        JSON.stringify({ revision: order.revision, location, selected }),
      );
    } catch {
      setError("Could not retain invoice quantities on this device.");
    }
  }, [selectionKey, order.revision, location, selected]);
  const matches = state.matches.filter(
      (m) => m.locationId === location && m.available > 0,
    ),
    quantity = matches.reduce((s, m) => s + (selected[m.id] || 0), 0);
  const quantities = matches.map((m) => ({
    quantity: selected[m.id] || 0,
    unit: order.lines.find((l) => l.id === m.lineId)?.unit || "pcs",
  }));
  const selectionIssue = Object.entries(selected).some(([id, qty]) => {
    const match = matches.find((m) => m.id === id);
    return (
      qty !== 0 &&
      (!match || !Number.isFinite(qty) || qty < 0 || qty > match.available)
    );
  });
  const quote = state.matches.reduce(
    (s, m) =>
      s +
      (selected[m.id] || 0) *
        (order.lines.find((l) => l.id === m.lineId)?.estimatedRate || 0),
    0,
  );
  const blocked =
    preparing ||
    operation.busy ||
    Boolean(operation.pending) ||
    !operation.ready;
  async function checkout() {
    if (!boot.data || !auth.user || blocked || preparingLock.current) return;
    preparingLock.current = true;
    setPreparing(true);
    setError("");
    try {
      const chosen = matches.filter((m) => (selected[m.id] || 0) > 0),
        actuals = new Map<string, VoucherLine>();
      // Each source stock is reloaded. The user still reviews rates and GST before issue.
      await Promise.all(
        chosen.map(async (match) => {
          const [catalogue, pieces] = await Promise.all([
            lookupCatalogue(order.entity, location, { ids: [match.productId] }),
            read<{ pieces: RetailPiece[] }>(
              `/api/sales/pieces?${new URLSearchParams({ entity: order.entity, location, product: match.productId, stock: match.stockId })}`,
            ),
          ]);
          const item = catalogue.find((i) => i.product.id === match.productId),
            piece = pieces.pieces.find((p) => p.id === match.stockId);
          if (!item || !piece)
            throw Error(
              "This actual item is no longer available. Reload the order.",
            );
          actuals.set(match.id, {
            ...stagePiece(
              catalogueLine(item),
              piece,
              [],
              match.snapshot.actual.pieceColour,
            ),
            stockQuantity: piece.quantity,
          });
        }),
      );
      if (!live.current) return;
      const lines = orderInvoiceLines(
        order,
        state,
        chosen.map((m) => ({ matchId: m.id, quantity: selected[m.id] })),
        actuals,
      );
      const document = newSaleDocument(
        { ...boot.data, activeEntityId: order.entity },
        auth.user.id,
      );
      Object.assign(document.h, {
        sourceOrderId: order.id,
        sourceOrderRevision: order.revision,
        sourceOrderReference: order.reference,
        party: order.customer.id,
        customer_name: order.customer.name,
        mobile: order.customer.phone,
        customer_context: "staff",
        godown: location,
        from: location,
        tax_inclusive: true,
      });
      document.lines = lines.map((line) => ({ ...line, handover: "Take now" }));
      const now = new Date().toISOString(),
        visit: SalesVisit = {
          id: document.id,
          revision: 0,
          status: "active",
          createdAt: now,
          updatedAt: now,
          operator: auth.user.name || auth.user.email || "Staff",
          document,
          context: { buyingFor: "", age: "", occasion: "", budget: "" },
          reactions: {},
          requests: [],
          filters: {
            query: "",
            category: "",
            occasion: "",
            liked: false,
            maxPrice: "",
          },
          view: "bill",
          scroll: 0,
          payments: [],
          noPurchaseReason: "",
        };
      localStorage.setItem(
        `threadflo:sales:v3:${scope}:${visit.id}`,
        JSON.stringify(visit),
      );
      await operation.run({
        path: "/api/sales/visits",
        body: {
          id: visit.id,
          revision: 0,
          eventId: crypto.randomUUID(),
          action: "save",
          document: visit,
        },
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not prepare invoice.");
    } finally {
      preparingLock.current = false;
      if (live.current) setPreparing(false);
    }
  }
  return (
    <section
      className="so-screen so-invoice-selection"
      data-figma-node="2188:23281"
    >
      <TaskHeader layout="order" title="Invoice from order" onBack={back} />
      <div className="so-body">
        <div className="so-selection-heading">
          <strong>From {order.reference}</strong>
          <small>{order.customer.name} · select quantities to bill</small>
          <label>
            Selling from ·{" "}
            {locations.length === 1 ? (
              <span>
                {state.matches.find((m) => m.locationId === location)?.location}
              </span>
            ) : (
              <select
                aria-label="Invoice godown"
                disabled={blocked}
                value={location}
                onChange={(e) => {
                  if (Object.values(selected).some((q) => q > 0)) {
                    setError(
                      "Clear selected quantities before changing the selling location.",
                    );
                    return;
                  }
                  setLocation(e.target.value);
                }}
              >
                {locations.map((id) => (
                  <option key={id} value={id}>
                    {state.matches.find((m) => m.locationId === id)?.location}
                  </option>
                ))}
              </select>
            )}
          </label>
        </div>
        <div className="so-section-heading">
          <h2>Select items</h2>
          <span>
            {orderQuantityLabel(
              matches.map((m) => ({
                quantity: m.available,
                unit: order.lines.find((l) => l.id === m.lineId)?.unit || "pcs",
              })),
              true,
            )}{" "}
            available
          </span>
        </div>
        {matches.map((match) => {
          const requested = order.lines.find((l) => l.id === match.lineId)!;
          return (
            <div className="so-invoice-choice" key={match.id}>
              <SelectionCheckbox
                label={`Select ${requested.name}`}
                disabled={blocked}
                checked={(selected[match.id] || 0) > 0}
                onChange={(checked) =>
                  setSelected({
                    ...selected,
                    [match.id]: checked ? Math.min(1, match.available) : 0,
                  })
                }
              />
              <span>
                <strong>{requested.name}</strong>
                <small>
                  {(selected[match.id] || 0) > 0
                    ? `${requested.kind === "custom" ? match.snapshot.actual.code : [requested.colour, match.snapshot.actual.metadata.size].filter(Boolean).join(" / ") || match.snapshot.actual.code} · ${selected[match.id]} of ${match.available}`
                    : `${match.available} eligible · not selected`}
                </small>
              </span>
              <span>
                <strong>
                  {money(
                    requested.estimatedRate *
                      (selected[match.id] || match.available),
                  )}
                </strong>
                <span className="so-quantity-value">
                  <input
                    aria-label={`Invoice quantity for ${requested.name}`}
                    disabled={blocked}
                    type="number"
                    min="0"
                    max={match.available}
                    value={selected[match.id] || 0}
                    step="any"
                    onChange={(e) =>
                      setSelected({
                        ...selected,
                        [match.id]: Number(e.target.value),
                      })
                    }
                  />{" "}
                  {requested.unit}
                </span>
              </span>
            </div>
          );
        })}
        <p className="so-caption">
          Order quote is the starting price; review final rates
          <br />
          and tax in checkout.
        </p>
        {error || operation.error || selectionIssue ? (
          <p role="alert">
            {error ||
              operation.error ||
              "Review selected quantities against current availability."}
          </p>
        ) : null}
        {operation.pending ? (
          <Button loading={operation.busy} onClick={() => void operation.run()}>
            Check original request
          </Button>
        ) : null}
      </div>
      <footer className="so-footer">
        <strong>
          {orderQuantityLabel(quantities, true)} selected · quoted{" "}
          {money(quote)}
        </strong>
        <Button
          variant="primary"
          loading={operation.busy}
          disabled={blocked || quantity <= 0 || selectionIssue}
          onClick={() => void checkout()}
        >
          Continue to checkout
        </Button>
        <small>
          {orderQuantityLabel(
            order.lines.map((l) => ({
              unit: l.unit,
              quantity: Math.max(
                0,
                remaining(l) -
                  matches
                    .filter((m) => m.lineId === l.id)
                    .reduce((s, m) => s + (selected[m.id] || 0), 0),
              ),
            })),
          )}{" "}
          remain on {order.reference} after this invoice
        </small>
      </footer>
      <button className="sr-only" onClick={back}>
        Back to order
      </button>
    </section>
  );
}
