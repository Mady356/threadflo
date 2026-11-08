"use client";

import type { ShareAdapter } from "@/components/share/ShareSheet";
import { label, type PassportData, type PassportStock } from "@/lib/passport/shared";
import { shareImageName } from "../filename";
import { PRODUCT_PHOTO_LIMIT, productPhotoLabels, renderSharePhoto, type ProductPhotoLabels, type ProductShareRow } from "../product-photos";
import { SHARE_LIMIT_BYTES } from "../native";

/**
 * Product: selected stored photographs (originals, untouched), a
 * customer-safe description, or a stock summary. Only *reviewed* attributes
 * are stated; AI suggestions, costs, suppliers and margins are never included.
 * Sharing never starts image analysis or edits the clothing profile.
 */

const SAFE_ATTRIBUTES = /^(colour\.|color\.|fabric|material|pattern|work|embroidery|border|neck|sleeve|length|fit|occasion|style|weave|print)/i;

export function reviewedFacts(data: PassportData) {
  const facts: string[] = [];
  for (const f of data.knowledge?.fields ?? []) {
    if (!f.selected || !SAFE_ATTRIBUTES.test(f.attribute)) continue;
    const v = f.selected.value;
    if (typeof v === "string" || typeof v === "number" || (Array.isArray(v) && v.every((x) => typeof x === "string"))) {
      const text = label(v);
      if (text && text !== "Not set" && !facts.includes(text)) facts.push(text);
    }
  }
  return facts.slice(0, 6);
}

export function productSummary(data: PassportData, price: number | null) {
  return [
    data.product.title,
    data.product.code,
    reviewedFacts(data).join(" · ") || null,
    price != null ? `₹${price.toLocaleString("en-IN")} · GST inclusive` : null,
  ].filter(Boolean).join("\n");
}

export function stockSummary(data: PassportData, stock: PassportStock) {
  const rows = stock.locations.filter((l) => l.available > 0);
  const total = rows.reduce((n, l) => n + l.available, 0);
  // Only what can actually be sold: reserved, held and customer-owned pieces are left out.
  return [
    `${data.product.title} · ${data.product.code}`,
    total ? `Available: ${total}${rows.length > 1 ? ` (${rows.map((l) => `${l.name} ${l.available}`).join(", ")})` : rows[0] ? ` at ${rows[0].name}` : ""}` : "Not available right now",
    `As of ${new Date(stock.at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}`,
  ].join("\n");
}

export function productShareAdapter(p: {
  data: PassportData;
  photos: { asset_id: string; roles: string[] }[];
  photoUrl: (assetId: string, view?: "thumbnail" | "display") => string;
  stock: PassportStock | null;
  price: number | null;
}): ShareAdapter {
  const { data } = p;
  // Photos already fetched while this sheet is open (changing the selection doesn't refetch them).
  const cache = new Map<string, Blob>();
  return {
    request: { sourceType: "product", sourceId: data.product.id },
    title: "Share product",
    subtitle: [data.product.title, data.product.code],
    options: [
      {
        id: "photos",
        intent: "photos",
        kind: "file",
        label: "Photos",
        detail: p.photos.length ? `${p.photos.length} stored photo${p.photos.length === 1 ? "" : "s"} · choose which` : undefined,
        unavailable: p.photos.length ? undefined : "No stored photos for this product yet.",
        assets: p.photos.map((a, i) => ({ id: a.asset_id, label: `Photo ${i + 1}`, thumbnail: p.photoUrl(a.asset_id, "thumbnail") })),
        defaultSelected: true,
      },
      { id: "summary", intent: "summary", kind: "text", label: "Product details", detail: "Name, code and reviewed details" + (p.price ? ", price" : "") },
      ...(p.stock ? [{ id: "stock", intent: "summary" as const, kind: "text" as const, label: "Stock summary", detail: "Available pieces only" }] : []),
    ],
    async prepare(sel, signal) {
      if (sel.optionId === "summary") return { title: data.product.title, files: [], text: productSummary(data, p.price), format: "text" };
      if (sel.optionId === "stock" && p.stock) return { title: data.product.title, files: [], text: stockSummary(data, p.stock), format: "text" };
      let total = 0;
      const files: File[] = [];
      const used = new Set<string>();
      // Only the photos the user picked are fetched.
      for (let i = 0; i < sel.assetIds.length; i++) {
        const id = sel.assetIds[i];
        let blob = cache.get(id) ?? null;
        if (!blob) {
          const r = await fetch(p.photoUrl(id), { signal, cache: "no-store" });
          blob = r.ok ? await r.blob() : null;
          if (blob) cache.set(id, blob);
        }
        // Very large originals: fall back to the stored display version (no re-encoding here).
        if (blob && total + blob.size > SHARE_LIMIT_BYTES) {
          const r = await fetch(p.photoUrl(id, "display"), { signal, cache: "no-store" });
          blob = r.ok ? await r.blob() : null;
        }
        if (!blob || !blob.type.startsWith("image/")) throw Error(`Photo ${i + 1} couldn't be loaded. Try again.`);
        total += blob.size;
        if (total > SHARE_LIMIT_BYTES) throw Error("These photos are too large to share together. Choose fewer.");
        const photo = p.photos.find((item) => item.asset_id === id);
        files.push(new File([blob], shareImageName(data.product.code || data.product.title, photo?.roles[0] || "photo", blob.type, used), { type: blob.type }));
      }
      return { title: data.product.title, files, text: productSummary(data, p.price), format: "images" };
    },
  };
}

export function productPhotosAdapter(products: ProductShareRow[], labels: ProductPhotoLabels, cache: Map<string, Blob>, extra?: ShareAdapter): ShareAdapter {
  const photoId = (product: ProductShareRow, assetId: string) => `${product.id}/${assetId}`;
  const options: ShareAdapter["options"] = products.map(product => ({
    id: product.id, sourceId: product.id, intent: "photos", kind: "file", group: "Product photos",
    label: product.name, detail: product.code || "Code unavailable",
    unavailable: product.photos.length ? undefined : "No shareable photos",
    assets: product.photos.map((asset, index) => ({
      id: photoId(product, asset.id), label: `${product.name} · photo ${index + 1}`, thumbnail: asset.thumbnail,
    })),
    defaultSelected: true,
  }));
  return {
    request: { sourceType: "product", sourceId: products[0].id },
    title: products.length === 1 ? "Share product" : "Share selected products",
    subtitle: [`${products.length} selected · individual photo files`],
    maxAssets: PRODUCT_PHOTO_LIMIT,
    previewFiles: true,
    options: [...options, ...(extra?.options.filter(option => option.id !== "photos") || [])],
    async prepare(selection, signal) {
      const product = products.find(row => row.id === selection.optionId);
      if (!product && extra) return extra.prepare(selection, signal);
      if (!product) throw Error("Choose a product to share.");
      const footer = productPhotoLabels(product, labels);
      const files: File[] = [];
      const used = new Set<string>();
      for (const id of selection.assetIds) {
        signal.throwIfAborted();
        const asset = product.photos.find(photo => id === photoId(product, photo.id));
        if (!asset) throw Error("This photo is outside the selected product.");
        let blob = cache.get(id);
        if (!blob) {
          const response = await fetch(asset.display, { signal, cache: "no-store" });
          if (!response.ok) throw Error(`${product.name}: could not open a selected photo.`);
          blob = await response.blob();
          if (!blob.type.startsWith("image/") || blob.size > SHARE_LIMIT_BYTES)
            throw Error(`${product.name}: this photo exceeds the share limit or is unavailable.`);
          // Cap retained source data across label changes.
          if (blob.size <= 2 * 1024 * 1024) cache.set(id, blob);
        }
        const image = await renderSharePhoto(blob, footer);
        // Avoid exposing the code in a filename when the label is disabled.
        files.push(new File([image], shareImageName(labels.code ? product.code || "product" : "product", `${products.indexOf(product) + 1}-${asset.role}`, image.type, used), { type: image.type }));
      }
      return { title: product.name, files, format: "images" };
    },
  };
}
