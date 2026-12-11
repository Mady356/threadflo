import { loadTaxProfiles } from "./item-tax-profiles";
import { businessDisplayCode } from "@/lib/threadflo/display-code";
import { profileAt, type TaxProfile } from "@/lib/tax/classification";
import { saleableUnit } from "@/lib/threadflo/retail-workflow";
import { AuthError } from "./auth";
import type { OperationalActor } from "./operational/authz";
import { salesDatabase, salesLocalDB } from "./sales-database";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { validateProfile } from "@/lib/smart-capture/validation";
import { resolveProductKnowledge } from "@/lib/passport/resolved";
import { number } from "@/lib/threadflo/voucher-config";
import {
  actualVariantFacts,
  filterCatalogueCandidates,
  variantOptions,
  type CatalogueFacets,
  type VariantFacts,
} from "@/lib/threadflo/catalogue-filters";
import { salesPublicProduct } from "@/lib/threadflo/sales-public-product";
import {
  receiptSellingPrice,
  stockReceiptOrder,
} from "@/lib/threadflo/sales-pricing";

/**
 * Bounded Record Sale catalogue. Products are read and filtered next to the
 * database and only one page is returned, so the sale form does not need the
 * whole-business operational snapshot.
 *
 * Price, GST and sellable stock follow the confirm-time validation in
 * sales-workspace.ts so a line added from here passes that check unchanged.
 */
export const CATALOGUE_PAGE = 40;
const CHUNK = 200;

type Row = Record<string, any>;
export type CatalogueFilters = CatalogueFacets & {
  query: string;
  category: string;
  occasion: string;
  liked: string[] | null;
  maxPrice: number | null;
  channel?: string;
};
export type CatalogueItem = {
  product: Row;
  variants?: VariantFacts[];
  line: {
    name: string;
    code: string;
    photo?: string;
    itemMasterId?: string;
    category?: string;
    unit: string;
    rate: number;
    priceKnown?: boolean;
    wholesaleRate?: number | null;
    retailRate?: number;
    hsn: string;
    gst?: number;
    tax_profile?: string;
    /** A current approved tax profile is required to issue this item. */
    taxReviewRequired: boolean;
    variant: string;
    priceOrigin: string;
    pricingChannel?: "Retail" | "Wholesale";
  };
  stock: { here: number; elsewhere: number; reserved: number; label: string };
};

const fail = (message: string) => new AuthError(message, 503);
const chunks = <T>(values: T[]) =>
  Array.from({ length: Math.ceil(values.length / CHUNK) }, (_, i) =>
    values.slice(i * CHUNK, (i + 1) * CHUNK),
  );

/** Rows requested per PostgREST call. The server may cap this lower (max_rows); readAll adapts. */
const PAGE = 1000;
/** Concurrent reads per catalogue request, kept well inside the Supabase connection pool. */
const PARALLEL = 4;

async function mapLimit<T, R>(values: T[], limit: number, work: (value: T) => Promise<R>) {
  const out = new Array<R>(values.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, values.length) }, async () => {
      while (next < values.length) {
        const index = next++;
        out[index] = await work(values[index]);
      }
    }),
  );
  return out;
}

/**
 * Every row of an id-ordered query. Hosted reads learn the exact total from the
 * first page and fetch the rest concurrently, using the page length the server
 * actually returned, so a lower max_rows never truncates. The local test
 * adapter returns no count and keeps sequential paging.
 */
async function readAll(build: (count?: "exact") => any, message: string) {
  const first = await build("exact").order("id").range(0, PAGE - 1);
  if (first.error) throw fail(message);
  const rows: Row[] = [...((first.data as Row[]) || [])];
  const total = typeof first.count === "number" ? first.count : null;
  if (total === null) {
    // The local adapter honours the requested limit exactly, so a short page is the last.
    for (let last = rows.length; last === PAGE; ) {
      const { data, error } = await build().order("id").range(rows.length, rows.length + PAGE - 1);
      if (error) throw fail(message);
      last = data?.length || 0;
      rows.push(...((data as Row[]) || []));
    }
    return rows;
  }
  const step = rows.length;
  if (!step || step >= total) return rows;
  const offsets: number[] = [];
  for (let offset = step; offset < total; offset += step) offsets.push(offset);
  const pages = await mapLimit(offsets, PARALLEL, async (offset) => {
    const { data, error } = await build().order("id").range(offset, offset + step - 1);
    if (error) throw fail(message);
    return (data as Row[]) || [];
  });
  for (const page of pages) rows.push(...page);
  return rows;
}

async function rowsIn(
  table: string,
  select: string,
  column: string,
  ids: string[],
  scope?: [string, string],
) {
  const db = salesDatabase();
  const parts = await mapLimit(chunks(ids), PARALLEL, (part) =>
    readAll((count) => {
      let query = db.from(table).select(select, count ? { count } : undefined).in(column, part);
      if (scope) query = query.eq(scope[0], scope[1]);
      return query;
    }, `Could not load ${table.replace(/_/g, " ")}`),
  );
  return parts.flat();
}

/** Same sellable-unit rule as confirm: in stock, not reserved, no condition hold. */
const sellable = saleableUnit;

/** Reviewed photo attributes, as /api/capture/profiles exposes them to search. */
async function profileSearchText(
  actor: OperationalActor,
  entity: string,
  productIds: string[],
) {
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
      if (!["design", "variant"].includes(row.document?.subject?.scope))
        continue;
      byProduct.set(row.target_id, [
        ...(byProduct.get(row.target_id) || []),
        row,
      ]);
    }
    byProduct.forEach((rows, productId) => {
      if (rows.length !== 1) return;
      try {
        const knowledge = resolveProductKnowledge(
          validateProfile(rows[0].document),
        );
        text.set(
          productId,
          knowledge.fields
            .flatMap((f) =>
              f.selected && f.selected.availability === "value"
                ? [
                    `${f.attribute} ${JSON.stringify(f.selected.value)} ${f.selected.basis}`,
                  ]
                : [],
            )
            .join(" ")
            .replaceAll("_", " "),
        );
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
  const db = salesDatabase();
  const result = await readAll(
    (count) =>
      db
        .from("products")
        .select("*", count ? { count } : undefined)
        .eq("business_group_id", actor.businessGroupId),
    "Could not load the catalogue",
  );
  return result.filter((p) => p.status !== "archived");
}

/** Loads Item Masters on demand into one request-scoped map. */
function itemMasters(actor: OperationalActor) {
  const loaded = new Map<string, Row>(),
    requested = new Set<string>();
  return async (products: Row[]) => {
    const ids = Array.from(
      new Set(
        products
          .map((p) => p.item_master_id)
          .filter((id) => id && !requested.has(id)),
      ),
    ) as string[];
    ids.forEach((id) => requested.add(id));
    if (ids.length) {
      try {
        for (const m of await rowsIn("item_masters", "*", "id", ids, [
          "business_group_id",
          actor.businessGroupId,
        ]))
          loaded.set(m.id, m);
      } catch {
        // Item Master prices are optional; lines fall back to stock and product prices.
      }
    }
    return loaded;
  };
}

function standardRate(product: Row, master: Row | undefined, units: Row[]) {
  return (
    receiptSellingPrice(
      [...units].sort(stockReceiptOrder)[0],
      product,
      master,
    ) ?? 0
  );
}

/** Builds sale lines and availability for one page of products. */
async function describe(
  actor: OperationalActor,
  products: Row[],
  location: string,
  masters: Map<string, Row>,
  date = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }),
  permittedLocations?: Set<string>,
) {
  if (!products.length) return [];
  const ids = products.map((p) => p.id as string);
  const [units, profiles, media] = await Promise.all([
    rowsIn("inventory_units", "*", "product_id", ids),
    loadTaxProfiles(
      actor.businessGroupId,
      products.map((p) => p.item_master_id || p.id),
      date,
    ),
    rowsIn("media_assets", "*", "product_id", ids, [
      "business_group_id",
      actor.businessGroupId,
    ]).catch(() => [] as Row[]),
  ]);
  const unitsByProduct = new Map<string, Row[]>();
  for (const u of units) {
    if (permittedLocations && !permittedLocations.has(u.location_id)) continue;
    const list = unitsByProduct.get(u.product_id);
    if (list) list.push(u);
    else unitsByProduct.set(u.product_id, [u]);
  }
  return products.map((p): CatalogueItem => {
    const master = masters.get(p.item_master_id);
    const mine = unitsByProduct.get(p.id) || [];
    const atLocation = mine.filter(
      (u) => u.location_id === location && sellable(u),
    );
    const here = atLocation.reduce((n, u) => n + number(u.quantity), 0);
    const elsewhere = mine
      .filter((u) => u.location_id !== location && sellable(u))
      .reduce((n, u) => n + number(u.quantity), 0);
    const reserved = mine
      .filter(
        (u) =>
          u.status === "reserved" ||
          (u.status === "in_stock" && u.metadata?.reservation),
      )
      .reduce((n, u) => n + number(u.quantity), 0);
    const profile = profileAt(
      profiles.get(p.item_master_id || p.id) || [],
      date,
    );
    // Sales previews only need the approved classification attributes.
    const preview = profile && {
      ...profile,
      evidence: profile.status === "approved" ? "Reviewed" : "",
      reviewedBy: undefined,
    };
    const photo = media.find(
      (m) =>
        m.product_id === p.id &&
        m.media_type === "image" &&
        ["product_photo", "catalog", "inward_photo"].includes(m.purpose),
    )?.media_url;
    return {
      product: salesPublicProduct(p),
      variants: (mine.length ? mine : [null]).map((u) => {
        const facts = actualVariantFacts(
          {
            ...p,
            colour: u?.metadata?.pieceColour || p.colour || p.color,
            size: u?.metadata?.pieceSize || u?.metadata?.size || p.size,
          },
          master,
        );
        return {
          ...facts,
          price: receiptSellingPrice(u, p, master),
          stock:
            u && sellable(u) ? { [u.location_id]: number(u.quantity) } : {},
        };
      }),
      line: {
        name: p.title,
        code: businessDisplayCode(
          p.business_product_code,
          p.metadata?.business_product_code,
          master?.business_item_code,
          p.internal_code,
          p.sku,
          p.barcode_value,
          p.barcode,
        ),
        photo: photo || undefined,
        itemMasterId: master?.id || p.item_master_id || undefined,
        category: p.category || undefined,
        unit: master?.default_unit || p.metadata?.unit || "pcs",
        rate: standardRate(p, master, atLocation),
        retailRate: standardRate(p, master, atLocation),
        wholesaleRate:
          (master?.wholesale_rate ?? p.wholesale_rate) == null
            ? null
            : Number(master?.wholesale_rate ?? p.wholesale_rate),
        hsn: preview?.status === "approved" ? preview.hsn : "",
        tax_profile: preview
          ? JSON.stringify(preview satisfies TaxProfile)
          : undefined,
        taxReviewRequired: !preview || preview.status !== "approved",
        variant: [
          actualVariantFacts(p, master).colour,
          actualVariantFacts(p, master).size,
        ]
          .filter(Boolean)
          .join(" · "),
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
  });
}

const byTitle = (a: Row, b: Row) =>
  String(a.title || "").localeCompare(String(b.title || "")) ||
  String(a.id).localeCompare(String(b.id));

export async function salesCataloguePage(
  actor: OperationalActor,
  input: {
    entity: string;
    location: string;
    filters: CatalogueFilters;
    offset: number;
  },
) {
  const place = await assertSellingLocation(input.entity, input.location);
  const { data: locations, error: locationError } = await salesDatabase()
    .from("inventory_locations")
    .select("id,name")
    .eq("company_entity_id", input.entity);
  if (locationError) throw fail("Could not verify catalogue locations");
  const permitted = new Set((locations || []).map((l) => l.id));
  if (input.filters.locations?.some((id) => !permitted.has(id)))
    throw new AuthError("Browsing location not authorised", 403);
  const all = await businessProducts(actor);
  const mastersFor = itemMasters(actor);
  const f = input.filters;
  const query = f.query.toLowerCase();
  const occasion = f.occasion.toLowerCase();
  const masters = await mastersFor(all);
  const reviewed =
    query || occasion
      ? await profileSearchText(
          actor,
          input.entity,
          all
            .filter((p) => p.current_entity_id === input.entity)
            .map((p) => p.id),
        )
      : new Map<string, string>();
  let matches = all
    .filter((p) => {
      if (f.liked && !f.liked.includes(p.id)) return false;
      if (!query && !occasion) return true;
      const master = masters.get(p.item_master_id);
      // Products with a branch profile search reviewed details instead of the free-text colour note.
      const hasProfile = p.current_entity_id === input.entity;
      const text = [
        p.title,
        p.business_product_code,
        p.barcode,
        p.category,
        hasProfile ? "" : p.color_note,
        master?.fabric ?? p.fabric,
        master?.occasion ?? p.occasion,
        reviewed.get(p.id),
      ]
        .join(" ")
        .toLowerCase();
      return (
        (!query || text.includes(query)) &&
        (!occasion || text.includes(occasion))
      );
    })
    .sort(byTitle);
  // Evaluate real variants, source stock and channel prices BEFORE pagination.
  const described: CatalogueItem[] = (
    await mapLimit(chunks(all), PARALLEL, (part) =>
      describe(actor, part, input.location, masters, undefined, permitted),
    )
  ).flat();
  const ids = new Set(matches.map((p) => p.id));
  const filtered = filterCatalogueCandidates(
    described.filter((item) => ids.has(item.product.id)),
    f,
    input.location,
    f.channel,
  );
  const items = filtered.slice(input.offset, input.offset + CATALOGUE_PAGE);
  const next =
    input.offset + CATALOGUE_PAGE < filtered.length
      ? input.offset + CATALOGUE_PAGE
      : null;
  return {
    location: place,
    total: filtered.length,
    catalogueSize: all.length,
    next,
    items,
    facets: input.offset
      ? undefined
      : variantOptions(described.flatMap((item) => item.variants || [])),
    categories: input.offset
      ? undefined
      : Array.from(new Set(all.map((p) => p.category).filter(Boolean))).sort(),
  };
}

/** Exact products for variant pickers and scanned codes. */
export async function salesCatalogueLookup(
  actor: OperationalActor,
  input: {
    entity: string;
    location: string;
    master?: string;
    code?: string;
    ids?: string[];
    taxDate?: string;
  },
) {
  await assertSellingLocation(input.entity, input.location);
  const places = await salesDatabase()
    .from("inventory_locations")
    .select("id")
    .eq("company_entity_id", input.entity);
  if (places.error) throw fail("Could not verify catalogue locations");
  const all = await businessProducts(actor);
  const code = input.code?.trim().toLowerCase();
  const found = all
    .filter(
      (p) =>
        (input.master && p.item_master_id === input.master) ||
        (input.ids && input.ids.includes(p.id)) ||
        (code &&
          [
            p.id,
            p.business_product_code,
            p.metadata?.business_product_code,
            p.barcode_value,
            p.barcode,
            p.sku,
            p.internal_code,
          ].some(
            (value) => value && String(value).trim().toLowerCase() === code,
          )),
    )
    .sort(byTitle)
    .slice(0, CATALOGUE_PAGE);
  return {
    items: await describe(
      actor,
      found,
      input.location,
      await itemMasters(actor)(found),
      input.taxDate,
      new Set(places.data.map((l) => l.id)),
    ),
  };
}
