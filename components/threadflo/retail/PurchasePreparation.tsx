"use client";
import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { ProductionSearchScan } from "../production/ProductionActions";
import {
  type VoucherDocument,
  type VoucherLine,
  number,
} from "@/lib/threadflo/voucher-config";
import type { PurchaseSource } from "@/lib/threadflo/purchase-source";
import { captureJSON } from "@/lib/smart-capture/client";
import {
  Button,
  TaskHeader,
  EditableField,
  EditableActionField,
  NavigationAction,
  DirectoryRecord,
  money,
} from "../ui";
import { PrimaryActionBar } from "../foundation";
import { ProductionFlow } from "../production/ProductionFlow";
import type { Place } from "../PlaceSelect";
import { hasPurchaseSource } from "@/lib/threadflo/purchase-invoice";
import "./purchase-return.css";
import { PurchaseReceivingLocation } from "./PurchaseReceivingLocation";
import { ColourFromPhoto } from "./ColourFromPhoto";
import { OtherColoursFromPhoto, WorkFromPhoto } from "./DetailsFromPhoto";
import { usePhotoReading } from "./usePhotoReading";
import { sameWord } from "@/lib/threadflo/photo-details";
import { markVoiceSeen, voiceHeard } from "@/lib/voice/live-fill";
const Scanner = dynamic(() =>
  import("@/components/os/ProductCodeScannerDialog").then(module => module.ProductCodeScannerDialog),
);

function PickerSearch({ label, hint, value, scanLabel, onChange }: {
  label: string; hint: string; value: string; scanLabel: string; onChange: (query: string) => void;
}) {
  const [scanning, setScanning] = useState(false);
  return <>
    <ProductionSearchScan label={label} scanLabel={scanLabel} placeholder={hint} value={value} onChange={onChange} onScan={() => setScanning(true)} />
    {scanning && <Scanner open title={label} onClose={() => setScanning(false)}
      onScanValue={async code => { onChange(code); setScanning(false); return true; }} />}
  </>;
}

function PickerRow({ title, detail, selected, onClick }: {
  title: string; detail: string; selected: boolean; onClick: () => void;
}) {
  return <button type="button" className="purchase-picker-row" aria-pressed={selected} onClick={onClick}>
    <span className="purchase-picker-circle" aria-hidden="true" />
    <span><strong>{title}</strong><small>{detail}</small></span>
  </button>;
}
/** Tapping the supplier chooses it. There is no second "use selected" step. */
function SupplierRow({ title, detail, current, disabled, onClick }: {
  title: string; detail: string; current: boolean; disabled: boolean; onClick: () => void;
}) {
  return <button type="button" className="purchase-picker-row purchase-supplier-row" aria-current={current || undefined} disabled={disabled} onClick={onClick}>
    <span><strong>{title}</strong><small>{detail}</small></span>
    <img src="/approved/icons/filter-chevron.svg" width="16" height="16" alt="" />
  </button>;
}
type Update = (fn: (doc: VoucherDocument) => void) => void;
export type ManualInvoiceAttachment = { attach: (files: File[]) => void; pending: boolean; retry?: () => void };
export function ManualPurchaseDetails({
  doc,
  locations,
  update,
  supplier,
  add,
  leave,
  manage,
  hasOriginal,
  original,
  charges,
  sourcePages,
  attachment,
  onLocationCreated,
}: {
  doc: VoucherDocument;
  locations: Place[];
  update: Update;
  supplier: () => void;
  add: () => void;
  leave: () => void;
  manage?: () => void;
  hasOriginal?: boolean;
  original?: () => void;
  charges: () => void;
  sourcePages?: number;
  attachment?: ManualInvoiceAttachment;
  onLocationCreated?: () => void;
}) {
  const upload = useRef<HTMLInputElement>(null);
  const [choosingLocation, setChoosingLocation] = useState(false), [createdLocations, setCreatedLocations] = useState<Place[]>([]);
  const places = [...new Map([...locations, ...createdLocations].map(place => [place.id, place])).values()];
  const savedInvoice = Boolean(original && (hasOriginal || hasPurchaseSource(doc)));
  const canAdd = Boolean(String(doc.h.bill_no || "").trim() && String(doc.h.date || "").trim() && doc.h.godown && (doc.h.party || String(doc.h.supplier_name || "").trim()));
  return (
    <>
      <div className="purchase-return-content purchase-manual-document" data-figma-node={savedInvoice ? "2947:26774" : "2931:22529"}>
        <section className="purchase-return-summary">
          <strong>Invoice details</strong>
          <div className="purchase-correction-rates">
            <EditableField label="Invoice number">
              <input
                aria-label="Invoice number"
                placeholder="Enter number"
                data-voice-heard={voiceHeard(doc, "bill_no") || undefined}
                onFocus={() => { if (voiceHeard(doc, "bill_no")) update((value) => markVoiceSeen(value, "bill_no")); }}
                value={String(doc.h.bill_no || "")}
                onChange={(event) =>
                  update((value) => {
                    value.h.bill_no = event.target.value;
                  })
                }
              />
            </EditableField>
            <EditableField label="Invoice date">
              <input
                aria-label="Invoice date"
                type="date"
                data-voice-heard={voiceHeard(doc, "date") || undefined}
                onFocus={() => { if (voiceHeard(doc, "date")) update((value) => markVoiceSeen(value, "date")); }}
                value={String(doc.h.date || "")}
                onChange={(event) =>
                  update((value) => {
                    value.h.date = event.target.value;
                  })
                }
              />
            </EditableField>
          </div>
          <EditableActionField
            label="Supplier"
            value={String(doc.h.supplier_name || "Search or add supplier")}
            aria-label="Choose supplier"
            data-voice-heard={voiceHeard(doc, "supplier_name") || undefined}
            onClick={() => { if (voiceHeard(doc, "supplier_name")) update((value) => markVoiceSeen(value, "supplier_name")); supplier(); }}
          />
        </section>

          <section>
            <h2>Items</h2>
            <NavigationAction aria-label="Add invoice item" disabled={!canAdd} onClick={add}>
              <span>Add invoice item</span><small>Article, quantity and rate</small>
            </NavigationAction>
          </section>
          <section>
            <h2>Optional</h2>
            {savedInvoice ? <NavigationAction aria-label="View saved supplier invoice" onClick={original}>
              <span>Original supplier invoice{sourcePages ? ` · ${sourcePages} ${sourcePages === 1 ? "page" : "pages"}` : ""}</span><small>{sourcePages ? "View saved photo" : "View saved original"}</small>
            </NavigationAction> : attachment && <NavigationAction aria-label="Attach supplier invoice" disabled={attachment.pending} onClick={() => upload.current?.click()}>
              <span>Attach supplier invoice</span><small>Photo or PDF</small>
            </NavigationAction>}
            {attachment && <input ref={upload} type="file" aria-label="Supplier invoice files" hidden multiple accept="application/pdf,image/jpeg,image/png,image/webp"
              onChange={e => { const files = Array.from(e.currentTarget.files || []); e.currentTarget.value = ""; if (files.length) attachment.attach(files); }} />}
            {attachment?.pending && <small role="status">Saving original supplier invoice…</small>}
            {attachment?.retry && <Button variant="navigation" onClick={attachment.retry}>Retry saving supplier invoice</Button>}
            <NavigationAction onClick={charges}><span>Discounts, charges &amp; GST</span><small>Edit only when needed</small></NavigationAction>
            <EditableActionField label="Receiving location" aria-label="Receiving location" value={places.find(place => place.id === doc.h.godown)?.name || "Choose location"} onClick={() => setChoosingLocation(true)} />
          </section>
      </div>
      <PrimaryActionBar flow>
        <Button variant="primary" disabled>Continue to review</Button>
        <Button onClick={leave}>Save draft</Button>
      </PrimaryActionBar>
      {choosingLocation ? <PurchaseReceivingLocation doc={doc} locations={places} update={update} onClose={() => setChoosingLocation(false)} onCreated={place => { setCreatedLocations(current => [...current.filter(row => row.id !== place.id), place]); onLocationCreated?.(); }} /> : null}
    </>
  );
}
type Supplier = {
  id: string;
  name: string;
  gstin?: string;
  phone?: string;
  location?: string;
};
export function PurchaseSupplier({
  doc,
  update,
  onClose,
  onCreated,
}: {
  doc: VoucherDocument;
  update: Update;
  onClose: () => void;
  onCreated: () => void;
}) {
  function retainedFields(): Record<string, string> {
    try {
      const request = JSON.parse(String(doc.h.purchase_supplier_create_request || "null"));
      if (request) return { supplier_name: String(request.name || ""), supplier_gstin: String(request.gstin || ""), supplier_phone: String(request.phone || ""), supplier_address: String(request.address || ""), unregistered: request.unregistered === true ? "yes" : "" };
      const fields = JSON.parse(String(doc.h.purchase_supplier_form_draft || "null"));
      if (fields) return fields;
    } catch { /* Keep the original retained request; never replace its operation ID here. */ }
    return {};
  }
  const [adding, setAdding] = useState(Boolean(doc.h.purchase_supplier_create_request || doc.h.purchase_supplier_form_draft)),
    [formFields, setFormFields] = useState<Record<string, string>>(retainedFields),
    [query, setQuery] = useState(""),
    [records, setRecords] = useState<Supplier[]>([]),
    [offset, setOffset] = useState(0),
    [more, setMore] = useState(false),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    if (adding) return;
    const controller = new AbortController(),
      timer = setTimeout(() => {
        setLoading(true);
        void fetch(
          `/api/purchase-invoices/masters?kind=supplier&q=${encodeURIComponent(query)}&offset=${offset}`,
          { signal: controller.signal, cache: "no-store" },
        )
          .then(async (response) => {
            const body = await response.json();
            if (controller.signal.aborted) return;
            if (!response.ok) throw Error(body.error);
            setError("");
            setRecords((previous) =>
              offset ? [...previous, ...body.records] : body.records,
            );
            setMore(body.hasMore);
          })
          .catch((failure) => {
            if (!controller.signal.aborted) setError(failure.message);
          })
          .finally(() => {
            if (!controller.signal.aborted) setLoading(false);
          });
      }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [adding, query, offset, retry]);
  function searchSuppliers(value: string) {
    if (value === query && offset === 0) return;
    setQuery(value);
    setOffset(0);
    setRecords([]);
    setMore(false);
    setError("");
    setLoading(true);
  }
  function set(key: string, value: string) {
    const next = { ...formFields, [key]: value };
    setFormFields(next);
    update(value => { value.h.purchase_supplier_form_draft = JSON.stringify(next); });
  }
  function beginAdding() {
    let fields = retainedFields();
    if (!Object.keys(fields).length) {
      const name = query.trim() || (!doc.h.party ? String(doc.h.supplier_name || "") : ""),
        retainGuess = !doc.h.party && (!query.trim() || name === String(doc.h.supplier_name || ""));
      fields = { supplier_name: name, supplier_gstin: retainGuess ? String(doc.h.supplier_gstin || "") : "", supplier_phone: retainGuess ? String(doc.h.supplier_phone || "") : "", supplier_address: retainGuess ? String(doc.h.supplier_address || "") : "" };
    }
    setFormFields(fields); setAdding(true); setError("");
    update(value => { value.h.purchase_supplier_form_draft = JSON.stringify(fields); });
  }
  function cancelAdding() {
    if (!doc.h.purchase_supplier_create_request) {
      update(value => { delete value.h.purchase_supplier_form_draft; });
      setFormFields({}); setError("");
    }
    setAdding(false);
  }
  function choose(record: Supplier) {
    update((value) => {
      Object.assign(value.h, {
        party: record.id,
        supplier_name: record.name,
        supplier_gstin: record.gstin || "",
        supplier_phone: record.phone || "",
        supplier_address: record.location || "",
        purchase_supplier_state: "matched",
      });
      delete value.h.retail_matching_key;
      delete value.h.purchase_supplier_form_draft;
    });
    onClose();
  }
  async function save() {
    if (busy) return;
    if (!doc.h.purchase_supplier_create_request) {
      const gst = String(formFields.supplier_gstin || "")
          .trim()
          .toUpperCase(),
        phone = String(formFields.supplier_phone || "").trim(),
        address = String(formFields.supplier_address || "").trim();
      if (
        !String(formFields.supplier_name || "").trim() ||
        phone.length > 40 ||
        address.length > 1000 ||
        (gst && !/^\d{2}[A-Z0-9]{13}$/.test(gst))
      ) {
        setError(
          "Verify the supplier name, phone, address and GSTIN before saving.",
        );
        return;
      }
    }
    setBusy(true);
    setError("");
    try {
      let request: any;
      try {
        request = JSON.parse(
          String(doc.h.purchase_supplier_create_request || "null"),
        );
      } catch {}
      if (doc.h.purchase_supplier_create_request &&
          (!request || typeof request !== "object" || typeof request.id !== "string" || !request.id)) {
        throw Error("The retained supplier request could not be read. Keep this draft and recover the original request before saving again.");
      }
      request ||= {
        id: crypto.randomUUID(),
        kind: "supplier",
        ...(formFields.unregistered === "yes" ? { unregistered: true } : {}),
        name: String(formFields.supplier_name || "").trim(),
        gstin: String(formFields.supplier_gstin || "")
          .trim()
          .toUpperCase(),
        phone: String(formFields.supplier_phone || "").trim(),
        address: String(formFields.supplier_address || "").trim(),
      };
      update((value) => {
        value.h.purchase_supplier_create_request = JSON.stringify(request);
      });
      const saved = await captureJSON(
        "/api/purchase-invoices/masters",
        request,
      );
      choose(saved as Supplier);
      update((value) => {
        delete value.h.purchase_supplier_create_request;
      });
      onCreated();
    } catch (failure) {
      setError((failure as Error).message);
      if ((failure as { status?: number }).status === 409) {
        // The server rejected the request without creating a new supplier.
        // Return to selection without locking this draft into retrying it.
        update((value) => { delete value.h.purchase_supplier_create_request; delete value.h.purchase_supplier_form_draft; });
        setQuery(String(formFields.supplier_name || ""));
        setAdding(false);
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <ProductionFlow
      label={adding ? "New supplier" : "Supplier"}
      locked={busy}
      onClose={() => { if (adding) cancelAdding(); onClose(); }}
    >
      <TaskHeader
        title={adding ? "New supplier" : "Supplier"}
        onBack={() => (adding && !busy ? cancelAdding() : onClose())}
      />
      <div
        className={`purchase-return-content purchase-v3-picker ${adding ? "purchase-v3-supplier-form" : ""}`}
        data-scanned-supplier={!doc.h.purchase_manual_entry && !adding || undefined}
        data-figma-node={doc.h.purchase_manual_entry ? (adding ? "2947:26612" : "2947:26581") : (adding ? "2931:22443" : "2931:22397")}
      >
        {error ? (
          <p role="alert">
            {error}
            <Button
              variant="navigation"
              onClick={() => setRetry((value) => value + 1)}
            >
              Retry suppliers
            </Button>
          </p>
        ) : null}
        {adding ? (
          <>
            <small>{doc.h.purchase_manual_entry ? "Create the supplier for this manual purchase." : "Only the details not already captured from the invoice need confirmation."}</small>
            {[
              ["supplier_name", "Supplier name"],
              ["supplier_phone", "Phone"],
              ["supplier_address", "Address"],
              ["supplier_gstin", "GSTIN · if available"],
            ].map(([key, label]) => (
              <EditableField label={key === "supplier_address" ? "City / address" : key === "supplier_gstin" ? "GSTIN (optional)" : label} key={key}>
                <input
                  aria-label={label}
                  placeholder={key === "supplier_gstin" ? "Not provided" : undefined}
                  value={String(formFields[key] || "")}
                  disabled={
                    busy || Boolean(doc.h.purchase_supplier_create_request) || (key === "supplier_gstin" && formFields.unregistered === "yes")
                  }
                  maxLength={
                    key === "supplier_address"
                      ? 1000
                      : key === "supplier_gstin"
                        ? 15
                        : 160
                  }
                  onChange={(event) => set(key, event.target.value)}
                />
              </EditableField>
            ))}
            <label className="purchase-registration-choice">
              <input type="checkbox" checked={formFields.unregistered === "yes"}
                disabled={busy || Boolean(doc.h.purchase_supplier_create_request) || Boolean(formFields.supplier_gstin?.trim())}
                onChange={event => set("unregistered", event.target.checked ? "yes" : "")} />
              <span>Supplier is unregistered<small>No GSTIN provided</small></span>
            </label>
            <small>
              {doc.h.purchase_manual_entry
                ? "Creates a supplier record and selects it for this draft. This does not record the purchase or add stock."
                : "Adds this supplier to the same Supplier Master and selects it for the purchase. No purchase is recorded."}
            </small>
          </>
        ) : (
          <>
            <PickerSearch label="Supplier name search" scanLabel="Scan supplier code" hint="Search suppliers" value={query} onChange={searchSuppliers}/>
            <h2>Suppliers</h2>
            {loading ? <small role="status">Loading suppliers…</small> : null}
            {records.map(record => <SupplierRow key={record.id} title={record.name}
              detail={[record.location || record.gstin, "saved supplier"].filter(Boolean).join(" · ")}
              current={doc.h.party === record.id} disabled={loading} onClick={() => choose(record)} />)}
            {!loading && !error && !records.length && query.trim() ? <small role="status">No matching suppliers.</small> : null}
            {more ? (
              <Button
                variant="navigation"
                disabled={loading}
                onClick={() => setOffset((value) => value + 25)}
              >
                More suppliers
              </Button>
            ) : null}
            <button type="button" className="purchase-picker-add" onClick={beginAdding}>+ Add new supplier</button>
          </>
        )}
      </div>
      {adding ? (
        <PrimaryActionBar flow>
          <Button
            variant="primary"
            loading={busy}
            disabled={!String(formFields.supplier_name || "").trim()}
            onClick={() => void save()}
          >
            {doc.h.purchase_supplier_create_request
              ? "Retry original save"
              : "Save supplier"}
          </Button>
        </PrimaryActionBar>
      ) : null}
    </ProductionFlow>
  );
}
export function PurchaseItemChooser({
  doc,
  invoiceLineId,
  source,
  update,
  onClose,
  onNew,
}: {
  doc: VoucherDocument;
  source: PurchaseSource;
  update: Update;
  onClose: () => void;
  onNew: (lineId: string) => void;
  invoiceLineId?: string;
}) {
  const [query, setQuery] = useState(""),
    [selectedId, setSelectedId] = useState(""),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(""),
    [revision, setRevision] = useState(0);
  useEffect(() => {
    let live = true;
    setError("");
    setLoading(true);
    void source
      .prepareSupplier(
        String(doc.h.party || ""),
        String(doc.h.company_entity_id || ""),
      )
      .catch((failure) => {
        if (live) setError(failure.message);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [source, doc.h.party, doc.h.company_entity_id, revision]);
  const products = source.supplierProducts(
    String(doc.h.party || ""),
    String(doc.h.company_entity_id || ""),
  );
  const manual = Boolean(doc.h.purchase_manual_entry);
  const invoiceLine = doc.lines.find(line => line.id === invoiceLineId);
  const article = String(invoiceLine?.supplierCode || "");
  const eligibleIds = new Set<string>();
  if (invoiceLine) {
    try {
      const candidates = JSON.parse(String(invoiceLine.matchCandidates || "[]"));
      if (Array.isArray(candidates)) {
        for (const candidate of candidates) if (typeof candidate?.id === "string") eligibleIds.add(candidate.id);
      }
    } catch { /* Retain the source line if its suggestions cannot be read. */ }
  }
  const visibleProducts = products.filter((product) =>
    (!invoiceLineId || eligibleIds.has(product.id)) &&
    [product.title, product.business_product_code, product.supplier_item_code, product.barcode, product.palki_sku].filter(Boolean).join(" ")
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const selectedProduct = visibleProducts.find(product => product.id === selectedId);
  function useSelectedItem() {
    if (!selectedProduct || loading || error) return;
    update(value => {
      if (invoiceLineId) {
        const current = value.lines.find(line => line.id === invoiceLineId);
        if (!current || current.supplierCode !== invoiceLine?.supplierCode) return;
        current.selectedProductId = selectedProduct.id;
        delete value.h.retail_matching_key;
      } else {
        const line = source.purchaseLine(selectedProduct);
        // Exact matching identifies a saved design by the supplier's article, so carry it with the selection.
        const supplierCode = String(line.supplierCode || selectedProduct.supplier_item_code || "");
        value.lines.push({ ...line, supplierCode, purchaseNewItem: false, selectedProductId: selectedProduct.id });
      }
      value.h.physical_receipt_confirmed = false;
    });
    onClose();
  }
  return (
    <ProductionFlow label="Select saved item" onClose={onClose}>
      <TaskHeader
        title="Select saved item"
        onBack={onClose}
      />
      <div
        className={`purchase-return-content purchase-v3-picker purchase-saved-item-picker${invoiceLine ? " purchase-matching-article" : ""}`}
        data-figma-node={manual ? "2947:26644" : "2931:22481"}
      >
        <PickerSearch label="Find saved item" scanLabel="Scan item code" hint={manual ? "Search name or business code" : "Search items or article code"}
          value={query} onChange={value => { setQuery(value); setSelectedId(""); }} />
        {invoiceLine && <>
          <h2>Invoice item</h2>
          <details className="purchase-picker-article"><summary><strong>{article}</strong><small>{invoiceLine.qty} {invoiceLine.unit} · supplier article</small></summary>
            <p>{invoiceLine.name} · {money(number(invoiceLine.rate))} / {invoiceLine.unit || "pc"}</p>
          </details>
        </>}
        <h2>{invoiceLine ? "Possible saved matches" : "Saved items"}</h2>
        {loading ? <small role="status">Loading supplier items…</small> : null}
        {error ? (
          <p role="alert">
            {error}
            <Button
              variant="navigation"
              onClick={() => setRevision((value) => value + 1)}
            >
              Retry saved items
            </Button>
          </p>
        ) : null}
        {!loading && !error && query.trim() && !visibleProducts.length ? <small role="status">No matching saved items.</small> : null}
        {visibleProducts.map(product => <PickerRow key={product.id} title={invoiceLine ? product.supplier_item_code || product.title : product.title}
          detail={invoiceLine ? [product.title, product.business_product_code && `Design code ${product.business_product_code}`].filter(Boolean).join(" · ") : [product.business_product_code || product.supplier_item_code, "Saved variant"].filter(Boolean).join(" · ")}
          selected={selectedId === product.id} onClick={() => setSelectedId(product.id)} />)}
        <small>{invoiceLine ? "No match? Create a new item using this invoice article." : "No match? Create a new item in Item Master."}</small>
      </div>
      <PrimaryActionBar flow>
        <Button variant="primary" disabled={!selectedProduct || loading || Boolean(error)} onClick={useSelectedItem}>Use selected item</Button>
        <Button
          disabled={Boolean(invoiceLineId && !invoiceLine)}
          onClick={() => {
            if (invoiceLine) { onNew(invoiceLine.id); return; }
            const id = crypto.randomUUID();
            update((value) => {
              value.lines.push({
                id,
                pid: "",
                name: "",
                code: "",
                supplierCode: "",
                category: "",
                qty: "",
                unit: "pcs",
                rate: "",
                gst: undefined,
                purchaseNewItem: true,
              });
              value.h.physical_receipt_confirmed = false;
            });
            onNew(id);
          }}
        >
          Create new item
        </Button>
      </PrimaryActionBar>
    </ProductionFlow>
  );
}
export function PurchaseItemPreparation({
  doc,
  id,
  update,
  onClose,
  photo,
  photoFor,
}: {
  doc: VoucherDocument;
  id: string;
  update: Update;
  onClose: () => void;
  photo: () => void;
  photoFor: (line: VoucherLine) => string | undefined;
}) {
  const line = doc.lines.find((line) => line.id === id),
    [details, setDetails] = useState(false);
  const photoId = typeof line?.visualImageId === "string" ? line.visualImageId : "";
  const reading = usePhotoReading(String(doc.h.company_entity_id || ""), photoId);
  if (!line) return null;
  const text = (key: string) => String(line[key] ?? "");
  const work = reading?.details?.work ?? [], otherColours = (reading?.details?.otherColours ?? []).filter((colour) => !sameWord(colour, text("colour").trim()));
  const choose = (key: string) => (value: string) => update((next) => { const row = next.lines.find((line) => line.id === id); if (row) row[key] = value; });
  const field = (key: string, label: string, type = "text") => (
    <EditableField key={key} label={label}>
      <input
        aria-label={label}
        type={type}
        step="any"
        value={String(line[key] ?? "")}
        readOnly={key === "code"}
        maxLength={160}
        placeholder={
          (
            {
              name: "Enter item name",
              code: "Generated from completed fields",
              category: "Choose type",
              supplierCode: "Enter article",
              colour: "Enter colour",
              size: "Enter size",
              hsn: "Enter HSN",
              qty: "Enter quantity",
              rate: "Enter rate",
              disc: "0%",
              occasion: "Add occasion",
              fabric: "Add fabric",
              work: "Add work",
              otherColours: "Add other colours",
              pattern: "Add pattern",
              fit: "Add fit",
              productState: "Add product state",
              collection: "Add collection",
            } as Record<string, string>
          )[key]
        }
        onChange={(event) =>
          update((value) => {
            const row = value.lines.find((line) => line.id === id);
            if (row) {
              row[key] = event.target.value;
              if (["category", "supplierCode"].includes(key)) {
                delete row.selectedProductId;
                delete value.h.retail_matching_key;
              }
              if (["qty", "rate"].includes(key)) delete row.ocrUnresolved;
            }
          })
        }
      />
    </EditableField>
  );
  const incomplete = !line.name.trim() || !String(line.category || '').trim() || !String(line.supplierCode || '').trim() || !String(line.hsn || '').trim() || number(line.qty) <= 0 || Boolean(doc.h.purchase_manual_entry && (line.rate === '' || line.rate === undefined || !Number.isFinite(Number(line.rate)) || Number(line.rate) < 0));
  if (details)
    return (
      <ProductionFlow
        label="More item details"
        onClose={() => setDetails(false)}
      >
        <TaskHeader
          title="More item details"
          context={`${line.name || "New item"} · optional`}
          onBack={() => setDetails(false)}
        />
        <div
          className="purchase-return-content purchase-return-focused"
          data-figma-node="2387:2230"
        >
          {field("work", "Work / embellishment")}
          <WorkFromPhoto key={`work:${photoId}`} guesses={work} value={text("work")} onChange={choose("work")} />
          {field("otherColours", "Other colours")}
          <OtherColoursFromPhoto key={`colours:${photoId}`} guesses={otherColours} words={reading?.words} value={text("otherColours")} onChange={choose("otherColours")} />
          {[
            ["fabric", "Fabric / material"],
            ["pattern", "Pattern / motif"],
            ["fit", "Fit / silhouette"],
            ["productState", "Product state"],
            ["collection", "Collection"],
          ].map(([key, label]) => field(key, label))}
        </div>
        <PrimaryActionBar flow>
          <Button variant="primary" onClick={() => setDetails(false)}>
            Done
          </Button>
        </PrimaryActionBar>
      </ProductionFlow>
    );
  const offers = [work.length && "work", otherColours.length && "other colours"].filter(Boolean).join(" and ");
  const chosen = [text("work"), text("otherColours")].filter((value) => value.trim()).join(" · ");
  return (
    <ProductionFlow label="New item" onClose={onClose}>
      <TaskHeader
        title="New item"
        context={
          doc.h.purchase_manual_entry
            ? "Manual invoice line"
            : `From invoice: ${line.name || line.supplierCode || "New item"}`
        }
        onBack={onClose}
      />
      <div className={`purchase-return-content${doc.h.purchase_manual_entry ? ' purchase-manual-item-content' : ''}`} data-figma-node={doc.h.purchase_manual_entry ? '2387:5845' : '2387:2166'}>
        <section className="purchase-return-summary">
          <div className="purchase-preparation-photo">
            <button
              type="button"
              className="purchase-photo-slot"
              aria-label="Add item preparation photo"
              onClick={photo}
            >
              {photoFor(line) ? (
                <img src={photoFor(line)} alt="" />
              ) : (
                <>
                  <img
                    src="/approved/icons/plus.svg"
                    width="22"
                    height="22"
                    alt=""
                  />
                  <small>Add photo</small>
                </>
              )}
            </button>
            {field("name", doc.h.purchase_manual_entry ? "Item name *" : "Item name · suggested")}
          </div>
          {field("code", "Business code")}
        </section>
        <div className="purchase-preparation-fields">
          {field("category", "Product type *")}
          {field("supplierCode", "Supplier article *")}
          {field("colour", "Colour")}
          {field("size", "Size")}
          {reading?.suggestion ? <ColourFromPhoto key={photoId} read={reading.suggestion} words={reading.words} value={text("colour")} onChoose={choose("colour")} /> : null}
          {field("hsn", "HSN *")}
          {field("qty", `Quantity (${line.unit || "pcs"}) *`, "number")}
          {doc.h.purchase_manual_entry ? <>
            {field("rate", "Purchase rate (₹ / pc) *", "number")}
            {field("disc", "Item discount", "number")}
          </> : null}
        </div>
        {field("occasion", "Occasion · optional")}
        <small>
          Business code follows the saved naming rule.
        </small>
        {offers ? (
          <DirectoryRecord className="purchase-more-details" name="More item details · optional" detail={chosen || `Photo suggests ${offers}`} onClick={() => setDetails(true)} />
        ) : doc.h.purchase_manual_entry ? (
          <NavigationAction
            aria-label="More item details · optional"
            onClick={() => setDetails(true)}
          >
            <span>More item details · optional</span>
            <span>Open</span>
          </NavigationAction>
        ) : (
          <NavigationAction aria-label="More item details" onClick={() => setDetails(true)}>
            <span>More item details · optional</span><span>Open</span>
          </NavigationAction>
        )}
      </div>
      <PrimaryActionBar flow>
        {doc.h.purchase_manual_entry && incomplete ? <small className="purchase-preparation-required">Complete the required item fields to continue.</small> : null}
        <Button
          variant="primary"
          disabled={incomplete}
          onClick={onClose}
        >
          Add item to purchase
        </Button>
      </PrimaryActionBar>
    </ProductionFlow>
  );
}
