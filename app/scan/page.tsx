"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Barcode, Camera, Search } from "lucide-react";
import { ProductCodeScannerDialog } from "@/components/os/ProductCodeScannerDialog";
import { buildProductScanPath } from "@/lib/product-labels";
import { useOSStore } from "@/lib/os-store";
import { resolveProductByCode } from "@/lib/product-search";

export default function ScanPage() {
  const router = useRouter();
  const store = useOSStore();
  const [code, setCode] = useState("");
  const [message, setMessage] = useState("Enter or scan a Product Passport code.");
  const [scannerOpen, setScannerOpen] = useState(false);

  const scanData = useMemo(() => ({
    jobs: store.jobs,
    qcRecords: store.qcRecords,
    saleLines: store.saleLines,
    saleEntries: store.saleEntries,
    interactions: store.interactions,
    purchases: store.purchases,
    purchaseLines: store.purchaseLines,
  }), [store]);

  const openCode = useCallback((rawCode: string) => {
    const clean = rawCode.trim();
    if (!clean) {
      setMessage("Enter a product, barcode, QR, or supplier item code.");
      return;
    }
    const product = resolveProductByCode(store.products, clean);
    if (!product) {
      setMessage(`No product found for ${clean}.`);
      return;
    }
    router.replace(buildProductScanPath(product, { currentVersion: store.getCurrentProductVersion(product.id), ...scanData }));
  }, [router, scanData, store]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const initialCode = params.get("code") || params.get("q") || "";
    if (initialCode) {
      setCode(initialCode);
      openCode(initialCode);
    }
  }, [openCode]);

  return (
    <main className="mx-auto max-w-2xl space-y-4">
      <section className="rounded-2xl bg-card p-5 shadow-soft ring-1 ring-border/80">
        <div className="flex items-start gap-3">
          <div className="grid h-11 w-11 place-items-center rounded-2xl bg-sageSoft text-sageDark"><Barcode size={21} /></div>
          <div>
            <h1 className="text-2xl font-semibold text-ink">Find Product Passport</h1>
            <p className="mt-1 text-sm font-medium text-muted">Scan a label or enter the business product code, barcode, short code, or supplier item code.</p>
          </div>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-[1fr_auto_auto]">
          <label className="flex min-h-11 items-center gap-3 rounded-xl bg-surface px-3.5 ring-1 ring-border/70">
            <Search size={17} className="text-muted" />
            <input
              value={code}
              onChange={(event) => setCode(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter") openCode(code); }}
              placeholder="RJ-AV-SAR-1042-001"
              className="w-full bg-transparent text-sm font-medium text-ink outline-none placeholder:text-muted/70"
            />
          </label>
          <button type="button" onClick={() => openCode(code)} className="inline-flex min-h-11 items-center justify-center rounded-xl bg-sage px-4 text-sm font-semibold text-white">Find product</button>
          <button type="button" onClick={() => setScannerOpen(true)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-card px-4 text-sm font-semibold text-ink ring-1 ring-border/80"><Camera size={16} />Scan</button>
        </div>

        <p className="mt-4 rounded-xl bg-sageSoft px-3 py-2 text-sm font-medium text-ink">{message}</p>
      </section>
      <ProductCodeScannerDialog open={scannerOpen} onClose={() => setScannerOpen(false)} title="Scan product QR or barcode" />
    </main>
  );
}
