import sharp from "sharp";
import {
  catalogueDesigns, catalogueFile, catalogueRequest, catalogueSnapshot, catalogueView, mayShareWholesale,
  type CatalogueDesign, type CatalogueDetails, type CatalogueRow,
} from "@/lib/app-checks/catalogue";
import { planCatalogue } from "@/lib/intelligence/wholesale-catalogue";
import { renderCataloguePdf, type CatalogueImage } from "@/lib/intelligence/wholesale-catalogue/render-pdf";
import { captureMedia } from "@/lib/passport/media";
import { resolveProductKnowledge } from "@/lib/passport/resolved";
import { AuthError } from "@/lib/server/auth";
import { catalogueBranch } from "@/lib/server/item-master-catalogue";
import { requireOperationalActor, type OperationalActor } from "@/lib/server/operational/authz";
import { passportDatabase } from "@/lib/server/passport-database";
import { signPassportPhotos } from "@/lib/server/passport-photos";
import { legacyMediaForAuthorizedProducts } from "@/lib/server/product-media";
import { documentFont } from "@/lib/server/share/job-slip";
import { validateProfile, type ClothingProfile } from "@/lib/smart-capture/validation";
import { businessToday } from "@/lib/threadflo/business-calendar";
import type { CheckReader } from "./index";

const PAGE = 1000, MAX_ROWS = 3000, MAX_CHECKED = 200, BATCH = 40;
const MAX_PHOTO_BYTES = 8 * 1024 * 1024, MAX_PDF_BYTES = 4 * 1024 * 1024;
const unavailable = () => new AuthError("The catalogue is unavailable. Try again.", 503);

/**
 * Item list access for this branch, plus the rules product sharing already uses
 * for wholesale prices: owner, admin or manager, and no branch grant turned off.
 */
export async function catalogueAccess(actor: OperationalActor, entity: string) {
  const branch = await catalogueBranch(actor, entity);
  const grants = await passportDatabase().from("entity_access").select("permissions").eq("user_id", actor.userId).eq("company_entity_id", entity);
  if (grants.error) throw unavailable();
  if (!mayShareWholesale(actor.role, grants.data || []))
    throw new AuthError("Wholesale prices are not available for you in this branch.", 403);
  return branch as { id: string; name: string };
}

/** Every live item in the branch, or null when there are too many to count honestly. */
async function readItems(actor: OperationalActor, entity: string): Promise<CatalogueRow[] | null> {
  const rows: CatalogueRow[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const page = await passportDatabase().from("products")
      .select("id,title,category,parent_product_id,item_master_id,wholesale_rate,internal_code,code:metadata->>business_product_code,colour:metadata->>colour,size:metadata->>size")
      .eq("business_group_id", actor.businessGroupId).eq("current_entity_id", entity).neq("status", "archived")
      .order("created_at", { ascending: false }).order("id").range(from, from + PAGE - 1);
    if (page.error || !page.data) throw unavailable();
    rows.push(...(page.data as unknown as CatalogueRow[]));
    if (page.data.length < PAGE) return rows;
  }
  return null;
}

async function readMasterRates(actor: OperationalActor, rows: CatalogueRow[]) {
  const ids = [...new Set(rows.flatMap((row) => (row.item_master_id ? [row.item_master_id] : [])))];
  const rates = new Map<string, unknown>();
  for (let i = 0; i < ids.length; i += 100) {
    // A price that cannot be read is not the same as no price, so this fails instead of guessing.
    const { data, error } = await passportDatabase().from("item_masters").select("id,wholesale_rate")
      .eq("business_group_id", actor.businessGroupId).in("id", ids.slice(i, i + 100));
    if (error) throw unavailable();
    for (const row of data || []) rates.set(row.id, row.wholesale_rate);
  }
  return rates;
}

type PhotoSource = { profile: ClothingProfile; profileId: string; line: string };

/** Main photo and checked details, read the way the Items list reads them. */
async function readDetails(actor: OperationalActor, entity: string, ids: string[]) {
  const details = new Map<string, CatalogueDetails>(), sources = new Map<string, PhotoSource>();
  for (let i = 0; i < ids.length; i += BATCH) {
    const part = ids.slice(i, i + BATCH);
    const { data, error } = await passportDatabase().from("clothing_profiles").select("id,line_id,target_id,document")
      .eq("business_id", actor.businessId).eq("entity_id", entity).eq("target_type", "product").in("target_id", part).limit(PAGE);
    if (error || !data || data.length === PAGE) throw unavailable();
    const older = await legacyMediaForAuthorizedProducts(actor, part.filter((id) => !data.some((row) => row.target_id === id)));
    for (const id of part) {
      const scoped = data.filter((row) => row.target_id === id && ["design", "variant"].includes(row.document?.subject?.scope));
      let profile: ClothingProfile | null = null;
      if (scoped.length === 1) try { profile = validateProfile(scoped[0].document); } catch { /* An unreadable record has no usable photo. */ }
      const photo = profile ? captureMedia(id, profile).find((item) => item.main)?.id ?? null : null;
      details.set(id, { photo, olderPhoto: Boolean(older.get(id)?.length), knowledge: profile ? resolveProductKnowledge(profile) : null });
      if (profile && photo) sources.set(id, { profile, profileId: scoped[0].id, line: scoped[0].line_id });
    }
  }
  return { details, sources };
}

async function load(actor: OperationalActor, entity: string, only?: string[]) {
  const rows = await readItems(actor, entity);
  if (!rows) return null;
  let designs: CatalogueDesign[] = catalogueDesigns(rows, await readMasterRates(actor, rows));
  if (only) designs = designs.filter((design) => only.includes(design.row.id));
  const priced = designs.filter((design) => design.price !== null);
  const checked = new Set(priced.slice(0, MAX_CHECKED).map((design) => design.row.id));
  // Unpriced designs are counted without reading their photo. Priced ones beyond the limit are said to be unchecked.
  designs = designs.filter((design) => design.price === null || checked.has(design.row.id));
  return { designs, unchecked: priced.length - checked.size, ...(await readDetails(actor, entity, [...checked])) };
}

export const catalogueCheck: CheckReader = async ({ entity }) => {
  const actor = await requireOperationalActor();
  const branch = await catalogueAccess(actor, entity);
  const found = await load(actor, entity);
  if (!found) return null;
  const today = businessToday();
  return catalogueView(catalogueSnapshot(entity, today, found.designs, found.details), catalogueRequest(branch.name, today), found.designs, found.details, found);
};

async function boundedPhoto(url: string): Promise<Uint8Array> {
  const response = await fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000) });
  if (!response.ok || !response.body || Number(response.headers.get("content-length") || 0) > MAX_PHOTO_BYTES) throw Error("Photo unavailable");
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  for (let size = 0; ;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_PHOTO_BYTES) { await reader.cancel(); throw Error("Photo too large"); }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** One main photo from the app's own private storage, through the item page's signed links. */
async function photo(actor: OperationalActor, entity: string, product: string, asset: string, source: PhotoSource): Promise<CatalogueImage | null> {
  try {
    const only = { ...source.profile, assets: source.profile.assets.filter((row) => row.asset_id === asset) };
    const links = await signPassportPhotos(passportDatabase(), { business: actor.businessId, product, entity, profile: source.profileId, line: source.line }, only);
    const url = links.urls[asset]?.thumbnail;
    if (!url) return null;
    const bytes = await sharp(await boundedPhoto(url), { limitInputPixels: 60_000_000 }).rotate()
      .resize({ width: 560, height: 560, fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 76 }).toBuffer();
    return { bytes, format: "jpg" };
  } catch { return null; }
}

/** Builds the PDF in memory for the person who asked. Nothing is stored or sent. */
export async function cataloguePdf(actor: OperationalActor, entity: string, ids: string[], origin: string) {
  const branch = await catalogueAccess(actor, entity);
  const found = await load(actor, entity, ids);
  if (!found) throw unavailable();
  const today = businessToday();
  const snapshot = catalogueSnapshot(entity, today, found.designs, found.details);
  const plan = planCatalogue(snapshot, catalogueRequest(branch.name, today));
  // A price, photo or detail may have changed since the list was opened.
  if (plan.evidence.productIds.length !== ids.length)
    throw new AuthError("Some of these designs changed. Go back, open Share a catalogue again and choose them.", 409);
  const images: Record<string, CatalogueImage> = {};
  for (let i = 0; i < ids.length; i += 5)
    await Promise.all(ids.slice(i, i + 5).map(async (id) => {
      const asset = found.details.get(id)?.photo, source = found.sources.get(id);
      const image = asset && source ? await photo(actor, entity, id, asset, source) : null;
      if (!image) throw new AuthError("One of the photos did not open. Try again, or leave that design out.", 503);
      images[asset!] = image;
    }));
  const [font, indic] = await Promise.all([
    documentFont(origin, "/fonts/threadflo/Manrope-PDF-Regular.ttf"),
    documentFont(origin, "/fonts/threadflo/TiroDevanagariHindi-Regular.ttf"),
  ]);
  const bytes = await renderCataloguePdf(plan, { font, indic, images });
  if (bytes.byteLength > MAX_PDF_BYTES) throw new AuthError("This catalogue is too large. Choose fewer designs.", 413);
  return { bytes, name: catalogueFile(branch.name, today) };
}
