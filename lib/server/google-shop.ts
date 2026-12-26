import { createHash, randomBytes } from "node:crypto";
import sharp from "sharp";
import { itemsFile, stockFile, type Entry } from "@/lib/google-shop/feed";
import { mainAsset, photoOf, recordOf, things, type Photo, type Row, type Thing } from "@/lib/google-shop/items";
import { nameProblem, offerName, stockOf, tidy, type GoogleChange, type GoogleItem, type GoogleView, type Why } from "@/lib/google-shop/model";
import { googleShopOn } from "@/lib/google-shop/release";
import { appUrl } from "@/lib/marketing";
import { AuthError } from "@/lib/server/auth";
import type { OperationalActor } from "@/lib/server/operational/authz";
import { EVIDENCE_BUCKET } from "@/lib/server/vision-storage";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
/**
 * "Show your shop on Google" (docs/integrations/google-shop.md). The merchant's side reads and changes what is shown; the
 * public side answers Google's two links and its photo addresses. A file is made whole or not at all: if one read fails,
 * Google is told to come back, so a bad moment never takes half the shop off Google.
 */
export type DB = Pick<ReturnType<typeof createSupabaseAdminClient>, "from" | "rpc" | "storage">;
export type Branch = { id: string; name: string; group: string; business: string };
type Shop = { entity_id: string; business_id: string; token: string; store_code: string; places: string[]; paused_at: string | null; looked_at: string | null };
type Listing = { product_id: string; key: string; name: string };
const MOST = 3000, CHECKED = 1000, LISTED = 2000;
const unavailable = () => new AuthError("Threadflo could not read your items. Try again.", 503);

export async function read(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<Row[]> { const { data, error } = await query; if (error || !Array.isArray(data)) throw unavailable(); return data; }
/** Long lists of ids go in parts, a few at a time. Every part has to answer. */
async function inParts(ids: string[], size: number, get: (part: string[]) => Promise<Row[]>): Promise<Row[]> {
  const parts = Array.from({ length: Math.ceil(ids.length / size) }, (_, i) => ids.slice(i * size, (i + 1) * size)), out: Row[] = [];
  for (let i = 0; i < parts.length; i += 4) out.push(...(await Promise.all(parts.slice(i, i + 4).map(get))).flat());
  return out;
}
export const unique = (ids: unknown[]) => [...new Set(ids.filter((id): id is string => typeof id === "string" && Boolean(id)))];

const PRODUCT = "id,title,category,fabric,color,occasion,price,parent_product_id,item_master_id,metadata";
const products = (db: DB, b: Branch) => db.from("products").select(PRODUCT).eq("business_group_id", b.group).eq("current_entity_id", b.id).neq("status", "archived");
/** The newest items of the branch, and whether there are more. */
async function branchProducts(db: DB, b: Branch): Promise<Row[]> {
  const out: Row[] = [];
  for (let page = await read(products(db, b).order("created_at", { ascending: false }).order("id").range(0, 499)); page.length && out.length < MOST; page = await read(products(db, b).order("created_at", { ascending: false }).order("id").range(out.length, out.length + 499))) out.push(...page);
  return out;
}
/** These items, the designs they belong to and any colours made since, so both sides reach the same answer. */
export async function theseProducts(db: DB, b: Branch, ids: string[]): Promise<Row[]> {
  const own = await inParts(ids, 100, (part) => read(products(db, b).in("id", part).limit(100)));
  const [designs, colours] = await Promise.all([inParts(unique(own.map((p) => p.parent_product_id)), 100, (part) => read(products(db, b).in("id", part).limit(100))), inParts(ids, 20, (part) => read(products(db, b).in("parent_product_id", part).limit(1000)))]);
  return [...new Map([...own, ...designs, ...colours].map((p) => [p.id, p])).values()];
}
/** The design records behind these items, and every piece of them the branch has. */
export async function factsOf(db: DB, b: Branch, rows: Row[]): Promise<{ masters: Map<string, Row>; stock: Row[] }> {
  const masterIds = unique(rows.map((p) => p.item_master_id));
  const [masters, stock] = await Promise.all([
    inParts(masterIds, 100, (part) => read(db.from("item_masters").select("*").eq("business_group_id", b.group).in("id", part).limit(100))),
    inParts(rows.map((p) => p.id), 1000, (part) => read(db.rpc("sales_catalogue_stock_summary", { p_group: b.group, p_products: part }))),
  ]);
  return { masters: new Map(masters.map((m) => [m.id, m])), stock };
}
async function thingsIn(db: DB, b: Branch, rows: Row[], places: ReadonlySet<string>): Promise<Thing[]> { const { masters, stock } = await factsOf(db, b, rows); return things(rows, masters, stock, places); }
export async function photosOf(db: DB, b: Branch, ids: string[], smallest?: number): Promise<Map<string, ReturnType<typeof photoOf>>> {
  const records = await inParts(ids, 100, (part) => read(db.from("clothing_profiles").select("id,target_id,line_id,scope:document->subject->>scope,assets:document->assets,selection:document->photo_selection").eq("business_id", b.business).eq("entity_id", b.id).eq("target_type", "product").in("target_id", part).limit(500)));
  const own = new Map(ids.map((id) => { const record = recordOf(records, id); return [id, { record, main: mainAsset(record) }] as const; }));
  const assets = new Map((await inParts(unique([...own.values()].map((o) => o.main)), 100, (part) => read(db.from("capture_assets").select("id,business_id,entity_id,line_id,mode,status,target_type,target_id,original_path,removal_requested_at,original:metadata->original,derivatives:metadata->derivatives").eq("business_id", b.business).in("id", part).limit(100)))).map((a) => [a.id as string, a]));
  const drafts = unique([...own.values()].filter((o) => o.main && assets.get(o.main)?.target_type === "draft").map((o) => o.record!.id)), ties = await inParts(drafts, 100, (part) => read(db.from("product_profile_bindings").select("profile_id,product_id,draft_id,line_id").eq("business_id", b.business).eq("entity_id", b.id).in("profile_id", part).limit(500)));
  return new Map([...own].map(([id, { record, main }]) => [id, photoOf(record, main ? assets.get(main) : undefined, { business: b.business, entity: b.id, product: id }, (asset) => ties.some((t) => t.profile_id === record!.id && t.product_id === id && t.draft_id === asset.target_id && t.line_id === asset.line_id), smallest)]));
}
const shopRow = async (db: DB, column: "entity_id" | "token", value: string): Promise<Shop | undefined> => (await read(db.from("google_shops").select("entity_id,business_id,token,store_code,places,paused_at,looked_at").eq(column, value).limit(1)))[0] as Shop | undefined;
const listings = async (db: DB, entity: string): Promise<Listing[]> => (await read(db.from("google_listings").select("product_id,key,name").eq("entity_id", entity).is("stopped_at", null).order("added_at", { ascending: false }).order("key").limit(LISTED))) as Listing[];
/** Where a customer could be: not a job worker's place, and not goods on the way. */
export const placesOf = async (db: DB, entity: string) => (await read(db.from("inventory_locations").select("id,name,location_type,is_active").eq("company_entity_id", entity).order("name").limit(200))).filter((l) => l.is_active !== false && !["external_party", "transit"].includes(l.location_type)).map((l) => ({ id: l.id as string, name: String(l.name) }));

/** What counts as the shop: the merchant's choice, or the only place there is. Until then, the merchant's own list counts every place, so it is not empty. */
const placesFor = (shop: Shop | undefined, places: { id: string }[]) => { const chosen = (shop?.places ?? []).filter((id) => places.some((p) => p.id === id)), own = chosen.length ? chosen : places.length === 1 ? [places[0].id] : []; return { own, counted: new Set(own.length ? own : places.map((p) => p.id)) }; };

/** What the merchant sees: what is on Google, what could be, and what is in the way of the rest. */
export async function readGoogleShop(actor: OperationalActor, branch: { id: string; name: string }, db: DB = createSupabaseAdminClient()): Promise<GoogleView> {
  const b: Branch = { ...branch, group: actor.businessGroupId, business: actor.businessId };
  const [shop, listed, places, newest, parties] = await Promise.all([shopRow(db, "entity_id", b.id), listings(db, b.id), placesOf(db, b.id), branchProducts(db, b), read(db.from("external_parties").select("name").eq("business_group_id", b.group).in("party_type", ["supplier", "manufacturer"]).limit(1000))]);
  const { own, counted } = placesFor(shop, places), shown = new Map(listed.map((l) => [l.product_id, l]));
  const have = new Set(newest.map((p) => p.id)), rows = [...newest, ...(await theseProducts(db, b, [...shown.keys()].filter((id) => !have.has(id)))).filter((p) => !have.has(p.id))];
  const all = await thingsIn(db, b, rows, counted), wanted = all.filter((t) => shown.has(t.id) || t.pieces > 0), open = [...wanted.filter((t) => shown.has(t.id)), ...wanted.filter((t) => !shown.has(t.id) && !t.why)], look = open.slice(0, Math.max(CHECKED, shown.size)), photos = await photosOf(db, b, look.map((t) => t.id));
  const suppliers = parties.map((p) => String(p.name || "")), left = new Map<Why, number>(), items: GoogleItem[] = [];
  for (const t of wanted) if (t.why && !shown.has(t.id)) left.set(t.why, (left.get(t.why) ?? 0) + 1);
  for (const t of look) {
    const photo = photos.get(t.id)!, why = t.why || (typeof photo === "string" ? photo : ""), on = shown.get(t.id);
    if (why && !on) { left.set(why, (left.get(why) ?? 0) + 1); continue; }
    const offered = on ? { name: on.name, rename: false } : offerName(t, suppliers);
    items.push({ id: t.id, title: t.title, ...offered, shown: Boolean(on), price: t.price, stock: stockOf(t.pieces), why, photo: typeof photo === "string" ? null : `/api/products/${t.id}/passport/photo/${photo.asset}?profile=${photo.profile}&view=thumbnail` });
  }
  return {
    branch: b.name, places, items, left: (["photo", "small", "price", "prices", "metres"] as const).flatMap((why) => (left.has(why) ? [{ why, count: left.get(why)! }] : [])), unchecked: open.length - look.length,
    shop: { places: own, storeCode: shop?.store_code ?? "", paused: Boolean(shop?.paused_at), lookedAt: shop?.looked_at ?? null, links: shop ? { items: appUrl(`/shop-feed/${shop.token}/products.xml`), stock: appUrl(`/shop-feed/${shop.token}/stock.xml`) } : null },
  };
}

const wrote = ({ error }: { error: unknown }) => { if (error) throw new AuthError("That did not save. Nothing was changed. Try again.", 503); };
export async function changeGoogleShop(actor: OperationalActor, branch: { id: string; name: string }, change: GoogleChange, db: DB = createSupabaseAdminClient()): Promise<GoogleView> {
  const b: Branch = { ...branch, group: actor.businessGroupId, business: actor.businessId }, now = new Date().toISOString();
  // Kept by whoever was first: a second tap, or a second person, never makes the merchant's links change.
  const start = async () => wrote(await db.from("google_shops").upsert({ entity_id: b.id, business_id: b.business, token: randomBytes(32).toString("base64url"), created_by: actor.userId }, { onConflict: "entity_id", ignoreDuplicates: true }));
  if (change.do === "show") {
    const names = new Map((Array.isArray(change.items) ? change.items : []).filter((i) => i && typeof i.id === "string" && typeof i.name === "string").map((i) => [i.id.toLowerCase(), tidy(i.name)]));
    if (!names.size || names.size > 300 || [...names.keys()].some((id) => !/^[0-9a-f-]{36}$/.test(id))) throw new AuthError("Choose up to 300 items at a time.", 400);
    for (const name of names.values()) if (nameProblem(name)) throw new AuthError(`${name || "One item"}: ${nameProblem(name)}`, 400);
    const ids = [...names.keys()], listed = await listings(db, b.id), { counted } = placesFor(await shopRow(db, "entity_id", b.id), await placesOf(db, b.id)), found = (await thingsIn(db, b, await theseProducts(db, b, ids), counted)).filter((t) => names.has(t.id));
    // One that is on already may be renamed while it waits for a price or photo. A new one has to be ready.
    const fresh = found.filter((t) => !listed.some((l) => l.product_id === t.id)), photos = await photosOf(db, b, fresh.map((t) => t.id));
    if (found.length !== ids.length || fresh.some((t) => t.why || typeof photos.get(t.id) === "string")) throw new AuthError("Some of these items changed. Open the list again and choose them.", 409);
    await start(); if (listed.length + fresh.length > LISTED) throw new AuthError(`Threadflo can show up to ${LISTED.toLocaleString("en-IN")} items on Google.`, 409);
    wrote(await db.from("google_listings").upsert(ids.map((id) => ({ entity_id: b.id, product_id: id, name: names.get(id)!, added_by: actor.userId, stopped_at: null })), { onConflict: "entity_id,product_id" }));
  } else if (change.do === "stop") {
    const ids = unique(Array.isArray(change.items) ? change.items : []); if (!ids.length || ids.length > LISTED) throw new AuthError("Choose the items to stop showing.", 400);
    for (let i = 0; i < ids.length; i += 200) wrote(await db.from("google_listings").update({ stopped_at: now }).eq("entity_id", b.id).in("product_id", ids.slice(i, i + 200)));
  } else if (change.do === "shop") {
    const next: Partial<Shop> & { updated_at: string } = { updated_at: now };
    if (change.places !== undefined) { const own = await placesOf(db, b.id), places = unique(Array.isArray(change.places) ? change.places : []); if (!places.length || !places.every((id) => own.some((p) => p.id === id))) throw new AuthError("Choose at least one place customers can visit.", 400); next.places = places; }
    if (change.storeCode !== undefined) { const code = String(change.storeCode).trim(); if (!/^[\x20-\x7e]{1,64}$/.test(code)) throw new AuthError("Use the store code exactly as it is in your Google Business Profile, up to 64 letters and numbers.", 400); next.store_code = code; }
    await start(); wrote(await db.from("google_shops").update(next).eq("entity_id", b.id));
  } else if (change.do === "pause" || change.do === "resume") wrote(await db.from("google_shops").update({ paused_at: change.do === "pause" ? now : null, updated_at: now }).eq("entity_id", b.id));
  else throw new AuthError("That is not possible here.", 400);
  return readGoogleShop(actor, branch, db);
}

/** The branch behind a link, and whether it is showing anything. */
async function behind(db: DB, shop: Shop): Promise<{ b: Branch; on: boolean }> {
  const [row] = await read(db.from("company_entities").select("id,name,business_group_id,is_active").eq("id", shop.entity_id).limit(1)); if (!row) throw unavailable();
  return { b: { id: row.id, name: String(row.name || "Shop"), group: row.business_group_id, business: shop.business_id }, on: !shop.paused_at && row.is_active !== false && googleShopOn(shop.business_id) };
}
/** One of the two files, or null when there is no such link. A paused shop answers with an empty file, so Google takes it down. */
export async function googleFile(token: string, file: "products" | "stock", agent: string, db: DB = createSupabaseAdminClient()): Promise<string | null> {
  const shop = await shopRow(db, "token", token); if (!shop) return null;
  const { b, on } = await behind(db, shop), listed = on ? await listings(db, b.id) : [], keys = new Map(listed.map((l) => [l.product_id, l]));
  const all = listed.length ? (await thingsIn(db, b, await theseProducts(db, b, [...keys.keys()]), new Set(placesFor(shop, await placesOf(db, b.id)).own))).filter((t) => keys.has(t.id) && !t.why) : [], photos = await photosOf(db, b, all.map((t) => t.id));
  const entries = all.flatMap((t): Entry[] => {
    const photo = photos.get(t.id), l = keys.get(t.id)!; if (!photo || typeof photo === "string" || t.price === null) return [];
    // The same for every colour of a design, every day, without giving out an id of ours.
    const group = createHash("sha256").update(`${shop.token}:${t.design}`).digest("hex").slice(0, 32);
    return [{ key: l.key, name: l.name, group, category: t.category, fabric: t.fabric, colour: t.colour, size: t.size, occasion: t.occasion, price: t.price, pieces: t.pieces, photo: appUrl(`/shop-photo/${l.key}/${photo.version}.jpg`) }];
  });
  // Only Google's own visit counts, and not on every retry. It is a note for the merchant, so it never fails the file.
  if (/google/i.test(agent) && (!shop.looked_at || Date.now() - Date.parse(shop.looked_at) > 600_000)) await db.from("google_shops").update({ looked_at: new Date().toISOString() }).eq("entity_id", b.id).then(() => {}, () => {});
  return file === "products" ? itemsFile(b.name, appUrl("/"), entries) : stockFile(b.name, appUrl("/"), shop.store_code, entries);
}
/** The photo of an item that is on Google now: turned upright, made smaller, and without the place and time a phone writes in it. */
export async function googlePhoto(key: string, version: string, db: DB = createSupabaseAdminClient()): Promise<{ bytes: Buffer } | { now: string } | null> {
  const [l] = await read(db.from("google_listings").select("entity_id,product_id").eq("key", key).is("stopped_at", null).limit(1)), shop = l && (await shopRow(db, "entity_id", l.entity_id)); if (!shop) return null;
  const { b, on } = await behind(db, shop); if (!on || !(await read(products(db, b).eq("id", l.product_id).limit(1))).length) return null;
  const photo = (await photosOf(db, b, [l.product_id])).get(l.product_id); if (!photo || typeof photo === "string") return null;
  if ((photo as Photo).version !== version) return { now: `/shop-photo/${key}/${photo.version}.jpg` };
  const { data, error } = await db.storage.from(EVIDENCE_BUCKET).download(photo.path); if (error || !data) throw unavailable();
  return { bytes: await sharp(Buffer.from(await data.arrayBuffer()), { limitInputPixels: 80_000_000 }).rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 82 }).toBuffer() };
}
