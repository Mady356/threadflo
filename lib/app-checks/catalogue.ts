/**
 * Which designs can go in a wholesale catalogue, and why the others cannot.
 * Pure: rows in, plan and a small view out. Reads and permissions are in
 * lib/server/checks/catalogue.ts. Screens import only the types and the limit.
 */
import { planCatalogue, type CatalogueProduct, type CatalogueRequest, type CatalogueSnapshot, type ExclusionReason } from "@/lib/intelligence/wholesale-catalogue";
import { cleanText, formatPaise } from "@/lib/intelligence/wholesale-catalogue/text";
import type { AppRole } from "@/lib/auth-types";
import { canShare, canShareSellingPrice, canShareWholesalePrice } from "@/lib/share/policy";
import { label } from "@/lib/passport/shared";
import type { ProductKnowledge } from "@/lib/passport/resolved";
import { knownSellingPrice } from "@/lib/threadflo/sales-pricing";
import { CATALOGUE_LIMIT } from "./catalogue-limit";

export type CatalogueRow = {
  id: string;
  title: string | null;
  category: string | null;
  parent_product_id: string | null;
  item_master_id: string | null;
  wholesale_rate: number | string | null;
  internal_code: string | null;
  code: string | null;
  colour: string | null;
  size: string | null;
};

export type CatalogueDesign = {
  row: CatalogueRow;
  colourways: CatalogueRow[];
  /** One known price for the design and all its colours, else null. */
  price: number | null;
  /** Colours of this design hold different wholesale prices. */
  mixedPrices: boolean;
};

/** What the item's own record says. Photo is an opaque id, never an address. */
export type CatalogueDetails = { photo: string | null; olderPhoto: boolean; knowledge: ProductKnowledge | null };

export type CatalogueView = {
  ready: number;
  designs: { id: string; name: string; detail: string }[];
  leftOut: { label: string; designs: number }[];
  /** Said when only part of a large list was checked. */
  note: string | null;
};

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** The same designs as the Items list: a colour belongs to its design when that design is live in this branch. */
export function catalogueDesigns(rows: CatalogueRow[], masterRates: Map<string, unknown>): CatalogueDesign[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const colourways = new Map<string, CatalogueRow[]>();
  const designs: CatalogueRow[] = [];
  for (const row of rows) {
    const parent = row.parent_product_id;
    if (parent && parent !== row.id && byId.has(parent)) colourways.set(parent, [...(colourways.get(parent) || []), row]);
    else designs.push(row);
  }
  // The price a sale would use: the linked price list first, then the item's own.
  const rate = (row: CatalogueRow) => {
    const price = knownSellingPrice((row.item_master_id ? masterRates.get(row.item_master_id) : null) ?? row.wholesale_rate);
    return price ? price : null;
  };
  return designs.map((row) => {
    const own = colourways.get(row.id) || [];
    const prices = new Set([row, ...own].map(rate).filter((price): price is number => price !== null));
    return { row, colourways: own, price: prices.size === 1 ? [...prices][0] : null, mixedPrices: prices.size > 1 };
  });
}

/** Details a buyer reads, in this order. Anything else on the record stays off the page. */
const DETAILS: [string, string][] = [
  ["materials.fabric_name", "Fabric"], ["cap.material.name", "Material"], ["work.technique", "Work"],
  ["colour.primary", "Colour"], ["cap.colour.primary", "Colour"], ["pattern.family", "Pattern"], ["cap.pattern", "Pattern"],
];
const words = (value: unknown): string => {
  const list = (Array.isArray(value) ? value : [value]).filter((item): item is string => typeof item === "string" && Boolean(item.trim()));
  return list.map((item) => (item === "solid" ? "Plain" : label(item))).join(", ");
};

function facts(knowledge: ProductKnowledge | null, hasColourways: boolean): CatalogueProduct["facts"] {
  if (!knowledge) return [];
  // New item records call the garment itself "main"; older ones list it first.
  const main = knowledge.fields.some((field) => field.target.component_id === "main") ? "main" : knowledge.fields[0]?.target.component_id;
  const found: (CatalogueProduct["facts"][number] & { order: number })[] = [];
  for (const field of knowledge.fields) {
    const order = DETAILS.findIndex(([key]) => key === field.attribute);
    if (order < 0 || (hasColourways && field.attribute.endsWith("colour.primary"))) continue;
    const part = field.target.region_id ?? (field.target.component_id === main ? null : field.target.component_id);
    const name = part ? `${DETAILS[order][1]}, ${label(part).toLowerCase()}` : DETAILS[order][1];
    const chosen = field.selected?.availability === "value" ? words(field.selected.value) : "";
    if (chosen) found.push({ label: name, value: chosen, reviewed: true, order: order + (part ? DETAILS.length : 0) });
    else if (!field.selected && field.suggestions.some((row) => row.availability === "value"))
      found.push({ label: name, value: "", reviewed: false, order: 99 });
  }
  return found.sort((a, b) => a.order - b.order).map(({ label: name, value, reviewed }) => ({ label: name, value, reviewed }));
}

function variants(design: CatalogueDesign, code: string): CatalogueProduct["variants"] {
  const groups = new Map<string, Set<string>>();
  for (const row of design.colourways) {
    const colour = text(row.colour);
    if (!colour) continue;
    const sizes = groups.get(colour) || new Set<string>();
    if (text(row.size)) sizes.add(text(row.size));
    groups.set(colour, sizes);
  }
  // Stock is left unknown on purpose: the catalogue never promises pieces.
  return [...groups].map(([colourway, sizes], index) => ({
    id: String(index), design: code, colourway: label(colourway), sizes: [...sizes], availableUnits: null,
  }));
}

const PRICE_LIST = "wholesale";

export function catalogueSnapshot(branch: string, today: string, designs: CatalogueDesign[], details: Map<string, CatalogueDetails>): CatalogueSnapshot {
  return {
    merchantId: branch, capturedAt: today, tiers: [PRICE_LIST],
    products: designs.map((design) => {
      const detail = details.get(design.row.id);
      const code = text(design.row.code) || text(design.row.internal_code);
      return {
        id: design.row.id, businessCode: code || null, title: text(design.row.title) || code || "Item",
        category: text(design.row.category) ? label(text(design.row.category)) : null, fabric: null, arrivedOn: null,
        facts: facts(detail?.knowledge ?? null, design.colourways.length > 0),
        photos: detail?.photo ? [{ ref: detail.photo }] : [], heroPhotoRef: detail?.photo ?? null,
        variants: variants(design, code || text(design.row.title)),
        prices: { [PRICE_LIST]: { pricePaise: design.price === null ? null : Math.round(design.price * 100), moq: null, pack: null } },
      };
    }),
  };
}

/**
 * Stored wholesale prices include GST: the price form is labelled "Wholesale rate
 * (GST inclusive)" and a sale at that price must be a GST-included bill.
 */
export const catalogueRequest = (businessName: string, today: string): CatalogueRequest => ({
  id: "share", title: "Catalogue", asOf: today, filter: {}, buyerTier: PRICE_LIST, stockDisplay: "availability", pricesIncludeGst: true,
  branding: { businessName, showGstin: false, contactLine: "Reply to the person who sent you this catalogue, with the design codes and pieces." },
});

const REASONS: [ExclusionReason, string][] = [
  ["price_missing_for_tier", "No wholesale price"],
  ["no_hero_photo", "No main photo"],
  ["unreviewed_facts", "Details not checked yet"],
];

/** `total` counts every design; `checked` the ones whose photo and details were read. */
export function catalogueView(snapshot: CatalogueSnapshot, request: CatalogueRequest, designs: CatalogueDesign[], details: Map<string, CatalogueDetails>, limit: { unchecked: number }): CatalogueView | null {
  const plan = planCatalogue(snapshot, request);
  const items = plan.pages.flatMap((page) => (page.kind === "products" ? page.items : []));
  if (plan.status !== "planned" || !designs.length) return null;
  const known = new Map(designs.map((design) => [design.row.id, design]));
  const counts = new Map<string, number>();
  for (const row of plan.excluded) {
    if (row.variantId) continue;
    // Each design is counted once, under the first thing to put right.
    const reason = REASONS.find(([code]) => row.reasons.includes(code));
    const name = !reason ? "Cannot be used yet"
      : reason[0] === "price_missing_for_tier" && known.get(row.productId)?.mixedPrices ? "Colours have different prices"
      : reason[0] === "no_hero_photo" && details.get(row.productId)?.olderPhoto ? "Older photo, take a new one"
      : reason[1];
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  const order = ["No main photo", "Older photo, take a new one", "No wholesale price", "Colours have different prices", "Details not checked yet", "Cannot be used yet"];
  return {
    ready: items.length,
    designs: items.map((item) => ({
      id: item.productId, name: item.title,
      detail: [item.code === item.title ? "" : item.code, formatPaise(item.pricePaise)].filter(Boolean).join(" · "),
    })),
    leftOut: order.flatMap((name) => (counts.has(name) ? [{ label: name, designs: counts.get(name)! }] : [])),
    note: limit.unchecked > 0
      ? `Only your newest designs with a wholesale price were checked. ${limit.unchecked.toLocaleString("en-IN")} older ones were not.`
      : null,
  };
}

/** The rules product sharing already uses for wholesale prices, in one place. */
export function mayShareWholesale(role: AppRole, grants: { permissions?: Record<string, unknown> | null }[]) {
  return canShare(role, "product", "photos") && canShareSellingPrice(role) && canShareWholesalePrice(role) &&
    !grants.some((grant) => ["share_product", "browse_sale_products", "sales_entry", "share_wholesale_price"].some((key) => grant.permissions?.[key] === false));
}

export const chosenDesigns = (value: unknown): string[] | null =>
  Array.isArray(value) && value.length > 0 && value.length <= CATALOGUE_LIMIT &&
  value.every((id) => typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id)) && new Set(value).size === value.length ? value : null;

export const catalogueFile = (businessName: string, today: string) =>
  `${cleanText(businessName, 40).text.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "") || "Shop"}-catalogue-${today}.pdf`;
