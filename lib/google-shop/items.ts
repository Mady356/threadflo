import { createHash } from "node:crypto";
import { mainPhoto } from "@/lib/smart-capture/views";
import type { ClothingProfile } from "@/lib/smart-capture/generated/clothing-profile";
import { actualVariantFacts } from "@/lib/threadflo/catalogue-filters";
import { quantityUnit } from "@/lib/threadflo/quantity-unit";
import { countableGarment, saleableUnit } from "@/lib/threadflo/retail-workflow";
import { catalogueSellingPrice, receiptSellingPrice } from "@/lib/threadflo/sales-pricing";
import type { Why } from "./model";
/**
 * What a branch can sell, worked out from the same rules a sale uses: its price with GST (sales-pricing.ts) and the
 * pieces free to sell (saleableUnit). Pure: rows in, things out. Reads are in lib/server/google-shop.ts.
 */
export type Row = Record<string, any>;
export type Thing = { id: string; /** The design its colours and sizes belong to. */ design: string; title: string; category: string; fabric: string; colour: string; size: string; occasion: string; price: number | null; pieces: number; why: Why | "" };

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
export function things(products: Row[], masters: Map<string, Row>, stock: Row[], places: ReadonlySet<string>): Thing[] {
  const byId = new Map(products.map((p) => [p.id as string, p])), split = new Set(products.map((p) => p.parent_product_id).filter((id) => byId.has(id))), here = new Map<string, Row[]>();
  for (const u of stock) if (places.has(u.location_id) && saleableUnit(u)) { const same = here.get(u.product_id); if (same) same.push(u); else here.set(u.product_id, [u]); }
  // A design with colours is sold as its colours, as in Sales. Pieces still on the design itself have no known colour.
  return products.filter((p) => !split.has(p.id)).map((p) => {
    const design = byId.get(p.parent_product_id), master = masters.get(p.item_master_id), designMaster = masters.get(design?.item_master_id), pieces = here.get(p.id) ?? [];
    const own = actualVariantFacts(p, master), family = design ? actualVariantFacts(design, designMaster) : own, unit = master?.default_unit || p.metadata?.unit || design?.metadata?.unit || "pcs";
    const prices = new Set(pieces.map((u) => receiptSellingPrice(u, p, master, design, designMaster) || null)), price = pieces.length ? (prices.size === 1 ? [...prices][0] : null) : catalogueSellingPrice(p, master, design, designMaster) || null;
    return { id: p.id, design: design?.id ?? p.id, title: text(p.title) || text(design?.title), category: text(own.category) || text(family.category), fabric: text(own.fabric) || text(family.fabric), colour: text(own.colour), size: text(own.size), occasion: text(p.occasion) || text(design?.occasion), price,
      pieces: Math.floor(pieces.reduce((n, u) => n + Number(u.quantity), 0)),
      // One reason at a time, the first thing to put right.
      why: !countableGarment(unit) && quantityUnit(unit) !== "set" ? "metres" : price !== null ? "" : pieces.length > 1 && !prices.has(null) ? "prices" : "price" };
  });
}

/** Google's smallest photo from 31 January 2027. Smaller ones are already refused for some goods. */
export const SMALLEST = 500;
const OPENS = /^image\/(jpeg|png|webp)$/;
export type Photo = { asset: string; profile: string; /** In our private storage. */ path: string; /** Changes when the photo does, so Google fetches the new one. */ version: string };
/** The record whose photo the item page shows: exactly one for the design or this colour. */
export const recordOf = (records: Row[], product: string) => { const own = records.filter((r) => r.target_id === product && ["design", "variant"].includes(r.scope)); return own.length === 1 ? own[0] : null; };
export const mainAsset = (record: Row | null) => (record && Array.isArray(record.assets) ? mainPhoto({ assets: record.assets, ...(record.selection ? { photo_selection: record.selection } : {}) } as ClothingProfile)?.asset_id ?? null : null);
/**
 * The main photo, checked the way the item page checks it: stored, of this very item, not asked to be removed.
 * `bound` says a photo taken before the item existed was later tied to it.
 */
export function photoOf(record: Row | null, asset: Row | undefined, scope: { business: string; entity: string; product: string }, bound: (asset: Row) => boolean, smallest = SMALLEST): Photo | Extract<Why, "photo" | "small"> {
  if (!record || !asset) return "photo";
  const mine = asset.business_id === scope.business && asset.entity_id === scope.entity && asset.line_id === record.line_id && asset.mode === "product" && asset.status === "stored" && !asset.removal_requested_at && (asset.target_type === "product" ? asset.target_id === scope.product : asset.target_type === "draft" && bound(asset));
  if (!mine) return "photo";
  const files = [...(Array.isArray(asset.derivatives) ? asset.derivatives.filter((d: Row) => d?.purpose === "analysis").map((d: Row) => d.file) : []), { ...asset.original, storage_key: asset.original_path }].filter((f) => OPENS.test(f?.mime_type) && text(f.storage_key).startsWith(`business/${scope.business}/capture/${asset.id}/`));
  // An iPhone original no browser opens, with no copy that does, needs taking again.
  if (!files.length) return "photo";
  const large = files.find((f) => Math.min(Number(f.width_px) || Infinity, Number(f.height_px) || Infinity) >= smallest);
  return large ? { asset: asset.id, profile: record.id, path: large.storage_key, version: createHash("sha256").update(large.storage_key).digest("hex").slice(0, 8) } : "small";
}
