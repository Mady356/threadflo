"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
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
import { Button, Screen } from "./ui";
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
  photoId?: string;
};
/** Descriptive master and optional original bytes are retained independently of stock. */
export function NewMasterItem() {
  const s = useOSStore(),
    access = useOSAccess(),
    auth = useAuth(),
    params = useSearchParams();
  const parent = params.get("parent"),
    scope = `threadflo:new-master:v1:${auth.user?.businessId}:${auth.user?.id}:${s.activeEntityId}:${parent || "design"}`;
  const [name, setName] = useState(""),
    [code, setCode] = useState(""),
    [colour, setColour] = useState(""),
    [size, setSize] = useState(""),
    [category, setCategory] = useState(""),
    [unit, setUnit] = useState("pcs"),
    [row, setRow] = useState<PurchasePhoto | null>(null),
    [preview, setPreview] = useState(""),
    [request, setRequest] = useState<Request | null>(null),
    [created, setCreated] = useState<{ id: string; code: string } | null>(null),
    [busy, setBusy] = useState(false),
    [photoBusy, setPhotoBusy] = useState(false),
    [error, setError] = useState(""),
    lock = useRef(false),
    photoOperation = useRef(crypto.randomUUID());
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
    setCategory("");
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
        setSize(saved.request.size || "");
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
  async function save() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    const next: Request = request || {
      action: "create",
      entity: s.activeEntityId,
      operationId: photoOperation.current,
      title: name.trim(),
      code: code.trim(),
      colour: colour.trim(),
      size: size.trim(),
      category,
      unit,
      parent,
      ...(row ? { photoId: row.id } : {}),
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
      };
      localStorage.setItem(
        scope,
        JSON.stringify({ request: next, created: saved }),
      );
      setCreated(saved);
      window.dispatchEvent(new Event("catalogue-changed"));
      if (row) void attach(saved.id, row);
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
  return (
    <div className="wf-new-master">
      <Screen
        title={created ? "Item created" : parent ? "Add variant" : "New item"}
        back="/more/products"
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
                !permitted || busy || photoBusy || !name.trim() || !unit.trim()
              }
              onClick={() => void save()}
            >
              {busy
                ? "Saving…"
                : request
                  ? "Check / retry same item"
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
            <section className="wf-tax-callout">
              <strong>Item created</strong>
              <p>
                {name} · {created.code || "Code pending"}
              </p>
            </section>
            <p className="wf-master-caption">Design information</p>
            <dl className="wf-review-card">
              <div className="wf-review-row">
                <dt>Business code</dt>
                <dd>{created.code || "Code pending"}</dd>
              </div>
              <div className="wf-review-row">
                <dt>Variants</dt>
                <dd>None added</dd>
              </div>
              <div className="wf-review-row">
                <dt>Owned stock</dt>
                <dd>0 {unit}</dd>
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
              className="wf-master-context-link"
              href={`/more/products/${created.id}`}
            >
              View item details, photos &amp; pricing ›
            </Link>
            <section className="wf-tax-callout">
              <strong>Ready to use in Threadflo</strong>
              <p>
                The design is searchable. Inventory moves only when physical
                goods are received.
              </p>
            </section>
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
              Business code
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
                Stock arrives through Purchase or Production, not when an item
                is saved.
              </p>
            </section>
            {parent ? (
              <>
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
              </>
            ) : null}
          </>
        )}
      </Screen>
    </div>
  );
}
