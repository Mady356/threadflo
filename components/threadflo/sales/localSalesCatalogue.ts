"use client";
import { saleableUnit } from "@/lib/threadflo/retail-workflow";
import { salesPublicProduct } from "@/lib/threadflo/sales-public-product";
import { businessDisplayCode } from "@/lib/threadflo/display-code";
import {
  selectedSearchText,
  type CatalogueProfile,
} from "@/lib/smart-capture/catalogue";
import { productLine, productPhoto, type Store } from "@/lib/threadflo/data";
import type { CatalogueItem } from "@/lib/server/sales-catalogue";
import type { SalesVisit } from "@/lib/threadflo/sales-visit";
import {
  actualVariantFacts,
  filterCatalogueCandidates,
  variantOptions,
} from "@/lib/threadflo/catalogue-filters";
import {
  receiptSellingPrice,
  stockReceiptOrder,
} from "@/lib/threadflo/sales-pricing";

/**
 * Local test mode only (no database): builds catalogue pages from the
 * browser-local workspace with the pre-endpoint logic. Server-backed sessions
 * use /api/sales/catalogue instead.
 */
const PAGE = 40;

function describe(
  s: Store,
  p: Store["products"][number],
  location: string,
): CatalogueItem {
  const base = productLine(s, p, "si"),
    master = s.itemMasters.find((m) => m.id === p.item_master_id),
    // A colourway without its own price sells at its design's configured price.
    design = (s.products as any[]).find((d) => d.id === (p as any).parent_product_id),
    designMaster = s.itemMasters.find((m) => m.id === design?.item_master_id),
    units = s.inventoryUnits.filter(
      (u) =>
        u.product_id === p.id &&
        s.locations.some(
          (l) =>
            l.id === u.location_id && l.company_entity_id === s.activeEntityId,
        ),
    ),
    stockHere = units
      .filter((u) => u.location_id === location && saleableUnit(u))
      .sort(stockReceiptOrder)[0],
    sum = (rows: typeof units) => rows.reduce((n, u) => n + u.quantity, 0),
    here = sum(
      units.filter((u) => u.location_id === location && saleableUnit(u)),
    ),
    elsewhere = sum(
      units.filter((u) => u.location_id !== location && saleableUnit(u)),
    ),
    reserved = sum(units.filter((u) => u.status === "reserved"));
  return {
    product: salesPublicProduct(p) as unknown as CatalogueItem["product"],
    variants: (units.length ? units : [null]).map((u) => {
      const product = p as any,
        unit = u as any;
      return {
        ...actualVariantFacts(
          {
            ...p,
            colour: unit?.metadata?.pieceColour || product.colour,
            size:
              unit?.metadata?.pieceSize || unit?.metadata?.size || product.size,
          },
          master,
        ),
        price: receiptSellingPrice(u, product, master, design, designMaster as any),
        stock: u && saleableUnit(u) ? { [u.location_id]: u.quantity } : {},
      };
    }),
    line: {
      name: String(base.name),
      code: businessDisplayCode(
        p.business_product_code,
        master?.business_item_code,
        p.barcode_value,
        p.barcode,
      ),
      photo: productPhoto(s, p.id),
      itemMasterId: base.itemMasterId ? String(base.itemMasterId) : undefined,
      category: base.category ? String(base.category) : undefined,
      unit: String(base.unit || "pcs"),
      rate: receiptSellingPrice(stockHere, p, master, design, designMaster as any) ?? 0,
      retailRate: receiptSellingPrice(stockHere, p, master, design, designMaster as any) ?? 0,
      wholesaleRate:
        (master as any)?.wholesale_rate ?? (p as any).wholesale_rate ?? null,
      hsn: String(base.hsn || ""),
      gst: Number(base.gst || 0),
      // Browser-local fixtures cannot certify the business's tax profile.
      taxReviewRequired:
        !/^[0-9]{4,8}$/.test(String(base.hsn || "").trim()) ||
        base.gst === null ||
        base.gst === undefined ||
        base.gst === "",
      variant: [master?.colour, master?.size].filter(Boolean).join(" · "),
      priceOrigin: master?.gst_inclusive_retail_rate
        ? "Item Master retail price · GST included"
        : "Standard retail price · GST included",
    },
    stock: {
      here,
      elsewhere,
      reserved,
      label: here
        ? `${here} available here`
        : elsewhere
          ? `${elsewhere} available elsewhere`
          : reserved
            ? "Reserved"
            : "Unavailable",
    },
  };
}

export function localCataloguePage(
  s: Store,
  visit: SalesVisit,
  location: string,
  profiles: CatalogueProfile[],
  count: number,
) {
  const f = visit.filters;
  const profileById = new Map(profiles.map((p) => [p.productId, p]));
  const masterById = new Map(s.itemMasters.map((m) => [m.id, m]));
  const all = s.products.filter((p) => p.status !== "archived");
  const matches = all.filter((p) => {
    const item = masterById.get(p.item_master_id || ""),
      text = [
        p.title,
        p.business_product_code,
        p.barcode,
        p.category,
        profileById.has(p.id) ? "" : p.color_note,
        item?.fabric,
        item?.occasion,
        selectedSearchText(profileById.get(p.id)),
      ]
        .join(" ")
        .toLowerCase();
    return (
      (!f.query || text.includes(f.query.toLowerCase())) &&
      (!f.occasion || text.includes(f.occasion.toLowerCase())) &&
      (!f.liked || visit.reactions[p.id] === "like")
    );
  });
  const described = all.map((p) => describe(s, p, location)),
    ids = new Set(matches.map((p) => p.id));
  const filtered = filterCatalogueCandidates(
    described.filter((item) => ids.has(item.product.id)),
    f,
    location,
    visit.document.h.sale_type,
  );
  return {
    items: filtered.slice(0, count),
    total: filtered.length,
    catalogueSize: all.length,
    next: filtered.length > count ? count : null,
    facets: variantOptions(described.flatMap((item) => item.variants || [])),
    categories: Array.from(
      new Set(all.map((p) => p.category).filter(Boolean)),
    ) as string[],
  };
}

export function localCatalogueLookup(
  s: Store,
  location: string,
  query: { master?: string; code?: string; ids?: string[] },
) {
  const code = query.code?.trim().toLowerCase();
  return s.products
    .filter((p) => p.status !== "archived")
    .filter(
      (p) =>
        (query.master && p.item_master_id === query.master) ||
        (query.ids && query.ids.includes(p.id)) ||
        (code &&
          [p.id, p.business_product_code, p.barcode_value, p.barcode].some(
            (v) => v && String(v).trim().toLowerCase() === code,
          )),
    )
    .slice(0, PAGE)
    .map((p) => describe(s, p, location));
}

export const LOCAL_PAGE = PAGE;
