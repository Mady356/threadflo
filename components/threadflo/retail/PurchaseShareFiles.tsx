"use client";
import { useEffect, useRef, useState } from "react";
import type { VoucherDocument } from "@/lib/threadflo/voucher-config";
import { hasPurchaseSource } from "@/lib/threadflo/purchase-invoice";
import { receiptPartitions } from "@/lib/threadflo/receipt-partitions";
import { prepareSinglePurchasePhoto, type PurchaseShareBundle } from "@/lib/threadflo/purchase-share";
import { downloadFiles, handOff } from "@/lib/share/native";
import { Button, TaskHeader, NavigationAction } from "../ui";
import { PrimaryActionBar } from "../foundation";
import { ProductionFlow } from "../production/ProductionFlow";
import { PurchaseEntryPreview } from "./PurchaseEntryPreview";
import "./purchase-share.css";

type SharedFile = { id: string; label: string; detail: string; file: File; url: string; photo?: boolean; itemLabel?: string };
/** A read-only selection over existing bytes. It never posts a Purchase. */
export function PurchaseShareFiles({ doc, bundle, prepare, sourceFiles, onClose }: {
  doc: VoucherDocument; bundle: PurchaseShareBundle | null;
  prepare: () => Promise<PurchaseShareBundle>; sourceFiles?: File[]; onClose: () => void;
}) {
  const prepareRef = useRef(prepare); prepareRef.current = prepare;
  const [files, setFiles] = useState<SharedFile[]>([]), [selected, setSelected] = useState<string[]>([]),
    [error, setError] = useState(""), [notice, setNotice] = useState(""), [loading, setLoading] = useState(true),
    [retry, setRetry] = useState(0), [preview, setPreview] = useState<SharedFile | null>(null), [entry, setEntry] = useState(false);
  const signature = JSON.stringify(doc), hasOriginal = Boolean(sourceFiles?.length || hasPurchaseSource(doc));
  useEffect(() => {
    let alive = true;
    const controller = new AbortController(), urls: string[] = [];
    setLoading(true); setFiles([]); setSelected([]); setError("");
    void (async () => {
      const prepared = bundle || await prepareRef.current();
      const rows: Omit<SharedFile, "url">[] = [{ id: "entry", label: "Purchase entry", detail: "PDF · generated summary", file: prepared.invoice }];
      let originals = sourceFiles || [];
      if (!originals.length) {
        let pages: { url: string; mime?: string }[] = [];
        try { pages = JSON.parse(String(doc.h.capture_pages || "[]")); } catch { throw Error("The saved original page list could not be read. Reopen the original invoice before sharing."); }
        if (!pages.length && doc.sourceUrl) pages = [{ url: doc.sourceUrl }];
        originals = await Promise.all(pages.map(async (page, index) => {
          if (!/^\/api\/(capture\/assets|visual-decomposition\/photos)\//.test(page.url)) throw Error("The original invoice must finish its private upload before it can be shared here.");
          const response = await fetch(page.url, { signal: controller.signal });
          if (!response.ok) throw Error("An original supplier document could not be loaded. Retry without recording the Purchase again.");
          const blob = await response.blob(), type = blob.type || page.mime || "application/octet-stream";
          const extension = type === "application/pdf" ? "pdf" : type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg";
          return new File([blob], `Original-invoice-page-${index + 1}.${extension}`, { type });
        }));
      }
      originals.forEach((file, index) => rows.push({ id: `original-${index}`, label: originals.length === 1 ? "Original supplier invoice" : `Original supplier invoice · page ${index + 1}`, detail: file.type === "application/pdf" ? "PDF · saved original" : "Image · saved original", file }));
      const photoLines = doc.lines.filter(line => line.photo || line.photoUploadId);
      prepared.photos.forEach((file, index) => {
        const line = photoLines[index];
        rows.push({ id: `photo-${index}`, label: file.name, detail: "Saved item photo", file, photo: true, itemLabel: line ? [line.name, line.size || receiptPartitions(line).find(part => part.photo === line.photo)?.size || [...new Set(receiptPartitions(line).map(part => part.size).filter(Boolean))].join(" / ")].filter(Boolean).join(" · ") : undefined });
      });
      // Optional variant photos are genuine attachments too. Do not substitute
      // a design image when a variant has no photograph.
      const seen = new Set(doc.lines.map(line => String(line.photo || "")).filter(Boolean));
      for (const line of doc.lines) for (const part of receiptPartitions(line)) {
        if (!part.photo || seen.has(part.photo)) continue;
        seen.add(part.photo);
        const photoLine = { ...line, photo: part.photo, photoUploadId: "", photoRole: [part.colour, part.size].filter(Boolean).join("-") || "variant" };
        const file = await prepareSinglePurchasePhoto({ ...doc, lines: [photoLine] }, line.id, new Map());
        rows.push({ id: `variant-${line.id}-${part.id}`, label: [line.name, part.colour, part.size].filter(Boolean).join(" · "), itemLabel: [line.name, part.size].filter(Boolean).join(" · "), detail: "Saved variant photo", file, photo: true });
      }
      const ready = rows.map(row => { const url = URL.createObjectURL(row.file); urls.push(url); return { ...row, url }; });
      if (alive) { setFiles(ready); setSelected(ready.map(row => row.id)); }
      else urls.splice(0).forEach(url => URL.revokeObjectURL(url));
    })().catch(failure => { if (alive) setError(failure instanceof Error ? failure.message : "Files could not be prepared."); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; controller.abort(); urls.forEach(url => URL.revokeObjectURL(url)); };
    // The complete document signature includes all saved attachment references.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, retry]);
  function share(rows: SharedFile[]) {
    if (!rows.length) return;
    const bytes = rows.reduce((sum, row) => sum + row.file.size, 0);
    if (bytes > 50 * 1024 * 1024) { setNotice("These files exceed 50 MB. Share or download them individually."); return; }
    void handOff({ files: rows.map(row => row.file), title: "Purchase files", text: "" }, { withText: false }).then(outcome => setNotice(outcome.status === "shared" ? "Sharing opened. Delivery is not confirmed." : outcome.status === "cancelled" ? "Sharing cancelled." : outcome.reason));
  }
  if (entry) return <PurchaseEntryPreview doc={doc} location={String(doc.h.received_at_name || "")} busy={false} errors={[]} back={() => setEntry(false)} share={() => { setEntry(false); share(files.filter(row => row.id === "entry")); }} readOnly />;
  if (preview?.photo) return <ProductionFlow label="Photo to share" onClose={() => setPreview(null)}>
    <div className="purchase-photo-share-surface"><section className="purchase-photo-share-card">
      <h1>Photo to share</h1>
      <small>{preview.file.name}</small>
      <div><img src={preview.url} alt={preview.itemLabel || preview.label} /></div>
      <small>{preview.itemLabel || preview.label}</small>
      <Button onClick={() => setPreview(null)}>Close preview</Button>
    </section></div>
  </ProductionFlow>;
  if (preview) return <ProductionFlow label="Purchase file preview" onClose={() => setPreview(null)}><TaskHeader title={preview.label} context="Saved purchase file" onBack={() => setPreview(null)} /><div className="purchase-file-preview">{preview.file.type.startsWith("image/") ? <img src={preview.url} alt={preview.label} /> : <iframe src={preview.url} title={preview.label} />}</div><PrimaryActionBar flow><Button onClick={() => setPreview(null)}>Back to files</Button></PrimaryActionBar></ProductionFlow>;
  return <ProductionFlow label="Share purchase" onClose={onClose}>
    <TaskHeader title="Share purchase" context="Select individual files" onBack={onClose} />
    <div className="purchase-return-content purchase-return-focused purchase-share-content" data-figma-node={hasOriginal ? "2387:7486" : "2387:6651"}>
      <p>Documents</p>
      {loading ? <p role="status">Preparing saved files…</p> : null}
      {error ? <p role="alert">{error}<Button variant="navigation" onClick={() => setRetry(value => value + 1)}>Retry files</Button></p> : null}
      {[false, true].map(photo => <div key={String(photo)} className="purchase-share-group">{photo && files.some(row => row.photo) ? <p>Item photos</p> : null}{files.filter(row => Boolean(row.photo) === photo).map(row => <section className="purchase-share-file" key={row.id}>
        <div><input type="checkbox" aria-label={`Select ${row.label}`} checked={selected.includes(row.id)} onChange={event => setSelected(ids => event.target.checked ? [...ids, row.id] : ids.filter(id => id !== row.id))} />{row.photo ? <img src={row.url} alt="" /> : <span className="purchase-share-document" aria-hidden="true"><img src="/approved/icons/purchase-document.svg" alt="" /><small>{row.id === "entry" ? "Entry" : "Original"}</small></span>}<label><strong>{row.label}</strong><small>{row.detail}</small></label></div>
        <div className="purchase-share-actions"><Button onClick={() => row.id === "entry" ? setEntry(true) : setPreview(row)}>Preview</Button><Button onClick={() => share([row])}>Share</Button></div>
      </section>)}</div>)}
      {!loading && !hasOriginal ? <small>No original supplier invoice was attached.</small> : null}
      {files.length ? <NavigationAction onClick={() => downloadFiles(files.filter(row => selected.includes(row.id)).map(row => row.file))} disabled={!selected.length}><span>Download selected files</span><span>Save</span></NavigationAction> : null}
      {notice ? <p role="status">{notice}</p> : null}
    </div>
    <PrimaryActionBar flow><Button variant="primary" disabled={loading || !selected.length} onClick={() => share(files.filter(row => selected.includes(row.id)))}>Share selected files</Button><Button onClick={onClose}>Done</Button></PrimaryActionBar>
  </ProductionFlow>;
}
