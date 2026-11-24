"use client";
import { useEffect, useState } from "react";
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
  money,
} from "../ui";
import { PrimaryActionBar } from "../foundation";
import { ProductionFlow } from "../production/ProductionFlow";
import type { Place } from "../PlaceSelect";
import { hasPurchaseSource } from "@/lib/threadflo/purchase-invoice";
import "./purchase-return.css";
type Update = (fn: (doc: VoucherDocument) => void) => void;
export function ManualPurchaseDetails({
  doc,
  locations,
  update,
  supplier,
  add,
  leave,
  manage,
  hasOriginal,
}: {
  doc: VoucherDocument;
  locations: Place[];
  update: Update;
  supplier: () => void;
  add: () => void;
  leave: () => void;
  manage?: () => void;
  hasOriginal?: boolean;
}) {
  return (
    <>
      <div className="purchase-return-content" data-figma-node="2387:5612">
        <section className="purchase-return-summary">
          <strong>Invoice</strong>
          <div className="purchase-correction-rates">
            <EditableField label="Invoice number">
              <input
                aria-label="Invoice number"
                placeholder="Enter number"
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
                value={String(doc.h.date || "")}
                onChange={(event) =>
                  update((value) => {
                    value.h.date = event.target.value;
                  })
                }
              />
            </EditableField>
          </div>
          <EditableField label="Receiving location">
            <select
              aria-label="Receiving location"
              value={String(doc.h.godown || "")}
              onChange={(event) =>
                update((value) => {
                  value.h.godown = event.target.value;
                })
              }
            >
              <option value="">Choose location</option>
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
          </EditableField>
        </section>
        <section className="purchase-return-summary">
          <strong>Supplier</strong>
          <EditableActionField
            label="Supplier"
            value={String(doc.h.supplier_name || "Search or add supplier")}
            aria-label="Choose supplier"
            onClick={supplier}
          />
        </section>
        {hasOriginal || hasPurchaseSource(doc) ? (
          <small>Saved supplier invoice retained with this draft.</small>
        ) : null}
      </div>
      <PrimaryActionBar flow>
        <Button
          variant="primary"
          disabled={
            !doc.h.bill_no ||
            !doc.h.date ||
            !doc.h.godown ||
            (!doc.h.party && !doc.h.supplier_name)
          }
          onClick={add}
        >
          Add invoice item
        </Button>
        <Button onClick={leave}>Save draft</Button>
      </PrimaryActionBar>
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
  const [adding, setAdding] = useState(false),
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
            if (!response.ok) throw Error(body.error);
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
  const set = (key: string, value: string) =>
    update((doc) => {
      doc.h[key] = value;
    });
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
    });
    onClose();
  }
  async function save() {
    if (busy) return;
    if (!doc.h.purchase_supplier_create_request) {
      const gst = String(doc.h.supplier_gstin || "")
          .trim()
          .toUpperCase(),
        phone = String(doc.h.supplier_phone || "").trim(),
        address = String(doc.h.supplier_address || "").trim();
      if (
        !String(doc.h.supplier_name || "").trim() ||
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
      request ||= {
        id: crypto.randomUUID(),
        kind: "supplier",
        name: String(doc.h.supplier_name || "").trim(),
        gstin: String(doc.h.supplier_gstin || "")
          .trim()
          .toUpperCase(),
        phone: String(doc.h.supplier_phone || "").trim(),
        address: String(doc.h.supplier_address || "").trim(),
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
        update((value) => { delete value.h.purchase_supplier_create_request; });
        setQuery(String(doc.h.supplier_name || ""));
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
      onClose={onClose}
    >
      <TaskHeader
        title={adding ? "New supplier" : "Supplier"}
        context={adding ? (doc.h.purchase_manual_entry ? "Manual purchase · create supplier" : "Review the invoice’s supplier details") : undefined}
        onBack={() => (adding && !busy ? setAdding(false) : onClose())}
      />
      <div
        className="purchase-return-content purchase-return-focused"
        data-figma-node={adding ? "2387:2153" : "2387:2115"}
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
            {[
              ["supplier_name", "Supplier name"],
              ["supplier_phone", "Phone"],
              ["supplier_address", "Address"],
              ["supplier_gstin", "GSTIN · if available"],
            ].map(([key, label]) => (
              <EditableField label={label} key={key}>
                <input
                  aria-label={label}
                  placeholder={key === "supplier_gstin" ? "Add GSTIN" : undefined}
                  value={String(doc.h[key] || "")}
                  disabled={
                    busy || Boolean(doc.h.purchase_supplier_create_request)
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
            <small>
              {doc.h.purchase_manual_entry
                ? "Creates a supplier record and selects it for this draft. This does not record the purchase or add stock."
                : "Adds this supplier to the same Supplier Master and selects it for the purchase. No purchase is recorded."}
            </small>
          </>
        ) : (
          <>
            <EditableField label="Supplier name">
              <input
                aria-label="Supplier name search"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setOffset(0);
                }}
              />
            </EditableField>
            {loading ? <small role="status">Loading suppliers…</small> : null}
            {records.map((record) => (
              <button
                type="button"
                className="tf-navigation-row"
                key={record.id}
                onClick={() => choose(record)}
              >
                <span>
                  <strong>{record.name}</strong>
                  <small>{record.location || record.gstin || ""}</small>
                </span>
              </button>
            ))}
            {more ? (
              <Button
                variant="navigation"
                disabled={loading}
                onClick={() => setOffset((value) => value + 25)}
              >
                More suppliers
              </Button>
            ) : null}
            <Button onClick={() => setAdding(true)}>+ Add new supplier</Button>
          </>
        )}
      </div>
      {adding ? (
        <PrimaryActionBar flow>
          <Button
            variant="primary"
            loading={busy}
            disabled={!String(doc.h.supplier_name || "").trim()}
            onClick={() => void save()}
          >
            {doc.h.purchase_supplier_create_request
              ? "Retry original save"
              : "Add to master & continue"}
          </Button>
        </PrimaryActionBar>
      ) : null}
    </ProductionFlow>
  );
}
export function PurchaseItemChooser({
  doc,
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
}) {
  const [query, setQuery] = useState(""),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(""),
    [revision, setRevision] = useState(0);
  useEffect(() => {
    let live = true;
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
  return (
    <ProductionFlow label="Select saved item" onClose={onClose}>
      <TaskHeader
        title="Select saved item"
        context={String(doc.h.supplier_name || "Supplier")}
        onBack={onClose}
      />
      <div
        className="purchase-return-content purchase-return-focused"
        data-figma-node="2387:2305"
      >
        <EditableField label="Find item">
          <input
            aria-label="Find saved item"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </EditableField>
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
        {products
          .filter((product) =>
            `${product.title} ${product.business_product_code} ${product.supplier_item_code}`
              .toLowerCase()
              .includes(query.toLowerCase()),
          )
          .map((product) => (
            <button
              type="button"
              className="tf-navigation-row"
              key={product.id}
              onClick={() => {
                const line = source.purchaseLine(product);
                update((value) => {
                  value.lines.push({
                    ...line,
                    purchaseNewItem: false,
                    selectedProductId: product.id,
                  });
                  value.h.physical_receipt_confirmed = false;
                });
                onClose();
              }}
            >
              <span>
                <strong>{product.title}</strong>
                <small>
                  {product.supplier_item_code || product.business_product_code}
                </small>
              </span>
            </button>
          ))}
        <Button
          onClick={() => {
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
          + Add new item
        </Button>
      </div>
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
  if (!line) return null;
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
          context={`${line.name || "New item"} · optional attributes`}
          onBack={() => setDetails(false)}
        />
        <div
          className="purchase-return-content purchase-return-focused"
          data-figma-node="2387:2230"
        >
          {[
            ["fabric", "Fabric / material"],
            ["work", "Work / embellishment"],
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
        {doc.h.purchase_manual_entry ? (
          <NavigationAction
            aria-label="More item details · optional"
            onClick={() => setDetails(true)}
          >
            <span>More item details · optional</span>
            <span>Open</span>
          </NavigationAction>
        ) : (
          <Button
            variant="navigation"
            onClick={() => setDetails(true)}
          >
            More item details
          </Button>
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
