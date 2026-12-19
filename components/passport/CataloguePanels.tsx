"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import { useCatalogueContext } from "@/lib/use-catalogue-context";
export { useCatalogueContext } from "@/lib/use-catalogue-context";
import { captureJSON } from "@/lib/smart-capture/client";
import type { CatalogueContext } from "@/lib/item-master-contract";
import { Code128Svg } from "@/components/os/ProductPassportLabel";
import { PrintLabelsButton } from "@/components/bridge/PrintLabelsButton";
import { Sheet } from "@/components/threadflo/ui";
import { PermanentLabels } from "@/components/threadflo/PermanentLabels";
import { ItemTaxProfile } from "@/components/master/ItemTaxProfile";

export const catalogueMoney = (n: number | null | undefined) =>
  n == null
    ? "Not set"
    : new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      }).format(n);
export function CataloguePricing({
  data,
  onSaved,
  more,
  variantTitle,
  onClose,
}: {
  data: CatalogueContext;
  onSaved: () => void;
  more?: boolean;
  variantTitle?: string;
  onClose?: () => void;
}) {
  const [open, setOpen] = useState(false),
    [editingAmount, setEditingAmount] = useState(false),
    [priceKind, setPriceKind] = useState("price"),
    [value, setValue] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const pending = useRef<Record<string, unknown> | null>(null);
  async function save() {
    setBusy(true);
    setError("");
    try {
      const request = pending.current || {
        action: priceKind,
        product: data.id,
        revision: data.price.revision,
        amount: Number(value),
        operationId: crypto.randomUUID(),
      };
      pending.current = request;
      await captureJSON("/api/item-master", request);
      pending.current = null;
      setOpen(false);
      onClose?.();
      onSaved();
      window.dispatchEvent(new Event("catalogue-changed"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Price save failed");
      if ([400, 403, 404, 409].includes((e as { status?: number }).status || 0))
        pending.current = null;
    } finally {
      setBusy(false);
    }
  }
  if (more)
    return (
      <Sheet
        title="Edit default price"
        paused={busy || Boolean(pending.current)}
        onClose={() => {
          if (!busy && !pending.current) onClose?.();
        }}
      >
        <div className="more-price-editor">
          <div className="more-price-identity">
            <span>{[variantTitle, data.code || "Code not set"].filter(Boolean).join(" · ")}</span>
          </div>
          <label className="im-field">
            New default price
            <span className="more-price-amount">
              <span aria-hidden="true">₹</span>
              <input
                inputMode="decimal"
                type="text"
                onFocus={() => setEditingAmount(true)}
                onBlur={() => setEditingAmount(false)}
                value={pending.current ? String(pending.current.amount) : !editingAmount && value !== "" && Number.isFinite(Number(value))
                  ? Number(value).toLocaleString("en-IN", { maximumFractionDigits: 2 })
                  : value}
                disabled={
                  busy || Boolean(pending.current) || !data.price.editable
                }
                onChange={event => {
                  const raw = event.target.value.replaceAll(",","");
                  if (/^\d*(\.\d{0,2})?$/.test(raw)) setValue(raw);
                }}
              />
            </span>
          </label>
          <small>
            Current default:{" "}
            {data.defaultPrice === undefined
              ? "Unavailable"
              : catalogueMoney(data.defaultPrice)}
          </small>
          <p className="more-caption">
            Applies to pieces received after this change.<br/>Existing pieces and issued invoices retain their recorded prices.
          </p>
          {data.price.reason ? (
            <p role="status" className="more-caption">
              {data.price.reason}
            </p>
          ) : null}
          {error ? <p role="alert">{error}</p> : null}
          <button
            className="tf-button tf-primary"
            disabled={
              !data.price.editable ||
              busy ||
              value === "" ||
              !Number.isFinite(Number(value)) ||
              Number(value) < 0
            }
            onClick={() => void save()}
          >
            {busy
              ? "Saving…"
              : pending.current
                ? "Retry same save"
                : "Save default price"}
          </button>
        </div>
      </Sheet>
    );
  return (
    <>
      <section className="im-panel">
        <header>
          <h2>Current selling price</h2>
          {data.price.editable ? (
            <button
              onClick={() => {
                setPriceKind(String(pending.current?.action || "price"));
                setValue(
                  pending.current
                    ? String(pending.current.amount)
                    : data.price.amount == null
                      ? ""
                      : String(data.price.amount),
                );
                setError("");
                setOpen(true);
              }}
            >
              Edit
            </button>
          ) : null}
        </header>
        <div className="im-panel-body">
          <strong className="im-price">
            {catalogueMoney(data.price.amount)}
          </strong>
          <p className="im-muted">
            {data.price.source} · {data.branch}
          </p>
          <div className="im-data-row">
            <span>Applies to</span>
            <b>Exact product</b>
          </div>
          <div className="im-data-row">
            <span>Historical sale prices</span>
            <span>Unchanged</span>
          </div>
          {data.price.reason ? (
            <p className="im-notice">{data.price.reason}</p>
          ) : null}
        </div>
      </section>
      {data.wholesale ? (
        <section className="im-panel">
          <header>
            <h2>Wholesale selling price</h2>
            {data.wholesale.editable ? (
              <button
                onClick={() => {
                  setPriceKind(
                    String(pending.current?.action || "wholesale_price"),
                  );
                  setValue(
                    pending.current
                      ? String(pending.current.amount)
                      : data.wholesale?.amount == null
                        ? ""
                        : String(data.wholesale.amount),
                  );
                  setError("");
                  setOpen(true);
                }}
              >
                Edit wholesale price
              </button>
            ) : null}
          </header>
          <div className="im-panel-body">
            <strong className="im-price">
              {catalogueMoney(data.wholesale.amount)}
            </strong>
            <p className="im-muted">
              GST inclusive · new wholesale sales only. Recorded invoices stay
              unchanged.
            </p>
          </div>
        </section>
      ) : null}
      <h2 className="im-section-title">Recent price changes</h2>
      {data.history
        .filter((e) => e.action === "price" || e.action === "wholesale_price")
        .map((e) => (
          <div className="im-timeline" key={e.id}>
            <b>
              {e.action === "wholesale_price" ? "Wholesale" : "Retail"} ·{" "}
              {catalogueMoney(e.after as number)}
            </b>
            <small>
              {new Date(e.at).toLocaleString()} · {e.actor}
            </small>
          </div>
        ))}
      {!data.history.some(
        (e) => e.action === "price" || e.action === "wholesale_price",
      ) ? (
        <p className="im-muted">
          No recorded price changes in this catalogue history.
        </p>
      ) : null}
      {open ? (
        <Sheet
          title={
            priceKind === "wholesale_price"
              ? "Edit wholesale price"
              : "Edit selling price"
          }
          onClose={() => {
            if (!busy) setOpen(false);
          }}
        >
          <label className="im-field">
            {priceKind === "wholesale_price"
              ? "Wholesale rate (GST inclusive)"
              : data.price.source}
            <input
              type="number"
              min="0"
              step="0.01"
              value={value}
              disabled={busy || Boolean(pending.current)}
              onChange={(e) => setValue(e.target.value)}
            />
          </label>
          <p className="im-notice">
            Updates only this product’s selected selling rate. Purchase costs,
            recorded invoices and stock quantities remain unchanged.
          </p>
          {error ? <p role="alert">{error}</p> : null}
          <button
            className="tf-button tf-primary"
            disabled={
              busy ||
              value === "" ||
              !Number.isFinite(Number(value)) ||
              Number(value) < 0
            }
            onClick={() => void save()}
          >
            {busy
              ? "Saving…"
              : pending.current
                ? "Retry same save"
                : "Save price"}
          </button>
        </Sheet>
      ) : null}
    </>
  );
}

/** Compact approved projection; the existing editor still authorises each rate. */
export function MoreCataloguePricing({
  data,
  name,
  onSaved,
  onHistory,
  saved,
}: {
  data: CatalogueContext;
  name: string;
  onSaved: () => void;
  onHistory: () => void;
  saved: boolean;
}) {
  const [selected, setSelected] = useState("");
  const target = useCatalogueContext(selected || data.id);
  const variants = data.variants.filter(
    (row) => row.id !== data.parentId && (data.parentId || row.id !== data.id),
  );
  const rows = variants.length
    ? variants
    : [
        data.variants.find((row) => row.id === data.id) || {
          id: data.id,
          title: "This item",
          code: data.code,
          selected: true,
          colour: undefined,
          size: undefined,
          defaultPrice: data.defaultPrice,
        },
      ];
  return (
    <>
      <h3 className="more-caption more-section-label">
        Default selling prices
      </h3>
      <div className="more-price-list">
        {rows.map((row) => (
          <button
            className="more-menu-row"
            key={row.id}
            onClick={() => setSelected(row.id)}
          >
            <span>
              <strong>
                {[row.colour, row.size].filter(Boolean).join(" / ") ||
                  row.title}
              </strong>
              <small>{row.code || "Code not set"}</small>
            </span>
            <span className="more-price-value">
              {row.defaultPrice === undefined
                ? "Unavailable"
                : catalogueMoney(row.defaultPrice)}
            </span>
            <span aria-hidden="true">›</span>
          </button>
        ))}
      </div>
      <p className="more-caption">
        {saved ? "Default price updated for new receipts." : "Changes apply to newly received pieces."}
        <br/>Existing piece prices and invoices remain unchanged.
      </p>
      <h3 className="more-caption more-section-label">Tax</h3>
      <ItemTaxProfile productId={data.id} more identity={{name,code:data.code}} />
      <h3 className="more-caption more-section-label">History</h3>
      <button className="more-menu-row" onClick={onHistory}>
        <span>
          <strong>Price history</strong>
          <small>Recorded default price changes</small>
        </span>
        <span aria-hidden="true">›</span>
      </button>
      {selected && target.data && target.data.id === selected ? (
        <CataloguePricing
          key={selected}
          data={target.data}
          more
          variantTitle={(() => { const row = rows.find(row => row.id === selected); return [row?.colour, row?.size].filter(Boolean).join(" / ") || row?.title; })()}
          onClose={() => setSelected("")}
          onSaved={() => {
            target.reload();
            onSaved();
          }}
        />
      ) : null}
      {selected && !target.data && !target.error ? (
        <p role="status">Loading price…</p>
      ) : null}
      {selected && target.error ? (
        <p role="alert">
          {target.error}
          <button onClick={target.reload}>Retry price</button>
          <button onClick={() => setSelected("")}>Cancel</button>
        </p>
      ) : null}
    </>
  );
}
export function CatalogueCodes({
  data,
  title,
  entity,
}: {
  data: CatalogueContext;
  title: string;
  entity: string;
}) {
  return (
    <>
      <div className="more-fact">
        <span>Business display code</span>
        <strong>{data.code || "Code not set"}</strong>
      </div>
      <PermanentLabels
        product={data.id}
        entity={entity}
        title={title}
        code={data.code || ""}
      />
      <section className="im-panel">
        <header>
          <h2>Supplier aliases</h2>
        </header>
        <div className="im-panel-body">
          {data.aliases.length ? (
            data.aliases.map((alias) => (
              <div
                className="im-data-row"
                key={`${alias.supplierId}:${alias.code}`}
              >
                <strong>{alias.code}</strong>
                <small>{alias.source}</small>
              </div>
            ))
          ) : (
            <p className="im-muted">No supplier alias recorded.</p>
          )}
          <p className="im-muted">
            Supplier references, display codes and permanent stock barcodes
            retain their own identities.
          </p>
        </div>
      </section>
    </>
  );
}
export function CatalogueVariants({
  data,
  canCreate,
}: {
  data: CatalogueContext;
  canCreate: boolean;
}) {
  return (
    <>
      <section className="im-panel">
        <header>
          <h2>Variants and colourways</h2>
        </header>
        {data.variants.map((v) => (
          <Link
            className="im-link-row"
            key={v.id}
            href={`/more/products/${v.id}`}
          >
            <span>
              <b>{v.title}</b>
              <small>
                {v.code || "Code pending"}
                {v.selected ? " · Selected" : ""}
              </small>
            </span>
          </Link>
        ))}
      </section>
      <p className="im-notice">
        Only explicitly linked catalogue identities are shown. Similar names or
        colours do not establish a variant relationship.
      </p>
      {canCreate ? (
        <Link
          className="tf-button"
          href={`/more/products/new?parent=${data.id}`}
        >
          Add variant
        </Link>
      ) : null}
    </>
  );
}
