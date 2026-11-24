"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { Button, Sheet, TaskHeader, money } from "../ui";
import type { SalesOrder } from "@/lib/threadflo/sales-order";
import {
  matchesOrderPiece,
  readyOrderQuantities,
} from "@/lib/threadflo/sales-fulfilment";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import { accountingToday } from "@/lib/threadflo/accounting-date";
import { lookupCatalogue, catalogueLine } from "./useSalesCatalogue";
import { OrderAdvanceLedger, type OrderAdvance } from "./OrderAdvanceLedger";
import { SourceItemMatch } from "./SourceItemMatch";
import "./sales-v2.css";
type Piece = {
  id: string;
  product_id: string;
  location_id: string;
  barcode: string | null;
  quantity: number;
  colour: string;
  size?: string;
  revision: number;
  allocated_line: string | null;
  name: string;
  code: string;
  availability?: string;
};
type State = {
  version: number;
  order: SalesOrder;
  preference: "together" | "partial";
  revision: number;
  pieces: Piece[];
  hasMore: boolean;
  reservations: { stock_id: string; line_id: string; quantity: number }[];
  invoices: {
    visitId: string;
    lineId: string;
    quantity: number;
    reference: string;
  }[];
  advances: OrderAdvance[];
  advanceUsage: {
    id: string;
    advanceId: string;
    visitId: string;
    amount: number;
    reference: string;
    date: string;
  }[];
};
type Intent = {
  entity: string;
  order: string;
  operation: string;
  request: {
    action: string;
    orderRevision: number;
    revision: number;
    preference?: string;
    pieces?: {
      stockId: string;
      lineId: string;
      quantity: number;
      barcode: string | null;
      revision: number;
    }[];
  };
};
export function SalesOrderFulfilment() {
  const auth = useAuth(),
    boot = useWorkspaceBootstrap(),
    params = useSearchParams();
  return (
    <SalesOrderFulfilmentWorkspace
      key={`${auth.user?.businessId}:${auth.user?.id}:${params.get("entity") || boot.data?.activeEntityId}:${params.get("id") || ""}`}
    />
  );
}
function SalesOrderFulfilmentWorkspace() {
  const auth = useAuth(),
    boot = useWorkspaceBootstrap(),
    params = useSearchParams(),
    router = useRouter(),
    id = params.get("id") || "",
    entity = params.get("entity") || boot.data?.activeEntityId || "",
    key = `threadflo:so-fulfilment:v1:${auth.user?.businessId}:${auth.user?.id}:${entity}:${id}`;
  const [state, setState] = useState<State | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [pending, setPending] = useState<Intent | null>(null),
    [attempt, setAttempt] = useState(0),
    [sheet, setSheet] = useState<"preference" | "pieces" | "review" | null>(
      null,
    ),
    [selected, setSelected] = useState<Record<string, string>>({}),
    [purpose, setPurpose] = useState<"reserve" | "invoice">("reserve"),
    [barcode, setBarcode] = useState(""),
    [barcodeLine, setBarcodeLine] = useState(""),
    [barcodeState, setBarcodeState] = useState("empty"),
    [barcodeMessage, setBarcodeMessage] = useState("");
  const lock = useRef(false),
    alive = useRef(true),
    lookupSequence = useRef(0);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!entity || !auth.user) return;
    const controller = new AbortController();
    setError("");
    setState(null);
    setSelected({});
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "null");
      if (saved) {
        if (saved.entity !== entity || saved.order !== id) throw Error();
        setPending(saved);
      } else setPending(null);
    } catch {
      setError(
        "Could not recover the original fulfilment request. Nothing new can be submitted.",
      );
      setBusy(true);
      return;
    }
    void fetch(
      `/api/sales/fulfilment?${new URLSearchParams({ entity, order: id })}`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok) throw Error(body.error);
        if (!controller.signal.aborted) setState(body);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [entity, id, auth.user, key, attempt]);
  const order = state?.order,
    open =
      order?.lines.reduce(
        (n, l) => n + Math.max(0, l.quantity - l.invoiced - l.cancelled),
        0,
      ) || 0,
    ready = order
      ? Object.values(
          readyOrderQuantities(order.lines, state?.pieces || []),
        ).reduce((n, q) => n + q, 0)
      : 0,
    locked = busy || Boolean(pending) || order?.status !== "open";
  async function send(intent: Intent) {
    const response = await fetch("/api/sales/fulfilment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(intent),
      }),
      body = await response.json();
    if (!alive.current) return;
    if (!response.ok) {
      if (body.outcome === "not_applied") {
        localStorage.removeItem(key);
        setPending(null);
      }
      if (body.outcome === "not_applied" && /piece|revision|variant|article|already held/.test(body.error || "")) {
        setSelected({});
        setBarcodeState("stale");
        setBarcodeMessage("Stale result. The piece or order changed. Look up the barcode again.");
        try {
          const fresh = await fetch(`/api/sales/fulfilment?${new URLSearchParams({ entity, order: id })}`, { cache: "no-store" });
          if (fresh.ok && alive.current) setState(await fresh.json());
        } catch { /* Keep the authoritative refusal visible if refresh fails. */ }
      }
      throw Error(body.error || "Check the original operation.");
    }
    localStorage.removeItem(key);
    setPending(null);
    setState(body);
    setSelected({});
    setSheet(null);
    if (params.get("view") === "source")
      router.replace(`/sales/orders/fulfilment?id=${id}&entity=${entity}`);
  }
  async function commit(request: Intent["request"]) {
    if (lock.current || !state) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const intent = {
        entity,
        order: id,
        operation: crypto.randomUUID(),
        request,
      };
      localStorage.setItem(key, JSON.stringify(intent));
      setPending(intent);
      await send(intent);
    } catch (e) {
      setSheet(null);
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function recover(retry = false) {
    if (lock.current || !pending) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(
          `/api/sales/fulfilment?${new URLSearchParams({ entity, order: id, operation: pending.operation })}`,
          { cache: "no-store" },
        ),
        body = await response.json();
      if (!alive.current) return;
      if (!response.ok) throw Error(body.error);
      if (body.result) {
        localStorage.removeItem(key);
        setPending(null);
        setState(body.result);
      } else if (retry && body.confirmedAbsent) await send(pending);
      else
        setError("No committed result found. Retry keeps this same operation.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function choose(action: "reserve" | "invoice") {
    setPurpose(action);
    setSelected({});
    setBarcode("");
    setBarcodeLine(state?.order.lines.find((line) => line.kind === "ready" && line.quantity > line.invoiced + line.cancelled)?.id || "");
    setBarcodeState("empty");
    setBarcodeMessage("");
    setSheet("pieces");
  }
  async function lookupBarcode() {
    if (!barcode.trim() || !barcodeLine || locked) return;
    const sequence = ++lookupSequence.current;
    setBarcodeState("searching");
    setBarcodeMessage("Searching for exact piece…");
    try {
      const response = await fetch(`/api/sales/fulfilment?${new URLSearchParams({ entity, order: id, line: barcodeLine, barcode: barcode.trim() })}`, { cache: "no-store" });
      const body = await response.json();
      if (!alive.current || sequence !== lookupSequence.current) return;
      if (!response.ok) {
        setBarcodeState(response.status === 403 ? "permission_denied" : "error");
        setBarcodeMessage(body.error || "Barcode lookup unavailable. Try again.");
        return;
      }
      setBarcodeState(body.status);
      const messages: Record<string, string> = {
        exact_match: "Exact match. Select the piece below. Availability is checked again when you reserve or invoice.",
        not_found: "Barcode not found in this branch.",
        not_eligible: body.reason === "barcode_not_unique" ? "This barcode identifies more than one piece. Use its unique physical-piece barcode." : "Not eligible for this order line. Check the product, colour and size.",
        unavailable: "Already reserved, sold or held from sale. Choose another piece.",
      };
      setBarcodeMessage(messages[body.status] || "Barcode lookup unavailable. Try again.");
      if (body.status === "exact_match" && body.piece) {
        setState((current) => current ? { ...current, pieces: [body.piece as Piece, ...current.pieces.filter((piece) => piece.id !== body.piece.id)] } : current);
      }
    } catch {
      if (alive.current && sequence === lookupSequence.current) {
        setBarcodeState("error");
        setBarcodeMessage("Barcode lookup unavailable. Try again.");
      }
    }
  }
  function selection() {
    return Object.entries(selected).flatMap(([stockId, lineId]) => {
      const p = state?.pieces.find((p) => p.id === stockId);
      return p
        ? [
            {
              stockId,
              lineId,
              quantity: Number(p.quantity),
              barcode: p.barcode,
              revision: p.revision,
            },
          ]
        : [];
    });
  }
  async function invoice() {
    if (!state || lock.current) return;
    const pieces = selection();
    if (!pieces.length) return;
    const locations = new Set(
      pieces.map(
        (p) => state.pieces.find((s) => s.id === p.stockId)!.location_id,
      ),
    );
    if (locations.size !== 1) {
      setError(
        "Create separate invoices for different selling godowns. No location is substituted.",
      );
      setSheet(null);
      return;
    }
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const location = [...locations][0],
        products = await lookupCatalogue(entity, location, {
          ids: [
            ...new Set(
              pieces.map(
                (p) => state.pieces.find((s) => s.id === p.stockId)!.product_id,
              ),
            ),
          ],
          taxDate: accountingToday(),
        }),
        visitId = crypto.randomUUID(),
        now = new Date().toISOString();
      if (!alive.current) return;
      const lines = pieces.map((piece) => {
        const stock = state.pieces.find((p) => p.id === piece.stockId)!,
          product = products.find((p) => p.product.id === stock.product_id);
        if (!product || product.line.priceKnown === false)
          throw Error(
            `${stock.name}: review its current price in Item Master.`,
          );
        return {
          ...catalogueLine(product),
          id: crypto.randomUUID(),
          pid: stock.product_id,
          qty: piece.quantity,
          stockId: stock.id,
          stockBarcode: stock.barcode || "",
          stockRevision: stock.revision,
          pieceColour: stock.colour,
          handover: "Collect later",
          handoverExplicit: true,
          sourceSalesOrderId: id,
          sourceSalesOrderLineId: piece.lineId,
          sourceSalesOrderRevision: state.order.revision,
          sourceMatchAcknowledged: true,
        };
      });
      const visit: SalesVisit = {
        id: visitId,
        revision: 0,
        status: "active",
        createdAt: now,
        updatedAt: now,
        operator: auth.user!.id,
        document: {
          id: visitId,
          form: "si",
          h: {
            date: accountingToday(),
            acc_date: accountingToday(),
            series: "MAIN",
            company_entity_id: entity,
            godown: location,
            party: state.order.customer.id,
            customer_name: state.order.customer.name,
            mobile: state.order.customer.phone,
            sale_type: "Retail",
            tax_inclusive: true,
            retail_workflow_version: 1,
            supply_mode: "pickup",
            seller_gstin:
              boot.data?.entities.find((e) => e.id === entity)?.gstin || "",
          },
          lines,
          conf: {},
          history: [],
        },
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
        view: "items",
        scroll: 0,
        payments: [],
        noPurchaseReason: "",
      };
      localStorage.setItem(
        `threadflo:sales:v3:${auth.user!.businessId}:${auth.user!.id}:${entity}:${visitId}`,
        JSON.stringify(visit),
      );
      router.push(`/sales?visit=${visitId}&checkout=1`);
    } catch (e) {
      setError((e as Error).message);
      setSheet(null);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  if (state && order && params.get("view") === "advance")
    return (
      <section className="sales-v2-fulfilment">
        {error ? (
          <p className="sales-v2-warning" role="alert">
            {error}
          </p>
        ) : null}
        {pending ? (
          <div className="sales-v2-warning">
            <Button disabled={busy} onClick={() => void recover()}>
              Check saved result
            </Button>
            <Button disabled={busy} onClick={() => void recover(true)}>
              Retry same operation
            </Button>
          </div>
        ) : null}
        <OrderAdvanceLedger
          order={order}
          advances={state.advances || []}
          usage={state.advanceUsage || []}
          revision={state.revision}
          locked={locked}
          busy={busy}
          commit={(request) => commit(request as Intent["request"])}
        />
      </section>
    );
  const sourceLine = order?.lines.find(
    (l) =>
      l.id === params.get("line") &&
      l.kind === "custom" &&
      l.fulfilment === "Source",
  );
  if (state && order && sourceLine && params.get("view") === "source")
    return (
      <section className="sales-v2-fulfilment">
        {error ? (
          <p className="sales-v2-warning" role="alert">
            {error}
          </p>
        ) : null}
        {pending ? (
          <div className="sales-v2-warning">
            <Button disabled={busy} onClick={() => void recover()}>
              Check saved result
            </Button>
            <Button disabled={busy} onClick={() => void recover(true)}>
              Retry same operation
            </Button>
          </div>
        ) : null}
        <SourceItemMatch
          key={sourceLine.id}
          order={order}
          line={sourceLine}
          locations={boot.data?.locations || []}
          busy={busy}
          locked={locked}
          onBack={() =>
            router.replace(`/sales/orders/fulfilment?id=${id}&entity=${entity}`)
          }
          commit={(actual) =>
            void commit({
              action: "matchPurchase",
              lineId: sourceLine.id,
              stockId: actual.id,
              barcode: actual.barcode,
              stockRevision: actual.revision,
              acknowledged: true,
              orderRevision: order.revision,
              revision: state.revision,
            } as Intent["request"])
          }
        />
      </section>
    );
  return (
    <section className="sales-v2-fulfilment">
      <TaskHeader
        title="Order fulfillment"
        back={`/sales/orders?id=${id}`}
        disabled={busy}
      />
      <div className="sales-v2-fulfilment-scroll">
        {error ? (
          <div role="alert" className="sales-v2-warning">
            {error}
            {!state ? (
              <Button disabled={busy} onClick={() => setAttempt((n) => n + 1)}>
                Retry
              </Button>
            ) : null}
          </div>
        ) : null}
        {pending ? (
          <div role="status" className="sales-v2-warning">
            Check the original request.
            <Button disabled={busy} onClick={() => void recover()}>
              Check saved result
            </Button>
            <Button disabled={busy} onClick={() => void recover(true)}>
              Retry same operation
            </Button>
          </div>
        ) : null}
        {!state && !error ? <p role="status">Opening fulfillment…</p> : null}
        {state && order ? (
          <>
            <div className="sales-v2-order-context">
              <h2>{order.reference}</h2>
              <small>
                {order.customer.name} ·{" "}
                {order.customer.phone
                  ? `•••• ${order.customer.phone.slice(-4)}`
                  : "No phone recorded"}
              </small>
              <small>
                {order.neededBy
                  ? `Needed by ${order.neededBy}`
                  : "No needed-by date"}
              </small>
            </div>
            <div className="sales-v2-order-metrics">
              <div>
                <strong>{open}</strong>
                <small>Ordered</small>
              </div>
              <div>
                <strong>{ready}</strong>
                <small>Ready now</small>
              </div>
              <div>
                <strong>{Math.max(0, open - ready)}</strong>
                <small>Awaiting work</small>
              </div>
            </div>
            <button
              className="sales-v2-delivery-preference"
              disabled={locked}
              onClick={() => setSheet("preference")}
            >
              <small>DELIVERY PREFERENCE</small>
              <span>
                {state.preference === "together"
                  ? "Deliver together"
                  : "Allow partial delivery"}
                <small>Change ›</small>
              </span>
            </button>
            <div className="sales-v2-section-title">
              <h2>Fulfilment</h2>
              <small>{open} pieces</small>
            </div>
            {order.lines
              .filter((l) => l.quantity > l.invoiced + l.cancelled)
              .map((line) => (
                <div className="sales-v2-fulfilment-line" key={line.id}>
                  <span>{line.quantity - line.invoiced - line.cancelled}</span>
                  <div>
                    <strong>{line.name}</strong>
                    <small>
                      {line.code} · {line.colour}
                    </small>
                    {line.fulfilment === "Source" ? (
                      <Link
                        className="sales-v2-text"
                        href={`/sales/orders/fulfilment?id=${id}&entity=${entity}&view=source&line=${line.id}`}
                      >
                        Match received item ›
                      </Link>
                    ) : null}
                    <small>
                      {line.fulfilment === "Ready"
                        ? "Confirm exact physical pieces"
                        : line.fulfilment === "Make"
                          ? "Production · received pieces only"
                          : line.fulfilment === "Source"
                            ? "Source through Purchase · match actual received article"
                            : "Not planned yet"}
                    </small>
                  </div>
                  <b>
                    {money(
                      (line.quantity - line.invoiced - line.cancelled) *
                        line.estimatedRate,
                    )}
                  </b>
                </div>
              ))}
            {state.reservations.length ? (
              <>
                <p className="sales-v2-caption">
                  {state.reservations.reduce(
                    (n, r) => n + Number(r.quantity),
                    0,
                  )}{" "}
                  pieces explicitly reserved.
                </p>
                <Button
                  variant="navigation"
                  disabled={locked}
                  onClick={() =>
                    void commit({
                      action: "release",
                      orderRevision: order.revision,
                      revision: state.revision,
                    })
                  }
                >
                  Release held pieces
                </Button>
              </>
            ) : (
              <p className="sales-v2-fulfilment-notice">
                Ready pieces are not reserved yet.
                <small>Stock is held only after an explicit reservation.</small>
              </p>
            )}
            <Link
              className="sales-v2-text"
              href={`/sales/orders/fulfilment?id=${id}&entity=${entity}&view=advance`}
            >
              Order advance ·{" "}
              {money(
                (state.advances || []).reduce(
                  (n, a) => n + Number(a.remaining),
                  0,
                ),
              )}{" "}
              available ›
            </Link>
            {state.invoices.map((invoice, i) => (
              <Link
                className="sales-v2-text"
                key={`${invoice.visitId}:${i}`}
                href={`/sales?visit=${invoice.visitId}`}
              >
                {invoice.reference} · {invoice.quantity} invoiced ›
              </Link>
            ))}
            {state.hasMore ? (
              <p role="status">
                More pieces are available. Use an exact barcode when choosing;
                availability totals shown here are bounded.
              </p>
            ) : null}
          </>
        ) : null}
      </div>
      {state && order ? (
        <footer className="sales-v2-fulfilment-footer">
          <strong>
            {order.reference} · {ready} ready · {Math.max(0, open - ready)}{" "}
            awaiting work
          </strong>
          <Button
            variant="primary"
            disabled={locked || !order.lines.some((line) => line.quantity > line.invoiced + line.cancelled)}
            onClick={() =>
              choose(
                state.preference === "together" && ready < open
                  ? "reserve"
                  : "invoice",
              )
            }
          >
            {ready <= 0 ? "Choose exact pieces" : state.preference === "together" && ready < open
              ? `Reserve ${ready} ready pieces`
              : `Invoice ${ready} ready pieces`}
          </Button>
          <small>
            {state.preference === "together"
              ? "Holding stock requires an explicit reservation."
              : "Uninvoiced quantities remain on this Sales Order."}
          </small>
        </footer>
      ) : null}
      {state && sheet === "preference" ? (
        <Sheet title="Delivery preference" onClose={() => setSheet(null)}>
          {(["together", "partial"] as const).map((preference) => (
            <Button
              key={preference}
              disabled={locked}
              onClick={() =>
                void commit({
                  action: "preference",
                  preference,
                  orderRevision: state.order.revision,
                  revision: state.revision,
                })
              }
            >
              {preference === "together"
                ? "Deliver together"
                : "Allow partial delivery"}
            </Button>
          ))}
        </Sheet>
      ) : null}
      {state && sheet === "pieces" ? (
        <Sheet title="Confirm exact pieces" onClose={() => { lookupSequence.current++; setSheet(null); }}>
          <form className="sales-v2-barcode" onSubmit={(event) => { event.preventDefault(); void lookupBarcode(); }}>
            <label htmlFor="ready-barcode-line">Ready order line</label>
            <select id="ready-barcode-line" value={barcodeLine} disabled={locked} onChange={(event) => { lookupSequence.current++; setBarcodeLine(event.target.value); setBarcodeState("empty"); setBarcodeMessage(""); }}>
              {state.order.lines.filter((line) => line.kind === "ready" && line.quantity > line.invoiced + line.cancelled).map((line, index) => <option key={line.id} value={line.id}>{index + 1}. {line.name} · {line.colour || "Any colour"} · {line.size || "Any size"}</option>)}
            </select>
            <label htmlFor="ready-piece-barcode">Piece barcode</label>
            <div className="sales-v2-barcode-entry">
              <input id="ready-piece-barcode" value={barcode} maxLength={120} autoComplete="off" placeholder="Scan or enter exact barcode" disabled={locked || !barcodeLine} onChange={(event) => { lookupSequence.current++; setBarcode(event.target.value); setBarcodeState("empty"); setBarcodeMessage(""); }} />
              <button type="submit" className="tf-button" disabled={locked || barcodeState === "searching" || !barcode.trim() || !barcodeLine}>Find piece</button>
            </div>
            <small role="status" data-barcode-state={barcodeState}>{barcodeMessage || (barcodeLine ? "Enter or scan the unique barcode on the physical piece." : "Barcode lookup applies to Ready order lines. Match Source items through Purchase.")}</small>
          </form>
          {state.pieces.map((piece) => {
            const candidates = state.order.lines.filter((line) =>
              matchesOrderPiece(line, piece),
            );
            if (!candidates.length) return null;
            return (
              <div className="sales-v2-fulfilment-piece" key={piece.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={Boolean(selected[piece.id])}
                    disabled={locked}
                    onChange={(e) => {
                      const line =
                        candidates.find((l) => l.id === selected[piece.id]) ||
                        candidates.find((l) => l.id === barcodeLine) || candidates[0];
                      if (line)
                        setSelected((old) => {
                          const next = { ...old };
                          if (e.target.checked) next[piece.id] = line.id;
                          else delete next[piece.id];
                          return next;
                        });
                    }}
                  />
                  <span>
                    <strong>{piece.name}</strong>
                    <small>
                      {piece.colour} · {piece.size || "Size not recorded"} · {Number(piece.quantity)} · {piece.barcode || "Lot"} ·{" "}
                      {boot.data?.locations.find(
                        (l) => l.id === piece.location_id,
                      )?.name || "Recorded godown"} · {piece.availability || "Available for selection"}
                    </small>
                  </span>
                </label>
                {selected[piece.id] && candidates.length > 1 ? (
                  <select
                    aria-label={`Order line for ${piece.barcode || piece.name}`}
                    value={selected[piece.id]}
                    onChange={(e) =>
                      setSelected((old) => ({
                        ...old,
                        [piece.id]: e.target.value,
                      }))
                    }
                    disabled={locked}
                  >
                    {candidates.map((line, i) => (
                      <option key={line.id} value={line.id}>
                        {i + 1}. {line.name} · {line.colour || "Any colour"} ·{" "}
                        {line.quantity - line.invoiced - line.cancelled}{" "}
                        remaining
                      </option>
                    ))}
                  </select>
                ) : null}
              </div>
            );
          })}
          <Button
            variant="primary"
            disabled={locked || !selection().length}
            onClick={() => setSheet("review")}
          >
            Review {purpose === "reserve" ? "reservation" : "invoice items"}
          </Button>
        </Sheet>
      ) : null}
      {state && sheet === "review" ? (
        <Sheet
          title={
            purpose === "reserve"
              ? "Review reservation"
              : "Review invoice items"
          }
          paused={busy}
          onClose={() => setSheet("pieces")}
        >
          <p>
            {selection().reduce((n, p) => n + p.quantity, 0)} pieces ·{" "}
            {order?.reference}
          </p>
          <small>
            {purpose === "reserve"
              ? "Holds these exact pieces. No invoice, stock deduction or money receipt."
              : "Opens checkout. Tax, price, location and stock are revalidated before issue. Handover remains separate."}
          </small>
          <Button
            variant="primary"
            disabled={locked}
            onClick={() =>
              purpose === "reserve"
                ? void commit({
                    action: "reserve",
                    pieces: selection(),
                    orderRevision: state.order.revision,
                    revision: state.revision,
                  })
                : void invoice()
            }
          >
            {purpose === "reserve"
              ? "Confirm reservation"
              : "Continue to invoice checkout"}
          </Button>
        </Sheet>
      ) : null}
    </section>
  );
}
