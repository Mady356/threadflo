"use client";
import type { ReactNode } from "react";
import type { VoucherDocument } from "@/lib/threadflo/voucher-config";
import { calculate, number } from "@/lib/threadflo/voucher-config";
import {
  amountInWords,
  invoiceInterstate,
  invoiceMismatch,
  invoiceTaxSummary,
  purchaseStage,
  hasPurchaseSource,
} from "@/lib/threadflo/purchase-invoice";
import { receiptPartitions } from "@/lib/threadflo/receipt-partitions";
import { taxMoney } from "./ui";
import "./purchase-invoice.css";

export type InvoiceParty = {
  name?: string | null;
  address?: string | null;
  phone?: string | null;
  gstin?: string | null;
  location?: string | null;
};
type Props = {
  doc: VoucherDocument;
  preview?: boolean;
  compactPreview?: boolean;
  singlePagePreview?: boolean;
  recordedInvoice?: boolean;
  supplier?: InvoiceParty;
  buyer?: InvoiceParty;
  location?: string;
  selected?: string | null;
  flags?: string[];
  onSelect?: (key: string) => void;
  editor?: (key: string) => ReactNode;
  onAdd?: () => void;
};

/** Shared screen/print document. Interactive controls are never included in print. */
export function PurchaseInvoiceDocument({
  doc,
  preview = false,
  compactPreview = false,
  singlePagePreview = false,
  recordedInvoice = false,
  supplier,
  buyer,
  location,
  selected,
  flags = [],
  onSelect,
  editor,
  onAdd,
}: Props) {
  const t = calculate(doc, invoiceInterstate(doc)),
    inter = invoiceInterstate(doc),
    h = doc.h,
    stage = purchaseStage(doc);
  const show = (key: string, fallback = "—") => String(compactPreview
    ? h[key] == null || h[key] === '' ? fallback : h[key]
    : h[key] || fallback);
  const date = (value: string) => {
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
    return parsed && Number.isFinite(parsed.getTime())
      ? parsed.toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric', timeZone:'UTC' })
      : value;
  };
  const summaryMoney = (value: number) => `₹${value.toLocaleString('en-IN', {
    minimumFractionDigits: Number.isInteger(Math.round(value * 100) / 100) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
  const quantities = new Map<string, number>();
  if (compactPreview) for (const line of doc.lines) {
    const unit = String(line.unit || 'units');
    quantities.set(unit, (quantities.get(unit) || 0) + number(line.qty));
  }
  const compactQuantity = [...quantities].map(([unit, quantity]) => `${Math.round(quantity * 1000) / 1000} ${unit}`).join(' / ');
  const region = (key: string, label: string, children: ReactNode) => (
    <section
      key={key}
      data-invoice-region={key}
      className={`pi-region ${selected === key ? "pi-selected" : ""} ${flags.includes(key) ? "pi-flagged" : ""}`}
      tabIndex={onSelect ? 0 : undefined}
      role={onSelect ? "group" : undefined}
      aria-label={onSelect ? `Edit ${label}` : label}
      onClick={() => {
        if (selected !== key) onSelect?.(key);
      }}
      onKeyDown={(e) => {
        if (
          e.target === e.currentTarget &&
          (e.key === "Enter" || e.key === " ")
        ) {
          e.preventDefault();
          onSelect?.(key);
        }
      }}
    >
      <div
        className={
          selected === key ? "pi-read-view pi-editing-read" : "pi-read-view"
        }
      >
        {children}
      </div>
      {selected === key && (
        <div className="pi-editor" data-noprint>
          {editor?.(key)}
        </div>
      )}
    </section>
  );
  const charge = (label: string, value: number) => (
    <div className="pi-charge" key={label}>
      <span>{label}</span>
      <span>{taxMoney(compactPreview && Math.abs(value) < .005 ? 0 : value)}</span>
    </div>
  );
  const variants = (id: string) => {
    const line = doc.lines.find((line) => line.id === id);
    return line
      ? [
          ...new Set(
            receiptPartitions(line)
              .filter((part) => part.quantity > 0)
              .map((part) =>
                [part.colour, part.size].filter(Boolean).join(" / "),
              )
              .filter(Boolean),
          ),
        ].join(" · ")
      : "";
  };
  return (
    <article
      className={`pi-paper${preview ? " pi-preview-paper" : ""}`}
      aria-label="Purchase invoice document"
    >
      {stage !== "posted" && !preview && (
        <div className="pi-watermark" data-noprint>
          {stage.toUpperCase()}
        </div>
      )}
      <header className="pi-document-header">
        <div>
          <div className="pi-wordmark">
            thread<span>flo</span>
          </div>
          <h1>{preview && !recordedInvoice ? "Purchase entry" : "Purchase invoice"}</h1>
          <div className="pi-document-stage">
            <span>{compactPreview ? h.vchr && h.vchr !== 'Auto on confirmation' ? String(h.vchr) : String(h.bill_no || '') : show("vchr", "Draft")}</span>
            {!preview ? (
              <small>
                {stage === "draft"
                  ? "Draft · not yet received"
                  : stage === "received"
                    ? "Received · accounts pending"
                    : "Posted to accounts"}
              </small>
            ) : (
              <small>· Purchase entry</small>
            )}
          </div>
        </div>
        <div className="pi-buyer">
          <label>{compactPreview ? 'BILL TO / BUYING BUSINESS' : 'Bill to · receiver'}</label>
          <strong>{buyer?.name || (compactPreview ? String(h.buyer_name || '') : '') || "Your business"}</strong>
          <p>{buyer?.address || (compactPreview ? String(h.buyer_address || '') : '') || "Address not recorded"}</p>
          <p>
            {compactPreview
              ? [String(h.buyer_phone || buyer?.phone || ''), `GSTIN ${show('buyer_gstin', buyer?.gstin || '—')}`].filter(Boolean).join(' · ')
              : <>{buyer?.location || ""} · GSTIN <b>{show("buyer_gstin", buyer?.gstin || "—")}</b></>}
          </p>
        </div>
      </header>
      <div className="pi-two-columns">
        {region(
          "supplier",
          "supplier",
          <>
            <label>Supplier</label>
            <strong className="pi-supplier-name">
              {supplier?.name ||
                String(
                  h.supplier_name ||
                    h.supplier_guess ||
                    doc.extractedInvoice?.supplier.name ||
                    "",
                ) ||
                "Choose supplier"}
            </strong>
            {!h.party &&
            (h.supplier_name ||
              h.supplier_guess ||
              doc.extractedInvoice?.supplier.name) ? (
              <small data-noprint>
                Read from invoice · confirm or add supplier before receiving
              </small>
            ) : null}
            <p>
              {show(
                "supplier_address",
                supplier?.address ||
                  supplier?.location ||
                  "Address not recorded",
              )}
            </p>
            <p>Phone {show("supplier_phone", supplier?.phone || "—")}</p>
            <p>
              GSTIN <b>{show("supplier_gstin", supplier?.gstin || "—")}</b>
            </p>
          </>,
        )}
        {region(
          "meta",
          "invoice details",
          <>
            <label>Invoice details</label>
            <dl className="pi-meta">
              {[
                [compactPreview ? "Supplier invoice" : "Supplier invoice no.", show("bill_no")],
                ["Invoice date", compactPreview ? date(show("date")) : show("date")],
                ...(preview
                  ? [["Entry date", compactPreview ? date(show("entry_date", show("date"))) : show("entry_date", show("date"))]]
                  : []),
                [
                  "Place of supply",
                  `${show("pos", show("buyer_state", show("buyer_gstin").slice(0, 2)))} · ${inter ? "IGST" : "CGST + SGST"}`,
                ],
                ["Reverse charge", h.reverse ? "Yes" : "No"],
                ["Received at", location || "Choose location"],
                ["Agent", show("agent")],
                ["Payment terms", show("payment_terms")],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </>,
        )}
      </div>
      <div className="pi-items">
        <div className="pi-table-row pi-table-head">
          {[
            "#",
            preview ? "Item / variants" : "Item",
            "HSN",
            "Qty",
            "Rate",
            preview ? "Disc" : "Taxable",
            "GST",
            "Amount",
          ].map((x) => (
            <span key={x}>
              {x}
              {preview && x === "Amount" ? <small>incl. GST</small> : null}
            </span>
          ))}
        </div>
        {t.lines.map((line, i) =>
          region(
            `line:${line.id}`,
            `item ${i + 1}`,
            <div className="pi-table-row" key={line.id}>
              <span>{i + 1}</span>
              <div className="pi-item-name">
                {line.photo ? (
                  <img src={line.photo} alt="" />
                ) : (
                  <span className="pi-photo-empty">Photo</span>
                )}
                <div>
                  <strong>
                    {preview
                      ? [String(line.name), variants(line.id)]
                          .filter(Boolean)
                          .join(" · ")
                      : String(
                          line.supplierCode || "Supplier code not provided",
                        )}
                  </strong>
                  <small>
                    {preview
                      ? [
                          receiptPartitions(line).length > 1
                            ? receiptPartitions(line)
                                .map(
                                  (part) =>
                                    `${part.size || part.colour || "Allocated"} ${part.quantity} ${line.unit || "pcs"}`,
                                )
                                .join(" · ")
                            : "",
                          `Supplier code ${line.supplierCode || "Not recorded"}`,
                        ]
                          .filter(Boolean)
                          .join(" · ")
                      : ""}
                  </small>
                  <small data-noprint>
                    {[
                      line.visualColorName,
                      line.visualFabric,
                      line.visualDecoration,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </div>
              </div>
              <span>{line.hsn || "—"}</span>
              <span>
                {number(line.qty)}
                <small>{line.unit || "pcs"}</small>
              </span>
              <span>{compactPreview ? taxMoney(number(line.rate)) : number(line.rate).toLocaleString("en-IN")}</span>
              <span>
                {preview ? `${number(line.disc)}%` : line.taxable.toFixed(2)}
              </span>
              <span>{number(line.gst)}%</span>
              <b>{compactPreview ? taxMoney(line.amount) : line.amount.toFixed(2)}</b>
            </div>,
          ),
        )}
        {!doc.lines.length && (
          <p className="pi-no-items">
            Add items or read a supplier invoice to begin.
          </p>
        )}
        {onAdd && (
          <button className="pi-add" data-noprint onClick={onAdd}>
            + Add item
          </button>
        )}
        <div className="pi-table-row pi-table-total">
          <span />
          <b>Total</b>
          <span />
          <b>{compactPreview ? compactQuantity : t.qty}</b>
          <span />
          <b>{compactPreview ? '' : t.goodsTaxable.toFixed(2)}</b>
          <span />
          <b>
            {compactPreview ? taxMoney(t.goodsTaxable + t.lines.reduce((n, l) => n + l.tax, 0)) : (t.goodsTaxable + t.lines.reduce((n, l) => n + l.tax, 0)).toFixed(2)}
          </b>
        </div>
      </div>
      {region(
        "transport",
        "transport",
        <>
          <label>{compactPreview ? 'Transport · if provided' : 'Transport'}</label>
          {compactPreview ? <div className="pi-preview-transport">
            <p>{`Transporter: ${show('transporter')}     LR no.: ${show('lr_no')}     LR date: ${date(show('lr_date'))}     Vehicle: ${show('vehicle')}`}</p>
            <p>{`E-way bill: ${show('eway')}     Packages: ${show('parcels')}     Weight: ${show('weight')}${h.weight ? ' kg' : ''}`}</p>
          </div> : <div className="pi-transport">
            {[
              ["transporter", "Transporter"],
              ["lr_no", "LR no."],
              ["lr_date", "LR date"],
              ["vehicle", "Vehicle"],
              ["eway", "E-way bill"],
              ["parcels", "Packages"],
              ["weight", "Weight (kg)"],
            ].map(([key, label]) => (
              <div key={key}>
                <small>{label}</small>
                <b>{show(key)}</b>
              </div>
            ))}
          </div>}
        </>,
      )}
      <div className="pi-lower">
        <div className="pi-lower-left">
          {region(
            "tax",
            "tax details",
            <>
              <label>HSN-wise tax summary</label>
              <table className="pi-tax-table">
                <thead>
                  <tr>
                    {(preview
                      ? [
                          "HSN",
                          "Taxable",
                          ...(inter ? ["IGST"] : ["CGST", "SGST"]),
                          "Total tax",
                        ]
                      : [
                          "HSN",
                          "Taxable",
                          "Rate",
                          "IGST",
                          "CGST",
                          "SGST",
                          "Total tax",
                        ]
                    ).map((k) => (
                      <th key={k}>{k}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {invoiceTaxSummary(doc).map((row) => (
                    <tr key={`${row.hsn}:${row.rate}`}>
                      <td>{row.hsn}</td>
                      <td>{compactPreview ? summaryMoney(row.taxable) : row.taxable.toFixed(2)}</td>
                      {!preview ? <td>{row.rate}%</td> : null}
                      {!preview || inter ? (
                        <td>{compactPreview ? summaryMoney(inter ? row.tax : 0) : (inter ? row.tax : 0).toFixed(2)}</td>
                      ) : null}
                      {!preview || !inter ? (
                        <>
                          <td>{compactPreview ? summaryMoney(inter ? 0 : row.tax / 2) : (inter ? 0 : row.tax / 2).toFixed(2)}</td>
                          <td>{compactPreview ? summaryMoney(inter ? 0 : row.tax / 2) : (inter ? 0 : row.tax / 2).toFixed(2)}</td>
                        </>
                      ) : null}
                      <td>{compactPreview ? summaryMoney(row.tax) : row.tax.toFixed(2)}</td>
                    </tr>
                  ))}
                  <tr>
                    <th>Total</th>
                    <td>{compactPreview ? summaryMoney(t.taxable) : t.taxable.toFixed(2)}</td>
                    {!preview ? <td /> : null}
                    {!preview || inter ? <td>{compactPreview ? summaryMoney(t.igst) : t.igst.toFixed(2)}</td> : null}
                    {!preview || !inter ? (
                      <>
                        <td>{compactPreview ? summaryMoney(t.cgst) : t.cgst.toFixed(2)}</td>
                        <td>{compactPreview ? summaryMoney(t.sgst) : t.sgst.toFixed(2)}</td>
                      </>
                    ) : null}
                    <td>{compactPreview ? summaryMoney(t.igst + t.cgst + t.sgst) : (t.igst + t.cgst + t.sgst).toFixed(2)}</td>
                  </tr>
                </tbody>
              </table>
              {!compactPreview ? <small>
                {h.reverse
                  ? "Reverse charge · tax payable by recipient"
                  : inter
                    ? "Inter-state supply · IGST applies"
                    : "Intra-state supply · CGST + SGST applies"}
              </small> : null}
            </>,
          )}
          <section className="pi-region">
            <label>Amount in words</label>
            <p>{amountInWords(t.net)}</p>
          </section>
          {preview ? (
            <section className={`pi-region${compactPreview ? ' pi-preview-remarks' : ''}`}>
              <label>Remarks</label>
              <p>{show("remarks")}</p>
            </section>
          ) : null}
          <section className="pi-attachments">
            <label>Attachments</label>
            <p>
              {hasPurchaseSource(doc)
                ? "Original supplier invoice saved separately"
                : "No invoice attached"}
            </p>
            {preview ? <p>{!compactPreview || doc.lines.some(line => line.photo || line.photoUploadId) ? 'Added product photographs · separate files' : 'No product photographs attached'}</p> : null}
          </section>
        </div>
        <div>
          {region(
            "charges",
            "charges",
            <>
              {charge(preview ? "Gross value" : "Gross", t.gross)}
              {(preview || t.disc > 0) && charge("Line discounts", -t.disc)}
              {preview ? (
                charge(
                  "Freight / packing / other",
                  number(h.freight) + number(h.packing) + number(h.other_ch),
                )
              ) : (
                <>
                  {charge("Delivery", number(h.freight))}
                  {number(h.packing) > 0 &&
                    charge("Packing", number(h.packing))}
                  {number(h.other_ch) > 0 &&
                    charge("Other charges", number(h.other_ch))}
                </>
              )}
              {charge("Overall discount", -t.overallDiscount)}
              <hr />
              {charge("Taxable value", t.taxable)}
              {inter ? (
                charge("IGST", t.igst)
              ) : (
                <>
                  {charge("CGST", t.cgst)}
                  {charge("SGST", t.sgst)}
                </>
              )}
              {charge("Round off", t.round)}
              {compactPreview && t.tcs ? charge('TCS', t.tcs) : null}
              {compactPreview && t.tds ? charge('TDS', -t.tds) : null}
            </>,
          )}
          {region(
            "total",
            "supplier total",
            <>
              <div className="pi-net">
                <span>
                  {preview ? "Net amount · including GST" : "Net amount"}
                </span>
                <strong>{taxMoney(t.net)}</strong>
              </div>
              {!preview ? (
                <div className="pi-difference" data-noprint>
                  <div>
                    Supplier invoice total{" "}
                    <b>
                      {doc.sourceTotal === undefined
                        ? "Not entered"
                        : taxMoney(doc.sourceTotal)}
                    </b>
                  </div>
                  <div>
                    Difference{" "}
                    <b>
                      {doc.sourceTotal === undefined
                        ? "—"
                        : taxMoney(t.net - doc.sourceTotal)}
                    </b>
                  </div>
                  {invoiceMismatch(doc) && (
                    <p>
                      {h.total_deferred
                        ? "Left for owner review. Posting still requires reconciliation."
                        : "Check delivery, discounts, quantities and rates."}
                    </p>
                  )}
                </div>
              ) : null}
            </>,
          )}
          <p className="pi-due">
            Payment due · {compactPreview ? date(show("due_date", show("payment_terms", "Immediate"))) : show("due_date", show("payment_terms", "Immediate"))}
          </p>
        </div>
      </div>
      <footer className="pi-document-footer">
        {preview ? (
          <div className="pi-signatures">
            <div>Prepared by: {String(h.prepared_by || "—")}</div>
            <div>Received by: {String(h.received_by_name || "—")}</div>
            <div>Approved by: {String(h.approved_by_name || "—")}</div>
          </div>
        ) : null}
        {compactPreview ? <p className="pi-footer-line pi-preview-footer-line">
          Threadflo-generated purchase entry summary. {hasPurchaseSource(doc) ? 'The original supplier invoice is preserved separately.' : 'No supplier invoice attached.'} {singlePagePreview ? 'Page 1 of 1.' : 'Full document preview.'}
        </p> : <div className="pi-footer-line">
          <span>
            Generated by threadflo · Purchase record against supplier invoice
          </span>
          <span>Page 1{doc.lines.length < 9 ? " of 1" : ""}</span>
        </div>}
      </footer>
    </article>
  );
}
