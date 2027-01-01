import { randomUUID } from "node:crypto";
import { seesBuyingPrices } from "@/lib/buying-prices";
import { things, type Photo, type Row } from "@/lib/google-shop/items";
import { ASKS_KEPT_DAYS, groupAsks, likelyColour, likeness, LOOK_BACK_DAYS, MOST, NO_WISH, PHOTO_MOST, readFrom, wishFrom, type AskedLately, type Checked, type Found, type Have, type Liked, type Outcome, type Piece, type Prepared } from "@/lib/photo-search/model";
import { addDays, indiaDay } from "@/lib/picks/model";
import { AuthError } from "@/lib/server/auth";
import { factsOf, photosOf, placesOf, read, unique, type Branch, type DB } from "@/lib/server/google-shop";
import type { OperationalActor } from "@/lib/server/operational/authz";
import { fingerprinter, NotAPhoto, printsOf, vectorText, type Fingerprinter } from "@/lib/server/photo-fingerprint";
import { EVIDENCE_BUCKET } from "@/lib/server/vision-storage";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { listed } from "@/lib/threadflo/photo-details";
/**
 * Find from a photo (docs/integrations/photo-search.md). A picture goes in and the shop's closest pieces come out, with what
 * a sale would say about each: its price, and how many are where. Only this branch's own stock is ever looked at. The
 * picture is used and dropped: it is not stored, and nothing made from it is kept. What stays is what staff tapped and how
 * it went.
 */
type Shop = { id: string; name: string };
type Scored = { product: string; asset: string | null; profile: string | null; near: number | null; shape: number | null };
type Prints = { colour: number[]; grey: number[] };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, NEAR = 300, PAGE = 60, OUTCOMES: Outcome[] = ["shown", "liked", "nothing"];
const PRODUCT = "id,title,category,fabric,color,occasion,price,parent_product_id,item_master_id,metadata";
const uuid = (value: unknown) => (typeof value === "string" && UUID.test(value) ? value.toLowerCase() : "");
const branchOf = (actor: OperationalActor, branch: Shop): Branch => ({ ...branch, group: actor.businessGroupId, business: actor.businessId });
const products = (db: DB, b: Branch) => db.from("products").select(PRODUCT).eq("business_group_id", b.group).eq("current_entity_id", b.id).neq("status", "archived");
const off = () => new AuthError("This is not available yet.", 404);
/** Our own signed-in address for an item's photo, small. */
const photoAddress = (product: string, asset: string, profile: string) => `/api/products/${product}/passport/photo/${asset}?profile=${profile}&view=thumbnail`;
const wrote = ({ error }: { error: unknown }) => { if (error) throw new AuthError("That did not save. Try again.", 503); };
async function inParts(ids: string[], size: number, get: (part: string[]) => Promise<Row[]>): Promise<Row[]> {
  const parts = Array.from({ length: Math.ceil(ids.length / size) }, (_, i) => ids.slice(i * size, (i + 1) * size)), out: Row[] = [];
  for (let i = 0; i < parts.length; i += 4) out.push(...(await Promise.all(parts.slice(i, i + 4).map(get))).flat());
  return out;
}
/** A few at a time, so one slow photo does not hold up the rest and the provider is not flooded. */
async function inTurn<T>(items: T[], together: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0; await Promise.all(Array.from({ length: Math.min(together, items.length) }, async () => { while (next < items.length) await work(items[next++]); }));
}

/** The photo a phone sent, as bytes. It may come as a data address or as plain base64. */
function photoBytes(value: unknown): Buffer {
  const text = typeof value === "string" ? value.replace(/^data:image\/(?:jpeg|png|webp);base64,/, "") : "";
  if (!text || text.length > PHOTO_MOST || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) throw new AuthError(text.length > PHOTO_MOST ? "That photo is too large. Take it again, closer to the garment." : "Take or choose a photo first.", 400);
  return Buffer.from(text, "base64");
}
async function printsFor(maker: Fingerprinter, photo: unknown): Promise<Prints> {
  const bytes = photoBytes(photo);
  try { return await printsOf(maker, bytes); } catch (e) {
    if (e instanceof NotAPhoto) throw new AuthError(e.message, 400);
    console.warn("Find from a photo: the fingerprint was not made:", e instanceof Error ? e.message : "failed");
    throw new AuthError("Threadflo could not look at the photo just now. Try again.", 503);
  }
}
async function rpc<T>(db: DB, name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(name, args); if (error) throw new AuthError("Threadflo could not search your items. Try again.", 503);
  return data as T;
}
const readyCount = async (db: DB, b: Branch, maker: Fingerprinter): Promise<number> => {
  const { count, error } = await db.from("photo_fingerprints").select("product_id", { count: "exact", head: true }).eq("entity_id", b.id).eq("model", maker.model).eq("kind", "colour");
  if (error) throw new AuthError("Threadflo could not search your items. Try again.", 503); return count ?? 0;
};

/**
 * What a sale would say now about the pieces a search found. A design photographed once stands for each of its colours.
 * Pieces with none left to sell are left out. `location` is where the sale is being made; without one, everything the
 * shop has counts as here.
 */
async function piecesOf(db: DB, b: Branch, location: string | null, scored: Scored[]): Promise<Piece[]> {
  const byId = new Map(scored.map((s) => [s.product, s])), ids = [...byId.keys()]; if (!ids.length) return [];
  const own = await inParts(ids, 100, (part) => read(products(db, b).in("id", part).limit(100)));
  const [parents, colours] = await Promise.all([
    inParts(unique(own.map((p) => p.parent_product_id)).filter((id) => !byId.has(id)), 100, (part) => read(products(db, b).in("id", part).limit(100))),
    inParts(own.filter((p) => !p.parent_product_id).map((p) => p.id as string), 25, (part) => read(products(db, b).in("parent_product_id", part).limit(1000))),
  ]);
  const rows = [...new Map([...own, ...parents, ...colours].map((p) => [p.id as string, p])).values()], row = new Map(rows.map((p) => [p.id as string, p]));
  const [{ masters, stock }, places] = await Promise.all([factsOf(db, b, rows), placesOf(db, b.id)]);
  const near = location ? new Map(things(rows, masters, stock, new Set([location])).map((t) => [t.id, t.pieces])) : null;
  return things(rows, masters, stock, new Set(places.map((p) => p.id))).flatMap((t): Piece[] => {
    const from = byId.has(t.id) ? t.id : t.design, score = byId.get(from); if (!score || t.pieces <= 0) return [];
    const here = near ? Math.min(near.get(t.id) ?? 0, t.pieces) : t.pieces, details = (row.get(t.id)?.metadata?.purchase_attributes ?? row.get(t.design)?.metadata?.purchase_attributes) as { work?: unknown } | undefined;
    return [{ id: t.id, design: t.design, name: t.title || "Item", kind: t.category, colour: t.colour, fabric: t.fabric, work: listed(details?.work).slice(0, 6), price: t.price, here, elsewhere: t.pieces - here,
      photo: score.asset && score.profile ? photoAddress(from, score.asset, score.profile) : null, near: score.near, shape: score.shape }];
  });
}
const closest = (pieces: Piece[], most: number) => [...pieces].sort((a, b) => Math.max(b.near ?? 0, b.shape ?? 0) - Math.max(a.near ?? 0, a.shape ?? 0) || a.id.localeCompare(b.id)).slice(0, most);
const nearTo = (db: DB, b: Branch, maker: Fingerprinter, prints: Prints) => rpc<Scored[]>(db, "photo_search_near", { p_entity: b.id, p_model: maker.model, p_colour: vectorText(prints.colour), p_grey: vectorText(prints.grey), p_most: NEAR });

/** Where the sale is being made: one of this branch's own places a customer can be in. */
async function placeOf(db: DB, b: Branch, value: unknown): Promise<string> {
  const location = uuid(value); if (!location || !(await placesOf(db, b.id)).some((p) => p.id === location)) throw new AuthError("Choose where you are selling from first.", 400);
  return location;
}
/** A customer's photo: the closest pieces, and a record that it was asked. The record holds no photo, no customer and nothing made from the photo. */
export async function findFromPhoto(actor: OperationalActor, branch: Shop, input: { location?: unknown; photo?: unknown }, db: DB = createSupabaseAdminClient(), maker = fingerprinter()): Promise<Found> {
  if (!maker) throw off();
  const b = branchOf(actor, branch), location = await placeOf(db, b, input.location), prints = await printsFor(maker, input.photo);
  const pieces = closest(await piecesOf(db, b, location, await nearTo(db, b, maker, prints)), MOST), colour = likelyColour(pieces), seen = colour ? { colour } : null;
  // What was asked is worth keeping, but never worth losing the answer for.
  const ask = randomUUID();
  await db.from("photo_asks").delete().eq("entity_id", b.id).lt("expires_at", new Date().toISOString()).then(() => {}, () => {});
  const kept = await db.from("photo_asks").insert({ id: ask, business_id: b.business, entity_id: b.id, asked_by: actor.userId, asked_on: indiaDay(new Date()), read: seen, wish: NO_WISH, shown: pieces.length, expires_at: new Date(Date.now() + ASKS_KEPT_DAYS * 86_400_000).toISOString() }).then(({ error }) => !error, () => false);
  return { ask: kept ? ask : null, pieces, read: seen, ready: await readyCount(db, b, maker) };
}

/** Pieces like one the shop already has: the other colours of its own design, whatever their photos look like, then the closest of the rest. */
export async function likePiece(actor: OperationalActor, branch: Shop, input: { location?: unknown; product?: unknown }, db: DB = createSupabaseAdminClient(), maker = fingerprinter()): Promise<Liked> {
  if (!maker) throw off();
  const b = branchOf(actor, branch), location = await placeOf(db, b, input.location), product = uuid(input.product);
  const [self] = product ? await read(products(db, b).eq("id", product).limit(1)) : []; if (!self) throw new AuthError("This item is not here any more.", 404);
  const design = (self.parent_product_id as string | null) ?? product, family = await read(products(db, b).or(`id.eq.${design},parent_product_id.eq.${design}`).limit(200));
  // A colour with no photo of its own is looked for by its design's photo, which is the photo the shop shows for it.
  const alike = (id: string) => rpc<Scored[] | null>(db, "photo_search_like", { p_entity: b.id, p_model: maker.model, p_product: id, p_most: NEAR });
  let basis = product, scored = await alike(product);
  if (!scored && design !== product) { basis = design; scored = await alike(design); }
  if (!scored) {
    // Neither it nor its design has a photo that is ready, as with a design sold only as its colours. One colour's photo
    // then stands for the look of the design, and that colour's own colour is left out of the comparison.
    const others = family.map((p) => p.id as string).filter((id) => id !== product && id !== design);
    const [one] = others.length ? await read(db.from("photo_fingerprints").select("product_id").eq("entity_id", b.id).eq("model", maker.model).eq("kind", "grey").in("product_id", others).order("product_id").limit(1)) : [];
    if (one) basis = one.product_id as string;
    scored = one ? ((await alike(basis)) ?? []).map((found) => ({ ...found, near: null })) : [];
  }
  const compared = scored.find((s) => s.product === basis), photo = compared?.asset && compared.profile ? photoAddress(basis, compared.asset, compared.profile) : null;
  const known = new Set(scored.map((s) => s.product));
  // A colour of the same design belongs here whether or not its own photo is ready. Where the design's photo was found,
  // its colours already stand behind it.
  const rest = known.has(design) ? [] : family.map((p) => p.id as string).filter((id) => !known.has(id)), photos = rest.length ? await photosOf(db, b, rest, 1) : new Map<string, Photo | string>();
  for (const id of rest) { const photo = photos.get(id); scored.push({ product: id, asset: photo && typeof photo !== "string" ? photo.asset : null, profile: photo && typeof photo !== "string" ? photo.profile : null, near: null, shape: null }); }
  const pieces = await piecesOf(db, b, location, scored), others = pieces.filter((p) => p.id !== product);
  return { source: pieces.find((p) => p.id === product) ?? null, design, photo, pieces: [...others.filter((p) => p.design === design), ...closest(others.filter((p) => p.design !== design), MOST)], ready: await readyCount(db, b, maker) };
}

/** How it went, said by the person who searched: what she wanted, and whether anything fitted. */
export async function saidAsk(actor: OperationalActor, branch: Shop, input: { ask?: unknown; wish?: unknown; outcome?: unknown; shown?: unknown }, db: DB = createSupabaseAdminClient()): Promise<void> {
  const id = uuid(input.ask), outcome = OUTCOMES.find((o) => o === input.outcome); if (!id || !outcome) throw new AuthError("That is not possible here.", 400);
  const shown = typeof input.shown === "number" && Number.isFinite(input.shown) ? Math.max(0, Math.min(999, Math.round(input.shown))) : 0;
  wrote(await db.from("photo_asks").update({ wish: wishFrom(input.wish), outcome, shown }).eq("id", id).eq("entity_id", branch.id).eq("business_id", actor.businessId).eq("asked_by", actor.userId));
}

/**
 * Makes the fingerprints a search needs, a page of items at a time, newest first. The phone asks again from `next` until it
 * is null. A photo that changed is done again, and one that is gone has its fingerprint taken away. Stops early when time
 * runs short and says where to go on from.
 */
export async function preparePhotos(actor: OperationalActor, branch: Shop, from: unknown, db: DB = createSupabaseAdminClient(), maker = fingerprinter(), until = Date.now() + 35_000): Promise<Prepared> {
  if (!maker) throw off();
  const b = branchOf(actor, branch), start = typeof from === "number" && Number.isSafeInteger(from) && from >= 0 && from <= 200_000 ? from : 0;
  const ids = (await read(products(db, b).order("created_at", { ascending: false }).order("id").range(start, start + PAGE - 1))).map((p) => p.id as string);
  const [photos, have] = ids.length ? await Promise.all([photosOf(db, b, ids, 1), read(db.from("photo_fingerprints").select("product_id,kind,photo").eq("entity_id", b.id).eq("model", maker.model).in("product_id", ids).limit(PAGE * 2))]) : [new Map<string, Photo | string>(), []];
  const todo = ids.flatMap((id) => { const photo = photos.get(id); if (!photo || typeof photo === "string") return []; const tag = `${photo.asset}:${photo.version}`; return have.filter((h) => h.product_id === id && h.photo === tag).length === 2 ? [] : [{ id, photo, tag }]; });
  const gone = unique(have.map((h) => h.product_id)).filter((id) => typeof photos.get(id) === "string");
  if (gone.length) wrote(await db.from("photo_fingerprints").delete().eq("entity_id", b.id).eq("model", maker.model).in("product_id", gone));
  let made = 0, failed = 0, late = false;
  await inTurn(todo, 3, async ({ id, photo, tag }) => {
    if (Date.now() > until) { late = true; return; }
    try {
      const { data, error } = await db.storage.from(EVIDENCE_BUCKET).download(photo.path); if (error || !data) throw new Error("The photo could not be fetched");
      const prints = await printsOf(maker, Buffer.from(await data.arrayBuffer())), row = { product_id: id, model: maker.model, business_id: b.business, entity_id: b.id, asset_id: photo.asset, profile_id: photo.profile, photo: tag, made_at: new Date().toISOString() };
      wrote(await db.from("photo_fingerprints").upsert([{ ...row, kind: "colour", embedding: vectorText(prints.colour) }, { ...row, kind: "grey", embedding: vectorText(prints.grey) }], { onConflict: "product_id,model,kind" })); made++;
    } catch (e) { failed++; console.warn("Find from a photo: one photo was left for later:", e instanceof Error ? e.message : "failed"); }
  });
  // Nothing done and something failed means the provider or the storage is down, and saying so beats going round in a circle.
  if (failed && !made) throw new AuthError("Threadflo could not get your photos ready just now. Try again in a while.", 503);
  return { ready: await readyCount(db, b, maker), made, looked: start + (late ? 0 : ids.length), next: late ? start : ids.length === PAGE ? start + PAGE : null };
}

/**
 * The owner's check before buying: a photo of a piece at an expo or from a supplier, against the closest pieces the shop
 * has. It states what happened to them. It forecasts nothing, and the photo is not kept.
 */
export async function checkPiece(actor: OperationalActor, branch: Shop, input: { photo?: unknown }, db: DB = createSupabaseAdminClient(), maker = fingerprinter(), now = new Date()): Promise<Checked> {
  if (!maker) throw off();
  const b = branchOf(actor, branch), prints = await printsFor(maker, input.photo), costs = seesBuyingPrices(actor.role), since = addDays(indiaDay(now), -LOOK_BACK_DAYS);
  const found = (await piecesOf(db, b, null, await nearTo(db, b, maker, prints))).sort((x, y) => likeness(y) - likeness(x) || x.id.localeCompare(y.id)).slice(0, 12);
  const facts = found.length ? await rpc<{ product: string; since: string | null; sold: number; paid: { rate: number | string; on: string | null } | null }[]>(db, "photo_check_facts", { p_group: b.group, p_entity: b.id, p_products: found.map((p) => p.id), p_since: since, p_costs: costs }) : [];
  const have: Have[] = found.map((p) => { const f = facts.find((x) => x.product === p.id), rate = costs && f?.paid ? Number(f.paid.rate) : NaN; return { ...p, since: f?.since ?? null, sold: Math.max(0, Math.round(Number(f?.sold ?? 0))), paid: Number.isFinite(rate) ? rate : null, paidOn: costs ? f?.paid?.on ?? null : null }; });
  return { have, days: LOOK_BACK_DAYS, costs, ready: await readyCount(db, b, maker) };
}

/** What customers showed in the last month, by kind and colour: how often, and how often the shop had nothing like it. Counts only. */
export async function askedLately(actor: OperationalActor, branch: Shop, db: DB = createSupabaseAdminClient(), now = new Date()): Promise<AskedLately> {
  const days = 30, rows = await read(db.from("photo_asks").select("read,wish,outcome").eq("entity_id", branch.id).eq("business_id", actor.businessId).gt("asked_on", addDays(indiaDay(now), -days)).gt("expires_at", now.toISOString()).order("asked_on", { ascending: false }).limit(1000));
  const asks = rows.map((r) => ({ read: readFrom(r.read), wish: wishFrom(r.wish), outcome: (OUTCOMES.find((o) => o === r.outcome) ?? "shown") as Outcome }));
  return { days, asked: asks.length, nothing: asks.filter((a) => a.outcome === "nothing").length, groups: groupAsks(asks).slice(0, 12) };
}
