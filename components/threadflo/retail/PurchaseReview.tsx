"use client";
import { PurchaseCapDesignReview } from "@/components/vision/CapDesignReview";
import { unreviewedItemTax } from "@/lib/tax/purchase";
import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  type VoucherDocument,
  type VoucherLine,
  calculate,
  number,
} from "@/lib/threadflo/voucher-config";
import {
  capturedPurchaseLine,
  invoiceInterstate,
  hasPurchaseSource,
} from "@/lib/threadflo/purchase-invoice";
import { purchaseEntryErrors } from "@/lib/threadflo/purchase-entry";
import { receiptPartitions, partitionErrors } from "@/lib/threadflo/receipt-partitions";
import {
  receivingLocationIds,
  receiptInvoicedSummary,
  receiptVariantSummary,
  receivingAllocations,
  receivingErrors,
} from "@/lib/threadflo/purchase-receiving";
import {
  Button,
  Sheet,
  SearchInput,
  TertiaryAction,
  EditableField,
  money,
} from "../ui";
import { PrimaryActionBar } from "../foundation";
import { PlaceSelect, type Place } from "../PlaceSelect";
import { PurchaseVariants, PurchaseInlineSizes } from "./PurchaseVariants";
import { ReceivedItems } from "./ReceivedItems";
import { RecordedPurchase } from "./RecordedPurchase";
import { ManualPurchaseDetails, type ManualInvoiceAttachment } from "./PurchasePreparation";
import { CapturedPurchaseDetails } from "./CapturedPurchaseDetails";
import { PurchaseTaxDetails } from "./PurchaseTaxDetails";
import { PurchaseItemMatch } from "./PurchaseItemMatch";
import { useBillCheck } from "../checks/use-bill-check";
import { CheckNotice } from "../checks/CheckViews";
import { BillCheckPage } from "../checks/BillCheckPage";
import "./purchase-review.css";
const Scanner = dynamic(() =>
  import("@/components/os/ProductCodeScannerDialog").then(
    (module) => module.ProductCodeScannerDialog,
  ),
);

const RECEIPT_NOT_CONFIRMED = "Confirm the goods physically received.";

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
  invoice,
  locations = [],
  original,
  taxWarnings = {},
  manage,
  onReceiptSaved,
  hasOriginal,
  sourcePages,
  manualAttachment,
  onLocationCreated,
  onContextChange,
  receiving,
  setReceiving,
  postNotice,
  sending,
}: {
  doc: VoucherDocument;
  errors: string[];
  postNotice?: string;
  busy: boolean;
  photoFor: (line: VoucherLine) => string | undefined;
  update: (fn: (doc: VoucherDocument) => void) => void;
  edit: (key: string) => void;
  photo: (index: number, partitionId?: string) => void;
  post: () => void;
  leave: () => void;
  share: () => void;
  invoice?: File;
  locations?: Place[];
  original?: () => void;
  taxWarnings?: Record<string, string>;
  manage?: () => void;
  onReceiptSaved?: (doc: VoucherDocument) => void;
  hasOriginal?: boolean;
  sourcePages?: number;
  manualAttachment?: ManualInvoiceAttachment;
  onLocationCreated?: () => void;
  receiving: boolean;
  setReceiving: (open: boolean) => void;
  onContextChange?: (context: string) => void;
  /** The last step sends the purchase to be checked instead of saving it. */
  sending?: boolean;
}) {
  const submitted = useRef(false);
  const [confirming, setConfirming] = useState(false),
    [confirmError, setConfirmError] = useState(""),
    [taxReview, setTaxReview] = useState(false),
    [search, setSearch] = useState(""),
    [scan, setScan] = useState(false),
    [notes, setNotes] = useState<string | null>(null),
    [noteDraft, setNoteDraft] = useState(""),
    [capturedId, setCapturedId] = useState<string | null>(null),
    [matching, setMatching] = useState<string | null>(null),
    [colours, setColours] = useState<string | null>(null),
    [addingColour, setAddingColour] = useState(false),
    [expanded, setExpanded] = useState<string | null>(null),
    [taxConfirmation, setTaxConfirmation] = useState<string | null>(null),
    [newPlaces, setNewPlaces] = useState<Place[]>([]);
  const [billOpen, setBillOpen] = useState(false);
  const bill = useBillCheck(doc);
  const places = [...locations, ...newPlaces],
    recorded = Boolean(doc.confirmed) || doc.h.purchase_stage === "received",
    t = calculate(doc, invoiceInterstate(doc)),
    gst = t.cgst + t.sgst + t.igst,
    receivingPlaces = receivingLocationIds(doc),
    location = receivingPlaces.length > 1 ? receivingPlaces.length + " locations" :
      places.find((place) => place.id === (receivingPlaces[0] || doc.h.godown))?.name ||
      "Location not set";
  const parsed = new Date(`${doc.h.date}T12:00:00`),
    date = Number.isNaN(parsed.getTime())
      ? String(doc.h.date || "Date not set")
      : parsed.toLocaleDateString("en-IN", {
          day: "2-digit",
          month: "short",
          year: "numeric",
        });
  const line = doc.lines.find((item) => item.id === matching);
  const capturedItem = doc.lines.find(row => row.id === capturedId);
  const originalLine = capturedItem && capturedPurchaseLine(doc, capturedItem);
  const missingTax = errors.some((error) =>
    /HSN|GST|place of supply/i.test(error),
  );
  const itemIssues = doc.lines.filter(item => item.ocrUnresolved ||
    !/^\d{4}(?:\d{2})?(?:\d{2})?$/.test(String(item.hsn || "").trim()) ||
    item.gst === undefined || item.gst === "" || !Number.isFinite(Number(item.gst)) ||
    Number(item.gst) < 0 || Number(item.gst) > 100);
  const allocationErrors = new Map(doc.lines.map(item => [item.id, [
    ...partitionErrors(item),
    ...receivingErrors([item], String(doc.h.godown || ""), places.map(place => place.id)),
  ]]));
  const allocationIssues = doc.lines.filter(item => allocationErrors.get(item.id)?.length);
  const missingOnlyHsn = itemIssues.length > 0 && itemIssues.every(item =>
    !item.ocrUnresolved && !String(item.hsn || "").trim() && item.gst != null && item.gst !== "" &&
    Number.isFinite(Number(item.gst)) && Number(item.gst) >= 0 && Number(item.gst) <= 100);
  const itemsFirst = !expanded && !matching && !allocationIssues.length && (!itemIssues.length || missingOnlyHsn);
  const checkingTax = doc.lines.find(item => item.id === expanded && item.id === taxConfirmation),
    validTaxDetails = !checkingTax || (/^\d{4}(?:\d{2})?(?:\d{2})?$/.test(String(checkingTax.hsn || "").trim()) && checkingTax.gst !== "" && checkingTax.gst !== undefined && Number.isFinite(Number(checkingTax.gst)) && Number(checkingTax.gst) >= 0 && Number(checkingTax.gst) <= 100 && number(checkingTax.qty) > 0 && Number.isFinite(Number(checkingTax.rate)) && number(checkingTax.rate) >= 0),
    reviewContext = checkingTax ? `${checkingTax.name} · verify HSN / GST` : itemIssues.length && !(itemsFirst && missingOnlyHsn) ? `${doc.h.purchase_voice_entry ? "Spoken" : "Invoice read"} · ${itemIssues.length} ${itemIssues.length === 1 ? "detail needs" : "details need"} checking` : "Step 1 of 2 · Check invoice";
  // The goods are confirmed on step 2. Everything else that would stop the
  // purchase being recorded is shown here, before staff start receiving.
  const stepErrors = useMemo(() => {
    const received = { ...doc, h: { ...doc.h, physical_receipt_confirmed: true, purchase_receiving_version: 1 } };
    return [...new Set([...errors.filter(error => error !== RECEIPT_NOT_CONFIRMED), ...purchaseEntryErrors(received)])];
  }, [doc, errors]);
  // Confirm purchase first saves the received quantities on this draft. Post
  // on the render that has them, never from the document before that edit.
  useEffect(() => {
    if (!confirming || doc.h.physical_receipt_confirmed !== true) return;
    setConfirming(false);
    if (errors.length) setConfirmError(errors.join(" "));
    else {
      submitted.current = true;
      post();
    }
  }, [confirming, doc, errors, post]);
  useEffect(() => { onContextChange?.(recorded ? "" : reviewContext); }, [onContextChange, recorded, reviewContext]);
  function allocationMessage(item: VoucherLine) {
    const unassigned = receivingAllocations(item, String(doc.h.godown || "")).filter(row => !row.colour && !row.size).reduce((sum, row) => sum + number(row.quantity), 0);
    return item.receiptVariantPlan && unassigned > 0
      ? `${item.name}: ${unassigned} ${item.unit || "pcs"} not assigned to a colour/size.`
      : allocationErrors.get(item.id)?.[0];
  }
  function reviewItem(id: string) {
    const tax = itemIssues.some(item => item.id === id);
    if (tax) setTaxConfirmation(id);
    setExpanded(id);
    requestAnimationFrame(() => {
      const element = document.getElementById(`purchase-review-item-${id}`),
        container = element?.closest<HTMLElement>(".purchase-review-content");
      if (!element || !container) return;
      // Scroll only the item list. scrollIntoView also moved the surrounding
      // workspace and hid its search when the next draft was opened.
      if (tax) container.scrollTop = 0;
      else container.scrollTop += Math.max(0, element.getBoundingClientRect().top - container.getBoundingClientRect().top);
    });
  }
  let candidates: { id: string; name: string; code: string }[] = [];
  try {
    candidates = JSON.parse(String(line?.matchCandidates || "[]"));
  } catch {
    /* A malformed suggestion is never an identity decision. */
  }
  function addItem() {
    edit("add-item");
  }
  if (taxReview)
    return (
      <PurchaseTaxDetails
        doc={doc}
        onClose={() => setTaxReview(false)}
        onDraft={leave}
        onReview={() => {
          setTaxReview(false);
          const line =
            doc.lines.find(
              (item) => !item.hsn || item.gst == null || item.gst === "",
            ) || doc.lines[0];
          if (line) reviewItem(line.id);
          else edit("totals");
        }}
      />
    );
  if (recorded)
    return (
      <RecordedPurchase
        doc={doc}
        photoFor={photoFor}
        share={share}
        invoice={invoice}
        original={original}
        locations={places}
        onReceived={onReceiptSaved}
        justRecorded={submitted.current}
        locationName={location}
        locationFor={(item) =>
          [
            ...new Set(
              receivingAllocations(item, String(doc.h.godown || ""))
                .filter((row) => row.quantity > 0)
                .map(
                  (row) =>
                    places.find((place) => place.id === row.location)?.name ||
                    "Location not recorded",
                ),
            ),
          ].join(" / ")
        }
      />
    );
  if (doc.h.purchase_manual_entry && !doc.lines.length)
    return (
      <ManualPurchaseDetails
        doc={doc}
        locations={places}
        update={update}
        supplier={() => edit("supplier")}
        add={addItem}
        leave={leave}
        manage={manage}
        hasOriginal={hasOriginal}
        original={original}
        sourcePages={sourcePages}
        attachment={manualAttachment}
        charges={() => edit("totals")}
        onLocationCreated={onLocationCreated}
      />
    );
  const compactManual = itemsFirst && !missingTax && !missingOnlyHsn && doc.h.purchase_manual_entry && !hasOriginal && !hasPurchaseSource(doc);
  const invoiceSource = (
<section className="purchase-source-row" data-figma-component="Supplier and invoice">
          <button
            type="button"
            className="purchase-identity-action"
            aria-label="Edit supplier"
            onClick={() => edit("supplier")}
          >
            <strong>{String(doc.h.supplier_name || "Choose supplier")}</strong>
            <small>
              {String(doc.h.bill_no || "Unnumbered invoice")} · {date}
              {doc.h.purchase_voice_entry ? " · spoken" : doc.h.purchase_manual_entry ? " · entered by hand" : ""}
            </small>
          </button>
          {original && (hasOriginal || hasPurchaseSource(doc)) ? (
            <button type="button" className="purchase-source-link" onClick={original}>View invoice <span aria-hidden="true">›</span></button>
          ) : (
            <button type="button" className="purchase-source-link" onClick={() => edit("invoice")}>Edit details <span aria-hidden="true">›</span></button>
          )}
          {doc.h.purchase_voice_entry && doc.h.voice_words ? (
            <details className="purchase-voice-words">
              <summary>What you said</summary>
              <p>{String(doc.h.voice_words)}</p>
            </details>
          ) : null}
        </section>
  );
  const chargeCard = (
        <section className="purchase-charge-card">
          <button
            type="button"
            className="purchase-identity-action"
            onClick={() => (missingTax ? setTaxReview(true) : edit("totals"))}
          >
            <span>Discounts, charges &amp; GST</span>
            <span>Edit ›</span>
          </button>
          <div>
            <span>
              {invoiceInterstate(doc)
                ? `IGST ${money(t.igst)}`
                : `CGST ${money(t.cgst)} · SGST ${money(t.sgst)}`}
            </span>
            <span>{money(t.net)}</span>
          </div>
        </section>
  );
  return (
    <>
      {invoiceSource}
      <div className="purchase-review-search">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder={itemsFirst && !missingOnlyHsn ? "Search items or scan" : "Find or add invoice item"}
          onScan={() => setScan(true)}
        />
      </div>
      <div
        data-manual-review={compactManual || undefined}
        className={`retail-purchase purchase-review-content${itemsFirst ? " purchase-reviewed-items" : ""}`}
        data-figma-node="2387:2047"
      >
        {itemIssues.length && !checkingTax && !(itemsFirst && missingOnlyHsn) ? <div className="purchase-review-attention" role="status">
          <span>{itemIssues.length} {itemIssues.length === 1 ? "detail needs" : "details need"} checking</span>
          <Button variant="navigation" onClick={() => reviewItem(itemIssues[0].id)}>{itemIssues[0].name} · {!/^\d{4}(?:\d{2})?(?:\d{2})?$/.test(String(itemIssues[0].hsn || "").trim()) || /HSN/i.test(String(itemIssues[0].ocrUnresolved || "")) ? "HSN" : "Item details"} ›</Button>
        </div> : null}
        {bill ? <CheckNotice title={bill.title} onOpen={() => setBillOpen(true)}>{bill.message}</CheckNotice> : null}
        <div className="purchase-items-heading">
          <strong>Items · {doc.lines.length}</strong>
          <TertiaryAction onClick={addItem}>
            Add item
          </TertiaryAction>
        </div>
        {taxWarnings.unavailable ? (
          <p role="status">{taxWarnings.unavailable}</p>
        ) : null}
        {doc.lines.map((item, index) => {
          if (
            !`${item.name} ${item.code} ${item.supplierCode}`
              .toLowerCase()
              .includes(search.toLowerCase())
          )
            return null;
          const groups = receiptPartitions(item),
            photoUrl = photoFor(item);
          const code = String(item.supplierCode || "").trim().toLowerCase();
          const name = String(item.name || "").trim().toLowerCase();
          const repeatsCode = Boolean(code && (name === code || name.endsWith(" " + code)));
          const sizeReview = itemsFirst && !missingOnlyHsn && !item.colour && groups.every(row => !row.colour);
          const sizeSummary = sizeReview ? receiptVariantSummary(item, "size-quantities") : "";
          const compactArticle = sizeReview || (itemsFirst && (repeatsCode || missingOnlyHsn));
          const unsizedReceipt = groups.length === 1 && !groups[0].size && !groups[0].colour
            && groups[0].quantity === number(item.receivedQty ?? item.qty);
          const inlineSizes = itemsFirst && (!groups.length || unsizedReceipt) && !item.size && !item.receiptVariantPlan
            && doc.h.godown && number(item.receivedQty ?? item.qty) > 0;
          const unitPrice = `${number(item.qty)} ${item.unit || "pcs"} · ${money(number(item.rate))}/${item.unit === "pcs" || !item.unit ? "pc" : item.unit}`;
          return (
            <article className="purchase-product-card" data-compact-article={compactArticle || undefined} data-size-review={sizeReview || undefined} data-hsn-review={itemsFirst && missingOnlyHsn || undefined} id={`purchase-review-item-${item.id}`} key={item.id}>
              <div className="purchase-product-identity">
                <button
                  type="button"
                  className="purchase-photo-slot"
                  aria-label={`${photoUrl ? "View" : "Add"} photo for ${item.name}`}
                  onClick={() => photo(index)}
                >
                  {photoUrl ? (
                    <img src={photoUrl} alt="" />
                  ) : (
                    <>
                      <img
                        src="/approved/icons/plus.svg"
                        width="22"
                        height="22"
                        alt=""
                      />
                      <small>{compactArticle ? "Add photo" : "Photo"}</small>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  className={itemsFirst && missingOnlyHsn ? "purchase-identity-action purchase-hsn-edit" : "purchase-identity-action"}
                  aria-label={`Edit ${item.name}`}
                  aria-expanded={expanded === item.id}
                  onClick={() =>
                    setExpanded((value) => (value === item.id ? null : item.id))
                  }
                >
                  <strong>{item.name}</strong>
                  {(sizeReview || (itemsFirst && missingOnlyHsn)) && <img className="purchase-edit-chevron" src="/approved/icons/filter-chevron.svg" alt="" />}
                  {compactArticle ? <>{!sizeReview && !repeatsCode && item.supplierCode && <small>{item.supplierCode}</small>}<small>{unitPrice}</small></> : <small>
                    Supplier article{" "}
                    {String(item.supplierCode || item.code || "Not set")}
                    {expanded === item.id ? ` · ${number(item.qty)} ${item.unit || "units"}` : ""}
                  </small>}
                </button>
                {compactArticle ? <strong className="purchase-article-amount">{money(t.lines[index].taxable)}</strong> : null}
              </div>
              {expanded === item.id && typeof item.clothingProfileId === "string" && typeof item.visualImageId === "string" && (
                <PurchaseCapDesignReview key={item.id + item.visualImageId} profileId={item.clothingProfileId} assetId={item.visualImageId}/>
              )}
              {capturedPurchaseLine(doc, item) && <Button variant="navigation" onClick={() => setCapturedId(item.id)}>Captured details</Button>}
              {expanded === item.id ? (
                <div
                  className="purchase-preparation-fields"
                  data-figma-node="2387:2410"
                >
                  {[
                    ["qty", `Quantity · ${item.unit || "pcs"}`],
                    ["rate", `Rate · ₹/${item.unit || "pcs"}`],
                    ["hsn", "HSN"],
                    ["disc", "Item discount %"],
                  ].map(([key, label]) => (
                    <EditableField key={key} label={key === "hsn" && checkingTax?.id === item.id ? "HSN · verify" : label}>
                      <input
                        aria-label={`${item.name} ${label}`}
                        type={key === "hsn" ? "text" : "number"}
                        min="0"
                        step="any"
                        value={String(item[key] ?? "")}
                        onChange={(event) =>
                          update((value) => {
                            const row = value.lines.find(
                              (line) => line.id === item.id,
                            );
                            if (row) {
                              row[key] = event.target.value;
                              if (key === "qty") {
                                value.h.physical_receipt_confirmed = false;
                                delete row.ocrUnresolved;
                              }
                              if (key === "rate") delete row.ocrUnresolved;
                            }
                          })
                        }
                      />
                    </EditableField>
                  ))}
                </div>
              ) : null}
              {expanded === item.id ? (
                <label className="purchase-expanded-gst">
                  <span>GST rate</span>
                  <span>
                    <input
                      aria-label={`${item.name} GST rate %`}
                      type="number"
                      min="0"
                      step="any"
                      value={String(item.gst ?? "")}
                      onChange={(event) => update((value) => {
                        const row = value.lines.find((line) => line.id === item.id);
                        if (row) row.gst = event.target.value;
                      })}
                    />
                    <span aria-hidden="true">%</span>
                  </span>
                </label>
              ) : null}
              {!compactArticle && expanded !== item.id ? <div className="purchase-product-value">
                <small>
                  {number(item.qty)} {String(item.unit || "pcs")} ·{" "}
                  {money(number(item.rate))}/{item.unit === 'pcs' || !item.unit ? 'pc' : String(item.unit)}
                </small>
                <strong>{money(t.lines[index].taxable)}</strong>
              </div> : null}
              {inlineSizes ? (
                <PurchaseInlineSizes line={item} original={groups[0]} location={String(groups[0]?.location || item.receivingLocation || doc.h.godown)} initialOpen={!doc.h.purchase_manual_entry && index === 0}
                  onChange={rows => update(current => {
                    const line = current.lines.find(line => line.id === item.id);
                    if (line) {
                      line.receiptPartitions = JSON.stringify(rows);
                      current.h.physical_receipt_confirmed = false;
                    }
                  })} />
              ) : null}
              {groups.length && !inlineSizes ? (
                <div className="purchase-product-variants">
                  {[...new Set(groups.map(row => row.colour))].map((colour) => (
                    <button
                      type="button"
                      className="purchase-identity-action"
                      key={colour || 'unresolved-colour'}
                      onClick={() => {
                        setAddingColour(false);
                        setColours(item.id);
                      }}
                    >
                      {sizeReview ? <>
                        <span>{sizeSummary || "Add sizes"}</span>
                        {sizeSummary ? <small>Edit</small> : <img src="/approved/icons/filter-chevron.svg" width="17" height="17" alt="" />}
                      </> : <>
                      <span className="purchase-colour-label">
                        {['navy', 'white'].includes(String(colour || '').trim().toLowerCase()) ? <img src={`/approved/icons/purchase-${String(colour).trim().toLowerCase()}-colour.svg`} width="12" height="12" alt="" /> : <span className="purchase-colour-marker-space" aria-hidden="true" />}
                        {colour || "Sizes"}
                      </span>
                      <small>
                        {groups.filter(row => row.colour === colour).map(row => row.size ? `${row.size} ${row.quantity}` : `${row.quantity} ${item.unit || 'pcs'}`).join(' · ')}
                      </small>
                      </>}
                    </button>
                  ))}
                </div>
              ) : null}
              {expanded === item.id && groups.some((row) => row.colour) ? <small className="purchase-expanded-colour-help">Tap {[...new Set(groups.map((row) => row.colour).filter(Boolean))].join(" / ")} to edit sizes and quantities.</small> : null}
              {allocationErrors.get(item.id)?.length ? <p className="purchase-item-validation" role="status">{allocationMessage(item)}<small>Fix quantities before confirming.</small></p> : null}
              <TertiaryAction
                onClick={() => {
                  setAddingColour(true);
                  setColours(item.id);
                }}
              >
                Add colour
              </TertiaryAction>
              {!checkingTax && !String(item.hsn || "").trim() && item.gst != null && item.gst !== "" && (
                <button type="button" className="purchase-item-validation purchase-hsn-issue" onClick={() => reviewItem(item.id)}>
                  HSN needs checking<small>{item.name} · verify against original invoice</small>
                </button>
              )}
              {!sizeReview && !(itemsFirst && missingOnlyHsn) && <div className="purchase-product-tax">
                <button
                  type="button"
                  className="purchase-identity-action"
                  onClick={() => reviewItem(item.id)}
                >
                  HSN {String(item.hsn || "Not set")} · GST{" "}
                  {item.gst == null || item.gst === "" ? "Not set" : `${number(item.gst)}%`}
                </button>
                <Button
                  variant="navigation"
                  onClick={() => {
                    setNoteDraft(String(item.note || ""));
                    setNotes(item.id);
                  }}
                >
                  {item.note ? "Edit note" : "+ Add note"}
                </Button>
              </div>}
              {expanded === item.id ? (
                <Button variant="navigation" onClick={() => edit(`new-item:${item.id}`)}>
                  Item details
                </Button>
              ) : null}
              {expanded === item.id && !doc.h.purchase_manual_entry && item.supplierCode ? (
                <Button variant="navigation" onClick={() => edit(`match-item:${item.id}`)}>Select saved item</Button>
              ) : null}
              {item.purchaseMatch === "ambiguous" ? (
                <Button
                  variant="navigation"
                  onClick={() => setMatching(item.id)}
                >
                  Choose design
                </Button>
              ) : null}
              {taxWarnings[item.id] && !(itemsFirst && missingOnlyHsn && !String(item.hsn || "").trim() && taxWarnings[item.id] === unreviewedItemTax) ? (
                <p role="status" className="ci-amber">
                  {taxWarnings[item.id]}
                </p>
              ) : null}
              {item.visualUploadStatus === "failed" ? (
                <small role="status">
                  Photo retained · retry from Item photos
                </small>
              ) : null}
            </article>
          );
        })}
        {!compactManual && chargeCard}
        <details>
          <summary>Invoice and delivery details</summary>
          {compactManual && chargeCard}
          <Button variant="navigation" onClick={() => edit("invoice")}>
            Edit invoice details
          </Button>
          <Button variant="navigation" onClick={() => edit("transport")}>
            Transport details
          </Button>
          <PlaceSelect
            entity={String(doc.h.company_entity_id || "")}
            label="Default receiving location"
            value={String(doc.h.godown || "")}
            locations={places}
            onCreated={(place) => setNewPlaces((value) => [...value, place])}
            onChange={(value) =>
              update((current) => {
                current.h.godown = value;
              })
            }
          />
          {manage ? (
            <Button variant="navigation" onClick={manage}>
              Invoice actions
            </Button>
          ) : null}
        </details>
        {stepErrors.length ? (
          <ul className="retail-error" aria-label="Details to check">
            {stepErrors.map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        ) : null}
      </div>
      <PrimaryActionBar flow className="purchase-review-footer">
        {itemsFirst && missingOnlyHsn ? <div className="purchase-review-total">
          <span>{itemIssues.length} {itemIssues.length === 1 ? "detail needs" : "details need"} checking</span><strong>{money(t.net)}</strong>
        </div> : !checkingTax && !allocationIssues.length && !itemIssues.length ? <div className="purchase-review-total"><span>{receiptInvoicedSummary(doc)} · {doc.lines.length} {doc.lines.length === 1 ? "item" : "items"}</span><strong>{money(Number.isFinite(doc.sourceTotal) ? Number(doc.sourceTotal) : t.net)}</strong></div> : <strong>
          {checkingTax ? "Verify the HSN and GST before continuing" : allocationIssues.length ? `${allocationIssues.length} ${allocationIssues.length === 1 ? "item needs" : "items need"} review` : <>{money(Number.isFinite(doc.sourceTotal) ? Number(doc.sourceTotal) : t.net)}{itemIssues.length && Number.isFinite(doc.sourceTotal) ? " on invoice" : ""} · {receiptInvoicedSummary(doc)} · {itemIssues.length ? "check HSN / GST" : `${doc.lines.length} ${doc.lines.length === 1 ? "item" : "items"}`}</>}
        </strong>}
        <Button
          variant="primary"
          disabled={busy || !validTaxDetails || (!expanded && stepErrors.length > 0 && !allocationIssues.length)}
          onClick={() => {
            if (expanded) {
              if (checkingTax) update(value => { const item = value.lines.find(line => line.id === checkingTax.id); if (item) delete item.ocrUnresolved; });
              setExpanded(null); setTaxConfirmation(null);
            }
            else if (allocationIssues.length) {
              const first = allocationIssues[0];
              if (allocationErrors.get(first.id)?.some(error => /location/i.test(error))) setReceiving(true);
              else { setAddingColour(false); setColours(first.id); }
            }
            else { setConfirmError(""); setReceiving(true); }
          }}
        >
          {checkingTax ? "Confirm item details" : expanded ? "Apply item details" : allocationIssues.length ? "Go to first issue" : "Continue to receive"}
        </Button>
        <Button disabled={busy} onClick={leave}>
          Save draft
        </Button>
      </PrimaryActionBar>
      {bill && billOpen ? <BillCheckPage bill={bill} supplier={String(doc.h.supplier_name || "")} invoice={String(doc.h.bill_no || "")}
        onPhoto={original && (hasOriginal || hasPurchaseSource(doc)) ? original : undefined} onClose={() => setBillOpen(false)} /> : null}
      {originalLine && capturedItem && <CapturedPurchaseDetails key={capturedItem.id} line={capturedItem} source={originalLine}
        update={update} close={() => setCapturedId(null)} />}
      {receiving ? (
        <ReceivedItems
          doc={doc}
          label={sending ? (busy ? "Sending…" : "Send to check") : busy ? "Recording…" : "Confirm purchase"}
          busy={busy}
          error={confirmError || postNotice}
          tax={gst > 0 ? money(gst) : undefined}
          total={Number.isFinite(t.net) ? money(t.net) : undefined}
          onSaveDraft={leave}
          photoFor={photoFor}
          onPhoto={photo}
          locations={places}
          update={update}
          onClose={() => setReceiving(false)}
          onContinue={() => { setConfirmError(""); setConfirming(true); }}
        />
      ) : null}
      {colours
        ? doc.lines
            .filter((item) => item.id === colours)
            .map((item) => (
              <PurchaseVariants
                key={item.id}
                line={item}
                adding={addingColour}
                entity={String(doc.h.company_entity_id||'')}
                location={String(doc.h.godown || "")}
                onClose={() => setColours(null)}
                onChange={(rows) =>
                  update((value) => {
                    const row = value.lines.find((line) => line.id === item.id);
                    if (row) {
                      row.receiptPartitions = JSON.stringify(rows);
                      delete row.receiptVariantPlan;
                      value.h.physical_receipt_confirmed = false;
                    }
                  })
                }
                onPhoto={(id) => photo(doc.lines.indexOf(item), id)}
              />
            ))
        : null}
      {matching && line ? (
        <PurchaseItemMatch
          key={line.id}
          name={line.name}
          supplier={String(doc.h.supplier_name || "Supplier")}
          supplierCode={String(line.supplierCode || "Not set")}
          candidates={candidates}
          colours={[...new Set(receiptPartitions(line).map(part => part.colour).filter(Boolean))]}
          onReviewArticle={() => { setMatching(null); edit(`new-item:${line.id}`); }}
          onClose={() => setMatching(null)}
          onChoose={(id) => {
            update((value) => {
              const selected = value.lines.find((item) => item.id === line.id);
              if (selected) {
                selected.selectedProductId = id;
                delete value.h.retail_matching_key;
              }
            });
            setMatching(null);
          }}
        />
      ) : null}
      {notes ? (
        <div className="purchase-item-note-overlay"><Sheet compact title="Item note" onClose={() => setNotes(null)}>
          <small>
            {doc.lines.find((item) => item.id === notes)?.name} · Supplier
            article {doc.lines.find((item) => item.id === notes)?.supplierCode}
          </small>
          <EditableField label="Note">
            <input
              aria-label="Item note"
              maxLength={2000}
              value={noteDraft}
              onChange={(event) => setNoteDraft(event.target.value)}
            />
          </EditableField>
          <Button
            variant="primary"
            onClick={() => {
              update((value) => {
                const item = value.lines.find((item) => item.id === notes);
                if (item) item.note = noteDraft;
              });
              setNotes(null);
            }}
          >
            Save note
          </Button>
          <Button onClick={() => setNotes(null)}>
            Cancel
          </Button>
        </Sheet></div>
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
    </>
  );
}
