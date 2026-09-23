"use client";

import { useState } from "react";
import { useOSStore } from "@/lib/os-store";

export function InventoryBulkTransferDrawer({
  selectedProductIds,
  onClose,
  onDone,
  title = "Transfer Selected Stock",
}: {
  selectedProductIds: string[];
  onClose: () => void;
  onDone: () => void;
  title?: string;
}) {
  const s = useOSStore();
  const selectedProducts = selectedProductIds.map((id) => s.products.find((product) => product.id === id)).filter(Boolean);
  const [toLocationId, setToLocationId] = useState(s.locations[0]?.id || "");
  const [reason, setReason] = useState("Stock transfer");
  const [quantities, setQuantities] = useState<Record<string, string>>(() => Object.fromEntries(selectedProducts.map((product) => {
    const version = s.getCurrentProductVersion(product!.id);
    const unit = s.inventoryUnits.find((item) => item.product_id === product!.id);
    return [product!.id, String(version?.available_quantity ?? version?.quantity ?? unit?.quantity ?? 1)];
  })));
  const [status, setStatus] = useState("");
  const save = async () => {
    if (!toLocationId || !reason.trim()) {
      setStatus("Destination and reason are required.");
      return;
    }
    let saved = 0;
    for (const product of selectedProducts) {
      const version = s.getCurrentProductVersion(product!.id);
      const quantity = Number(quantities[product!.id] || 0);
      if (quantity <= 0) return;
      try {
        const submission = await s.submitOperationalForm<Awaited<ReturnType<typeof s.createGodownTransferEntry>>>("godown_transfer", { item_code: product!.id, from_location_id: version?.location || product!.current_location_id || null, to_location_id: toLocationId, quantity, reason });
        if (submission.primaryRecord) saved += 1;
      } catch (error) {
        setStatus(error instanceof Error ? error.message : "A selected transfer could not be saved.");
      }
    }
    if (!saved) {
      setStatus("Add a quantity for at least one selected item.");
      return;
    }
    setStatus(`${saved} transfer${saved === 1 ? "" : "s"} saved.`);
    onDone();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-sage/40 p-4 md:items-center">
      <div className="w-full max-w-2xl rounded-2xl bg-white p-4 shadow-canopy ring-1 ring-border/70">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-2xl font-semibold text-ink">{title}</h2>
          <button onClick={onClose} className="rounded-full bg-sageSoft px-3 py-2 text-xs font-semibold text-ink/60">Close</button>
        </div>
        <div className="mt-4 grid gap-3">
          <select value={toLocationId} onChange={(event) => setToLocationId(event.target.value)} className="min-h-10 rounded-xl bg-sageSoft px-3.5 text-sm font-medium text-ink outline-none">{s.locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select>
          <input value={reason} onChange={(event) => setReason(event.target.value)} className="min-h-10 rounded-xl bg-sageSoft px-3.5 text-sm font-medium text-ink outline-none" />
          {selectedProducts.map((product) => {
            const version = s.getCurrentProductVersion(product!.id);
            const location = s.locations.find((item) => item.id === (version?.location || product!.current_location_id));
            return (
              <label key={product!.id} className="rounded-2xl bg-sageSoft p-3 text-sm font-medium text-ink">
                {product!.title}
                <input type="number" value={quantities[product!.id] || ""} onChange={(event) => setQuantities((current) => ({ ...current, [product!.id]: event.target.value }))} className="mt-2 w-full rounded-xl bg-white px-3 py-2 outline-none" />
                <span className="mt-1 block text-xs text-ink/45">{location?.name || "Location pending"} · {version?.unit || "pcs"}</span>
              </label>
            );
          })}
        </div>
        {status && <p className="mt-4 rounded-2xl bg-sageSoft px-3 py-2 text-sm font-medium text-ink/70">{status}</p>}
        <button onClick={save} className="mt-4 flex min-h-10 w-full items-center justify-center rounded-full bg-sage px-4 text-sm font-medium text-white">Confirm Transfer</button>
      </div>
    </div>
  );
}
