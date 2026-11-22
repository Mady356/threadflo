"use client";
import { useState } from "react";
import dynamic from "next/dynamic";
import {
  Camera,
  Check,
  ChevronRight,
  Pencil,
  Share2,
  Printer,
  Plus,
  ScanLine,
  FileText,
} from "lucide-react";
import {
  calculate,
  number,
  type VoucherDocument,
  type VoucherLine,
} from "@/lib/threadflo/voucher-config";
import { invoiceInterstate } from "@/lib/threadflo/purchase-invoice";
import { money, Sheet, Button, SearchInput } from "../ui";
import { PurchaseLabels } from "./PurchaseLabels";
import { PrimaryActionBar, QuantityInput } from "../foundation";
import { RecordedPurchase } from "./RecordedPurchase";
import { PlaceSelect, type Place } from "../PlaceSelect";
import { ReceiptColours } from "./ReceiptColours";
import { receiptPartitions } from "@/lib/threadflo/receipt-partitions";
import { PurchaseEntryPreview } from "./PurchaseEntryPreview";
const Scanner = dynamic(() =>
  import("@/components/os/ProductCodeScannerDialog").then(
    (module) => module.ProductCodeScannerDialog,
  ),
);
export function RetailPurchaseReview({
  doc,
  errors,
  busy,
  photoFor,
  update,
  edit,
  photo,
  post,
  leave,
  share,
  locations = [],
  original,
  taxWarnings = {},
}: {
  taxWarnings?: Record<string, string>;
  doc: VoucherDocument;
  errors: string[];
  busy: boolean;
  photoFor: (line: VoucherLine) => string | undefined;
  update: (fn: (d: VoucherDocument) => void) => void;
  edit: (key: string) => void;
  photo: (index: number, partitionId?: string) => void;
  post: () => void;
  leave: () => void;
  share: () => void;
  locations?: Place[];
  original?: () => void;
}) {
  const [discrepancy, setDiscrepancy] = useState(false),
    [matching, setMatching] = useState<string | null>(null),
    [printing, setPrinting] = useState(false),
    [preview, setPreview] = useState(false);
  const [search, setSearch] = useState(""),
    [scan, setScan] = useState(false),
    [notes, setNotes] = useState<string | null>(null);
  const [newPlaces, setNewPlaces] = useState<Place[]>([]),
    places = [...locations, ...newPlaces],
    entity = String(doc.h.company_entity_id || "");
  const recorded =
      Boolean(doc.confirmed) || doc.h.purchase_stage === "received",
    t = calculate(doc, invoiceInterstate(doc));
  const parsedDate = new Date(`${doc.h.date}T12:00:00`),
    invoiceDate = Number.isNaN(parsedDate.getTime())
      ? String(doc.h.date || "Date not set")
      : parsedDate.toLocaleDateString("en-IN", {
          day: "numeric",
          month: "short",
          year: "numeric",
        });
  const line = doc.lines.find((l) => l.id === matching);
  function addItem() {
    const id = crypto.randomUUID();
    update((d) => {
      d.lines.push({
        id,
        pid: "",
        name: "New item",
        code: "",
        supplierCode: "",
        category: "",
        qty: 1,
        unit: "pcs",
        rate: 0,
        gst: 0,
        purchaseNewItem: true,
      });
    });
    edit(`line:${id}`);
  }
  const counts = Object.entries(
    doc.lines.reduce<Record<string, number>>((counts, line) => {
      const unit = String(line.unit || "pcs");
      counts[unit] = (counts[unit] || 0) + number(line.qty);
      return counts;
    }, {}),
  )
    .map(([unit, quantity]) => `${quantity} ${unit}`)
    .join(" · ");
  let candidates: { id: string; name: string; code: string; photo?: string }[] =
    [];
  try {
    candidates = JSON.parse(String(line?.matchCandidates || "[]"));
  } catch {
    /* A malformed proposal cannot become an identity choice. */
  }
  if (recorded)
    return (
      <RecordedPurchase
        doc={doc}
        photoFor={photoFor}
        share={share}
        original={original}
        locationName={
          places.find((location) => location.id === doc.h.godown)?.name ||
          "Location not recorded"
        }
        locationFor={(line) => {
          const parts = receiptPartitions(line),
            defaultPlace = String(line.receivingLocation || doc.h.godown || "");
          const ids = parts
            .filter((part) => part.quantity > 0)
            .map((part) => part.location || defaultPlace);
          if (
            parts.reduce((sum, part) => sum + part.quantity, 0) <
              Number(line.receivedQty ?? line.qty) ||
            !ids.length
          )
            ids.push(defaultPlace);
          return [...new Set(ids)]
            .map(
              (id) =>
                places.find((place) => place.id === id)?.name ||
                "Location not recorded",
            )
            .join(" / ");
        }}
      />
    );
  if (preview)
    return (
      <PurchaseEntryPreview
        doc={doc}
        location={
          places.find((place) => place.id === doc.h.godown)?.name ||
          "Location not set"
        }
        busy={busy}
        errors={errors}
        back={() => setPreview(false)}
        confirm={post}
      />
    );
  return (
    <>
      <div className="retail-purchase wf-item-first-purchase">
        <div className="wf-find-invoice-item">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Find or add invoice item"
          />
          <button aria-label="Scan invoice item" onClick={() => setScan(true)}>
            <ScanLine size={20} />
          </button>
        </div>
        <div className="retail-review-supplier">
          <div>
            <h1>{String(doc.h.supplier_name || "Choose supplier")}</h1>
            <small>
              {String(doc.h.bill_no || "Unnumbered invoice")} · {invoiceDate}
            </small>
          </div>
          {original ? (
            <button className="wf-view-source" onClick={original}>
              <FileText size={16} />
              View invoice
            </button>
          ) : null}
          {!recorded ? (
            <button
              className="retail-edit"
              aria-label="Edit supplier"
              onClick={() => edit("supplier")}
            >
              <Pencil size={13} />
              Edit
            </button>
          ) : null}
        </div>
        {!recorded ? (
          <details className="wf-default-place">
            <summary>
              {String(doc.h.bill_no || "Unnumbered invoice")} · {invoiceDate} ·{" "}
              {places.find((place) => place.id === doc.h.godown)?.name ||
                "Choose receiving location"}
            </summary>
            <label className="retail-receiving-place">
              Receiving location
              <PlaceSelect
                label="Default receiving location"
                entity={entity}
                value={String(doc.h.godown || "")}
                locations={places}
                onCreated={(place) =>
                  setNewPlaces((current) => [...current, place])
                }
                onChange={(value) =>
                  update((d) => {
                    d.h.godown = value;
                  })
                }
              />
            </label>
          </details>
        ) : null}
        {recorded ? (
          <p className="retail-recorded" role="status">
            <Check size={16} />
            {doc.confirmed ? "Recorded" : "Received · accounting review needed"}
          </p>
        ) : null}
        <section className="retail-purchase-items">
          <header>
            <h2>Items · {doc.lines.length}</h2>
            <Button onClick={addItem}>
              <Plus size={16} />
              Add item
            </Button>
          </header>
          {taxWarnings.unavailable && (
            <p role="status">{taxWarnings.unavailable}</p>
          )}
          {doc.lines.map((l, i) =>
            `${l.name} ${l.code} ${l.supplierCode}`
              .toLowerCase()
              .includes(search.toLowerCase()) ? (
              <article className="retail-purchase-line" key={l.id}>
                <div className="retail-item-main">
                  <button
                    className="retail-item-photo"
                    aria-label={`${photoFor(l) ? "View" : "Add"} photo for ${l.name}`}
                    disabled={recorded}
                    onClick={() => photo(i)}
                  >
                    {photoFor(l) ? (
                      <img src={photoFor(l)} alt="" />
                    ) : (
                      <Camera size={24} />
                    )}
                  </button>
                  <div className="retail-item-description">
                    <strong>{l.name}</strong>
                    <small>
                      {String(l.supplierCode || l.code || "Item code")} ·{" "}
                      {money(number(l.rate))} / {String(l.unit || "pcs")}
                    </small>
                    {l.hsn ? (
                      <small>
                        HSN {String(l.hsn)}
                        {number(l.disc) ? ` · ${number(l.disc)}% discount` : ""}
                      </small>
                    ) : null}
                    {taxWarnings[l.id] && (
                      <small role="status" className="ci-amber">
                        {taxWarnings[l.id]}{" "}
                        {l.pid && (
                          <a
                            className="pe-link"
                            href={`/purchase/inventory-master/${encodeURIComponent(l.pid)}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Review Item Master
                          </a>
                        )}
                      </small>
                    )}
                    {l.purchaseMatch === "ambiguous" && !recorded ? (
                      <button
                        className="pe-link"
                        onClick={() => setMatching(l.id)}
                      >
                        Choose design
                      </button>
                    ) : null}
                    {l.visualUploadStatus === "failed" ? (
                      <small role="status">
                        Photo retained · retry from Item photos
                      </small>
                    ) : null}
                  </div>
                  <aside>
                    <strong>{money(t.lines[i].taxable)}</strong>
                    {!recorded ? (
                      <button
                        className="retail-edit"
                        aria-label={`Edit ${l.name}`}
                        onClick={() => edit(`line:${l.id}`)}
                      >
                        <Pencil size={13} />
                        Edit
                      </button>
                    ) : null}
                  </aside>
                </div>
                <div className="wf-purchase-line-value">
                  <small>
                    {number(l.qty)} {String(l.unit || "pcs")} ·{" "}
                    {money(number(l.rate))}/{String(l.unit || "pcs")}
                  </small>
                  <strong>{money(t.lines[i].taxable)}</strong>
                </div>
                <details
                  data-receiving-line={l.id}
                  className="wf-receiving-details"
                  open={discrepancy || undefined}
                >
                  <summary>
                    Receiving details · {Number(l.receivedQty ?? l.qty)}{" "}
                    {String(l.unit || "pcs")} received
                  </summary>
                  <div className="retail-received-row">
                    <small>
                      Invoiced{" "}
                      <b>
                        {number(l.qty)} {String(l.unit || "pcs")}
                      </b>
                    </small>
                    {recorded ? (
                      <small>
                        Received {Number(l.receivedQty ?? l.qty)}{" "}
                        {String(l.unit || "pcs")}
                        {number(l.heldQty) > 0
                          ? ` · held ${number(l.heldQty)}`
                          : ""}
                        {Number(l.receivedQty ?? l.qty) < number(l.qty)
                          ? ` · outstanding ${number(l.qty) - Number(l.receivedQty ?? l.qty)}`
                          : ""}
                      </small>
                    ) : (
                      <QuantityInput
                        label="Received"
                        aria-label={`Received ${l.name}`}
                        unit={String(l.unit || "pcs")}
                        max={number(l.qty)}
                        value={String(l.receivedQty ?? l.qty)}
                        onChange={(e) =>
                          update((d) => {
                            d.lines.find((x) => x.id === l.id)!.receivedQty =
                              e.target.value;
                          })
                        }
                      />
                    )}
                  </div>
                  <QuantityInput label="Receipt selling price ₹ (optional)" aria-label={`Receipt selling price for ${l.name}`} min={0} step="0.01" disabled={recorded} value={l.receiptSellingPrice == null ? "" : String(l.receiptSellingPrice)} onChange={e=>update(d=>{d.lines.find(row=>row.id===l.id)!.receiptSellingPrice=e.target.value;})} placeholder="Unavailable"/>
                  <div className="v7-line-location">
                    <span>Receive into</span>
                    <PlaceSelect
                      label={`Receive ${l.name} into`}
                      entity={entity}
                      locations={places}
                      onCreated={(place) =>
                        setNewPlaces((current) => [...current, place])
                      }
                      value={String(l.receivingLocation || doc.h.godown || "")}
                      onChange={(value) =>
                        update((d) => {
                          d.lines.find(
                            (row) => row.id === l.id,
                          )!.receivingLocation = value;
                        })
                      }
                    />
                  </div>
                </details>
                <ReceiptColours
                  line={l}
                  onPhoto={(partitionId) => photo(i, partitionId)}
                  onChange={(rows) =>
                    update((d) => {
                      const line = d.lines.find((row) => row.id === l.id)!;
                      if (rows.length)
                        line.receiptPartitions = JSON.stringify(rows);
                      else delete line.receiptPartitions;
                    })
                  }
                />
                <div className="wf-item-card-actions">
                  <small>
                    HSN {String(l.hsn || "Not set")} · GST {number(l.gst)}%
                  </small>
                  <button onClick={() => setNotes(l.id)}>
                    {l.note ? "Edit note" : "+ Add note"}
                  </button>
                </div>
              </article>
            ) : null,
          )}
          {!recorded ? (
            <button className="pe-link" onClick={addItem}>
              <Plus size={16} />
              Add missing invoice line
            </button>
          ) : null}
        </section>
        <section className="retail-amounts">
          <button
            className="retail-row"
            disabled={recorded}
            onClick={() => edit("totals")}
          >
            <h2>Tax, discount &amp; charges</h2>
            <ChevronRight size={16} />
          </button>
          <dl>
            <div>
              <dt>Goods after discounts</dt>
              <dd>{money(t.goodsTaxable)}</dd>
            </div>
            {invoiceInterstate(doc) ? (
              <div>
                <dt>IGST</dt>
                <dd>{money(t.igst)}</dd>
              </div>
            ) : (
              <>
                <div>
                  <dt>CGST</dt>
                  <dd>{money(t.cgst)}</dd>
                </div>
                <div>
                  <dt>SGST</dt>
                  <dd>{money(t.sgst)}</dd>
                </div>
              </>
            )}
            {t.charges ? (
              <div>
                <dt>Other charges</dt>
                <dd>{money(t.charges)}</dd>
              </div>
            ) : null}
          </dl>
        </section>
        {!recorded ? (
          <>
            <details>
              <summary>Invoice and delivery details</summary>
              <button className="retail-row" onClick={() => edit("invoice")}>
                Invoice details
                <ChevronRight size={20} />
              </button>
              <button className="retail-row" onClick={() => edit("transport")}>
                Transport
                <ChevronRight size={20} />
              </button>
            </details>
            <label className="retail-receipt-check">
              <input
                type="checkbox"
                checked={doc.h.physical_receipt_confirmed === true}
                onChange={(e) =>
                  update((d) => {
                    d.h.physical_receipt_confirmed = e.target.checked;
                  })
                }
              />
              Goods physically received
            </label>
            <button
              className="pe-link"
              onClick={() => setDiscrepancy((v) => !v)}
            >
              Short or held delivery
            </button>
            {discrepancy ? (
              <div className="retail-receipt-lines">
                {doc.lines.map((l) => (
                  <fieldset key={l.id}>
                    <legend>{l.name}</legend>
                    <QuantityInput
                      label="Held"
                      unit={String(l.unit || "pcs")}
                      max={Number(l.receivedQty ?? l.qty)}
                      value={String(l.heldQty || 0)}
                      onChange={(e) =>
                        update((d) => {
                          d.lines.find((x) => x.id === l.id)!.heldQty =
                            e.target.value;
                        })
                      }
                    />
                  </fieldset>
                ))}
                <p className="retail-muted">
                  The supplier invoice stays unchanged. Short or held receipts
                  require accounting review.
                </p>
              </div>
            ) : null}
          </>
        ) : null}
        {errors.length && !recorded ? (
          <ul className="retail-error" aria-label="Details to check">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        ) : null}
      </div>
      <PrimaryActionBar className="retail-purchase-dock">
        <div>
          <span>
            {counts} · {doc.lines.length} items
          </span>
          <strong>{money(t.net)}</strong>
        </div>
        <div className="retail-actions">
          {recorded ? (
            <>
              <Button variant="primary" onClick={share}>
                <Share2 size={18} />
                Share
              </Button>
              <Button
                onClick={() => setPrinting(true)}
                disabled={!doc.recordId}
              >
                <Printer size={18} />
                Print labels
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="primary"
                disabled={busy || errors.length > 0}
                onClick={() => setPreview(true)}
              >
                Review purchase entry
              </Button>
              <Button disabled={busy} onClick={leave}>
                Save draft
              </Button>
            </>
          )}
        </div>
      </PrimaryActionBar>
      {matching && line ? (
        <Sheet title="Match invoice design" onClose={() => setMatching(null)}>
          <div className="retail-form">
            {candidates.map((c) => (
              <button
                className="retail-row"
                key={c.id}
                onClick={() => {
                  update((d) => {
                    const selected = d.lines.find((l) => l.id === line.id);
                    if (selected) {
                      selected.selectedProductId = c.id;
                      delete d.h.retail_matching_key;
                    }
                  });
                  setMatching(null);
                }}
              >
                <span>
                  <strong>{c.name}</strong>
                  <small>{c.code}</small>
                </span>
                <ChevronRight />
              </button>
            ))}
          </div>
        </Sheet>
      ) : null}
      {notes ? (
        <Sheet title="Item note" onClose={() => setNotes(null)}>
          <div className="retail-form">
            <label>
              Optional note
              <textarea
                maxLength={2000}
                value={String(
                  doc.lines.find((line) => line.id === notes)?.note || "",
                )}
                onChange={(event) =>
                  update((d) => {
                    const line = d.lines.find((line) => line.id === notes);
                    if (line) line.note = event.target.value;
                  })
                }
              />
            </label>
            <Button variant="primary" onClick={() => setNotes(null)}>
              Done
            </Button>
          </div>
        </Sheet>
      ) : null}
      {scan ? (
        <Scanner
          open
          title="Find invoice item"
          onClose={() => setScan(false)}
          onScanValue={async (value) => {
            setSearch(value);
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
    </>
  );
}
