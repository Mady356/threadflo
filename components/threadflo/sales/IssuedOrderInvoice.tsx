"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import {
  readOrderInvoicePage,
  appendOrderInvoicePage,
  type OrderInvoicePage,
} from "@/lib/threadflo/sales-order-invoices";
import { Button, money } from "../ui";
import {
  issuedQuantityText,
  issuedOrderDelivery,
  issuedOrderAdvanceRemaining,
} from "@/lib/threadflo/sales-issued-display";
import {
  readOrderAdvancePage,
  appendOrderAdvancePage,
  type OrderAdvancePage,
} from "@/lib/threadflo/sales-order-advances";

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function issuedOrderId(record: VisitRecord | null | undefined) {
  if (!record || record.status !== "confirmed") return "";
  const lines = record.document.document.lines,
    ids = [...new Set(lines.map((l) => String(l.sourceSalesOrderId || "")))];
  return lines.length &&
    ids.length === 1 &&
    uuid.test(ids[0]) &&
    lines.every((l) => uuid.test(String(l.sourceSalesOrderLineId || "")))
    ? ids[0]
    : "";
}
export function useIssuedOrderInvoice(record: VisitRecord | null | undefined) {
  const orderId = issuedOrderId(record),
    entity = String(record?.document.document.h.company_entity_id || ""),
    scope = `${record?.id}:${entity}:${orderId}:${record?.revision}:${record?.customer_id || record?.document.document.h.party || ""}`;
  const [result, setResult] = useState<{
    scope: string;
    data: OrderInvoicePage | null;
    loading: boolean;
    error: string;
    advanceRemaining?: number;
    advanceError?: string;
  }>({ scope: "", data: null, loading: false, error: "" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!record || !orderId || !uuid.test(entity)) return;
    const abort = new AbortController();
    setResult({ scope, data: null, loading: true, error: "" });
    void (async () => {
      try {
        let combined: OrderInvoicePage | null = null;
        for (let count = 0; count < 25; count++) {
          const offset: number = combined?.next || 0;
          const response = await fetch(
            `/api/sales/fulfilment?${new URLSearchParams({ entity, order: orderId, view: "progress", offset: String(offset) })}`,
            { signal: abort.signal, cache: "no-store" },
          );
          const body: unknown = await response.json();
          if (!response.ok)
            throw Error(
              "The original order invoice links are unavailable. The invoice is retained.",
            );
          const page = readOrderInvoicePage(body, orderId, entity, offset);
          combined = combined ? appendOrderInvoicePage(combined, page) : page;
          const invoice = combined.invoices.find((i) => i.id === record.id);
          if (invoice) {
            if (
              page.order.customer.id !==
                String(
                  record.customer_id || record.document.document.h.party || "",
                ) ||
              record.document.document.lines.some(
                (line) =>
                  !page.order.lines.some(
                    (d) => d.id === line.sourceSalesOrderLineId,
                  ),
              ) ||
              Math.round(invoice.invoiceTotal * 100) !==
                Math.round(record.total * 100) ||
              invoice.reference !== record.invoice_number ||
              combined.containsUnrelatedItems ||
              Math.round(invoice.quantity * 1000) !==
                Math.round(
                  record.document.document.lines.reduce(
                    (n, l) => n + Number(l.qty),
                    0,
                  ) * 1000,
                )
            )
              throw Error(
                "The order link does not match this original invoice. Nothing changed.",
              );
            if (!abort.signal.aborted)
              setResult({ scope, data: combined, loading: false, error: "" });
            if (
              combined.next === null &&
              issuedOrderDelivery(record, combined) === "first partial"
            ) {
              try {
                let ledger: OrderAdvancePage | null = null;
                for (let pageNumber = 0; pageNumber < 25; pageNumber++) {
                  const offset: number = ledger?.next || 0,
                    response = await fetch(
                      `/api/sales/fulfilment?${new URLSearchParams({ entity, order: orderId, view: "advance", offset: String(offset) })}`,
                      { signal: abort.signal, cache: "no-store" },
                    );
                  if (!response.ok)
                    throw Error(
                      "The original SO advance balance is unavailable. No balance is inferred.",
                    );
                  const page = readOrderAdvancePage(
                    await response.json(),
                    orderId,
                    entity,
                    offset,
                  );
                  ledger = ledger ? appendOrderAdvancePage(ledger, page) : page;
                  if (ledger.next === null) break;
                }
                if (!ledger || ledger.next !== null)
                  throw Error(
                    "The complete original SO advance history is unavailable. No balance is inferred.",
                  );
                const refresh = await fetch(
                  `/api/sales/fulfilment?${new URLSearchParams({ entity, order: orderId, view: "progress", offset: "0" })}`,
                  { signal: abort.signal, cache: "no-store" },
                );
                if (!refresh.ok)
                  throw Error(
                    "The original SO source changed. Reload its advance balance.",
                  );
                const freshInvoices = await refresh.json(),
                  freshAdvance = await fetch(
                    `/api/sales/fulfilment?${new URLSearchParams({ entity, order: orderId, view: "advance", offset: "0" })}`,
                    { signal: abort.signal, cache: "no-store" },
                  );
                if (!freshAdvance.ok)
                  throw Error(
                    "The original SO advance source changed. Reload its balance.",
                  );
                const remaining = issuedOrderAdvanceRemaining(
                  record,
                  combined,
                  ledger,
                  freshInvoices,
                  await freshAdvance.json(),
                );
                if (!abort.signal.aborted)
                  setResult({
                    scope,
                    data: combined,
                    loading: false,
                    error: "",
                    advanceRemaining: remaining,
                  });
              } catch (reason) {
                if (!abort.signal.aborted)
                  setResult({
                    scope,
                    data: combined,
                    loading: false,
                    error: "",
                    advanceError:
                      reason instanceof Error
                        ? reason.message
                        : "Original SO advance unavailable.",
                  });
              }
            }
            return;
          }
          if (combined.next === null) break;
        }
        throw Error(
          "The original invoice was not found in the bounded order history. Open the source order to review it.",
        );
      } catch (reason) {
        if (!abort.signal.aborted)
          setResult({
            scope,
            data: null,
            loading: false,
            error:
              reason instanceof Error
                ? reason.message
                : "Original order links unavailable.",
          });
      }
    })();
    return () => abort.abort();
  }, [scope, orderId, entity, record, attempt]);
  return {
    orderId,
    entity,
    ...(result.scope === scope
      ? result
      : {
          data: null,
          loading: Boolean(orderId),
          error: "",
          advanceError: undefined as string | undefined,
          advanceRemaining: undefined as number | undefined,
        }),
    retry: () => setAttempt((n) => n + 1),
  };
}
export function IssuedOrderInvoiceFooter({
  record,
  source,
  share,
}: {
  record: VisitRecord;
  source: ReturnType<typeof useIssuedOrderInvoice>;
  share: () => void;
}) {
  if (!source.orderId) return null;
  const href = `/sales/orders/fulfilment?id=${source.orderId}&entity=${source.entity}`,
    row = source.data?.invoices.find((i) => i.id === record.id),
    quantity = issuedQuantityText(record).replace(/ pcs$/, ""),
    multiple = Boolean(
      source.data &&
        issuedOrderDelivery(record, source.data) !== "deliver together",
    ),
    remainingCustom =
      source.data?.order.lines
        .filter((line) => line.kind === "custom" && line.unit === "pcs")
        .reduce(
          (sum, line) => sum + line.quantity - line.invoiced - line.cancelled,
          0,
        ) || 0,
    previous =
      source.data?.next === null &&
      source.data.invoices.filter((i) => i.id !== record.id).length === 1
        ? source.data.invoices.find((i) => i.id !== record.id)
        : null,
    due = Number(row?.due || 0);
  return (
    <footer className="sales-v2-service-record-footer sales-v2-record-task-footer tf-issued-order-footer">
      <strong>
        {record.invoice_number || "Invoice"} ·{" "}
        {row
          ? `${due > 0 ? money(due) + " due" : "paid"} · ${quantity} invoiced`
          : source.loading
            ? "Opening linked order…"
            : "issued record retained"}
      </strong>
      {row ? (
        <Link
          className="tf-button tf-primary"
          href={multiple ? href + "&view=progress" : href}
        >
          {multiple ? "View linked invoices" : "View Sales Order fulfillment"}
        </Link>
      ) : (
        <Button variant="primary" onClick={share}>
          Share invoice
        </Button>
      )}
      <small>
        {row
          ? multiple
            ? remainingCustom > 0
              ? `${remainingCustom} custom ${remainingCustom === 1 ? "piece remains" : "pieces remain"} on the same SO.`
              : previous
                ? `${previous.reference} unchanged; handover separate.`
                : "Original invoices unchanged; handover separate."
            : "Payment complete does not imply handover."
          : "Original invoice retained; linked order not yet verified."}
      </small>
    </footer>
  );
}
