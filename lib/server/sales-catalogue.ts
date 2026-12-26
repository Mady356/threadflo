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
import { captureMedia } from "@/lib/passport/media";
import { canAccessFunction } from "@/lib/function-access";
import { legacyMediaForAuthorizedProducts } from "./product-media";
import { number } from "@/lib/threadflo/voucher-config";
import {
  actualVariantFacts,
  filterCatalogueCandidates,
  variantOptions,
  type CatalogueFacets,
  type VariantFacts,
} from "@/lib/threadflo/catalogue-filters";
import { salesPublicProduct } from "@/lib/threadflo/sales-public-product";
import { savedDetailWords } from "@/lib/threadflo/item-details";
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
    /** Active colourways of this design. Each colourway owns its stock and is
     * sold as itself; the design card shows their sum. */
    colourways?: number;
    /** The design this colourway belongs to. */
    designId?: string;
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

/**
 * Stock rows grouped by every field the filter, price and facet rules read,
 * with quantities summed (migration 20261213030000). Used to filter, count and
 * list facets; the returned page is rebuilt from its own rows. Null when the
 * function is unavailable, so callers read the rows as before.
 */
async function stockSummary(actor: OperationalActor, ids: string[]): Promise<Row[] | null> {
  if (!ids.length) return [];
  const db = salesDatabase();
  try {
    const parts = await mapLimit(
      Array.from({ length: Math.ceil(ids.length / SUMMARY_CHUNK) }, (_, i) => ids.slice(i * SUMMARY_CHUNK, (i + 1) * SUMMARY_CHUNK)),
      PARALLEL,
      async (part) => {
        const { data, error } = await db.rpc("sales_catalogue_stock_summary", { p_group: actor.businessGroupId, p_products: part });
        if (error || !Array.isArray(data)) throw error || Error("summary");
        return data as Row[];
      },
    );
    return parts.flat();
  } catch {
    return null;
  }
}
const SUMMARY_CHUNK = 2000;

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

function standardRate(
  product: Row,
  master: Row | undefined,
  units: Row[],
  design?: Row,
  designMaster?: Row,
) {
  return (
    receiptSellingPrice(
      [...units].sort(stockReceiptOrder)[0],
      product,
      master,
      design,
      designMaster,
    ) ?? 0
  );
}

const familyIndex = new WeakMap<Row[], ReturnType<typeof buildFamilies>>();
/** Active colourways by design, from the whole business catalogue. Built once
 * per catalogue array, so describing it in parallel chunks stays linear. */
function familiesOf(catalogue: Row[]) {
  let index = familyIndex.get(catalogue);
  if (!index) familyIndex.set(catalogue, (index = buildFamilies(catalogue)));
  return index;
}
function buildFamilies(catalogue: Row[]) {
  const byId = new Map(catalogue.map((p) => [p.id as string, p]));
  const children = new Map<string, Row[]>();
  for (const p of catalogue)
    if (p.parent_product_id && byId.has(p.parent_product_id))
      children.set(p.parent_product_id, [
        ...(children.get(p.parent_product_id) || []),
        p,
      ]);
  return { byId, children };
}

/**
 * Main photo for each card on the returned page, from the same sources and with
 * the same checks as /api/capture/profiles: one reviewed design/variant profile
 * for this branch, otherwise legacy product media. Only exact current-branch
 * products of a role that may view passports get a photo; every image request
 * is reauthorised by the passport photo routes. A failure leaves cards without
 * photos rather than failing the catalogue.
 */
async function withPhotos(
  actor: OperationalActor,
  entity: string,
  items: CatalogueItem[],
) {
  if (salesLocalDB() || !items.length) return items;
  if (!canAccessFunction(actor.role, "view_product_passport")) return items;
  const ids = Array.from(
    new Set(
      items
        .filter((item) => item.product.current_entity_id === entity)
        .map((item) => item.product.id as string),
    ),
  ).slice(0, 100);
  if (!ids.length) return items;
  const photos = new Map<string, string>();
  try {
    const db = createSupabaseAdminClient();
    const grants = await db
      .from("entity_access")
      .select("permissions")
      .eq("user_id", actor.userId)
      .eq("company_entity_id", entity);
    if (grants.error) throw grants.error;
    if ((grants.data || []).some((g) => g.permissions?.view === false))
      return items;
    const { data, error } = await db
      .from("clothing_profiles")
      .select("target_id,document")
      .eq("business_id", actor.businessId)
      .eq("entity_id", entity)
      .eq("target_type", "product")
      .in("target_id", ids);
    if (error) throw error;
    const profiled = new Set((data || []).map((row) => row.target_id as string));
    for (const id of profiled) {
      const scoped = (data || []).filter(
        (row) =>
          row.target_id === id &&
          ["design", "variant"].includes(row.document?.subject?.scope),
      );
      if (scoped.length !== 1) continue;
      const main = captureMedia(id, validateProfile(scoped[0].document)).find(
        (m) => m.main,
      )?.thumbnail;
      if (main) photos.set(id, main);
    }
    const legacy = await legacyMediaForAuthorizedProducts(
      actor,
      ids.filter((id) => !profiled.has(id)),
    );
    legacy.forEach((media, id) => {
      const main = media.find((m) => m.main)?.thumbnail;
      if (main) photos.set(id, main);
    });
  } catch {
    return items;
  }
  return items.map((item) => {
    const photo = photos.get(item.product.id);
    return photo ? { ...item, line: { ...item.line, photo } } : item;
  });
}

/** Tax preview and line fields for one product, as confirm validates them. */
function taxFields(profiles: Map<string, any>, p: Row, date: string) {
  const profile = profileAt(profiles.get(p.item_master_id || p.id) || [], date);
  // Sales previews only need the approved classification attributes.
  const preview = profile && {
    ...profile,
    evidence: profile.status === "approved" ? "Reviewed" : "",
    reviewedBy: undefined,
  };
  return {
    hsn: preview?.status === "approved" ? preview.hsn : "",
    tax_profile: preview
      ? JSON.stringify(preview satisfies TaxProfile)
      : undefined,
    taxReviewRequired: !preview || preview.status !== "approved",
  };
}

const salesToday = () =>
  new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/**
 * Builds sale lines and availability for one page of products. With
 * `tax: false` the tax profiles are not read and the tax fields are left
 * unreviewed; browse uses that to filter and count, then adds the real tax
 * fields to the returned page only (withTaxFields).
 */
async function describe(
  actor: OperationalActor,
  products: Row[],
  location: string,
  masters: Map<string, Row>,
  date = salesToday(),
  permittedLocations?: Set<string>,
  catalogue: Row[] = products,
  tax = true,
  /** Grouped stock for these products and their colourways (stockSummary), instead of their rows. */
  summary?: Row[],
) {
  if (!products.length) return [];
  const ids = products.map((p) => p.id as string);
  const family = familiesOf(catalogue);
  const colourwayIds = products.flatMap((p) =>
    (family.children.get(p.id) || []).map((c) => c.id as string),
  );
  const [units, profiles] = await Promise.all([
    summary
      ? Promise.resolve(summary)
      : rowsIn("inventory_units", "*", "product_id", [
          ...new Set([...ids, ...colourwayIds]),
        ]),
    tax
      ? loadTaxProfiles(
          actor.businessGroupId,
          products.map((p) => p.item_master_id || p.id),
          date,
        )
      : Promise.resolve(new Map()),
  ]);
  // One pass over the fetched units (from #103) instead of a filter per product,
  // shared by the design card and its colourway cards (from #102).
  const unitsByProduct = new Map<string, Row[]>();
  for (const u of units) {
    if (permittedLocations && !permittedLocations.has(u.location_id)) continue;
    const list = unitsByProduct.get(u.product_id);
    if (list) list.push(u);
    else unitsByProduct.set(u.product_id, [u]);
  }
  const unitsOf = (productId: string) => unitsByProduct.get(productId) || [];
  const count = (rows: Row[]) => {
    const atLocation = rows.filter(
      (u) => u.location_id === location && sellable(u),
    );
    return {
      atLocation,
      here: atLocation.reduce((n, u) => n + number(u.quantity), 0),
      elsewhere: rows
        .filter((u) => u.location_id !== location && sellable(u))
        .reduce((n, u) => n + number(u.quantity), 0),
      reserved: rows
        .filter(
          (u) =>
            u.status === "reserved" ||
            (u.status === "in_stock" && u.metadata?.reservation),
        )
        .reduce((n, u) => n + number(u.quantity), 0),
    };
  };
  return products.map((p): CatalogueItem => {
    const master = masters.get(p.item_master_id);
    const design = p.parent_product_id
      ? family.byId.get(p.parent_product_id)
      : undefined;
    const designMaster = design && masters.get(design.item_master_id);
    const colourways = family.children.get(p.id) || [];
    const mine = unitsOf(p.id);
    // A design with colourways shows the sum of its colourways' stock, read
    // from the same rows as each colourway card. Stock still on the design
    // itself is reviewed in Items, not sold under an unknown colour.
    const own = count(mine);
    const totals = colourways.length
      ? colourways
          .map((c) => count(unitsOf(c.id)))
          .reduce(
            (a, b) => ({
              atLocation: [...a.atLocation, ...b.atLocation],
              here: a.here + b.here,
              elsewhere: a.elsewhere + b.elsewhere,
              reserved: a.reserved + b.reserved,
            }),
            { atLocation: [] as Row[], here: 0, elsewhere: 0, reserved: 0 },
          )
      : own;
    const { here, elsewhere, reserved } = totals;
    const atLocation = own.atLocation;
    const taxed = taxFields(profiles, p, date);
    const variantFacts = (row: Row, rowMaster: Row | undefined, u: Row | null, parent?: Row, parentMaster?: Row) => {
      const facts = actualVariantFacts(
        {
          ...row,
          colour: u?.metadata?.pieceColour || row.metadata?.colour || row.colour || row.color,
          size: u?.metadata?.pieceSize || u?.metadata?.size || row.metadata?.size || row.size,
        },
        rowMaster,
      );
      return {
        ...facts,
        price: receiptSellingPrice(u, row, rowMaster, parent, parentMaster),
        stock:
          u && sellable(u) ? { [u.location_id]: number(u.quantity) } : {},
      };
    };
    return {
      product: salesPublicProduct(p),
      variants: colourways.length
        ? colourways.flatMap((c) => {
            const rows = unitsOf(c.id);
            const cm = masters.get(c.item_master_id);
            return (rows.length ? rows : [null]).map((u) =>
              variantFacts(c, cm, u, p, master),
            );
          })
        : (mine.length ? mine : [null]).map((u) =>
            variantFacts(p, master, u, design, designMaster),
          ),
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
        itemMasterId: master?.id || p.item_master_id || undefined,
        category: p.category || undefined,
        unit: master?.default_unit || p.metadata?.unit || "pcs",
        rate: standardRate(p, master, atLocation, design, designMaster),
        retailRate: standardRate(p, master, atLocation, design, designMaster),
        colourways: colourways.length || undefined,
        designId: design?.id,
        wholesaleRate:
          (master?.wholesale_rate ?? p.wholesale_rate) == null
            ? null
            : Number(master?.wholesale_rate ?? p.wholesale_rate),
        hsn: taxed.hsn,
        tax_profile: taxed.tax_profile,
        taxReviewRequired: taxed.taxReviewRequired,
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

/** Real tax fields for the returned page, read for those products only. */
async function withTaxFields(
  actor: OperationalActor,
  items: CatalogueItem[],
  rows: Map<string, Row>,
) {
  if (!items.length) return items;
  const date = salesToday();
  const products = items.map((item) => rows.get(item.product.id as string)!);
  const profiles = await loadTaxProfiles(
    actor.businessGroupId,
    products.map((p) => p.item_master_id || p.id),
    date,
  );
  return items.map((item, i) => ({
    ...item,
    line: { ...item.line, ...taxFields(profiles, products[i], date) },
  }));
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
    /** False when the caller already holds this branch's facets (a search
     * keystroke): only matching products are then described. */
    facets?: boolean;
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
        savedDetailWords(p.metadata),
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
  const ids = new Set(matches.map((p) => p.id));
  // Facets list every variant in the branch's catalogue, so the first page
  // describes every product; later pages and searches that already hold the
  // facets describe only the matches. Tax profiles are read for the returned
  // page only: filters, totals and facets never use them.
  const withFacets = !input.offset && input.facets !== false;
  const pool = withFacets ? all : all.filter((p) => ids.has(p.id));
  const family = familiesOf(all);
  const stockIds = (rows: Row[]) => [
    ...new Set(rows.flatMap((p) => [p.id as string, ...(family.children.get(p.id) || []).map((c) => c.id as string)])),
  ];
  // Filter, count and list facets from grouped stock (one row per distinct
  // stock fact instead of every piece); without the summary, read the rows.
  const summary = await stockSummary(actor, stockIds(pool));
  const summaryOf = summary && new Map<string, Row[]>();
  for (const u of summary || []) {
    const list = summaryOf!.get(u.product_id);
    if (list) list.push(u);
    else summaryOf!.set(u.product_id, [u]);
  }
  const describeAll = (rows: Row[], grouped: boolean) =>
    mapLimit(chunks(rows), PARALLEL, (part) =>
      describe(actor, part, input.location, masters, undefined, permitted, all, false,
        grouped && summaryOf ? stockIds(part).flatMap((id) => summaryOf.get(id) || []) : undefined),
    ).then((parts) => parts.flat());
  // Evaluate real variants, source stock and channel prices BEFORE pagination.
  let described: CatalogueItem[] = await describeAll(pool, true);
  const filter = (rows: CatalogueItem[]) =>
    filterCatalogueCandidates(rows.filter((item) => ids.has(item.product.id)), f, input.location, f.channel);
  let filtered = filter(described);
  let page = filtered.slice(input.offset, input.offset + CATALOGUE_PAGE);
  if (summary) {
    // The page itself is built from its products' own stock rows, as before.
    // Grouping cannot change which products match or their order; if it ever
    // did, the whole catalogue is read from its rows instead.
    const byId = new Map(all.map((p) => [p.id as string, p]));
    const exact = filter(await describeAll(page.map((item) => byId.get(item.product.id as string)!), false));
    if (exact.length === page.length && exact.every((item, i) => item.product.id === page[i].product.id)) page = exact;
    else {
      described = await describeAll(pool, false);
      filtered = filter(described);
      page = filtered.slice(input.offset, input.offset + CATALOGUE_PAGE);
    }
  }
  const items = await withPhotos(
    actor,
    input.entity,
    await withTaxFields(actor, page, new Map(all.map((p) => [p.id as string, p]))),
  );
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
    facets: withFacets
      ? variantOptions(described.flatMap((item) => item.variants || []))
      : undefined,
    categories: input.offset
      ? undefined
      : Array.from(new Set(all.map((p) => p.category).filter(Boolean))).sort(),
  };
}

/** Exact products for variant pickers and scanned codes. */
/** PostgREST `or` value: double-quoted, with ilike wildcards escaped so a code matches only itself. */
const exactLike = (value: string) =>
  `"${value.replace(/[\\%_]/g, (c) => `\\${c}`).replace(/"/g, '\\"')}"`;
const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The products a lookup can return, plus every product of their design
 * families (parents and colourways), which is all describe() reads from the
 * catalogue. The same predicate then runs over these rows, so the result is
 * the one the whole-catalogue read gave. Null on the local test adapter, which
 * has no `or` filter; callers then read the whole catalogue as before.
 */
async function lookupCandidates(
  actor: OperationalActor,
  input: { master?: string; family?: string; code?: string; ids?: string[] },
): Promise<Row[] | null> {
  if (salesLocalDB()) return null;
  const db = createSupabaseAdminClient();
  const code = input.code?.trim();
  const clauses: string[] = [];
  if (input.master && UUID_TEXT.test(input.master)) clauses.push(`item_master_id.eq.${input.master}`);
  if (input.family && UUID_TEXT.test(input.family)) clauses.push(`id.eq.${input.family}`, `parent_product_id.eq.${input.family}`);
  for (const id of input.ids || []) if (UUID_TEXT.test(id)) clauses.push(`id.eq.${id}`);
  if (code) {
    if (UUID_TEXT.test(code)) clauses.push(`id.eq.${code}`);
    for (const field of ["sku", "barcode", "internal_code", "metadata->>business_product_code", "metadata->>barcode_value"])
      clauses.push(`${field}.ilike.${exactLike(code)}`);
  }
  if (!clauses.length) return [];
  const direct = await db.from("products").select("*").eq("business_group_id", actor.businessGroupId).neq("status", "archived").or(clauses.join(",")).order("id").limit(1000);
  if (direct.error) throw fail("Could not load the catalogue");
  const rows = (direct.data || []) as Row[];
  if (rows.length >= 1000) return null; // too broad to narrow; read everything as before
  const ids = rows.map((p) => p.id as string);
  const parents = rows.map((p) => p.parent_product_id as string).filter(Boolean);
  const family = [...new Set([...ids, ...parents])];
  if (!family.length) return rows;
  const relatives = [
    ...(await rowsIn("products", "*", "parent_product_id", family, ["business_group_id", actor.businessGroupId])),
    ...(await rowsIn("products", "*", "id", parents, ["business_group_id", actor.businessGroupId])),
  ].filter((p) => p.status !== "archived");
  return [...new Map([...rows, ...relatives].map((p) => [p.id as string, p])).values()];
}

export async function salesCatalogueLookup(
  actor: OperationalActor,
  input: {
    entity: string;
    location: string;
    master?: string;
    /** A design id: the design and its colourways. */
    family?: string;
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
  // Read only the candidates and their design families instead of every
  // product in the business (4.8 s per scan or code at 50,000 products).
  const all = (await lookupCandidates(actor, input)) ?? (await businessProducts(actor));
  const code = input.code?.trim().toLowerCase();
  const found = all
    .filter(
      (p) =>
        (input.master && p.item_master_id === input.master) ||
        (input.family &&
          (p.id === input.family || p.parent_product_id === input.family)) ||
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
    items: await withPhotos(
      actor,
      input.entity,
      await describe(
        actor,
        found,
        input.location,
        await itemMasters(actor)(all),
        input.taxDate,
        new Set(places.data.map((l) => l.id)),
        all,
      ),
    ),
  };
}
