"use client";
import { useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  type VoucherDocument,
  type VoucherLine,
  number,
  calculate,
} from "@/lib/threadflo/voucher-config";
import { invoiceInterstate } from "@/lib/threadflo/purchase-invoice";
import { Button, Sheet, money } from "../ui";
import { ApprovedIcon } from "../ApprovedIcon";
import { PurchaseLabels } from "./PurchaseLabels";
import { AccountingStatus } from "../AccountingStatus";
import { SupplierPayments } from "../purchase-entry/SupplierPayments";
const Scanner = dynamic(() =>
  import("@/components/os/ProductCodeScannerDialog").then(
    (module) => module.ProductCodeScannerDialog,
  ),
);
export function RecordedPurchase({
  doc,
  photoFor,
  share,
  original,
  locationName,
  locationFor,
}: {
  doc: VoucherDocument;
  photoFor: (line: VoucherLine) => string | undefined;
  share: () => void;
  original?: () => void;
  locationName: string;
  locationFor?: (line: VoucherLine) => string;
}) {
  const [printing, setPrinting] = useState(false),
    [history, setHistory] = useState(false),
    [masters, setMasters] = useState(false),
    [query, setQuery] = useState(""),
    [scan, setScan] = useState(false),
    totals = calculate(doc, invoiceInterstate(doc));
  const parsed = new Date(`${doc.h.date}T12:00:00`),
    date = Number.isNaN(parsed.getTime())
      ? String(doc.h.date || "")
      : parsed.toLocaleDateString("en-IN", {
          day: "2-digit",
          month: "short",
          year: "numeric",
        }),
    q = query.trim().toLowerCase();
  const quantities = Object.entries(
    doc.lines.reduce<Record<string, number>>((sum, line) => {
      const unit = String(line.unit || "pcs");
      sum[unit] = (sum[unit] || 0) + number(line.qty);
      return sum;
    }, {}),
  )
    .map(([unit, quantity]) => `${quantity} ${unit}`)
    .join(" / ");
  return (
    <>
      <div
        className="v7-scroll wf-recorded-purchase"
        data-figma-node="2188:30628"
      >
        <div className="tf-approved-context-search">
          <ApprovedIcon name="search" />
          <input
            aria-label="Find item within this purchase"
            placeholder="Find item within this purchase"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <button
            aria-label="Scan item within purchase"
            onClick={() => setScan(true)}
          >
            <ApprovedIcon name="scan" />
          </button>
        </div>
        <section className="wf-review-card">
          <strong>{String(doc.h.supplier_name || "Supplier")}</strong>
          <small>
            {String(doc.h.bill_no || "Unnumbered invoice")} · {date}
          </small>
          <div className="wf-review-row">
            <span>
              {quantities} · {doc.lines.length} invoice lines
            </span>
            <strong>{money(totals.net)}</strong>
          </div>
          <div className="wf-review-row">
            <span>Receiving location</span>
            <span>{locationName}</span>
          </div>
          {doc.recordId ? (
            <AccountingStatus purchaseId={doc.recordId} />
          ) : (
            <small>Received · accounting review needed</small>
          )}
        </section>
        <section className="wf-review-card">
          <strong>Items</strong>
          {doc.lines
            .filter((line) =>
              `${line.name} ${line.code} ${line.supplierCode}`
                .toLowerCase()
                .includes(q),
            )
            .map((line) => (
              <article className="wf-recorded-item" key={line.id}>
                {photoFor(line) ? (
                  <img src={photoFor(line)} width="40" height="40" alt="" />
                ) : null}
                <div>
                  <div className="wf-review-row">
                    <span>{line.name}</span>
                    <span>
                      {number(line.receivedQty ?? line.qty)}{" "}
                      {String(line.unit || "pcs")}
                    </span>
                  </div>
                  <small>
                    Supplier article{" "}
                    {String(line.supplierCode || "Not recorded")} ·{" "}
                    {line.code || "Code not set"}
                  </small>
                  <small>
                    {locationFor?.(line) || locationName}
                    {number(line.heldQty)
                      ? ` · ${number(line.heldQty)} held`
                      : ""}
                    {number(line.qty) > Number(line.receivedQty ?? line.qty)
                      ? ` · ${number(line.qty) - Number(line.receivedQty ?? line.qty)} outstanding`
                      : ""}
                  </small>
                </div>
              </article>
            ))}
          {q &&
          !doc.lines.some((line) =>
            `${line.name} ${line.code} ${line.supplierCode}`
              .toLowerCase()
              .includes(q),
          ) ? (
            <small>No matching items in this purchase.</small>
          ) : null}
        </section>
        <section className="wf-review-card wf-action-rows">
          <Link
            href={`/purchase/purchase-returns?purchase=${encodeURIComponent(doc.recordId || "")}`}
          >
            <span>Return or adjust</span>
            <small>View ›</small>
          </Link>
          <button disabled={!original || !doc.sourceUrl} onClick={original}>
            <span>Original supplier invoice</span>
            <small>Open ›</small>
          </button>
          <button disabled={!doc.recordId} onClick={() => setPrinting(true)}>
            <span>Print labels</span>
            <small>Choose ›</small>
          </button>
          <button onClick={() => setHistory(true)}>
            <span>History &amp; linked records</span>
            <small>View ›</small>
          </button>
        </section>
      </div>
      <footer className="wf-action-bar wf-purchase-share">
        <Button variant="primary" onClick={share}>
          Share purchase files
        </Button>
      </footer>
      {scan ? (
        <Scanner
          open
          onClose={() => setScan(false)}
          title="Find item within purchase"
          onScanValue={async (code) => {
            setQuery(code);
            setScan(false);
            return true;
          }}
        />
      ) : null}
      {printing && doc.recordId ? (
        <PurchaseLabels
          purchaseId={doc.recordId}
          onClose={() => setPrinting(false)}
        />
      ) : null}
      {masters ? (
        <Sheet title="Linked masters" onClose={() => setMasters(false)}>
          <div className="v7-origin-list">
            {doc.lines
              .filter((line) => line.pid)
              .map((line) => (
                <Link
                  key={line.id}
                  href={`/products/${encodeURIComponent(line.pid)}`}
                >
                  <strong>{line.name}</strong>
                  <small>{line.code}</small>
                </Link>
              ))}
            {!doc.lines.some((line) => line.pid) ? (
              <p>No linked item masters.</p>
            ) : null}
            <Link
              href={`/more/parties/${encodeURIComponent(String(doc.h.party || ""))}`}
            >
              Supplier master
            </Link>
          </div>
        </Sheet>
      ) : null}
      {history ? (
        <Sheet
          title="Purchase history & linked records"
          onClose={() => setHistory(false)}
        >
          <div className="v7-history">
            <p>
              {doc.confirmed ? "Recorded" : "Received · accounting pending"} ·{" "}
              {String(doc.h.bill_no || "")}
            </p>
            <Button
              onClick={() => {
                setHistory(false);
                setMasters(true);
              }}
            >
              Linked item and supplier masters
            </Button>
            {doc.history.map((event, index) => (
              <article key={index}>
                <strong>{event.title}</strong>
                <p>{event.detail}</p>
              </article>
            ))}
            {doc.recordId ? (
              <SupplierPayments purchaseId={doc.recordId} />
            ) : null}
          </div>
        </Sheet>
      ) : null}
    </>
  );
}
