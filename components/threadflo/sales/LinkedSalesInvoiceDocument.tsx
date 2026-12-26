"use client";
import { variantLabel } from "@/lib/threadflo/sales-variant";
import Link from "next/link";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import type { SalesExchangeLink } from "@/lib/threadflo/sales-exchange-links";
import type { verifiedStoreCreditSettlement } from "@/lib/threadflo/sales-store-credit";
import { groupCartLines } from "@/lib/threadflo/sales-cart";
import { invoiceLineDisplay } from "@/lib/threadflo/sales-invoice-display";
import { invoiceBalance } from "@/lib/threadflo/sales-finance";
import { money } from "../ui";
import { SalesInvoicePaper } from "./SalesInvoicePaper";
import type { useStoreCreditSource } from "./StoreCreditSource";

export function LinkedSalesInvoiceDocument({
  record,
  issuer,
  exchange,
  credit,
  source,
  onBack,
  onPreview,
}: {
  record: VisitRecord;
  issuer: string;
  exchange?: SalesExchangeLink;
  credit: ReturnType<typeof verifiedStoreCreditSettlement>;
  source: ReturnType<typeof useStoreCreditSource>;
  onBack: () => void;
  onPreview: () => void;
}) {
  const original = exchange?.returnDocument;
  const h = record.document.document.h;
  const valueRow = (label: string, value: string, key = label) => (
    <div key={key}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
  const lines = exchange
    ? exchange.replacementLines.map((l) => ({
        key: l.lineId,
        name: l.name || l.code || "Item",
        variant: [l.colour, l.size].filter(Boolean).join(" / "),
        amount: l.amount,
      }))
    : groupCartLines(record.document.document.lines).map((group) => {
        const l = group[0],
          amounts = group.map(
            (line) => invoiceLineDisplay(record, line).amount,
          );
        return {
          key: l.id,
          name: l.name || l.code || "Item",
          variant:
            [l.pieceColour, l.pieceSize || l.size]
              .filter(Boolean)
              .join(" / ") || variantLabel(l.variant),
          amount: amounts.every((a) => typeof a === "number")
            ? amounts.reduce<number>(
                (n, a) => n + Math.round(Number(a) * 100),
                0,
              ) / 100
            : null,
        };
      });
  const grants = new Map<string, number>();
  for (const a of source.history?.allocations || []) {
    if (a.target_visit_id === record.id)
      grants.set(
        a.reference,
        (grants.get(a.reference) || 0) + Math.round(a.amount * 100),
      );
  }
  return (
    <SalesInvoicePaper
      record={record}
      issuer={issuer}
      reference={record.invoice_number || "Invoice"}
      heading={exchange ? "Replacement sales invoice" : "Sales invoice"}
      context={
        exchange
          ? ["Exchange", original?.snapshot.invoice].filter(Boolean).join(" · ")
          : "Credit applied"
      }
      node={
        exchange
          ? exchange.payments.length
            ? "2959:30670"
            : "2960:33046"
          : "2959:31061"
      }
      onBack={onBack}
      onPreview={onPreview}
    >
      <dl className="linked-sales-paper">
        {valueRow("Customer", String(h.customer_name || "Walk-in"))}
        {exchange && original && (
          <>
            <div>
              <dt>Original invoice</dt>
              <dd>
                <Link
                  className="tf-exchange-original-link"
                  href={`/sales?visit=${exchange.originalVisitId}&context=exchange`}
                >
                  {original.snapshot.invoice || "Open original"}
                </Link>
              </dd>
            </div>
            {valueRow("Return", original.reference)}
          </>
        )}
        {lines.map((l) =>
          valueRow(
            [l.name, variantLabel(l.variant)].filter(Boolean).join(" · "),
            l.amount == null ? "Unavailable" : money(l.amount),
            l.key,
          ),
        )}
        {original && valueRow("Return applied", money(original.amount))}
        {exchange &&
          (exchange.payments.length
            ? exchange.payments.map((p) =>
                valueRow(
                  (p.method === "Bank transfer" ? "Bank" : p.method) +
                    " received",
                  money(p.amount),
                  p.id,
                ),
              )
            : valueRow("Additional payment", money(0)))}
        {credit &&
          [...grants].map(([ref, amount]) => (
            <div key={ref}>
              <dt>
                <Link
                  className="tf-store-credit-applied-link"
                  href={`/sales/customer-account?${new URLSearchParams({ entity: source.entity, customer: source.customer, from: record.id })}`}
                >
                  Credit applied · {ref}
                </Link>
              </dt>
              <dd>{money(amount / 100)}</dd>
            </div>
          ))}
        {credit &&
          credit.received > 0 &&
          valueRow(credit.mode + " received", money(credit.received))}
        {valueRow("Outstanding", money(invoiceBalance(record)))}
      </dl>
      <small>
        {exchange
          ? `The first invoice${original?.snapshot.invoice ? " " + original.snapshot.invoice : ""} is not changed.`
          : "This store credit came from a return."}
      </small>
    </SalesInvoicePaper>
  );
}
