"use client";

import { shortRefs } from "@/lib/threadflo/short-reference";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import type { orderInvoiceDocumentValues } from "@/lib/threadflo/sales-issued-display";
import { money } from "../ui";
import { SalesInvoicePaper } from "./SalesInvoicePaper";

export function OrderInvoiceDocument({
  record,
  values,
  onBack,
}: {
  record: VisitRecord;
  values: NonNullable<ReturnType<typeof orderInvoiceDocumentValues>>;
  onBack: () => void;
}) {
  const row = (label: string, value: string, total = false) => (
    <div key={label} className={total ? "invoice-receipt-total" : undefined}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
  return (
    <SalesInvoicePaper
      record={record}
      issuer={values.issuer}
      reference={values.reference}
      node={
        values.combined
          ? "2957:29452"
          : values.custom
            ? "2960:32666"
            : "2960:32404"
      }
      onBack={onBack}
    >
      <dl>
        {row("Customer", values.customer)}
        {row("Sales Order", shortRefs(values.order))}
        {values.itemRows.map((item) => row(item.label, money(item.amount)))}
        {row("Invoice total", money(record.total), true)}
        {values.funding.advance > 0 &&
          row("Advance applied", money(values.funding.advance))}
        {values.funding.methods.map(({ method, amount }) =>
          row(method + " received", money(amount)),
        )}
        {row("Outstanding", money(values.funding.due), true)}
      </dl>
      <small>{values.handover}</small>
    </SalesInvoicePaper>
  );
}
