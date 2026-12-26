"use client";
import { useEffect, useState, type ReactNode } from "react";
import { KIND_NAME, type InstagramChange, type InstagramView, type Made, type Thread } from "@/lib/instagram/model";
import type { Example, ExampleAsk, WordsAsk } from "@/lib/instagram/style";
import { renderSharePhoto, type ProductShareRow } from "@/lib/share/product-photos";
import { MoreSurface } from "../MoreSurface";
import { Button, SearchInput, Sheet } from "../ui";
import { Notice } from "./parts";
import "./instagram.css";
/** What the Instagram screens share: the page, choosing items and photos, and everything they ask the server for. */
export { KIND_NAME };
export type Upload = { id: string; bucket: string; path: string; token: string };
export type Item = { id: string; title: string; detail: string };
/** Everything the screens ask for. The sample page answers from memory instead. */
export type InstagramCalls = {
  view: () => Promise<InstagramView>; thread: (id: string) => Promise<Thread>; change: (c: InstagramChange) => Promise<{ view: InstagramView; post?: string; upload?: Upload }>;
  photo: (blob: Blob, post?: string) => Promise<string>; video: (to: Upload, file: File) => Promise<void>;
  words: (c: WordsAsk) => Promise<{ options: string[] }>; example: (c: ExampleAsk) => Promise<Example>;
  made: (post: string) => Promise<Made>; file: (url: string) => Promise<Blob>;
  items: (q: string) => Promise<Item[]>; itemPhotos: (ids: string[]) => Promise<ProductShareRow[]>;
};
export const Page = ({ title, context, onBack, footer, children }: { title: string; context?: string; onBack?: () => void; footer?: ReactNode; children: ReactNode }) => <MoreSurface title={title} context={context} back="/more/integrations" onBack={onBack} operationalHeader className="cx-screen ig" footer={footer}>{children}</MoreSurface>;
export const Wrong = ({ children }: { children: string }) => (children ? <Notice tone="error" title="That did not work">{children}</Notice> : null);
export const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** Figma "Threadflo/Long field": a few lines in the person's own words. */
export const Long = ({ label, value, onChange, most, rows = 4, disabled, placeholder, note }: { label: string; value: string; onChange: (v: string) => void; most: number; rows?: number; disabled?: boolean; placeholder?: string; note?: ReactNode }) => <label className="ig-long"><span>{label}</span><textarea rows={rows} value={value} maxLength={most} disabled={disabled} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />{note}</label>;
/** Figma "Threadflo/Post preview": the photo or video as it was made, and the words. Our own card, not a copy of Instagram's screen. */
export const Preview = ({ name, words, children }: { name: string; words: string; children: ReactNode }) => <figure className="ig-card">{children}{words && <figcaption><strong>{name}</strong><p>{words}</p></figcaption>}</figure>;

/** A photo for the post, and the item it shows when it came from one. */
export type Chosen = { key: string; blob: Blob; url: string; item?: Item };
/** Smaller, upright and a JPEG, so a photo from any phone goes through quickly. */
export async function smaller(blob: Blob, longest = 2160): Promise<Blob> {
  const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" }).catch(() => { throw Error("This photo cannot be opened. Choose a JPEG or PNG."); });
  try {
    const scale = Math.min(1, longest / Math.max(bitmap.width, bitmap.height)), canvas = document.createElement("canvas"); canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d")!; ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.9, 0.75, 0.55]) { const out = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", quality)); if (out && out.size < 4_000_000) return out; }
    throw Error("This photo is too large. Choose a smaller one.");
  } finally { bitmap.close(); }
}
/** Small enough to send with a question to the AI. */
export async function asText(blob: Blob): Promise<string> {
  const url = await new Promise<string>((done, failed) => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.onerror = () => failed(Error("This photo cannot be opened.")); void smaller(blob, 768).then((b) => r.readAsDataURL(b), failed); });
  return url.slice(url.indexOf(",") + 1);
}
/** One of the shop's own items with a photo, for an example. Nothing at all when there is none or it cannot be read. */
export type Sample = { id: string; name: string; price: number | null; photo: string };
export function useSample(calls: InstagramCalls): Sample | null {
  const [sample, setSample] = useState<Sample | null>(null);
  useEffect(() => { let on = true; void (async () => { const rows = (await calls.items("")).slice(0, 6); if (!rows.length) return; const own = (await calls.itemPhotos(rows.map((r) => r.id))).find((p) => p.photos[0]); if (on && own) setSample({ id: own.id, name: own.name, price: own.retail, photo: own.photos[0].display }); })().catch(() => {}); return () => { on = false; }; }, [calls]);
  return sample;
}
export const Pick = ({ label, onPick, ...input }: { label: string; accept: string; multiple?: boolean; disabled?: boolean; onPick: (files: File[]) => void }) => <label className="tf-button ig-pick" aria-disabled={input.disabled}>{label}<input type="file" {...input} onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; if (files.length) onPick(files); }} /></label>;


export function Items({ calls, room, priced, onAdd, onClose }: { calls: InstagramCalls; room: number; /** Off where the owner said prices are never shown. */ priced: boolean; onAdd: (photos: { blob: Blob; item: Item }[]) => void; onClose: () => void }) {
  const [q, setQ] = useState(""), [rows, setRows] = useState<Item[] | null>(null), [picked, setPicked] = useState<string[]>([]), [name, setName] = useState(true), [price, setPrice] = useState(priced), [busy, setBusy] = useState(false), [error, setError] = useState("");
  useEffect(() => { let on = true; const t = setTimeout(() => calls.items(q.trim()).then((r) => { if (on) { setRows(r); setError(""); } }, (e: Error) => { if (on) setError(e.message); }), q ? 250 : 0); return () => { on = false; clearTimeout(t); }; }, [calls, q]);
  const add = async () => {
    setBusy(true); setError("");
    try {
      const items = await calls.itemPhotos(picked), out: { blob: Blob; item: Item }[] = [], none: string[] = [], unpriced: string[] = [];
      for (const id of picked) {
        const item = items.find((i) => i.id === id), photo = item?.photos[0]; if (!item || !photo) { none.push(item?.name ?? "One item"); continue; }
        if (price && item.retail === null) { unpriced.push(item.name); continue; }
        const r = await fetch(photo.display, { cache: "no-store" }); if (!r.ok) throw Error(`The photo of ${item.name} could not be opened. Try again.`);
        const blob = await r.blob(), labels = [name ? item.name : "", price ? `₹${item.retail!.toLocaleString("en-IN")}` : ""].filter(Boolean); out.push({ blob: labels.length ? await renderSharePhoto(blob, labels) : blob, item: { id, title: item.name, detail: item.code ?? "" } });
      }
      if (none.length) throw Error(`No photo yet: ${none.join(", ")}. Leave it out or add a photo in Items.`);
      if (unpriced.length) throw Error(`No price yet: ${unpriced.join(", ")}. Leave it out, or do not write the price.`);
      onAdd(out);
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return <Sheet title="Choose items" onClose={onClose} paused={busy} className="cx-sheet"><div className="cx-sheet-body ig-items">
    <SearchInput value={q} onChange={setQ} placeholder="Search items" /><Wrong>{error}</Wrong>
    <div className="ig-list">{!rows ? <p className="cx-status" role="status">Opening your items…</p> : !rows.length ? <p className="cx-status">No item found.</p> : rows.map((r) => { const on = picked.includes(r.id); return <label key={r.id}><input type="checkbox" checked={on} disabled={busy || (!on && picked.length >= room)} onChange={() => setPicked(on ? picked.filter((x) => x !== r.id) : [...picked, r.id])} /><span><strong>{r.title || "No name"}</strong>{r.detail && <small>{r.detail}</small>}</span></label>; })}</div>
    <div className="ig-write"><span>Write on each photo</span><label><input type="checkbox" checked={name} onChange={(e) => setName(e.target.checked)} />Name</label><label><input type="checkbox" checked={price} onChange={(e) => setPrice(e.target.checked)} />Price</label></div>
    <Button variant="primary" loading={busy} disabled={!picked.length} onClick={() => void add()}>{picked.length ? `Use ${count(picked.length, "item")}` : "Choose items"}</Button>
  </div></Sheet>;
}
