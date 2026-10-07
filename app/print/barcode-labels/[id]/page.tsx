"use client";

import { useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { ProductPassportPrintLabel } from "@/components/os/ProductPassportLabel";
import { useOSStore } from "@/lib/os-store";
import { PrintLabelsButton } from "@/components/bridge/PrintLabelsButton";

export default function PrintBarcodeLabelsPage() {
  const { id } = useParams<{ id: string }>();
  const s = useOSStore();
  const [count, setCount] = useState(6);
  const product = s.products.find((p) => p.id === id) || s.products[0];
  const currentVersion = s.getCurrentProductVersion(product?.id || "");
  const locationName = s.locations.find((location) => location.id === (currentVersion?.location || product?.current_location_id))?.name || null;
  const productJobs = useMemo(() => s.jobs.filter((job) => job.product_id === product?.id), [s.jobs, product?.id]);
  const qcRecords = useMemo(() => s.qcRecords.filter((record) => record.product_id === product?.id), [s.qcRecords, product?.id]);
  const interactions = useMemo(() => s.interactions.filter((item) => item.product_id === product?.id), [s.interactions, product?.id]);
  const saleLines = useMemo(() => s.saleLines.filter((line) => line.product_id === product?.id), [s.saleLines, product?.id]);
  const purchaseLines = useMemo(() => s.purchaseLines.filter((line) => line.product_id === product?.id || line.internal_code === product?.id || line.internal_code === product?.barcode), [s.purchaseLines, product?.barcode, product?.id]);
  const printLabels = async () => {
    if (!product) return;
    try {
      await s.submitOperationalForm("barcode_printing", { product_id: product.id, copies: count });
      window.print();
      s.markItemLabelPrinted({ productId: product.id });
    } catch {
      // The label remains visible, but no print is claimed when audit recording fails.
    }
  };

  return (
    <section className="mx-auto max-w-5xl bg-white p-8 text-black print:p-0">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          <h2 className="text-2xl font-black">Product Labels</h2>
          <p className="mt-1 text-sm font-bold text-black/55">QR opens Product Passport. Barcode encodes the canonical product code.</p>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-sm font-black">Labels<input type="number" min={1} max={60} value={count} onChange={(event) => setCount(Math.max(1, Math.min(60, Number(event.target.value) || 1)))} className="ml-2 w-20 rounded-md border border-black px-2 py-1 text-right" /></label>
          <button onClick={printLabels} className="rounded-md bg-black px-4 py-2 text-sm font-black text-white">Print</button>
          {/* Threadflo Bridge: print on the shop's label printer instead of this browser. */}
          <PrintLabelsButton
            label="Send to label printer"
            className="rounded-md border border-black px-4 py-2 text-sm font-black"
            request={() => product ? {
              idempotencyKey: `product-labels:${product.id}:${count}:${Date.now()}`,
              title: currentVersion?.name || product.title,
              entityType: "product",
              entityId: product.id,
              templateKind: "product",
              labels: [{
                copies: count,
                fields: {
                  barcode: product.barcode_value || product.barcode || product.business_product_code || product.id,
                  sku: product.business_product_code || product.palki_sku || "",
                  item_name: currentVersion?.name || product.title,
                  product_id: product.id,
                  business_name: s.businessGroup.name,
                },
              }],
            } : null}
          />
        </div>
      </div>
      {product ? (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
          {Array.from({ length: count }).map((_, i) => (
            <ProductPassportPrintLabel
              key={i}
              product={product}
              businessName={s.businessGroup.name}
              currentVersion={currentVersion}
              jobs={productJobs}
              qcRecords={qcRecords}
              saleLines={saleLines}
              saleEntries={s.saleEntries}
              interactions={interactions}
              purchases={s.purchases}
              purchaseLines={purchaseLines}
              locationName={locationName}
            />
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-black p-6 text-center"><p className="font-black">Product not found.</p></div>
      )}
    </section>
  );
}
