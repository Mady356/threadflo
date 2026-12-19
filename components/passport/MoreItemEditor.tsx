"use client";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/lib/auth";
import type { CatalogueContext } from "@/lib/item-master-contract";
import type { PassportData } from "@/lib/passport/shared";
import { captureJSON } from "@/lib/smart-capture/client";
import { Button } from "@/components/threadflo/ui";
import { MoreSurface } from "@/components/threadflo/MoreSurface";
import { catalogueMoney } from "./CataloguePanels";
import type { PassportOverviewProps } from "./PassportOverview";

type Edit = {
  action: "edit_design" | "edit_variant";
  product: string;
  revision: number;
  operationId: string;
  title?: string;
  category?: string;
  colour?: string;
  size?: string;
  amount?: number;
};
const categories: Record<string, string> = {
  finished_garment: "Finished garment",
  fabric: "Fabric",
  raw_material: "Purchased material",
  accessory: "Accessory",
  other: "Other",
};

export function MoreItemEditor({
  context,
  passport,
  onClose,
  onSaved,
}: {
  context: CatalogueContext;
  passport: PassportOverviewProps;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { product } = passport.data;
  const user = useAuth().user;
  const scope = [
    "threadflo:edit-item:v1",
    user?.businessId,
    user?.id,
    product.entity,
    product.id,
  ].join(":");
  const parent = context.variants.find((row) => row.id === context.parentId);
  const variant = Boolean(parent);
  const selected = context.variants.find((row) => row.id === product.id);
  const [title, setTitle] = useState(product.title);
  const [category, setCategory] = useState(product.category || "");
  const [colour, setColour] = useState(selected?.colour || "");
  const [size, setSize] = useState(selected?.size || "");
  const [price, setPrice] = useState(context.price.amount?.toString() || "");
  const [typingPrice, setTypingPrice] = useState(false);
  const [parentPhoto, setParentPhoto] = useState("");
  const [pending, setPending] = useState<Edit | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState("");
  const revision = useRef(context.price.revision);
  const action = variant ? "edit_variant" : "edit_design";
  useEffect(() => {
    try {
      const saved: Edit | null = JSON.parse(
        sessionStorage.getItem(scope) || "null",
      );
      if (saved?.product === product.id && saved.action === action) {
        setPending(saved);
        if (saved.title !== undefined) setTitle(saved.title);
        if (saved.category !== undefined) setCategory(saved.category);
        if (saved.colour !== undefined) setColour(saved.colour);
        if (saved.size !== undefined) setSize(saved.size);
        if (saved.amount !== undefined) setPrice(String(saved.amount));
      }
    } catch {
      setError("Device recovery is unavailable.");
    }
  }, [scope, product.id, action]);
  useEffect(() => {
    if (!parent || passport.image) return;
    const controller = new AbortController();
    fetch("/api/products/" + parent.id + "/passport", {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        if (!response.ok) throw Error();
        const data: PassportData = await response.json();
        if (!controller.signal.aborted)
          setParentPhoto(
            data.gallery?.length ? "Design photo" : "Add variant photo",
          );
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setParentPhoto("Design photo unavailable");
      });
    return () => controller.abort();
  }, [parent?.id, passport.image]);

  const locked = busy || Boolean(pending);
  const priceChanged =
    variant &&
    context.price.editable &&
    price !== (context.price.amount?.toString() || "");
  const validPrice =
    !priceChanged ||
    (/^\d+(\.\d{1,2})?$/.test(price) && Number(price) <= 100000000);
  async function save() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const request: Edit = pending || {
        action,
        product: product.id,
        operationId: crypto.randomUUID(),
        revision: revision.current,
        ...(variant
          ? { colour, size, ...(priceChanged ? { amount: Number(price) } : {}) }
          : { title, category }),
      };
      sessionStorage.setItem(scope, JSON.stringify(request));
      setPending(request);
      await captureJSON("/api/item-master", request);
      sessionStorage.removeItem(scope);
      setPending(null);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Item save failed.");
      if (
        [400, 403, 404, 409].includes((e as { status?: number }).status || 0)
      ) {
        sessionStorage.removeItem(scope);
        setPending(null);
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const photoAction = passport.onReplacePhoto || passport.onCapture;
  return (
    <MoreSurface
      node={variant ? "2965:35448" : "2965:35384"}
      title={variant ? "Edit variant" : "Edit design"}
      onBack={() => {
        if (!locked) onClose();
      }}
      footer={
        <Button
          variant="primary"
          loading={busy}
          disabled={
            !user || (!pending && (!validPrice || (!variant && !title.trim())))
          }
          onClick={save}
        >
          {pending && !busy ? "Retry save" : "Save changes"}
        </Button>
      }
    >
      <form
        className="more-catalogue-edit"
        onSubmit={(e) => {
          e.preventDefault();
          if (!locked && validPrice && (variant || title.trim())) void save();
        }}
      >
        {!variant && (
          <button
            type="button"
            className="wf-design-photo"
            disabled={locked}
            onClick={photoAction}
          >
            <b aria-hidden="true">+</b>
            <strong>
              {passport.onReplacePhoto
                ? "Replace design photo"
                : "Add design photo"}
            </strong>
            <small>
              {passport.onReplacePhoto
                ? "Tap to change the current photo"
                : "Tap to upload a picture"}
            </small>
          </button>
        )}
        <p className="wf-master-caption">
          {parent
            ? [parent.title, parent.code].filter(Boolean).join(" · ")
            : "Design details"}
        </p>
        {variant ? (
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
        ) : (
          <label className="wf-master-field">
            Design name
            <input
              maxLength={240}
              required
              disabled={locked}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
        )}
        <label className="wf-master-field is-permanent">
          {variant ? "Business item code" : "Business code"}
          <input
            readOnly
            value={
              context.code
                ? context.code + (variant ? "" : " · permanent")
                : "Code not set"
            }
          />
        </label>
        {variant ? (
          <>
            <label className="wf-master-field">
              Selling price
              <input
                inputMode="decimal"
                disabled={locked}
                readOnly={!context.price.editable}
                value={
                  typingPrice || !price || !validPrice
                    ? price
                    : catalogueMoney(Number(price))
                }
                onFocus={() => setTypingPrice(true)}
                onBlur={() => setTypingPrice(false)}
                onChange={(e) => setPrice(e.target.value)}
              />
            </label>
            {!validPrice && (
              <p role="alert">
                Enter a price up to ₹10,00,00,000 with at most two decimal
                places.
              </p>
            )}
            {context.price.reason && <small>{context.price.reason}</small>}
            <button
              type="button"
              className="wf-master-field"
              disabled={locked}
              onClick={photoAction}
            >
              Photo
              <span>
                {passport.image
                  ? "Variant photo"
                  : parentPhoto || "Checking design photo…"}
              </span>
            </button>
          </>
        ) : (
          <label className="wf-master-field">
            Category
            <select
              disabled={locked}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
            >
              {!Object.hasOwn(categories, category) && (
                <option value={category}>{category || "Not set"}</option>
              )}
              {Object.entries(categories).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="more-edit-stock-note">
          <p>
            {variant
              ? "Available stock is read-only"
              : "Stock cannot be edited here"}
          </p>
          <small>
            {variant
              ? "Update details only; stock changes through actual receipts or movements."
              : "Use receiving and stock movements to change actual inventory."}
          </small>
        </div>
        {error && <p role="alert">{error}</p>}
      </form>
    </MoreSurface>
  );
}
