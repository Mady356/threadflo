"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import type { SalesOrderFulfilmentState } from "@/lib/threadflo/sales-fulfilment";
import {
  orderHandoverGroups,
  validHandoverConfirmation,
} from "@/lib/threadflo/sales-handover";
import { fulfilmentQuantityText } from "@/lib/threadflo/sales-fulfilment-overview";
import { ActionLink, Button, Sheet, TaskHeader, money } from "../ui";
import { useSalesVisit } from "./useSalesVisit";
import { ExactPieceSelectionRow } from "./ExactPieceSelectionRow";
import { fulfilmentQuantityStep } from "@/lib/threadflo/sales-fulfilment-selection";

/** Native F12/F19/F26. Issuing, collecting money and physically handing over
 * remain different operations. A read-only confirmed placeholder cannot autosave. */
export function OrderPhysicalHandover({
  entity,
  id,
  visitId,
}: {
  entity: string;
  id: string;
  visitId: string;
}) {
  const [attempt, setAttempt] = useState(0);
  if (
    ![entity, id, visitId].every((value) =>
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        value,
      ),
    )
  )
    return (
      <section className="sales-v2-fulfilment sales-v2-physical-handover">
        <TaskHeader
          title="Record handover"
          back="/sales/orders"
          backIcon="invoice-wholesale"
        />
        <div className="sales-v2-physical-scroll">
          <p role="alert">
            Choose the original linked invoice before recording a handover.
          </p>
          <ActionLink
            href={`/sales/orders/fulfilment?id=${id}&entity=${entity}&view=progress`}
          >
            View linked invoices
          </ActionLink>
        </div>
      </section>
    );
  return (
    <HandoverWorkspace
      key={`${entity}:${id}:${visitId}:${attempt}`}
      entity={entity}
      id={id}
      visitId={visitId}
      reload={() => setAttempt((n) => n + 1)}
    />
  );
}
function HandoverWorkspace({
  entity,
  id,
  visitId,
  reload,
}: {
  entity: string;
  id: string;
  visitId: string;
  reload: () => void;
}) {
  const auth = useAuth(),
    router = useRouter();
  const [state, setState] = useState<SalesOrderFulfilmentState | null>(null),
    [readError, setReadError] = useState(""),
    [selection, setSelection] = useState<Record<string, number> | null>(null),
    [method, setMethod] = useState("Collected at counter"),
    [recipient, setRecipient] = useState<string | null>(null),
    [sheet, setSheet] = useState(false),
    [draftMethod, setDraftMethod] = useState(""),
    [draftRecipient, setDraftRecipient] = useState("");
  const initial = useMemo(
    () =>
      ({
        id: visitId,
        revision: 0,
        status: "confirmed",
        createdAt: "",
        updatedAt: "",
        operator: "",
        document: {
          id: visitId,
          form: "si",
          h: { company_entity_id: entity },
          lines: [],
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
        view: "bill",
        scroll: 0,
        payments: [],
        noPurchaseReason: "",
      }) as SalesVisit,
    [visitId, entity],
  );
  const visit = useSalesVisit(
      initial,
      `${auth.user?.businessId}:${auth.user?.id}:${entity}`,
    ),
    destination = `/sales/orders/fulfilment?id=${id}&entity=${entity}`;
  useEffect(() => {
    if (!entity || !id || !visitId) return;
    const abort = new AbortController();
    void (async () => {
      try {
        const response = await fetch(
            `/api/sales/fulfilment?${new URLSearchParams({ entity, order: id })}`,
            { cache: "no-store", signal: abort.signal },
          ),
          body = await response.json();
        if (!response.ok)
          throw Error(
            body.error || "Original order handover records unavailable.",
          );
        if (
          body.sourceProjectionVersion !== 1 ||
          body.order?.id !== id ||
          body.order?.entity !== entity ||
          !Array.isArray(body.invoices)
        )
          throw Error(
            "The original order handover sources could not be verified.",
          );
        if (!abort.signal.aborted) setState(body);
      } catch (e) {
        if (!abort.signal.aborted)
          setReadError(
            e instanceof Error ? e.message : "Original handover unavailable.",
          );
      }
    })();
    return () => abort.abort();
  }, [entity, id, visitId]);
  useEffect(() => {
    if (visit.completedOperation?.action === "handover")
      router.replace(destination);
  }, [visit.completedOperation, destination, router]);
  let groups: ReturnType<typeof orderHandoverGroups> = [],
    sourceError = "";
  if (state && visit.record)
    try {
      groups = orderHandoverGroups(state, visit.record);
    } catch (e) {
      sourceError =
        e instanceof Error ? e.message : "Original handover unavailable.";
    }
  const chosen =
      selection ||
      Object.fromEntries(
        groups
          .filter((g) => g.ready)
          .flatMap((g) => g.lines.map((l) => [l.id, l.quantity])),
      ),
    selected = groups
      .flatMap((g) => g.lines)
      .filter((l) => chosen[l.id] > 0)
      .map((l) => ({ id: l.id, quantity: chosen[l.id] })),
    quantity = Number(selected.reduce((n, l) => n + l.quantity, 0).toFixed(3)),
    allLines = groups.flatMap((g) => g.lines),
    allSelected =
      allLines.length > 0 &&
      allLines.every((line) => chosen[line.id] === line.quantity),
    validQuantity =
      selected.length > 0 &&
      selected.every(
        (l) =>
          Number.isFinite(l.quantity) &&
          l.quantity > 0 &&
          groups.some(
            (g) =>
              g.ready &&
              g.lines.some((source) => source.id === l.id) &&
              (fulfilmentQuantityStep(g.unit) !== 1 ||
                Number.isInteger(l.quantity)),
          ) &&
          l.quantity <= allLines.find((s) => s.id === l.id)!.quantity &&
          Math.abs(l.quantity * 1000 - Math.round(l.quantity * 1000)) < 1e-6,
      ),
    order = state?.order,
    record = visit.record,
    allocations = state?.invoices.filter((i) => i.visitId === visitId) || [],
    currentQuantity = allocations.reduce((n, i) => n + Number(i.quantity), 0),
    ordered =
      order?.lines.reduce((n, l) => n + l.quantity - l.cancelled, 0) || 0,
    otherHanded =
      state?.invoices
        .filter((i) => i.visitId !== visitId)
        .reduce((n, i) => n + Number(i.handed || 0), 0) || 0,
    allInvoiced = Boolean(
      order && order.lines.every((l) => l.invoiced + l.cancelled >= l.quantity),
    ),
    final =
      allInvoiced &&
      otherHanded > 0 &&
      Boolean(
        state?.invoices
          .filter((i) => i.visitId !== visitId)
          .every((i) => i.handed === i.quantity),
      ),
    combined = allInvoiced && currentQuantity === ordered && !otherHanded,
    stage = combined
      ? "full order"
      : final
        ? "final delivery"
        : "first delivery",
    units = [
      ...new Set(
        groups.map((g) =>
          ["pc", "pcs", "piece", "pieces"].includes(g.unit.toLowerCase())
            ? "pcs"
            : g.unit.toLowerCase(),
        ),
      ),
    ],
    pieceOnly =
      units.length === 1 && ["pc", "pcs", "piece", "pieces"].includes(units[0]),
    selectedText =
      units.length > 1
        ? "Mixed-unit items"
        : `${quantity}${pieceOnly ? "" : ` ${units[0] || ""}`}`,
    actualRecipient = recipient ?? order?.customer.name ?? "",
    details = {
      version: 1 as const,
      method,
      recipient: actualRecipient,
      orderId: id,
    },
    locked = visit.busy || visit.uncertain,
    error =
      readError ||
      sourceError ||
      visit.error ||
      (visit.ready && !record
        ? "The original invoice could not be opened. No handover was submitted."
        : ""),
    loaded = Boolean(
      state && record && visit.ready && !readError && !sourceError,
    ),
    reference =
      record?.invoice_number ||
      String(
        record?.document.document.h.issued_invoice_number ||
          allocations[0]?.reference ||
          "",
      );
  async function confirm() {
    if (
      !loaded ||
      locked ||
      !validQuantity ||
      !validHandoverConfirmation(details)
    )
      return;
    await visit.command("handover", { lines: selected, handover: details });
  }
  return (
    <section
      className={`sales-v2-fulfilment sales-v2-physical-handover ${combined ? "sales-v2-handover-combined" : ""}`}
      data-figma-node={
        combined ? "2470:8945" : final ? "2470:9477" : "2470:9211"
      }
    >
      <TaskHeader
        title="Record handover"
        backIcon="invoice-wholesale"
        disabled={locked}
        onBack={() => router.replace(destination)}
      />
      <div className="sales-v2-physical-scroll">
        {error ? (
          <div role="alert" className="sales-v2-warning">
            {error}
            {!locked ? (
              <Button variant="navigation" onClick={reload}>
                Reload original handover
              </Button>
            ) : null}
          </div>
        ) : null}
        {visit.uncertain ? (
          <div className="sales-v2-warning" role="status">
            Check the original handover before making another.
            <Button variant="secondary" onClick={() => void visit.reconcile()}>
              Check saved handover
            </Button>
            <Button variant="secondary" onClick={() => void visit.retry()}>
              Retry same handover
            </Button>
          </div>
        ) : null}
        {!loaded && !error ? (
          <p role="status">Opening original handover…</p>
        ) : null}
        {loaded && order && record ? (
          <>
            <div className="sales-v2-handover-context">
              <strong>
                {order.reference} · {order.customer.name}
              </strong>
              <small>
                {reference} ·{" "}
                {combined
                  ? "Combined"
                  : state.handoverCount === 1
                    ? "Second handover"
                    : state.handoverCount === 0
                      ? "First handover"
                      : "Next handover"}{" "}
                ·{" "}
                {fulfilmentQuantityText(order.lines, (l) =>
                  allocations
                    .filter((i) => i.lineId === l.id)
                    .reduce((n, i) => n + i.quantity, 0),
                )}
              </small>
            </div>
            <h2>Confirm physical handover</h2>
            <p className="sales-v2-handover-caption">
              Verify exact barcodes against the pieces being given.
            </p>
            <div className="sales-v2-handover-items">
              {groups.map((g) => {
                const checked = g.lines.every((l) => chosen[l.id] > 0);
                return (
                  <div key={g.key}>
                    <ExactPieceSelectionRow
                      selected={checked}
                      disabled={locked || !g.ready}
                      title={`${g.name} ×${g.quantity}${["pc", "pcs", "piece", "pieces"].includes(g.unit.toLowerCase()) ? "" : ` ${g.unit}`}`}
                      amount={money(g.amount)}
                      description={
                        g.barcodes.length === g.lines.length
                          ? g.barcodes.join(" + ")
                          : "Original invoice quantity · individual barcode not recorded"
                      }
                      status={
                        g.ready
                          ? `Included in ${reference}`
                          : "Awaiting readiness confirmation"
                      }
                      onClick={() =>
                        setSelection({
                          ...chosen,
                          ...Object.fromEntries(
                            g.lines.map((l) => [
                              l.id,
                              checked ? 0 : l.quantity,
                            ]),
                          ),
                        })
                      }
                    />
                    {g.lines.some((l) => l.quantity > 1) && checked ? (
                      <div className="sales-v2-handover-lot-quantities">
                        {g.lines
                          .filter((l) => l.quantity > 1)
                          .map((l) => (
                            <label key={l.id}>
                              Quantity from this original invoice line
                              <input
                                type="number"
                                min="0"
                                max={l.quantity}
                                step={fulfilmentQuantityStep(g.unit)}
                                value={chosen[l.id] ?? 0}
                                disabled={locked}
                                onChange={(e) =>
                                  setSelection({
                                    ...chosen,
                                    [l.id]: Number(e.target.value),
                                  })
                                }
                              />
                            </label>
                          ))}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
            {!groups.length ? (
              <p role="status">
                These original order items have already been handed over.
              </p>
            ) : null}
            <div className="sales-v2-handover-custody">
              <Button
                variant="navigation"
                disabled={locked}
                onClick={() => {
                  setDraftMethod(method);
                  setDraftRecipient(actualRecipient);
                  setSheet(true);
                }}
              >
                <small>Handover method</small>
                <strong>{method} · Change ›</strong>
              </Button>
              <p>Received by {actualRecipient}</p>
            </div>
            <aside className="sales-v2-handover-safety">
              <p>
                {combined
                  ? "Record recipient, time and barcodes. Do not reissue the invoice."
                  : "Record who handed over, when and which exact pieces."}
              </p>
              {!combined ? (
                <small>
                  Do not issue another invoice or deduct stock twice.
                </small>
              ) : null}
            </aside>
          </>
        ) : null}
      </div>
      {loaded ? (
        <footer className="sales-v2-fulfilment-footer">
          <strong>
            {selectedText} selected · {stage}
          </strong>
          {groups.length ? (
            <Button
              variant="primary"
              disabled={
                locked || !validQuantity || !validHandoverConfirmation(details)
              }
              onClick={() => void confirm()}
            >
              {visit.busy
                ? "Checking handover…"
                : final && allSelected
                  ? "Confirm final handover"
                  : `Confirm ${selectedText}${pieceOnly ? " pieces" : ""} handed over`}
            </Button>
          ) : (
            <ActionLink variant="primary" href={destination}>
              View order fulfillment
            </ActionLink>
          )}
          <small>
            {combined
              ? `Invoice ${reference} already issued. Handover changes custody only.`
              : final && allSelected
                ? pieceOnly
                  ? `Earlier invoices remain unchanged. Handover completes ${ordered} / ${ordered}.`
                  : "Earlier invoices remain unchanged. Selected original item quantities are handed over."
                : final
                  ? "Only the selected quantities are handed over. Original invoices stay unchanged."
                  : `${Math.max(0, ordered - currentQuantity)} remaining on ${order?.reference}; no new invoice is created.`}
          </small>
        </footer>
      ) : null}
      {sheet ? (
        <Sheet
          title="Handover details"
          onClose={() => !locked && setSheet(false)}
        >
          <label>
            Handover method
            <input
              value={draftMethod}
              maxLength={100}
              disabled={locked}
              onChange={(e) => setDraftMethod(e.target.value)}
            />
          </label>
          <label>
            Received by
            <input
              value={draftRecipient}
              maxLength={200}
              disabled={locked}
              onChange={(e) => setDraftRecipient(e.target.value)}
            />
          </label>
          <Button
            variant="primary"
            disabled={
              locked ||
              !validHandoverConfirmation({
                version: 1,
                method: draftMethod,
                recipient: draftRecipient,
              })
            }
            onClick={() => {
              setMethod(draftMethod.trim());
              setRecipient(draftRecipient.trim());
              setSheet(false);
            }}
          >
            Save handover details
          </Button>
          <Button
            variant="secondary"
            disabled={locked}
            onClick={() => setSheet(false)}
          >
            Cancel
          </Button>
        </Sheet>
      ) : null}
    </section>
  );
}
