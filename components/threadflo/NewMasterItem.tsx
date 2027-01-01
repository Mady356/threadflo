"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { ScanLine } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useOSStore } from "@/lib/os-store";
import { useOSAccess } from "@/components/os/useOSAccess";
import { captureJSON } from "@/lib/smart-capture/client";
import {
  purchasePhotos,
  storePurchasePhoto,
  type PurchasePhoto,
} from "@/lib/threadflo/purchase-photo-outbox";
import { uploadProductPhoto } from "@/lib/passport/photo-upload";
import { Button, Screen, money } from "./ui";
import { ItemTaxProfile } from "@/components/master/ItemTaxProfile";
import { useCatalogueContext } from "@/lib/use-catalogue-context";
import { barcodeItemsOn, type BarcodeAnswer } from "@/lib/item-barcode";
import { cleanHsn, goodHsn } from "@/lib/tax/item-gst";
import type { ScanPanel } from "@/components/os/ProductCodeScannerDialog";
const Scanner = dynamic(() =>
  import("@/components/os/ProductCodeScannerDialog").then((m) => m.ProductCodeScannerDialog),
);
type Request = {
  action: "create";
  entity: string;
  operationId: string;
  title: string;
  code: string;
  category: string;
  unit: string;
  parent: string | null;
  colour: string;
  size: string;
  barcode?: string;
  hsn?: string;
  photoId?: string;
  priceChange?: { amount: number; operationId: string };
};
type CreatedItem = { id: string; code: string; pricePending?: boolean };
function VariantReceipt({
  item,
  request,
  retry,
  busy,
}: {
  item: CreatedItem;
  request: Request;
  retry: () => void;
  busy: boolean;
}) {
  const current = useCatalogueContext(item.id);
  const variant = current.data?.variants.find((row) => row.id === item.id);
  const quantity = variant?.available;
  const unit = current.data?.unit || request.unit;
  const [activity, setActivity] = useState("Checking movements…");
  useEffect(() => {
    const abort = new AbortController();
    const params = new URLSearchParams({
      view: "movements",
      entity: request.entity,
      product: item.id,
    });
    void fetch("/api/workspace/stock?" + params, {
      cache: "no-store",
      signal: abort.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw Error();
        const body = await response.json();
        if (!Array.isArray(body.rows)) throw Error();
        if (!abort.signal.aborted)
          setActivity(body.rows.length ? "View movements" : "No receipt yet");
      })
      .catch(() => {
        if (!abort.signal.aborted) setActivity("Movements unavailable");
      });
    return () => abort.abort();
  }, [request.entity, item.id]);
  const amount = item.pricePending
    ? null
    : (request.priceChange?.amount ?? current.data?.price.amount);
  return (
    <>
      <Link className="wf-variant-created" href={`/more/products/${item.id}`}>
        <span aria-hidden="true">
          {(item.code || request.title).slice(0, 2).toUpperCase()}
        </span>
        <div>
          <strong>{request.title}</strong>
          <small>{item.code || "Code pending"}</small>
        </div>
      </Link>
      <dl className="wf-review-card">
        <div className="wf-review-row">
          <dt>Selling price</dt>
          <dd>
            {item.pricePending
              ? "Pending"
              : amount == null
                ? "Not set"
                : `${money(amount)} / ${unit === "pcs" ? "piece" : unit}`}
          </dd>
        </div>
      </dl>
      {item.pricePending && (
        <Button disabled={busy} onClick={retry}>
          Retry selling price
        </Button>
      )}
      <ItemTaxProfile productId={item.id} more />
      <section className="wf-variant-stock">
        <small>Available stock</small>
        <strong>
          {quantity === undefined
            ? current.error
              ? "Unavailable"
              : "Checking…"
            : `${quantity} ${unit}`}
        </strong>
        {quantity === 0 && activity === "No receipt yet" && (
          <small>No stock received yet</small>
        )}
        {current.error && (
          <Button onClick={current.reload}>Retry availability</Button>
        )}
      </section>
      <Link
        className="wf-variant-activity"
        href={`/more/stock-movements?${new URLSearchParams({ product: item.id, return: "/more/products/" + item.id })}`}
      >
        <span>Activity</span>
        <span>{activity}</span>
      </Link>
    </>
  );
}
/** Descriptive master and optional original bytes are retained independently of stock. */
export function NewMasterItem() {
  const s = useOSStore(),
    access = useOSAccess(),
    auth = useAuth(),
    params = useSearchParams(),
    router = useRouter();
  const parent = params.get("parent"),
    scope = `threadflo:new-master:v1:${auth.user?.businessId}:${auth.user?.id}:${s.activeEntityId}:${parent || "design"}`;
  const catalogue = useCatalogueContext(parent || "");
  const parentItem = catalogue.data?.variants.find(
    (item) => item.id === parent && catalogue.data?.id === parent,
  );
  const canPrice = ["owner", "admin", "manager"].includes(
    auth.user?.role || "",
  );
  const [price, setPrice] = useState("");
  const [editingPrice, setEditingPrice] = useState(false);
  const [name, setName] = useState(""),
    [code, setCode] = useState(""),
    [colour, setColour] = useState(""),
    [size, setSize] = useState(""),
    [category, setCategory] = useState(""),
    [unit, setUnit] = useState("pcs"),
    [row, setRow] = useState<PurchasePhoto | null>(null),
    [preview, setPreview] = useState(""),
    [request, setRequest] = useState<Request | null>(null),
    [created, setCreated] = useState<CreatedItem | null>(null),
    [busy, setBusy] = useState(false),
    [photoBusy, setPhotoBusy] = useState(false),
    [error, setError] = useState(""),
    lock = useRef(false),
    photoOperation = useRef(crypto.randomUUID());
  const [barcode, setBarcode] = useState(""),
    [hsn, setHsn] = useState(""),
    [scanning, setScanning] = useState(false);
  useEffect(() => {
    let live = true;
    let retainedPhoto = "";
    setRow(null);
    setRequest(null);
    setCreated(null);
    setPreview("");
    setName("");
    setCode("");
    setColour("");
    setSize("");
    setBarcode("");
    setHsn("");
    setCategory("");
    setPrice("");
    setUnit("pcs");
    setError("");
    photoOperation.current = crypto.randomUUID();
    try {
      const saved = JSON.parse(localStorage.getItem(scope) || "null");
      if (saved?.request?.entity === s.activeEntityId) {
        retainedPhoto = saved.request.photoId || "";
        setRequest(saved.request);
        setCreated(saved.created || null);
        setName(saved.request.title);
        setCode(saved.request.code);
        setCategory(saved.request.category);
        setUnit(saved.request.unit);
        setColour(saved.request.colour || "");
        setPrice(
          saved.request.priceChange
            ? String(saved.request.priceChange.amount)
            : "",
        );
        setSize(saved.request.size || "");
        setBarcode(saved.request.barcode || "");
        setHsn(saved.request.hsn || "");
        photoOperation.current = saved.request.operationId;
      }
    } catch {
      setError("Device recovery storage is unavailable.");
    }
    void purchasePhotos(scope)
      .then((rows) => {
        const photo = retainedPhoto
          ? rows.find((row) => row.id === retainedPhoto)
          : rows
              .filter(
                (row) =>
                  row.file &&
                  row.target.targetType === "draft" &&
                  row.status !== "stored",
              )
              .at(-1);
        if (photo && live) {
          setRow(photo);
          if (!retainedPhoto) photoOperation.current = photo.target.targetId;
        }
      })
      .catch(() => {
        if (live) setError("Retained photo could not be loaded.");
      });
    return () => {
      live = false;
    };
  }, [scope, s.activeEntityId]);
  useEffect(() => {
    if (!row?.file) return;
    const url = URL.createObjectURL(row.file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [row]);
  async function retain(file?: File) {
    if (!file) return;
    if (!file.type.startsWith("image/") || file.size > 25 * 1024 * 1024) {
      setError("Choose an image up to 25 MB.");
      return;
    }
    setPhotoBusy(true);
    try {
      const next: PurchasePhoto = {
        id: row?.id || crypto.randomUUID(),
        scope,
        lineId: "main",
        target: {
          entity: s.activeEntityId,
          mode: "product",
          targetType: "draft",
          targetId: photoOperation.current,
          lineId: "main",
        },
        file,
        createdAt: Date.now(),
        status: "pending",
        productPhoto: { category: "unknown", role: "overview", makeMain: true },
      };
      await storePurchasePhoto(next);
      setRow(next);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPhotoBusy(false);
    }
  }
  async function attach(product: string, photo: PurchasePhoto) {
    setPhotoBusy(true);
    try {
      const next = {
        ...photo,
        target: {
          ...photo.target,
          targetType: "product" as const,
          targetId: product,
        },
      };
      await storePurchasePhoto(next);
      setRow(await uploadProductPhoto(next));
    } catch (e) {
      setError(
        `Item saved. Photo retained on this device: ${(e as Error).message}`,
      );
    } finally {
      setPhotoBusy(false);
    }
  }
  async function finishPrice(next: Request, item: CreatedItem) {
    if (!next.priceChange) return;
    const result = await captureJSON("/api/item-master", {
      action: "price",
      product: item.id,
      revision: 0,
      amount: next.priceChange.amount,
      operationId: next.priceChange.operationId,
    });
    if (result.id !== item.id)
      throw Error("The selling price has not been confirmed.");
    const confirmed = { ...item, pricePending: false };
    localStorage.setItem(
      scope,
      JSON.stringify({ request: next, created: confirmed }),
    );
    setCreated(confirmed);
    window.dispatchEvent(new Event("catalogue-changed"));
  }
  const variantName = parentItem
    ? [
        parentItem.title,
        [colour.trim(), size.trim()].filter(Boolean).join(" / "),
      ]
        .filter(Boolean)
        .join(" · ")
    : name.trim();
  const validPrice =
    !price || (/^\d+(?:\.\d{1,2})?$/.test(price) && Number(price) <= 100000000);
  async function readScan(value: string, signal: AbortSignal): Promise<true | ScanPanel> {
    const response = await fetch(
      `/api/item-barcode?${new URLSearchParams({ entity: s.activeEntityId, code: value })}`,
      { cache: "no-store", signal },
    );
    const answer = (await response.json().catch(() => null)) as (BarcodeAnswer & { error?: string }) | null;
    if (!response.ok || !answer) throw Error(answer?.error || "Could not check the barcode. Try again.");
    if (signal.aborted) return true;
    if (answer.kind === "invalid")
      return { kind: "unknown", title: "Not a product barcode", detail: "Scan the one with 8, 12 or 13 digits printed under it." };
    if (answer.kind === "exists") {
      const item = answer.item;
      return item
        ? { kind: "ineligible", title: "Already in your items", detail: item.title, actions: [{ label: "Open item", run: async () => {
            router.push(`/more/products/${item.id}`);
            return { kind: "opening", title: "Opening item…", detail: item.title };
          } }] }
        : { kind: "ineligible", title: "Already in your items", detail: "Another branch has an item with this barcode." };
    }
    setBarcode(answer.barcode);
    return true;
  }
  const validHsn = !hsn.trim() || goodHsn(cleanHsn(hsn));
  async function save() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    const next: Request = request || {
      action: "create",
      entity: s.activeEntityId,
      operationId: photoOperation.current,
      title: parent ? variantName : name.trim(),
      code: code.trim(),
      colour: colour.trim(),
      size: size.trim(),
      category,
      unit,
      parent,
      ...(barcode ? { barcode } : {}),
      ...(barcode && hsn.trim() ? { hsn: cleanHsn(hsn) } : {}),
      ...(row ? { photoId: row.id } : {}),
      ...(parent && canPrice && price !== ""
        ? {
            priceChange: {
              amount: Number(price),
              operationId: crypto.randomUUID(),
            },
          }
        : {}),
    };
    try {
      localStorage.setItem(scope, JSON.stringify({ request: next }));
      setRequest(next);
      const result = await captureJSON("/api/item-master", next);
      if (typeof result.id !== "string" || !/^[0-9a-f-]{36}$/i.test(result.id))
        throw Error(
          "Item acknowledgement is invalid. Retry the original creation.",
        );
      const saved = {
        id: String(result.id),
        code: String(result.code || next.code),
        pricePending: Boolean(next.priceChange),
      };
      localStorage.setItem(
        scope,
        JSON.stringify({ request: next, created: saved }),
      );
      setCreated(saved);
      if (parent && auth.user) {
        try {
          sessionStorage.setItem(
            `threadflo:variant-added:${auth.user.businessId}:${auth.user.id}:${next.entity}:${parent}`,
            saved.id,
          );
        } catch {
          // A blocked session store only suppresses the confirmation on the details screen.
        }
      }
      window.dispatchEvent(new Event("catalogue-changed"));
      if (row) void attach(saved.id, row);
      try {
        await finishPrice(next, saved);
      } catch (priceError) {
        setError(
          "Variant created. Selling price is pending. " +
            (priceError as Error).message,
        );
      }
    } catch (e) {
      setError((e as Error).message);
      if (
        [400, 403, 404, 409].includes((e as { status?: number }).status || 0)
      ) {
        localStorage.removeItem(scope);
        setRequest(null);
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const locked = busy || Boolean(request),
    permitted = access.functionAccess.includes("item_master_create");
  const barcodeFields = barcodeItemsOn() ? (
    <>
      {barcode ? (
        <>
          <div className="wf-master-field wf-barcode">
            Barcode
            <span>
              <b>{barcode}</b>
              <button type="button" disabled={locked} onClick={() => setScanning(true)}>
                Scan again
              </button>
              <button type="button" disabled={locked} onClick={() => { setBarcode(""); setHsn(""); }}>
                Remove
              </button>
            </span>
          </div>
          <label className="wf-master-field">
            HSN code
            <input
              inputMode="numeric"
              maxLength={12}
              placeholder="Optional"
              value={hsn}
              disabled={locked}
              aria-invalid={!validHsn}
              onChange={(e) => setHsn(e.target.value)}
            />
          </label>
          {!validHsn ? <p role="alert">An HSN code has 4, 6 or 8 digits.</p> : null}
        </>
      ) : (
        <Button className="wf-barcode-scan" disabled={locked} onClick={() => setScanning(true)}>
          <ScanLine size={18} aria-hidden /> Scan the barcode on it
        </Button>
      )}
      {scanning ? (
        <Scanner
          open
          title="Scan product barcode"
          manualPlaceholder="Scan the barcode printed on the product or its tag."
          onClose={() => setScanning(false)}
          onScanValue={readScan}
        />
      ) : null}
    </>
  ) : null;
  return (
    <div
      className="wf-new-master"
      data-view={
        created
          ? parent
            ? "variant-saved"
            : "design-saved"
          : parent
            ? "variant"
            : "design"
      }
    >
      <Screen
        title={
          created
            ? parent
              ? "Variant created"
              : "Item created"
            : parent
              ? "Add variant"
              : "New item"
        }
        back={parent ? `/more/products/${parent}` : "/more/products"}
        detail
        footer={
          created ? (
            <Link
              className="tf-button tf-primary"
              href="/more/products"
              onClick={() => localStorage.removeItem(scope)}
            >
              View items
            </Link>
          ) : (
            <Button
              variant="primary"
              disabled={
                !permitted ||
                busy ||
                photoBusy ||
                !unit.trim() ||
                !validHsn ||
                (!request &&
                  (parent
                    ? !parentItem ||
                      (!colour.trim() && !size.trim()) ||
                      !validPrice
                    : !name.trim()))
              }
              onClick={() => void save()}
            >
              {busy
                ? "Saving…"
                : request
                  ? "Check / retry same item"
                  : parent
                    ? "Save variant"
                    : "Save item"}
            </Button>
          )
        }
      >
        {error ? <p role="alert">{error}</p> : null}
        {!permitted ? (
          <p>Your role cannot create items in this branch.</p>
        ) : created ? (
          <>
            {parent && request ? (
              <VariantReceipt
                item={created}
                request={request}
                busy={busy}
                retry={async () => {
                  setBusy(true);
                  setError("");
                  try {
                    await finishPrice(request, created);
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
              />
            ) : (
              <>
                <section className="wf-tax-callout">
                  <strong>Item created</strong>
                  <p>
                    {name} · {created.code || "Code pending"}
                  </p>
                </section>
                <p className="wf-master-caption">Design details</p>
                <dl className="wf-review-card">
                  <div className="wf-review-row">
                    <dt>Item code</dt>
                    <dd>{created.code || "Code pending"}</dd>
                  </div>
                  <div className="wf-review-row">
                    <dt>Variants</dt>
                    <dd>None added</dd>
                  </div>
                  <div className="wf-review-row">
                    <dt>Stock</dt>
                    <dd>0 {unit === "pcs" ? "pieces" : unit}</dd>
                  </div>
                </dl>
                <Link
                  className="wf-master-context-link"
                  href={`/more/products/new?parent=${created.id}`}
                >
                  Add the first variant{" "}
                  <span>Colour, size and exact item code ›</span>
                </Link>
                <Link
                  className="wf-created-ready"
                  href={`/more/products/${created.id}`}
                >
                  <strong>Ready to use</strong>
                  <span>
                    You can find this design everywhere in the app. Stock is added
                    when pieces are received.
                  </span>
                </Link>
              </>
            )}
            {row ? (
              <p role="status">
                {photoBusy
                  ? "Photo saved on device · Uploading"
                  : row.status === "stored"
                    ? "Photo attached · Analysis pending"
                    : "Photo saved on device · Retry upload"}
              </p>
            ) : null}
            {row && row.status !== "stored" ? (
              <Button
                disabled={photoBusy}
                onClick={() => void attach(created.id, row)}
              >
                Retry retained photo
              </Button>
            ) : null}
          </>
        ) : (
          <>
            {barcodeFields}
            {parent ? (
              <>
                {catalogue.error ? (
                  <p role="alert">
                    {catalogue.error}{" "}
                    <Button onClick={catalogue.reload}>Retry design</Button>
                  </p>
                ) : null}
                <p className="wf-master-caption">
                  {parentItem
                    ? [parentItem.title, parentItem.code]
                        .filter(Boolean)
                        .join(" · ")
                    : "Loading design…"}
                </p>
                <label className="wf-master-field">
                  Colour
                  <input
                    maxLength={80}
                    disabled={locked}
                    value={colour}
                    onChange={(e) => setColour(e.target.value)}
                  />
                </label>
                <label className="wf-master-field">
                  Size
                  <input
                    maxLength={80}
                    disabled={locked}
                    value={size}
                    onChange={(e) => setSize(e.target.value)}
                  />
                </label>
                <label className="wf-master-field">
                  Item code
                  <input
                    maxLength={160}
                    disabled={locked}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                </label>
                {canPrice ? (
                  <label className="wf-master-field">
                    Selling price
                    <input
                      inputMode="decimal"
                      placeholder="Optional"
                      value={
                        editingPrice || !price || !validPrice
                          ? price
                          : money(Number(price))
                      }
                      onFocus={() => setEditingPrice(true)}
                      onBlur={() => setEditingPrice(false)}
                      disabled={locked}
                      aria-invalid={!validPrice}
                      onChange={(e) => setPrice(e.target.value)}
                    />
                  </label>
                ) : null}
                {!validPrice ? (
                  <p role="alert">
                    Enter a selling price up to ₹10,00,00,000 with at most two
                    decimal places.
                  </p>
                ) : null}
                <label className="wf-master-field wf-variant-photo-field">
                  Photo
                  <span>{row ? "Selected photo" : "Add variant photo"}</span>
                  <input
                    aria-label="Add variant photo"
                    type="file"
                    accept="image/*"
                    disabled={locked || photoBusy}
                    onChange={(e) => void retain(e.target.files?.[0])}
                  />
                </label>
                <small>Stock starts at zero</small>
                <p className="wf-master-stock-note">
                  The code cannot be changed later. Stock is added when pieces are
                  received.
                </p>
              </>
            ) : (
              <>
                <label className="wf-design-photo">
                  {preview ? (
                    <img src={preview} alt="Selected design" />
                  ) : (
                    <>
                      <b>＋</b>
                      <strong>Add design photo</strong>
                      <small>Tap to upload a picture</small>
                    </>
                  )}
                  <input
                    aria-label="Add design photo"
                    type="file"
                    accept="image/*"
                    disabled={locked || photoBusy}
                    onChange={(e) => void retain(e.target.files?.[0])}
                  />
                </label>
                <p className="wf-master-caption">Design details</p>
                <label className="wf-master-field">
                  Design name
                  <input
                    maxLength={240}
                    value={name}
                    disabled={locked}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <label className="wf-master-field">
                  Item code
                  <input
                    maxLength={160}
                    placeholder="Optional · editable before saving"
                    value={code}
                    disabled={locked}
                    onChange={(e) => setCode(e.target.value)}
                  />
                </label>
                <label className="wf-master-field">
                  Category
                  <select
                    aria-label="Category"
                    value={category}
                    disabled={locked}
                    onChange={(e) => {
                      setCategory(e.target.value);
                      setUnit(
                        ["fabric", "raw_material"].includes(e.target.value)
                          ? "m"
                          : "pcs",
                      );
                    }}
                  >
                    <option value="">Not set</option>
                    <option value="finished_garment">Finished garment</option>
                    <option value="fabric">Fabric</option>
                    <option value="raw_material">Purchased material</option>
                    <option value="accessory">Accessory</option>
                    <option value="other">Other</option>
                  </select>
                </label>
                {["fabric", "raw_material", "other"].includes(category) ? (
                  <label className="wf-master-field">
                    Stock unit
                    <input
                      maxLength={20}
                      value={unit}
                      disabled={locked}
                      onChange={(e) => setUnit(e.target.value)}
                    />
                  </label>
                ) : null}
                <section className="wf-tax-callout">
                  <strong>Starting stock is zero</strong>
                  <p>
                    Stock is added when pieces are received in Purchase or
                    Production.
                  </p>
                </section>
              </>
            )}
          </>
        )}
      </Screen>
    </div>
  );
}
