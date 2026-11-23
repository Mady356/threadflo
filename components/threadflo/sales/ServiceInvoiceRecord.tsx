"use client";
import Link from "next/link";
import type { VisitRecord } from "@/lib/threadflo/sales-visit";
import { invoiceBalance } from "@/lib/threadflo/sales-finance";
import { NavigationRow, money } from "../ui";

/** Read only: every amount is an issued/source projection. The custody link
 * records a separate physical handover; opening this invoice never does it. */
export function ServiceInvoiceRecord({
  record,
  issuer,
  location,
  collect,
  tax,
}: {
  record: VisitRecord;
  issuer: string;
  location: string;
  collect: () => void;
  tax: () => void;
}) {
  const visit = record.document,
    h = visit.document.h,
    reference =
      record.invoice_number || String(h.issued_invoice_number || "Invoice"),
    due = invoiceBalance(record),
    quantity = visit.document.lines.reduce(
      (sum, line) => sum + Number(line.qty),
      0,
    ),
    custodyId = String(visit.document.lines[0]?.sourceCustodyId || ""),
    date = String(h.date || ""),
    formattedDate = /^\d{4}-\d{2}-\d{2}$/.test(date)
      ? new Date(`${date}T12:00:00Z`).toLocaleDateString("en-IN", {
          day: "numeric",
          month: "short",
          year: "numeric",
          timeZone: "UTC",
        })
      : date;
  return (
    <section
      className="sales-v2-service-record"
      aria-label="Issued service invoice"
      data-figma-node="2548:13683"
    >
      <header className="sales-v2-service-record-heading">
        <div>
          <h2>{reference}</h2>
          <small>{due > 0 ? "Payment due" : "Paid"}</small>
        </div>
        <p>
          {String(h.customer_name || "Customer")}
          {h.mobile ? ` · •••• ${String(h.mobile).slice(-4)}` : ""}
        </p>
        <small>Issued {formattedDate}</small>
      </header>
      <div className="sales-v2-service-record-items">
        <h3>Items</h3>
        <span>
          {quantity} {quantity === 1 ? "service" : "services"}
        </span>
      </div>
      {visit.document.lines.map((line) => {
        const amount =
          record.lines?.find((item) => item.id === line.id)?.total ??
          (visit.document.taxSnapshot?.lines.find((item) => item.id === line.id)
            ?.amount === undefined
            ? undefined
            : visit.document.taxSnapshot.lines.find(
                (item) => item.id === line.id,
              )!.amount / 100);
        return (
          <div key={line.id} className="sales-v2-service-record-line">
            <strong>{line.name}</strong>
            <b>{amount === undefined ? "—" : money(amount)}</b>
            <small>
              {[h.custody_reference, `${line.qty} service`, "customer garment"]
                .filter(Boolean)
                .join(" · ")}
            </small>
          </div>
        );
      })}
      <div className="sales-v2-service-record-row">
        <span>Invoice total</span>
        <strong>{money(record.total)}</strong>
      </div>
      {record.receipts
        ?.filter((receipt) => receipt.mode !== "Refund")
        .map((receipt) => (
          <div key={receipt.id} className="sales-v2-service-record-row">
            <span>
              {["Return credit", "Adjustment credit", "Sales advance"].includes(
                receipt.mode,
              )
                ? `Applied · ${receipt.mode}`
                : `Received · ${receipt.mode}`}
            </span>
            <strong>{money(receipt.amount)}</strong>
          </div>
        ))}
      {record.adjusted ? (
        <div className="sales-v2-service-record-row">
          <span>Amount corrections</span>
          <strong>{money(record.adjusted)}</strong>
        </div>
      ) : null}
      {record.amountCorrections?.map((adjustment) => (
        <Link
          className="sales-v2-caption"
          key={adjustment.id}
          href={`/sales/corrections?visit=${visit.id}&adjustment=${adjustment.id}`}
        >
          {adjustment.reference} · {money(adjustment.amount)} ›
        </Link>
      ))}
      {due > 0 ? (
        <button className="sales-v2-service-record-row" onClick={collect}>
          <span>Outstanding · Record payment ›</span>
          <strong>{money(due)}</strong>
        </button>
      ) : (
        <div className="sales-v2-service-record-row">
          <span>Outstanding</span>
          <strong>{money(due)}</strong>
        </div>
      )}
      <div className="sales-v2-service-record-source">
        <button onClick={tax}>
          {visit.document.taxSnapshot
            ? "Service tax reviewed on issue"
            : "View original service tax details"}
        </button>
        <span>{[issuer, location].filter(Boolean).join(" · ")}</span>
      </div>
      {custodyId ? (
        <div className="sales-v2-service-handover">
          <NavigationRow
            title="Record garment handover"
            href={`/sales/services?id=${encodeURIComponent(custodyId)}`}
          />
        </div>
      ) : null}
    </section>
  );
}
