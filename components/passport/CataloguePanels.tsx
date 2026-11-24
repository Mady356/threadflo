"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { captureJSON } from "@/lib/smart-capture/client";
import type { CatalogueContext } from "@/lib/item-master-contract";
import { Code128Svg } from "@/components/os/ProductPassportLabel";
import { PrintLabelsButton } from "@/components/bridge/PrintLabelsButton";
import { Sheet } from "@/components/threadflo/ui";
import { PermanentLabels } from "@/components/threadflo/PermanentLabels";

export const catalogueMoney = (n: number | null | undefined) =>
  n == null
    ? "Not set"
    : new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
        maximumFractionDigits: 2,
      }).format(n);
export function useCatalogueContext(id: string) {
  const [data, setData] = useState<CatalogueContext | null>(null),
    [error, setError] = useState(""),
    [version, setVersion] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError("");
    void fetch(`/api/item-master?product=${encodeURIComponent(id)}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (r) => {
        const b = await r.json();
        if (!r.ok) throw Error(b.error || "Catalogue unavailable");
        return b as CatalogueContext;
      })
      .then((value) => {
        if (!controller.signal.aborted) setData(value);
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [id, version]);
  return { data, error, reload: () => setVersion((v) => v + 1) };
}
export function CataloguePricing({
  data,
  onSaved,
}: {
  data: CatalogueContext;
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false),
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
      {data.wholesale ? <section className="im-panel">
        <header><h2>Wholesale selling price</h2>
          {data.wholesale.editable ? <button onClick={() => {
            setPriceKind(String(pending.current?.action || "wholesale_price"));
            setValue(pending.current ? String(pending.current.amount) : data.wholesale?.amount == null ? "" : String(data.wholesale.amount));
            setError(""); setOpen(true);
          }}>Edit wholesale price</button> : null}
        </header>
        <div className="im-panel-body"><strong className="im-price">{catalogueMoney(data.wholesale.amount)}</strong>
          <p className="im-muted">GST inclusive · new wholesale sales only. Recorded invoices stay unchanged.</p>
        </div>
      </section> : null}
      <h2 className="im-section-title">Recent price changes</h2>
      {data.history
        .filter((e) => e.action === "price" || e.action === "wholesale_price")
        .map((e) => (
          <div className="im-timeline" key={e.id}>
            <b>{e.action === "wholesale_price" ? "Wholesale" : "Retail"} · {catalogueMoney(e.after as number)}</b>
            <small>
              {new Date(e.at).toLocaleString()} · {e.actor}
            </small>
          </div>
        ))}
      {!data.history.some((e) => e.action === "price" || e.action === "wholesale_price") ? (
        <p className="im-muted">
          No recorded price changes in this catalogue history.
        </p>
      ) : null}
      {open ? (
        <Sheet
          title={priceKind === "wholesale_price" ? "Edit wholesale price" : "Edit selling price"}
          onClose={() => {
            if (!busy) setOpen(false);
          }}
        >
          <label className="im-field">
            {priceKind === "wholesale_price" ? "Wholesale rate (GST inclusive)" : data.price.source}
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
export function CatalogueCodes({data,title,entity}:{data:CatalogueContext;title:string;entity:string}) {
 return <><div className="more-fact"><span>Business display code</span><strong>{data.code||'Code not set'}</strong></div><PermanentLabels product={data.id} entity={entity} title={title} code={data.code||''}/><section className="im-panel"><header><h2>Supplier aliases</h2></header><div className="im-panel-body">{data.aliases.length?data.aliases.map(alias=><div className="im-data-row" key={`${alias.supplierId}:${alias.code}`}><strong>{alias.code}</strong><small>{alias.source}</small></div>):<p className="im-muted">No supplier alias recorded.</p>}<p className="im-muted">Supplier references, display codes and permanent stock barcodes retain their own identities.</p></div></section></>;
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
