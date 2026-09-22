"use client";
import { useRef, useState } from "react";
import { useOSStore } from "@/lib/os-store";
import type { ItemMaster } from "@/lib/os-types";
import { uploadEvidence, visionRequest } from "@/lib/vision/client";
import { DocumentCapture, visionButton } from "./DocumentCapture";

const keys = ["item_type", "category", "fabric", "colour", "print_design_type", "work_style", "occasion"] as const;
type AttributeKey = typeof keys[number];
type Analysis = { id: string; suggested_attributes_json: { attributes: Array<{ key: AttributeKey; value: string; confidence: number }> } };
export function ProductPhoto({ item, productId }: { item: ItemMaster; productId?: string }) {
  const s = useOSStore();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const guard = useRef(false);
  const [message, setMessage] = useState("");
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [selected, setSelected] = useState<AttributeKey[]>([]);
  const missing = keys.filter(key => !item[key] || item[key] === "Uncategorised");
  async function upload(files: File[]) {
    if (guard.current) return;
    guard.current = true; setBusy(true); setMessage(""); setAnalysis(null);
    try {
      const document = await uploadEvidence(files, "product_photo");
      s.addPhotoEvidence({ product_id: productId || null, entity_type: "item_master", entity_id: item.id, purpose: "product_photo", media_type: "image", media_url: document.files[0].url, uploaded_by: s.activeUser.id, notes: `Original product image ${document.id}` });
      setMessage("Image added ✓"); setOpen(false);
      if (!missing.length) return;
      const taxonomy = Object.fromEntries(keys.map(key => [key, Array.from(new Set(s.itemMasters.map(entry => entry[key]).filter(Boolean)))]));
      const result = await visionRequest<Analysis>("/api/vision/products/analyze", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ image_id: document.id, item_id: item.id, taxonomy }) });
      setAnalysis(result); setSelected([]);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not upload this photo."); }
    finally { guard.current = false; setBusy(false); }
  }
  async function confirm() {
    if (!analysis || guard.current) return;
    guard.current = true; setBusy(true);
    try {
      // Recheck live values so concurrent/manual edits always win.
      const current = s.itemMasters.find(entry => entry.id === item.id);
      const allowed = selected.filter(key => !current?.[key] || current[key] === "Uncategorised");
      const result = await visionRequest<{ attributes: Partial<Record<AttributeKey, string>> }>("/api/vision/products/confirm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ analysis_id: analysis.id, keys: allowed }) });
      const patch = Object.fromEntries(Object.entries(result.attributes).filter(([key]) => allowed.includes(key as AttributeKey)));
      s.updateItemMaster(item.id, patch); setAnalysis(null); setMessage("Confirmed attributes saved. Existing values were preserved.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not save attributes."); }
    finally { guard.current = false; setBusy(false); }
  }
  const suggestions = analysis?.suggested_attributes_json.attributes.filter(a => missing.includes(a.key)) || [];
  return <section className="grid gap-2"><button className={visionButton} disabled={busy} onClick={() => setOpen(!open)}>{busy ? "Saving / reading photo…" : open ? "Close photo capture" : "Add Product Photo"}</button>{open && <DocumentCapture imagesOnly busy={busy} onContinue={upload} />}{message && <p role="status" className="text-sm text-sageDark">{message}</p>}{suggestions.length > 0 && <div className="grid gap-2 rounded-xl border border-[#d8cdbc] bg-white p-3"><p className="font-semibold">We can also complete</p><p className="text-xs text-muted">These are suggestions. Confirm only attributes you can verify.</p>{suggestions.map(a => <label key={a.key} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={selected.includes(a.key)} onChange={e => setSelected(previous => e.target.checked ? [...previous, a.key] : previous.filter(key => key !== a.key))} />{a.key.replaceAll("_", " ")}: {a.value} · Confirm</label>)}<button className={visionButton} disabled={busy} onClick={confirm}>Confirm selected attributes</button><button className={visionButton} disabled={busy} onClick={() => { setSelected([]); void visionRequest("/api/vision/products/confirm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ analysis_id: analysis!.id, keys: [] }) }).then(() => setAnalysis(null)).catch(() => setMessage("Could not record dismissal. Please retry.")); }}>Dismiss suggestions</button></div>}</section>;
}
