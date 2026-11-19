import { loadTaxProfiles } from "./item-tax-profiles";
import {businessDisplayCode} from '@/lib/threadflo/display-code';
import { profileAt, type TaxProfile } from "@/lib/tax/classification";
import {saleableUnit} from "@/lib/threadflo/retail-workflow";
import { AuthError } from "./auth";
import type { OperationalActor } from "./operational/authz";
import { salesDatabase, salesLocalDB } from "./sales-database";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { validateProfile } from "@/lib/smart-capture/validation";
import { resolveProductKnowledge } from "@/lib/passport/resolved";
import { number } from "@/lib/threadflo/voucher-config";

/**
 * Bounded Record Sale catalogue. Products are read and filtered next to the
 * database and only one page is returned, so the sale form does not need the
 * whole-business operational snapshot.
 *
 * Price, GST and sellable stock follow the confirm-time validation in
 * sales-workspace.ts so a line added from here passes that check unchanged.
 */
export const CATALOGUE_PAGE = 40;
const PRODUCT_CAP = 5000;
const CHUNK = 200;

type Row = Record<string, any>;
export type CatalogueFilters = {
  query: string;
  category: string;
  occasion: string;
  liked: string[] | null;
  maxPrice: number | null;
};
export type CatalogueItem = {
  product: Row;
  line: {
    name: string;
    code: string;
    photo?: string;
    itemMasterId?: string;
    category?: string;
    unit: string;
    rate: number;
    wholesaleRate?: number | null;
    retailRate?: number;
    hsn: string;
    gst?: number;
    tax_profile?: string;
    /** A current approved tax profile is required to issue this item. */
    taxReviewRequired: boolean;
    variant: string;
    priceOrigin: string;
  };
  stock: { here: number; elsewhere: number; reserved: number; label: string };
};

const fail = (message: string) => new AuthError(message, 503);
const chunks = <T,>(values: T[]) =>
  Array.from({ length: Math.ceil(values.length / CHUNK) }, (_, i) => values.slice(i * CHUNK, (i + 1) * CHUNK));

async function rowsIn(table: string, select: string, column: string, ids: string[], scope?: [string, string]) {
  const db = salesDatabase();
  const out: Row[] = [];
  for (const part of chunks(ids)) {
    let query = db.from(table).select(select).in(column, part);
    if (scope) query = query.eq(scope[0], scope[1]);
    const { data, error } = await query;
    if (error) throw fail(`Could not load ${table.replace(/_/g, " ")}`);
    out.push(...((data as unknown as Row[]) || []));
  }
  return out;
}

/** Same sellable-unit rule as confirm: in stock, not reserved, no condition hold. */
const sellable = saleableUnit;

/** Reviewed photo attributes, as /api/capture/profiles exposes them to search. */
async function profileSearchText(actor: OperationalActor, entity: string, productIds: string[]) {
  const text = new Map<string, string>();
  // The isolated Sales test database has no capture tables.
  if (salesLocalDB() || !productIds.length) return text;
  const db = createSupabaseAdminClient();
  for (const part of chunks(productIds)) {
    const { data, error } = await db
      .from("clothing_profiles")
      .select("target_id,document")
      .eq("business_id", actor.businessId)
      .eq("entity_id", entity)
      .eq("target_type", "product")
      .in("target_id", part);
    if (error) throw fail("Could not search reviewed product details");
    const byProduct = new Map<string, Row[]>();
    for (const row of data || []) {
      if (!["design", "variant"].includes(row.document?.subject?.scope)) continue;
      byProduct.set(row.target_id, [...(byProduct.get(row.target_id) || []), row]);
    }
    byProduct.forEach((rows, productId) => {
      if (rows.length !== 1) return;
      try {
        const knowledge = resolveProductKnowledge(validateProfile(rows[0].document));
        text.set(productId, knowledge.fields
          .flatMap((f) => f.selected && f.selected.availability === "value"
            ? [`${f.attribute} ${JSON.stringify(f.selected.value)} ${f.selected.basis}`] : [])
          .join(" ")
          .replaceAll("_", " "));
      } catch {
        // An invalid profile contributes no search text, as in the profile API.
      }
    });
  }
  return text;
}

export async function assertSellingLocation(entity: string, location: string) {
  const { data, error } = await salesDatabase()
    .from("inventory_locations")
    .select("id,name")
    .eq("id", location)
    .eq("company_entity_id", entity)
    .maybeSingle();
  if (error) throw fail("Could not verify the selling location");
  if (!data) throw new AuthError("Choose an authorised selling location", 400);
  return data as { id: string; name: string };
}

async function businessProducts(actor: OperationalActor) {
  const { data, error } = await salesDatabase()
    .from("products")
    .select("*")
    .eq("business_group_id", actor.businessGroupId)
    .limit(PRODUCT_CAP);
  if (error) throw fail("Could not load the catalogue");
  return ((data as Row[]) || []).filter((p) => p.status !== "archived");
}

/** Loads Item Masters on demand into one request-scoped map. */
function itemMasters(actor: OperationalActor) {
  const loaded = new Map<string, Row>(), requested = new Set<string>();
  return async (products: Row[]) => {
    const ids = Array.from(new Set(products.map((p) => p.item_master_id).filter((id) => id && !requested.has(id)))) as string[];
    ids.forEach((id) => requested.add(id));
    if (ids.length) {
      try {
        for (const m of await rowsIn("item_masters", "*", "id", ids, ["business_group_id", actor.businessGroupId])) loaded.set(m.id, m);
      } catch {
        // Item Master prices are optional; lines fall back to stock and product prices.
      }
    }
    return loaded;
  };
}

function standardRate(product: Row, master: Row | undefined, units: Row[]) {
  const value = master?.gst_inclusive_retail_rate
    ?? units.find((u) => u.selling_price != null)?.selling_price
    ?? product.metadata?.gst_inclusive_retail_rate
    ?? product.price;
  return value == null ? 0 : Number(value);
}

/** Builds sale lines and availability for one page of products. */
async function describe(actor: OperationalActor, products: Row[], location: string, masters: Map<string, Row>, date = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" })) {
  if (!products.length) return [];
  const ids = products.map((p) => p.id as string);
  const [units, profiles, media] = await Promise.all([
    rowsIn("inventory_units", "*", "product_id", ids),
    loadTaxProfiles(actor.businessGroupId, products.map(p => p.item_master_id || p.id), date),
    rowsIn("media_assets", "*", "product_id", ids, ["business_group_id", actor.businessGroupId]).catch(() => [] as Row[]),
  ]);
  return products.map((p): CatalogueItem => {
    const master = masters.get(p.item_master_id);
    const mine = units.filter((u) => u.product_id === p.id);
    const atLocation = mine.filter((u) => u.location_id === location && sellable(u));
    const here = atLocation.reduce((n, u) => n + number(u.quantity), 0);
    const elsewhere = mine.filter((u) => u.location_id !== location && sellable(u)).reduce((n, u) => n + number(u.quantity), 0);
    const reserved = mine.filter((u) => u.status === "reserved" || (u.status === "in_stock" && u.metadata?.reservation)).reduce((n, u) => n + number(u.quantity), 0);
    const profile = profileAt(profiles.get(p.item_master_id || p.id) || [], date);
    // Sales previews only need the approved classification attributes.
    const preview = profile && { ...profile, evidence: profile.status === "approved" ? "Reviewed" : "", reviewedBy: undefined };
    const photo = media.find((m) => m.product_id === p.id && m.media_type === "image"
      && ["product_photo", "catalog", "inward_photo"].includes(m.purpose))?.media_url;
    return {
      product: p,
      line: {
        name: p.title,
        code: businessDisplayCode(p.business_product_code, master?.business_item_code, p.internal_code, p.sku, p.barcode_value, p.barcode),
        photo: photo || undefined,
        itemMasterId: master?.id || p.item_master_id || undefined,
        category: p.category || undefined,
        unit: master?.default_unit || p.metadata?.unit || "pcs",
        rate: standardRate(p, master, atLocation),
        retailRate: standardRate(p, master, atLocation),
        wholesaleRate: (master?.wholesale_rate ?? p.wholesale_rate) == null ? null : Number(master?.wholesale_rate ?? p.wholesale_rate),
        hsn: preview?.status === "approved" ? preview.hsn : "",
        tax_profile: preview ? JSON.stringify(preview satisfies TaxProfile) : undefined,
        taxReviewRequired: !preview || preview.status !== "approved",
        variant: [master?.colour, master?.size].filter(Boolean).join(" · "),
        priceOrigin: master?.gst_inclusive_retail_rate
          ? "Item Master retail price · GST included"
          : "Standard retail price · GST included",
      },
      stock: {
        here,
        elsewhere,
        reserved,
        label: here ? `${here} available here` : elsewhere ? `${elsewhere} available elsewhere` : reserved ? "Reserved" : "Unavailable",
      },
    };
  });
}

const byTitle = (a: Row, b: Row) =>
  String(a.title || "").localeCompare(String(b.title || "")) || String(a.id).localeCompare(String(b.id));

export async function salesCataloguePage(actor: OperationalActor, input: {
  entity: string;
  location: string;
  filters: CatalogueFilters;
  offset: number;
}) {
  const place = await assertSellingLocation(input.entity, input.location);
  const all = await businessProducts(actor);
  const mastersFor = itemMasters(actor);
  const f = input.filters;
  const query = f.query.toLowerCase();
  const occasion = f.occasion.toLowerCase();
  const masters = query || occasion ? await mastersFor(all) : new Map<string, Row>();
  const reviewed = query || occasion
    ? await profileSearchText(actor, input.entity, all.filter((p) => p.current_entity_id === input.entity).map((p) => p.id))
    : new Map<string, string>();
  let matches = all.filter((p) => {
    if (f.category && p.category !== f.category) return false;
    if (f.liked && !f.liked.includes(p.id)) return false;
    if (!query && !occasion) return true;
    const master = masters.get(p.item_master_id);
    // Products with a branch profile search reviewed details instead of the free-text colour note.
    const hasProfile = p.current_entity_id === input.entity;
    const text = [p.title, p.business_product_code, p.barcode, p.category, hasProfile ? "" : p.color_note,
      master?.fabric ?? p.fabric, master?.occasion ?? p.occasion, reviewed.get(p.id)]
      .join(" ").toLowerCase();
    return (!query || text.includes(query)) && (!occasion || text.includes(occasion));
  }).sort(byTitle);
  if (f.maxPrice != null) {
    // Price depends on stock at this location; evaluate it only for remaining candidates.
    const priced = await describe(actor, matches, input.location, await mastersFor(matches));
    const allowed = new Set(priced.filter((item) => item.line.rate <= f.maxPrice!).map((item) => item.product.id));
    matches = matches.filter((p) => allowed.has(p.id));
  }
  const page = matches.slice(input.offset, input.offset + CATALOGUE_PAGE);
  const items = await describe(actor, page, input.location, await mastersFor(page));
  const next = input.offset + CATALOGUE_PAGE < matches.length ? input.offset + CATALOGUE_PAGE : null;
  return {
    location: place,
    total: matches.length,
    catalogueSize: all.length,
    next,
    items,
    categories: input.offset ? undefined : Array.from(new Set(all.map((p) => p.category).filter(Boolean))).sort(),
  };
}

/** Exact products for variant pickers and scanned codes. */
export async function salesCatalogueLookup(actor: OperationalActor, input: {
  entity: string;
  location: string;
  master?: string;
  code?: string;
  ids?: string[];
  taxDate?: string;
}) {
  await assertSellingLocation(input.entity, input.location);
  const all = await businessProducts(actor);
  const code = input.code?.trim().toLowerCase();
  const found = all.filter((p) =>
    (input.master && p.item_master_id === input.master)
    || (input.ids && input.ids.includes(p.id))
    || (code && [p.id, p.business_product_code, p.barcode_value, p.barcode, p.sku, p.internal_code]
      .some((value) => value && String(value).trim().toLowerCase() === code)))
    .sort(byTitle)
    .slice(0, CATALOGUE_PAGE);
  return { items: await describe(actor, found, input.location, await itemMasters(actor)(found), input.taxDate) };
}
