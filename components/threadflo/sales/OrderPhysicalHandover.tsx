"use client";
import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import type { SalesOrderFulfilmentState } from "@/lib/threadflo/sales-fulfilment";
import {
  orderHandoverGroups,
  validHandoverConfirmation,
} from "@/lib/threadflo/sales-handover";
import {
  ActionLink,
  Button,
  EditableField,
  SearchInput,
  Sheet,
  TaskHeader,
} from "../ui";
import { useSalesVisit } from "./useSalesVisit";
import { ExactPieceSelectionRow } from "./ExactPieceSelectionRow";
import { fulfilmentQuantityStep } from "@/lib/threadflo/sales-fulfilment-selection";

const ProductCodeScannerDialog = dynamic(() =>
  import("@/components/os/ProductCodeScannerDialog").then(
    (module) => module.ProductCodeScannerDialog,
  ),
);
type HandoverProps = {
  entity: string;
  id: string;
  visitId: string;
  locations: { id: string; name: string }[];
};
/** Native F12/F19/F26. Issuing, collecting money and physically handing over
 * remain different operations. A read-only confirmed placeholder cannot autosave. */
export function OrderPhysicalHandover({
  entity,
  id,
  visitId,
  locations,
}: HandoverProps) {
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
      locations={locations}
      reload={() => setAttempt((n) => n + 1)}
    />
  );
}
function HandoverWorkspace({
  entity,
  id,
  visitId,
  locations,
  reload,
}: HandoverProps & {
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
    [query, setQuery] = useState(""),
    [scanning, setScanning] = useState(false),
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
  const originalLines = new Map(record?.lines?.map((line) => [line.id, line]));
  const locationName = locations.find(
    (l) => l.id === record?.document.document.h.godown,
  )?.name;
  const term = query.trim().toLowerCase();
  const rows = groups
    .flatMap((group) =>
      group.lines.map((line) => {
        const original = originalLines.get(line.id)!;
        const snapshot = original.snapshot;
        const description = [
          snapshot.name,
          [snapshot.pieceColour, snapshot.size].filter(Boolean).join(" "),
          locationName,
        ]
          .filter(Boolean)
          .join(" · ");
        return {
          line,
          group,
          title: String(snapshot.stockBarcode || "Original invoice line"),
          description,
        };
      }),
    )
    .filter(
      (row) =>
        !term ||
        (row.title + " " + row.description).toLowerCase().includes(term),
    );
  const methodButton = (
    <button
      type="button"
      className="tf-directory-row"
      disabled={locked}
      onClick={() => {
        setDraftMethod(method);
        setDraftRecipient(actualRecipient);
        setSheet(true);
      }}
    >
      <span className="tf-directory-identity">
        <strong>Handover method</strong>
        <small>{method}</small>
      </span>
      <span aria-hidden="true">›</span>
    </button>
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
      className={`sales-v2-fulfilment sales-v3-exact sales-v2-physical-handover ${combined ? "sales-v2-handover-combined" : ""}`}
      data-figma-node={
        combined ? "2957:29513" : final ? "2960:32722" : "2960:32460"
      }
    >
      <TaskHeader
        title="Record handover"
        backIcon="invoice-wholesale"
        disabled={locked}
        context={
          order && reference ? order.reference + " · " + reference : undefined
        }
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
            <SearchInput
              value={query}
              onChange={setQuery}
              placeholder="Scan or search piece"
              scanLabel="Scan invoiced piece"
              onScan={() => setScanning(true)}
            />
            <h2>
              {pieceOnly
                ? `${allLines.reduce((n, line) => n + line.quantity, 0)} invoiced pieces`
                : "Invoiced items"}
            </h2>
            <div className="sales-v2-handover-items">
              {rows.map(({ line, group, title, description }) => (
                <div key={line.id}>
                  <ExactPieceSelectionRow
                    selected={chosen[line.id] > 0}
                    disabled={locked || !group.ready}
                    title={title}
                    description={description}
                    amount={
                      line.quantity +
                      " " +
                      (pieceOnly && line.quantity === 1 ? "pc" : group.unit)
                    }
                    status={
                      group.ready ? "" : "Awaiting readiness confirmation"
                    }
                    onClick={() =>
                      setSelection({
                        ...chosen,
                        [line.id]: chosen[line.id] > 0 ? 0 : line.quantity,
                      })
                    }
                  />
                  {line.quantity > 1 && chosen[line.id] > 0 && (
                    <label className="sales-v2-piece-lot">
                      Quantity from this original invoice line
                      <input
                        type="number"
                        min="0"
                        max={line.quantity}
                        step={fulfilmentQuantityStep(group.unit)}
                        value={chosen[line.id]}
                        disabled={locked}
                        onChange={(e) =>
                          setSelection({
                            ...chosen,
                            [line.id]: Number(e.target.value),
                          })
                        }
                      />
                    </label>
                  )}
                </div>
              ))}
            </div>
            {term && !rows.length && (
              <p role="status">No matching piece on this invoice.</p>
            )}
            {!groups.length ? (
              <p role="status">
                These original order items have already been handed over.
              </p>
            ) : null}
            <div className="sales-v3-custody-fields">
              {combined && methodButton}
              <EditableField label="Received by">
                <input
                  maxLength={200}
                  disabled={locked}
                  value={actualRecipient}
                  onChange={(e) => setRecipient(e.target.value)}
                />
              </EditableField>
              <p>
                Records physical handover only. The invoice remains unchanged.
              </p>
              {!combined && (
                <details>
                  <summary>Handover details</summary>
                  {methodButton}
                </details>
              )}
            </div>
          </>
        ) : null}
      </div>
      {loaded ? (
        <footer className="sales-v2-fulfilment-footer">
          <strong>
            {selectedText} verified{" "}
            {pieceOnly ? (quantity === 1 ? "piece" : "pieces") : "items"}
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
                : `Confirm ${selectedText}${pieceOnly ? (quantity === 1 ? " piece" : " pieces") : ""} handed over`}
            </Button>
          ) : (
            <ActionLink variant="primary" href={destination}>
              View order fulfillment
            </ActionLink>
          )}
        </footer>
      ) : null}
      {scanning && (
        <ProductCodeScannerDialog
          open
          title="Scan invoiced piece"
          onClose={() => setScanning(false)}
          onScanValue={async (value) => {
            setQuery(value);
            setScanning(false);
            return true;
          }}
        />
      )}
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
