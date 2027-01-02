"use client";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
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
import { useAuth } from "@/lib/auth";
import { canShare } from "@/lib/share/policy";
import { seesBuyingPrices } from "@/lib/buying-prices";
import { PurchaseLinkedHistory } from "./PurchaseLinkedHistory";
import { PurchaseCreditEvidence } from "./PurchaseCreditEvidence";
import { PurchaseEntryPreview } from "./PurchaseEntryPreview";
import { receiptPartitions } from "@/lib/threadflo/receipt-partitions";
import { receiptSummary, receivingLocationIds } from "@/lib/threadflo/purchase-receiving";
const Scanner = dynamic(() =>
  import("@/components/os/ProductCodeScannerDialog").then(
    (module) => module.ProductCodeScannerDialog,
  ),
);
export function RecordedPurchase({
  doc,
  photoFor,
  share,
  invoice,
  original,
  locationName,
  locationFor,
  locations = [],
  onReceived,
  justRecorded = false,
}: {
  doc: VoucherDocument;
  photoFor: (line: VoucherLine) => string | undefined;
  share: () => void;
  invoice?: File;
  original?: () => void;
  locationName: string;
  locationFor?: (line: VoucherLine) => string;
  locations?: Place[];
  onReceived?: (doc: VoucherDocument) => void;
  /** Confirm purchase opens the purchase invoice, ready to share. */
  justRecorded?: boolean;
}) {
  const params = useSearchParams(), { user } = useAuth();
  // Once a purchase is saved, its amounts, bill and returns are for the owner and managers.
  const hidden = !seesBuyingPrices(user?.role);
  const [printing, setPrinting] = useState(false),
    [viewing, setViewing] = useState(justRecorded && !hidden && canShare(user?.role ?? null, "purchase", "document")),
    [receiving, setReceiving] = useState(params.get("receive") === "1" && doc.lines.some(line => number(line.receivedQty ?? line.qty) < number(line.qty))),
    [pendingModule, setPendingModule] = useState<string | null>(null),
    [history, setHistory] = useState(params.get("history") === "1"),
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
  const receivedPlaces = receivingLocationIds(doc),
    receivingLocation = receivedPlaces.length > 1 ? `${receivedPlaces.length} locations` : locationName,
    compactManual = Boolean(doc.h.purchase_manual_entry) && !hasPurchaseSource(doc) && Number(doc.h.receipt_revision || 0) === 0 && !doc.lines.some(line => number(line.receivedQty ?? line.qty) < number(line.qty));
  const receiptInspection = <NavigationAction
    disabled={!onReceived || Number(doc.h.purchase_receiving_version) !== 1}
    onClick={() => setReceiving(true)}
  ><span>Received items</span><small>{receiptSummary(doc)}</small></NavigationAction>;
  return (
    <>
      <div className={`purchase-recorded-content${compactManual ? " is-compact-manual" : ""}`} data-figma-node="2387:7291">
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
              {quantities} · {doc.lines.length} invoice {doc.lines.length === 1 ? "line" : "lines"}
            </span>
            <strong>{hidden ? "" : money(totals.net)}</strong>
          </div>
          <div className="wf-review-row">
            <span>Receiving location</span>
            <span>{receivingLocation}</span>
          </div>
          {hidden ? <small>Amounts and the supplier’s bill are kept for the owner and managers.</small> : doc.recordId ? (
            <AccountingStatus purchaseId={doc.recordId} row detailReference={String(doc.h.vchr || doc.h.bill_no || doc.recordId)} />
          ) : (
            <small>Received · accounting review needed</small>
          )}
          {!compactManual ? receiptInspection : null}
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
                        ].join(" / ") + (compactManual ? ` / ${[...new Set(receiptPartitions(line).map(row => row.size).filter(Boolean))].join(", ")}` : ""),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                    <span>
                      {number(line.receivedQty ?? line.qty)}{" "}
                      {String(line.unit || "pcs")}{compactManual ? "" : " received"}
                    </span>
                  </div>
                  {!compactManual || receiptPartitions(line).filter(row => row.quantity > 0).length > 1 ? <small>
                    Supplier article{" "}
                    {String(line.supplierCode || "Not recorded")}
                    {compactManual ? ` · ${receiptPartitions(line).filter(row => row.quantity > 0).length} variants` : receiptPartitions(line).length
                      ? ` · ${receiptPartitions(line)
                          .filter((row) => row.quantity > 0)
                          .map(
                            (row) =>
                              `${row.size || row.colour || "Allocated"} ${row.quantity}`,
                          )
                          .join(" · ")} received`
                      : ""}
                  </small> : null}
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
          {hidden ? null : <><div>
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
          {hasPurchaseSource(doc) ? <Button
            variant="navigation"
            disabled={!original || !hasPurchaseSource(doc)}
            onClick={original}
          >
            <span>Original supplier invoice</span>
            <small>Open ›</small>
          </Button> : <div className="purchase-recorded-absent-source"><span>Original invoice</span><small>Not attached</small></div>}
          <hr /></>}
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
            <span>{hidden ? "Who saved it" : <>History &amp; linked records</>}</span>
            <small>View ›</small>
          </Button>
          {doc.recordId && !hidden ? <PurchaseCreditEvidence purchaseId={doc.recordId} invoice={String(doc.h.bill_no||"")} supplier={String(doc.h.supplier_name||"")} /> : null}
        </section>
      </div>
      {hidden ? null : <footer className="wf-action-bar wf-purchase-share">
        <Button variant="primary" onClick={share}>
          Share purchase files
        </Button>
      </footer>}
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
      {receiving && onReceived && Number(doc.h.purchase_receiving_version) === 1 ? (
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
          back={() => setViewing(false)}
          invoice={invoice}
        />
      ) : null}
      {printing && doc.recordId ? (
        <PurchaseLabels
          document={doc}
          purchaseId={doc.recordId}
          allReceipts
          receiptRevision={Number(doc.h.receipt_revision || 0)}
          onClose={() => setPrinting(false)}
        />
      ) : null}
      {history ? (
        <PurchaseLinkedHistory
          purchaseId={doc.recordId || doc.id}
          document={doc}
          locationName={locationName}
          onClose={() => setHistory(false)}
          canReturn={Boolean(doc.recordId)}
          onPrintLabels={doc.recordId ? () => { setHistory(false); setPrinting(true); } : undefined}
          original={original ? () => { setHistory(false); original(); } : undefined}
          extras={<>{compactManual ? receiptInspection : null}{doc.recordId ? <SupplierPayments purchaseId={doc.recordId} /> : null}</>}
        />
      ) : null}
    </>
  );
}
