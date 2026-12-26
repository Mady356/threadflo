"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { useAuth } from "@/lib/auth";
import { useWorkspaceBootstrap } from "@/lib/workspace-bootstrap";
import { Button, TaskHeader } from "../ui";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import { accountingToday } from "@/lib/threadflo/accounting-date";
import { lookupCatalogue, catalogueLine } from "./useSalesCatalogue";
import { SalesAdvanceManagement } from "./SalesAdvanceManagement";
import { SourceItemMatch } from "./SourceItemMatch";
import { DeliveryPreferenceSheet } from "./DeliveryPreferenceSheet";
import { OrderInvoiceProgress } from "./OrderInvoiceProgress";
import { OrderPhysicalHandover } from "./OrderPhysicalHandover";
import { OrderFulfilmentSummary } from "./OrderFulfilmentSummary";
import { fulfilmentOverview } from "@/lib/threadflo/sales-fulfilment-overview";
import { bindReceiptPrice } from "@/lib/threadflo/sales-pricing";
import { sameQuantityUnit } from "@/lib/threadflo/quantity-unit";
import {
  loadOrderPiecePage,
  appendOrderPiecePage,
  type OrderPiecePage,
} from "@/lib/threadflo/sales-order-pieces";
import { readFulfilmentSource } from "@/lib/threadflo/sales-fulfilment-source";
import {
  suggestFulfilmentSelection,
  validFulfilmentSelection,
  type FulfilmentSelection,
} from "@/lib/threadflo/sales-fulfilment-selection";
import { OrderPieceSelection } from "./OrderPieceSelection";
import { HeldDeliveryChoice } from "./HeldDeliveryChoice";
import {
  FulfilmentStockConflict,
  type ConflictRecoveryView,
} from "./FulfilmentStockConflict";
import type { FulfilmentConflictPiece } from "@/lib/threadflo/sales-fulfilment-conflict";
import type { SalesOrderFulfilmentState } from "@/lib/threadflo/sales-fulfilment";
import {
  canClearFulfilmentRejection,
  validFulfilmentRecovery,
} from "@/lib/threadflo/sales-fulfilment-recovery";
import "./sales-v2.css";
type State = SalesOrderFulfilmentState;
type Intent = {
  entity: string;
  order: string;
  operation: string;
  request: {
    action: string;
    orderRevision: number;
    revision: number;
    preference?: string;
    releaseHeld?: boolean;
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
  if (params.get("view") === "progress")
    return (
      <OrderInvoiceProgress
        key={`${auth.user?.businessId}:${auth.user?.id}:${params.get("entity") || boot.data?.activeEntityId}:${params.get("id")}`}
        entity={params.get("entity") || boot.data?.activeEntityId || ""}
        id={params.get("id") || ""}
      />
    );
  if (params.get("view") === "handover")
    return (
      <OrderPhysicalHandover
        locations={boot.data?.locations || []}
        key={`${auth.user?.businessId}:${auth.user?.id}:${params.get("entity") || boot.data?.activeEntityId}:${params.get("id")}:${params.get("visit")}`}
        entity={params.get("entity") || boot.data?.activeEntityId || ""}
        id={params.get("id") || ""}
        visitId={params.get("visit") || ""}
      />
    );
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
    [sheet, setSheet] = useState<
      "preference" | "held-preference" | "pieces" | "review" | null
    >(null),
    [selected, setSelected] = useState<FulfilmentSelection>({}),
    [purpose, setPurpose] = useState<"reserve" | "invoice">("reserve");
  const [piecePage, setPiecePage] = useState<OrderPiecePage | null>(null),
    [pieceLoading, setPieceLoading] = useState(false),
    [pieceError, setPieceError] = useState("");
  const pieceRequest = useRef(0),
    choosePieces = useRef(params.get("choose") === "1"),
    openedSource = useRef<string | undefined>(undefined),
    openedChoice = useRef(false);
  const [recoveryView, setRecoveryView] = useState<ConflictRecoveryView>();
  const [conflict, setConflict] = useState<{
    original: FulfilmentConflictPiece[];
    revision: number;
  } | null>(null);
  const lock = useRef(false),
    alive = useRef(true);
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
    setRecoveryView(undefined);
    setPiecePage(null);
    setPieceError("");
    setPieceLoading(false);
    pieceRequest.current++;
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "null");
      if (saved) {
        if (!validFulfilmentRecovery(saved, entity, id)) throw Error();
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
        if (!controller.signal.aborted)
          setState(readFulfilmentSource(body, id, entity));
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [entity, id, auth.user, key, attempt]);
  const pieceState =
    state && piecePage
      ? {
          ...state,
          pieces: recoveryView
            ? [
                ...piecePage.pieces,
                ...state.pieces.filter(
                  (p) =>
                    selected[p.id] &&
                    !piecePage.pieces.some((row) => row.id === p.id),
                ),
              ]
            : piecePage.pieces,
          hasMore: piecePage.hasMore,
        }
      : state;
  const order = state?.order,
    locked =
      busy ||
      Boolean(pending) ||
      Boolean(state?.reservationReviewRequired) ||
      order?.status !== "open";
  async function send(intent: Intent, firstAttempt = false) {
    const response = await fetch("/api/sales/fulfilment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(intent),
      }),
      body = await response.json();
    if (!alive.current) return;
    if (!response.ok) {
      // A later permission/validation rejection cannot disprove an older
      // ambiguous commit. Retain that original identity through recovery.
      if (canClearFulfilmentRejection(firstAttempt, body.outcome)) {
        localStorage.removeItem(key);
        setPending(null);
        if (
          intent.request.action === "reserve" &&
          /exact piece changed or reserved|wrong order variant|held lot balance changed/i.test(
            body.error || "",
          ) &&
          state
        ) {
          setConflict({
            revision: intent.request.orderRevision,
            original: (intent.request.pieces || []).flatMap((p) => {
              const s = pieceState?.pieces.find((s) => s.id === p.stockId),
                line = state.order.lines.find((l) => l.id === p.lineId);
              return s && line
                ? [
                    {
                      id: s.id,
                      lineId: line.id,
                      quantity: p.quantity,
                      barcode: p.barcode,
                      revision: p.revision,
                      name: s.name,
                      colour: s.colour,
                      size: s.size || "",
                      unit: line.unit,
                      rate: s.retailPreset ?? null,
                      location:
                        boot.data?.locations.find((l) => l.id === s.location_id)
                          ?.name || "Original recorded godown",
                    },
                  ]
                : [];
            }),
          });
        }
      }
      throw Error(body.error || "Check the original operation.");
    }
    const confirmed = readFulfilmentSource(body, id, entity);
    localStorage.removeItem(key);
    setPending(null);
    // A match result must be re-read with its saved Purchase provenance before
    // showing the native matched state; do not flash an unverified empty match.
    setState(intent.request.action === "matchPurchase" ? null : confirmed);
    setAttempt((n) => n + 1);
    setSelected({});
    setSheet(null);
  }
  async function commit(request: Intent["request"]) {
    if (lock.current || !state || pending) return;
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
      await send(intent, true);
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
        const confirmed = readFulfilmentSource(body.result, id, entity);
        localStorage.removeItem(key);
        setPending(null);
        setState(confirmed);
        setAttempt((n) => n + 1);
      } else if (retry && body.confirmedAbsent === true) await send(pending);
      else
        setError("No committed result found. Retry keeps this same operation.");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  // Opened from checkout with "Choose pieces": show the piece list once.
  useEffect(() => {
    if (!state || openedChoice.current || !choosePieces.current) return;
    openedChoice.current = true;
    void choose("invoice");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  async function choose(
    action: "reserve" | "invoice",
    recovery?: {
      fresh: State;
      selected: FulfilmentSelection;
      view: ConflictRecoveryView;
    },
  ) {
    const source = recovery?.fresh || state;
    // "Invoice ready pieces" goes straight to checkout with every ready piece ticked.
    // The piece list opens only when asked for, or when the ready pieces need a choice.
    const direct = action === "invoice" && !recovery && !choosePieces.current;
    choosePieces.current = false;
    setRecoveryView(recovery?.view);
    setPurpose(action);
    setSheet(direct ? null : "pieces");
    setPiecePage(null);
    setPieceError("");
    if (!source) return;
    if (source.piecePagingVersion !== 1) {
      const suggested =
        recovery?.selected || suggestFulfilmentSelection(source, action);
      setSelected(suggested);
      if (direct) {
        if (validFulfilmentSelection(source, suggested, "invoice"))
          await invoice(source, suggested);
        else setSheet("pieces");
      }
      return;
    }
    const token = ++pieceRequest.current;
    setSelected(recovery?.selected || {});
    setPieceLoading(true);
    try {
      const page = await loadOrderPiecePage(entity, id, {
        orderRevision: source.order.revision,
        fulfilmentRevision: source.revision,
      });
      if (!alive.current || token !== pieceRequest.current) return;
      if (page.orderStatus !== "open" || page.reservationReviewRequired)
        throw Error(
          "This order allocation requires review before selecting stock.",
        );
      setPiecePage(page);
      const paged = { ...source, pieces: page.pieces, hasMore: page.hasMore },
        suggested =
          recovery?.selected || suggestFulfilmentSelection(paged, action);
      setSelected(suggested);
      if (direct) {
        // More pieces than one page holds, or nothing clear to suggest: let staff choose.
        if (!page.hasMore && validFulfilmentSelection(paged, suggested, "invoice")) {
          setPieceLoading(false);
          await invoice(paged, suggested);
        } else setSheet("pieces");
      }
    } catch (e) {
      if (alive.current && token === pieceRequest.current)
        setPieceError((e as Error).message);
    } finally {
      if (alive.current && token === pieceRequest.current)
        setPieceLoading(false);
    }
  }
  async function morePieces() {
    if (!state || !piecePage?.next || pieceLoading) return;
    const token = ++pieceRequest.current,
      original = piecePage;
    setPieceLoading(true);
    setPieceError("");
    try {
      const page = await loadOrderPiecePage(entity, id, {
        after: original.next!,
        snapshot: original.snapshot,
        orderRevision: original.orderRevision,
        fulfilmentRevision: original.fulfilmentRevision,
      });
      if (!alive.current || token !== pieceRequest.current) return;
      const combined = appendOrderPiecePage(original, page);
      if (combined.orderStatus !== "open" || combined.reservationReviewRequired)
        throw Error(
          "This order allocation requires review before selecting stock.",
        );
      setPiecePage(combined);
    } catch (e) {
      if (alive.current && token === pieceRequest.current)
        setPieceError((e as Error).message);
    } finally {
      if (alive.current && token === pieceRequest.current)
        setPieceLoading(false);
    }
  }
  function selection(chosen = selected, from = pieceState) {
    return Object.entries(chosen).flatMap(([stockId, choice]) => {
      const p = from?.pieces.find((p) => p.id === stockId);
      return p
        ? [
            {
              stockId,
              lineId: choice.lineId,
              quantity: choice.quantity,
              barcode: p.barcode,
              revision: p.revision,
            },
          ]
        : [];
    });
  }
  async function invoice(given?: State, chosen = selected) {
    const source = given || pieceState;
    if (!state || !source || lock.current || (!given && (pieceLoading || pieceError))) return;
    if (!validFulfilmentSelection(source, chosen, "invoice")) {
      setError(
        "Check the pieces and quantities before checkout.",
      );
      return;
    }
    const pieces = selection(chosen, source);
    if (!pieces.length) return;
    const locations = new Set(
      pieces.map(
        (p) => source.pieces.find((s) => s.id === p.stockId)!.location_id,
      ),
    );
    if (locations.size !== 1) {
      setError(
        "These pieces are in different godowns. Make a separate invoice for each godown.",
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
                (p) =>
                  source.pieces.find((s) => s.id === p.stockId)!.product_id,
              ),
            ),
          ],
          taxDate: accountingToday(),
        }),
        visitId = crypto.randomUUID(),
        now = new Date().toISOString();
      if (!alive.current) return;
      const lines = pieces.map((piece) => {
        const stock = source.pieces.find((p) => p.id === piece.stockId)!,
          product = products.find((p) => p.product.id === stock.product_id);
        if (!product)
          throw Error(
            `${stock.name}: review its current price in Item Master.`,
          );
        if (
          !stock.unit ||
          !state.order.lines.some(
            (l) =>
              l.id === piece.lineId && sameQuantityUnit(l.unit, stock.unit),
          )
        )
          throw Error(
            `${stock.name}: verify the original received quantity unit before invoicing.`,
          );
        return {
          ...bindReceiptPrice(catalogueLine(product), stock),
          id: crypto.randomUUID(),
          pid: stock.product_id,
          qty: piece.quantity,
          stockId: stock.id,
          stockBarcode: stock.barcode || "",
          stockRevision: stock.revision,
          pieceColour: stock.colour,
          pieceSize: stock.size || "",
          requestedColour: stock.colour,
          requestedSize: stock.size || "",
          unit: stock.unit,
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
  if (!state && params.get("view") === "advance")
    return (
      <section className="sales-v2-fulfilment sales-v2-order-invoices">
        <TaskHeader
          title="Order advance"
          back={`/sales/orders/fulfilment?id=${id}&entity=${entity}&view=progress`}
          backIcon="invoice-wholesale"
        />
        <div className="sales-v2-order-invoices-scroll">
          {error ? (
            <div role="alert">
              {error}
              <Button disabled={busy} onClick={() => setAttempt((n) => n + 1)}>
                Reload original advance ledger
              </Button>
            </div>
          ) : (
            <p role="status">Opening the advance…</p>
          )}
        </div>
      </section>
    );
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
        <SalesAdvanceManagement
          key={`${order.revision}:${state.revision}`}
          order={order}
          locked={
            busy ||
            Boolean(pending) ||
            !["owner", "admin", "manager"].includes(auth.user?.role || "")
          }
          busy={busy}
        />
      </section>
    );
  // A sourced order opens on its waiting page when choosing the received item is the next step,
  // and stays there after the item is matched so it can be invoiced from the same page.
  const nextStep = state && !params.get("view") ? fulfilmentOverview(state).action.href : undefined,
    nextSource = nextStep?.includes("&view=source&line=")
      ? nextStep.split("&line=")[1]?.split("&")[0]
      : undefined;
  if (nextSource && !openedSource.current) openedSource.current = nextSource;
  const sourceView = params.get("view") === "source" || (!params.get("view") && Boolean(openedSource.current)),
    sourceLineId = params.get("view") === "source" ? params.get("line") : openedSource.current;
  const sourceLine = order?.lines.find(
    (l) =>
      l.id === sourceLineId &&
      l.kind === "custom" &&
      l.fulfilment === "Source",
  );
  if (!state && params.get("view") === "source")
    return (
      <section className="sales-v2-fulfilment sales-v2-source-match source-order-native">
        <TaskHeader
          title="Sales Order"
          back={`/sales/orders?id=${id}`}
          backIcon="invoice"
        />
        <div className="source-order-scroll">
          {error ? (
            <div role="alert">
              {error}
              <Button
                disabled={busy}
                onClick={() => setAttempt((value) => value + 1)}
              >
                Retry
              </Button>
            </div>
          ) : (
            <p role="status">Opening the Sales Order…</p>
          )}
          {pending ? (
            <div role="status">
              We could not confirm this was saved. Check before doing it again.
              <Button disabled={busy} onClick={() => void recover()}>
                Check saved result
              </Button>
              <Button disabled={busy} onClick={() => void recover(true)}>
                Retry same operation
              </Button>
            </div>
          ) : null}
        </div>
      </section>
    );
  if (conflict)
    return (
      <FulfilmentStockConflict
        entity={entity}
        orderId={id}
        expectedRevision={conflict.revision}
        original={conflict.original}
        mode="reserve"
        orderReference={order?.reference}
        back={() => {
          setConflict(null);
          setAttempt((n) => n + 1);
        }}
        resume={(fresh, selection, view = {}) => {
          setState(fresh);
          setConflict(null);
          setError("");
          void choose("reserve", { fresh, selected: selection, view });
        }}
        hold={(fresh, chosen) => {
          // Hold the pieces that are still available; the missing one is simply left out.
          setState(fresh);
          setConflict(null);
          setError("");
          void commit({
            action: "reserve",
            pieces: selection(chosen, fresh),
            orderRevision: fresh.order.revision,
            revision: fresh.revision,
          });
        }}
      />
    );
  if (
    state &&
    order &&
    sourceLine &&
    sourceView &&
    sheet !== "pieces" &&
    sheet !== "review"
  )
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
          key={`${sourceLine.id}:${state.revision}`}
          order={order}
          line={sourceLine}
          locations={boot.data?.locations || []}
          busy={busy}
          locked={locked}
          advances={state.advances}
          matches={state.sourceMatches || []}
          pieces={state.pieces}
          onInvoice={() => void choose("invoice")}
          onBack={() =>
            router.replace(
              params.get("view") === "source"
                ? `/sales/orders/fulfilment?id=${id}&entity=${entity}&view=order`
                : "/sales/orders",
            )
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
    <section className="sales-v2-fulfilment sales-v2-fulfilment-overview">
      {sheet !== "pieces" && sheet !== "review" ? (
        <OrderFulfilmentSummary
          state={state}
          id={id}
          busy={busy}
          pending={Boolean(pending)}
          error={error}
          retry={() => setAttempt((n) => n + 1)}
          preference={() =>
            setSheet(
              state?.reservations.length && state.preference === "together"
                ? "held-preference"
                : "preference",
            )
          }
          choose={(action) => void choose(action)}
          recovery={
            pending ? (
              <div role="status" className="sales-v2-warning">
                Check the original request.
                <Button disabled={busy} onClick={() => void recover()}>
                  Check saved result
                </Button>
                <Button disabled={busy} onClick={() => void recover(true)}>
                  Retry same operation
                </Button>
              </div>
            ) : null
          }
        />
      ) : null}
      {state && sheet === "held-preference" ? (
        <HeldDeliveryChoice
          state={state}
          busy={busy}
          locked={locked}
          close={() => setSheet(null)}
          save={(releaseHeld) =>
            void commit({
              action: "preference",
              preference: "partial",
              ...(releaseHeld ? { releaseHeld: true } : {}),
              orderRevision: state.order.revision,
              revision: state.revision,
            })
          }
        />
      ) : null}
      {state && sheet === "preference" ? (
        <DeliveryPreferenceSheet
          orderReference={state.order.reference}
          key={`${state.order.revision}:${state.revision}`}
          preference={state.preference}
          locked={locked}
          busy={busy}
          close={() => setSheet(null)}
          save={(preference) =>
            void commit({
              action: "preference",
              preference,
              orderRevision: state.order.revision,
              revision: state.revision,
            })
          }
        />
      ) : null}
      {state && pieceState && (sheet === "pieces" || sheet === "review") ? (
        <OrderPieceSelection
          initialSearch={recoveryView}
          state={pieceState}
          purpose={purpose}
          selected={selected}
          setSelected={setSelected}
          back={() => {
            pieceRequest.current++;
            setPieceLoading(false);
            setSheet(null);
          }}
          busy={busy}
          locked={locked || pieceLoading || Boolean(pieceError)}
          error={pieceError || error}
          loading={pieceLoading}
          more={piecePage?.hasMore === true}
          loadMore={() => void morePieces()}
          retryPieces={
            pieceError
              ? () =>
                  void choose(
                    purpose,
                    recoveryView
                      ? { fresh: state, selected, view: recoveryView }
                      : undefined,
                  )
              : undefined
          }
          locations={boot.data?.locations || []}
          confirm={() => {
            if (
              pieceLoading ||
              pieceError ||
              !validFulfilmentSelection(pieceState, selected, purpose)
            )
              return;
            return purpose === "reserve"
              ? void commit({
                  action: "reserve",
                  pieces: selection(),
                  orderRevision: state.order.revision,
                  revision: state.revision,
                })
              : void invoice();
          }}
        />
      ) : null}
    </section>
  );
}
