"use client";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  type VoucherDocument,
  type VoucherLine,
  number,
  calculate,
} from "@/lib/threadflo/voucher-config";
import {
  invoiceInterstate,
  hasPurchaseSource,
} from "@/lib/threadflo/purchase-invoice";
import {
  Button,
  Sheet,
  money,
  SearchInput,
  ActionLink,
  NavigationAction,
} from "../ui";
import { PurchaseLabels } from "./PurchaseLabels";
import { AccountingStatus } from "../AccountingStatus";
import { SupplierPayments } from "../purchase-entry/SupplierPayments";
import { ReceiveRemaining } from "./ReceiveRemaining";
import type { Place } from "../PlaceSelect";
import { ModuleNavigation } from "../ModuleNavigation";
import { PurchaseLinkedHistory } from "./PurchaseLinkedHistory";
import { PurchaseEntryPreview } from "./PurchaseEntryPreview";
import { receiptPartitions } from "@/lib/threadflo/receipt-partitions";
import { receiptSummary } from "@/lib/threadflo/purchase-receiving";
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
  locations = [],
  onReceived,
}: {
  doc: VoucherDocument;
  photoFor: (line: VoucherLine) => string | undefined;
  share: () => void;
  original?: () => void;
  locationName: string;
  locationFor?: (line: VoucherLine) => string;
  locations?: Place[];
  onReceived?: (doc: VoucherDocument) => void;
}) {
  const params = useSearchParams();
  const [printing, setPrinting] = useState(false),
    [viewing, setViewing] = useState(false),
    [receiving, setReceiving] = useState(false),
    [pendingModule, setPendingModule] = useState<string | null>(null),
    [history, setHistory] = useState(params.get("history") === "1"),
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
      <div className="purchase-recorded-content" data-figma-node="2387:7291">
        <SearchInput
          placeholder="Find item within this purchase"
          value={query}
          onChange={setQuery}
          onScan={() => setScan(true)}
        />
        <section className="purchase-recorded-summary">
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
            <AccountingStatus purchaseId={doc.recordId} row />
          ) : (
            <small>Received · accounting review needed</small>
          )}
          <NavigationAction
            disabled={
              !onReceived || Number(doc.h.purchase_receiving_version) !== 1
            }
            onClick={() => setReceiving(true)}
          >
            <span>Received items</span>
            <small>{receiptSummary(doc)}</small>
          </NavigationAction>
        </section>
        <section className="purchase-recorded-summary">
          <h2>Items</h2>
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
                    <span>
                      {[
                        line.name,
                        [
                          ...new Set(
                            receiptPartitions(line)
                              .filter((row) => row.quantity > 0)
                              .map((row) => row.colour)
                              .filter(Boolean),
                          ),
                        ].join(" / "),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                    <span>
                      {number(line.receivedQty ?? line.qty)}{" "}
                      {String(line.unit || "pcs")} received
                    </span>
                  </div>
                  <small>
                    Supplier article{" "}
                    {String(line.supplierCode || "Not recorded")}
                    {receiptPartitions(line).length
                      ? ` · ${receiptPartitions(line)
                          .filter((row) => row.quantity > 0)
                          .map(
                            (row) =>
                              `${row.size || row.colour || "Allocated"} ${row.quantity}`,
                          )
                          .join(" · ")} received`
                      : ""}
                  </small>
                  {new Set(receiptPartitions(line).map((row) => row.location))
                    .size > 1 ||
                  number(line.heldQty) ||
                  number(line.qty) > Number(line.receivedQty ?? line.qty) ||
                  (locationFor?.(line) &&
                    locationFor(line) !== locationName) ? (
                    <small>
                      {locationFor?.(line) || locationName}
                      {number(line.heldQty)
                        ? ` · ${number(line.heldQty)} held`
                        : ""}
                      {number(line.qty) > Number(line.receivedQty ?? line.qty)
                        ? ` · ${number(line.qty) - Number(line.receivedQty ?? line.qty)} outstanding`
                        : ""}
                    </small>
                  ) : null}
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
        <section className="purchase-recorded-actions">
          <div>
            <ActionLink
              variant="contextual"
              href={`/purchase/purchase-returns?purchase=${encodeURIComponent(doc.recordId || "")}`}
            >
              Return or adjust
            </ActionLink>
            <Button variant="navigation" onClick={() => setViewing(true)}>
              View ›
            </Button>
          </div>
          <hr />
          <Button
            variant="navigation"
            disabled={!original || !hasPurchaseSource(doc)}
            onClick={original}
          >
            <span>Original supplier invoice</span>
            <small>Open ›</small>
          </Button>
          <hr />
          <Button
            variant="navigation"
            disabled={!doc.recordId}
            onClick={() => setPrinting(true)}
          >
            <span>Print labels</span>
            <small>Choose ›</small>
          </Button>
          <hr />
          <Button variant="navigation" onClick={() => setHistory(true)}>
            <span>History &amp; linked records</span>
            <small>View ›</small>
          </Button>
        </section>
      </div>
      <footer className="wf-action-bar wf-purchase-share">
        <Button variant="primary" onClick={share}>
          Share purchase files
        </Button>
      </footer>
      <div className="purchase-recorded-navigation">
        <ModuleNavigation
          pathname="/purchase"
          pending={pendingModule}
          onNavigate={setPendingModule}
        />
      </div>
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
      {receiving && onReceived ? (
        <ReceiveRemaining
          doc={doc}
          locations={locations}
          onClose={() => setReceiving(false)}
          onSaved={onReceived}
        />
      ) : null}
      {viewing ? (
        <PurchaseEntryPreview
          doc={doc}
          location={locationName}
          busy={false}
          errors={[]}
          back={() => setViewing(false)}
          confirm={() => {
            setViewing(false);
            share();
          }}
          readOnly
        />
      ) : null}
      {printing && doc.recordId ? (
        <PurchaseLabels
          purchaseId={doc.recordId}
          receiptRevision={Number(doc.h.receipt_revision || 0)}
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
              <PurchaseLinkedHistory purchaseId={doc.recordId} />
            ) : null}
            {doc.recordId ? (
              <SupplierPayments purchaseId={doc.recordId} />
            ) : null}
          </div>
        </Sheet>
      ) : null}
    </>
  );
}
