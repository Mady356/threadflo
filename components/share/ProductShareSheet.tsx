"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Sheet } from "@/components/threadflo/ui";
import { ShareSheet, type ShareAdapter } from "./ShareSheet";
import { productPhotosAdapter } from "@/lib/share/adapters/product";
import type { ProductPhotoLabels, ProductShareRow } from "@/lib/share/product-photos";

export function ProductShareSheet({ ids, onClose, onDone, supplement }: {
  ids: string[]; onClose: () => void; onDone?: (message: string) => void;
  supplement?: (product: ProductShareRow) => ShareAdapter;
}) {
  const key = ids.join(",");
  const [products, setProducts] = useState<ProductShareRow[]>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [labels, setLabels] = useState<ProductPhotoLabels>({ code: true, price: "none", quotes: {} });
  const cache = useRef(new Map<string, Blob>());
  useEffect(() => {
    const controller = new AbortController();
    cache.current.clear();
    setProducts(undefined);
    setError("");
    void fetch("/api/share/products", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: key.split(",") }), signal: controller.signal, cache: "no-store",
    }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw Error(data.error || "Couldn't load the selected photos.");
      if (!controller.signal.aborted) setProducts(data.products);
    }).catch(error => { if (!controller.signal.aborted) setError(error.message); });
    return () => controller.abort();
  }, [key, retry]);
  const adapter = useMemo(() => products?.length
    ? productPhotosAdapter(products, labels, cache.current, supplement?.(products[0]))
    : undefined, [products, labels, supplement]);
  if (!products || !adapter) return <Sheet title="Share selected products" onClose={onClose}>
    <p role="status">{error || "Checking access and loading product photos…"}</p>
    {error && <button className="tf-button" onClick={() => setRetry(value => value + 1)}>Try again</button>}
  </Sheet>;
  const controls = <div className="sh-product-controls">
    <label><input type="checkbox" checked={labels.code} onChange={event => setLabels({ ...labels, code: event.target.checked })} /> Include business code</label>
    {labels.code && products.some(product => !product.code) && <small>Code unavailable for some items. Turn off the code label to leave it out.</small>}
    {products.some(product => product.canQuote) && <label>Selling price
      <select className="tf-input" value={labels.price} onChange={event => setLabels({ ...labels, price: event.target.value as ProductPhotoLabels["price"] })}>
        <option value="none">No price label</option>
        {products.some(product => product.retail != null) && <option value="retail">Retail · GST inclusive</option>}
        {products.some(product => product.wholesale != null) && <option value="wholesale">Wholesale · GST inclusive</option>}
        <option value="quote">One-time quote · GST inclusive</option>
      </select>
    </label>}
    {labels.price === "quote" && <>
      <small>These prices apply to the shared photos only.</small>
      {products.filter(product => product.canQuote && product.photos.length).map(product => <label key={product.id}>{product.code || product.name}
        <input className="tf-input" type="number" min="0" step="0.01" inputMode="decimal" placeholder="Quote in ₹"
          value={labels.quotes[product.id] || ""} onChange={event => setLabels({ ...labels, quotes: { ...labels.quotes, [product.id]: event.target.value } })} />
      </label>)}
    </>}
  </div>;
  return <ShareSheet adapter={adapter} controls={controls} onClose={onClose} onDone={onDone} />;
}
