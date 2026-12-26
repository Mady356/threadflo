import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { things, type Photo, type Row } from "@/lib/google-shop/items";
import { offerName } from "@/lib/google-shop/model";
import { appOrigin, appUrl } from "@/lib/marketing";
import { CODE, codeFrom, comingProblem, indiaDay, MOST, priceWords, shopFrom, stateOf, type Coming, type Offered, type PicksAnswer, type PicksDetail, type PicksOffer, type PicksPage, type PicksRow, type PicksShop } from "@/lib/picks/model";
import { picksAnywhere, picksOn } from "@/lib/picks/release";
import { AuthError } from "@/lib/server/auth";
import { factsOf, photosOf, placesOf, read, theseProducts, unique, type Branch, type DB } from "@/lib/server/google-shop";
import type { OperationalActor } from "@/lib/server/operational/authz";
import { EVIDENCE_BUCKET } from "@/lib/server/vision-storage";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
/**
 * Picks (docs/integrations/picks-link.md): a private page of the pieces a customer liked. The first half is for the shop's
 * staff. The second answers a page nobody signs in to, so it gives out only what PicksPage names: no customer, no numbers
 * left, no codes, no costs. Prices, stock and photos follow the rules a sale uses, read fresh each time.
 */
type Link = { id: string; code: string; business_id: string; entity_id: string; location_id: string; customer_id: string; prices: boolean; video: boolean; opens: number; last_opened_at: string | null; coming_on: string | null; coming_part: Coming["part"] | null; coming_at: string | null; stopped_at: string | null; expires_at: string; created_by: string; created_at: string };
type Item = { link_id: string; position: number; product_id: string; name: string; hearts: number };
type Piece = Omit<Offered, "photo"> & { photo: { file: Photo; product: string } | null };
const LINK = "id,code,business_id,entity_id,location_id,customer_id,prices,video,opens,last_opened_at,coming_on,coming_part,coming_at,stopped_at,expires_at,created_by,created_at", KEPT = 60, SHOWN = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const wrote = ({ error }: { error: unknown }) => { if (error) throw new AuthError("That did not save. Try again.", 503); };
const open = (l: Link) => !l.stopped_at && Date.parse(l.expires_at) > Date.now();
const coming = (l: Link): Coming | null => (l.coming_part ? { day: l.coming_on, part: l.coming_part } : null);
/** threadflo.in sends the page itself (middleware.ts). A preview or a test keeps to its own address. */
export const picksUrl = (code: string) => (appOrigin() === "https://app.threadflo.in" ? `https://threadflo.in/p/${code}` : appUrl(`/p/${code}`));

/** What a sale would say about these pieces now. A design counts all its colours. One that is gone from the records is left out. */
async function piecesOf(db: DB, b: Branch, location: string, ids: string[]): Promise<Map<string, Piece>> {
  const rows = await theseProducts(db, b, ids), have = new Map(rows.map((p) => [p.id as string, p])), wanted = ids.filter((id) => have.has(id));
  const [{ masters, stock }, places, parties] = await Promise.all([factsOf(db, b, rows), placesOf(db, b.id), read(db.from("external_parties").select("name").eq("business_group_id", b.group).in("party_type", ["supplier", "manufacturer"]).limit(1000))]);
  const all = things(rows, masters, stock, new Set(places.map((p) => p.id))), near = new Map(things(rows, masters, stock, new Set([location])).map((t) => [t.id, t.pieces])), suppliers = parties.map((p) => String(p.name || ""));
  const photos = await photosOf(db, b, unique([...wanted, ...all.map((t) => t.id)]), 1);
  return new Map(wanted.map((id) => {
    const own = all.filter((t) => t.id === id || t.design === id), first = own[0], design = have.get(id) as Row, total = own.reduce((n, t) => n + t.pieces, 0), here = own.reduce((n, t) => n + (near.get(t.id) ?? 0), 0);
    const facts = { title: String(design.title || first?.title || ""), category: first?.category ?? "", fabric: first?.fabric ?? "", colour: own.length === 1 ? first.colour : "", size: own.length === 1 ? first.size : "" }, offered = offerName(facts, suppliers).name;
    const prices = own.map((t) => t.price).filter((p): p is number => p !== null), low = prices.length ? Math.min(...prices) : null, seen = [id, ...own.map((t) => t.id)].map((p) => ({ product: p, file: photos.get(p) })).find((p) => p.file && typeof p.file !== "string");
    return [id, { id, name: offered, price: low, from: new Set(prices).size > 1, here, elsewhere: total - here, photo: seen ? { product: seen.product, file: seen.file as Photo } : null }];
  }));
}
/** A piece whose name in the records is only a code still needs words. */
const named = (name: string, n: number) => name || `Piece ${n}`;
const thumb = (p: Piece["photo"]) => (p ? `/api/products/${p.product}/passport/photo/${p.file.asset}?profile=${p.file.profile}&view=thumbnail` : null);

// For the shop's staff.
const branchOf = (actor: OperationalActor, branch: { id: string; name: string }): Branch => ({ ...branch, group: actor.businessGroupId, business: actor.businessId });
const owns = (actor: OperationalActor) => ["owner", "admin"].includes(actor.role), oversees = (actor: OperationalActor) => owns(actor) || actor.role === "manager";
const shopOf = async (db: DB, entity: string): Promise<PicksShop | null> => ((await read(db.from("picks_shops").select("name,whatsapp,address").eq("entity_id", entity).limit(1)))[0] as PicksShop | undefined) ?? null;
const itemsOf = async (db: DB, links: string[]): Promise<Item[]> => (links.length ? ((await read(db.from("picks_items").select("link_id,position,product_id,name,hearts").in("link_id", links).order("position").limit(links.length * MOST))) as Item[]) : []);
const checkIds = (ids: unknown): string[] => { const list = Array.isArray(ids) ? unique(ids.map((id) => String(id).toLowerCase())) : []; if (!list.length || list.length > MOST || list.some((id) => !UUID.test(id))) throw new AuthError(`Choose 1 to ${MOST} pieces.`, 400); return list; };
/** The address on the shop's record, to start from. It is only a suggestion, so it never gets in the way. */
async function suggestShop(db: DB, actor: OperationalActor, b: Branch) {
  const { data } = await Promise.resolve(db.rpc("more_business_profile", { p_business: b.business, p_group: b.group, p_entity: b.id, p_actor: actor.userId })).catch(() => ({ data: null })), profile = data as { businessName?: unknown; address?: unknown } | null;
  return { name: typeof profile?.businessName === "string" && profile.businessName ? profile.businessName : b.name, address: typeof profile?.address === "string" ? profile.address.replace(/\s+/g, " ").trim() : "" };
}

/** Send picks: the pieces as she will read them, and whether the shop's details are there. */
export async function offerPicks(actor: OperationalActor, branch: { id: string; name: string }, location: string, wanted: string[], db: DB = createSupabaseAdminClient()): Promise<PicksOffer> {
  const b = branchOf(actor, branch), ids = checkIds(wanted), [pieces, shop] = await Promise.all([piecesOf(db, b, location, ids), shopOf(db, b.id)]);
  return { shop, canSetShop: owns(actor), suggest: shop ? { name: shop.name, address: shop.address } : owns(actor) ? await suggestShop(db, actor, b) : { name: "", address: "" }, items: [...pieces.values()].map((p, i) => ({ ...p, name: named(p.name, i + 1), photo: thumb(p.photo) })) };
}
export async function setPicksShop(actor: OperationalActor, branch: { id: string; name: string }, value: unknown, db: DB = createSupabaseAdminClient()): Promise<PicksShop> {
  if (!owns(actor)) throw new AuthError("Only an owner or admin can change what customers see about the shop.", 403);
  const shop = shopFrom(value); if (typeof shop === "string") throw new AuthError(shop, 400);
  wrote(await db.from("picks_shops").upsert({ entity_id: branch.id, business_id: actor.businessId, ...shop, updated_by: actor.userId, updated_at: new Date().toISOString() }, { onConflict: "entity_id" })); return shop;
}
/** Makes the page and answers with its address. Asking again with the same id answers the same page. */
export async function sendPicks(actor: OperationalActor, branch: { id: string; name: string }, input: { id?: unknown; location?: unknown; customer?: unknown; items?: unknown; prices?: unknown; video?: unknown }, db: DB = createSupabaseAdminClient()): Promise<{ id: string; link: string; customer: string; phone: string; pieces: number }> {
  const b = branchOf(actor, branch), ids = checkIds(input.items), text = (v: unknown) => (typeof v === "string" && UUID.test(v) ? v.toLowerCase() : ""), id = text(input.id), customerId = text(input.customer), location = text(input.location);
  if (!id) throw new AuthError("Open Send picks again.", 400);
  const [customer] = customerId ? await read(db.from("customers").select("id,name,phone").eq("business_group_id", b.group).eq("id", customerId).limit(1)) : [];
  if (!customer) throw new AuthError("Choose the customer first.", 400);
  if (!(await placesOf(db, b.id)).some((p) => p.id === location)) throw new AuthError("Choose where you are selling from first.", 400);
  if (!(await shopOf(db, b.id))) throw new AuthError("Ask an owner or admin to add the shop's details first.", 409);
  const pieces = [...(await piecesOf(db, b, location, ids)).values()].filter((p) => p.photo); if (!pieces.length) throw new AuthError("None of these pieces has a photo yet. Add one, then send.", 409);
  // Old pages go before new ones come: a page that closed two months ago is of no use to anyone.
  wrote(await db.from("picks_links").delete().eq("entity_id", b.id).lt("expires_at", new Date(Date.now() - KEPT * 86_400_000).toISOString()));
  wrote(await db.from("picks_links").upsert({ id, code: codeFrom(randomBytes(64)), business_id: b.business, entity_id: b.id, location_id: location, customer_id: customer.id, prices: input.prices !== false, video: input.video !== false, created_by: actor.userId }, { onConflict: "id", ignoreDuplicates: true }));
  const [link] = (await read(db.from("picks_links").select(LINK).eq("id", id).limit(1))) as Link[]; if (!link || link.entity_id !== b.id || link.created_by !== actor.userId || link.customer_id !== customer.id) throw new AuthError("Open Send picks again.", 409);
  wrote(await db.from("picks_items").upsert(pieces.map((p, i) => ({ link_id: id, position: i + 1, product_id: p.id, name: named(p.name, i + 1).slice(0, 80) })), { onConflict: "link_id,position", ignoreDuplicates: true }));
  return { id, link: picksUrl(link.code), customer: String(customer.name || ""), phone: String(customer.phone || ""), pieces: pieces.length };
}
const row = (l: Link, items: Item[], customer: Row | undefined): PicksRow => ({ id: l.id, customer: String(customer?.name || "Customer"), pieces: items.length, hearts: items.reduce((n, i) => n + i.hearts, 0), opened: l.last_opened_at, coming: coming(l), sent: l.created_at });
/** The pages that are open now: the person's own, or the whole branch's for a manager, admin or owner. */
export async function listPicks(actor: OperationalActor, branch: { id: string; name: string }, db: DB = createSupabaseAdminClient()): Promise<PicksRow[]> {
  const b = branchOf(actor, branch); let query = db.from("picks_links").select(LINK).eq("entity_id", b.id).is("stopped_at", null).gt("expires_at", new Date().toISOString()); if (!oversees(actor)) query = query.eq("created_by", actor.userId);
  const links = (await read(query.order("created_at", { ascending: false }).limit(SHOWN))) as Link[], [items, customers] = await Promise.all([itemsOf(db, links.map((l) => l.id)), links.length ? read(db.from("customers").select("id,name").eq("business_group_id", b.group).in("id", unique(links.map((l) => l.customer_id))).limit(SHOWN)) : []]);
  return links.flatMap((l) => { const own = items.filter((i) => i.link_id === l.id); return own.length ? [row(l, own, customers.find((c) => c.id === l.customer_id))] : []; });
}
async function mine(db: DB, actor: OperationalActor, entity: string, id: string): Promise<Link> {
  const [link] = UUID.test(id) ? ((await read(db.from("picks_links").select(LINK).eq("id", id.toLowerCase()).eq("entity_id", entity).eq("business_id", actor.businessId).limit(1))) as Link[]) : [];
  if (!link || (link.created_by !== actor.userId && !oversees(actor))) throw new AuthError("These picks are not here any more.", 404); return link;
}
export async function readPicks(actor: OperationalActor, branch: { id: string; name: string }, id: string, db: DB = createSupabaseAdminClient()): Promise<PicksDetail> {
  const b = branchOf(actor, branch), link = await mine(db, actor, b.id, id), items = await itemsOf(db, [link.id]), [pieces, [customer]] = await Promise.all([items.length ? piecesOf(db, b, link.location_id, items.map((i) => i.product_id)) : new Map<string, Piece>(), read(db.from("customers").select("id,name,phone").eq("business_group_id", b.group).eq("id", link.customer_id).limit(1))]);
  return { ...row(link, items, customer), customerId: link.customer_id, phone: String(customer?.phone || ""), opens: link.opens, comingSaid: link.coming_at, expires: link.expires_at, closed: !open(link), link: picksUrl(link.code),
    // What they liked most comes first.
    items: [...items].sort((x, y) => y.hearts - x.hearts || x.position - y.position).map((i) => { const p = pieces.get(i.product_id); return { n: i.position, name: i.name, hearts: i.hearts, here: p?.here ?? 0, elsewhere: p?.elsewhere ?? 0, photo: thumb(p?.photo ?? null) }; }) };
}
export async function stopPicks(actor: OperationalActor, branch: { id: string; name: string }, id: string, db: DB = createSupabaseAdminClient()): Promise<void> {
  const link = await mine(db, actor, branch.id, id); wrote(await db.from("picks_links").update({ stopped_at: new Date().toISOString() }).eq("id", link.id).is("stopped_at", null));
}

// For anyone with the link.
async function behind(db: DB, code: string): Promise<{ link: Link; b: Branch; shop: PicksShop; open: boolean } | null> {
  const [link] = CODE.test(code) && picksAnywhere() ? ((await read(db.from("picks_links").select(LINK).eq("code", code).limit(1))) as Link[]) : []; if (!link) return null;
  const [[entity], shop] = await Promise.all([read(db.from("company_entities").select("id,name,business_group_id,is_active").eq("id", link.entity_id).limit(1)), shopOf(db, link.entity_id)]); if (!entity || !shop) return null;
  return { link, shop, b: { id: entity.id, name: shop.name, group: entity.business_group_id, business: link.business_id }, open: open(link) && entity.is_active !== false && picksOn(link.business_id) };
}
/** Her page, or null when there is no such link. Written field by field, so nothing else can slip out. */
export async function picksPage(code: string, db: DB = createSupabaseAdminClient()): Promise<PicksPage | null> {
  const found = await behind(db, code); if (!found) return null;
  const { link, b, shop } = found; if (!found.open) return { closed: true, shop: { name: shop.name, whatsapp: shop.whatsapp } };
  const items = await itemsOf(db, [link.id]), pieces = await piecesOf(db, b, link.location_id, items.map((i) => i.product_id));
  return { closed: false, code, shop: { name: shop.name, whatsapp: shop.whatsapp, address: shop.address }, video: link.video, today: indiaDay(new Date()), coming: coming(link), items: items.map((i) => {
    const p = pieces.get(i.product_id), state = stateOf(p?.here ?? 0, p?.elsewhere ?? 0);
    return { n: i.position, name: i.name, price: link.prices && p && state !== "gone" ? priceWords(p.price, p.from) : "", state, hearts: i.hearts, photo: p?.photo ? `/p/${code}/${i.position}-${p.photo.file.version}.jpg` : null };
  }) };
}
/** One photo of an open page: turned upright, made smaller, and without the place and time a phone writes in it. */
export async function picksPhoto(code: string, n: number, version: string, db: DB = createSupabaseAdminClient()): Promise<Buffer | null> {
  const found = await behind(db, code); if (!found?.open) return null;
  const item = (await itemsOf(db, [found.link.id])).find((i) => i.position === n), photo = item && (await piecesOf(db, found.b, found.link.location_id, [item.product_id])).get(item.product_id)?.photo; if (!photo || photo.file.version !== version) return null;
  const { data, error } = await db.storage.from(EVIDENCE_BUCKET).download(photo.file.path); if (error || !data) throw new AuthError("Try again later.", 503);
  return sharp(Buffer.from(await data.arrayBuffer()), { limitInputPixels: 80_000_000 }).rotate().resize({ width: 1080, height: 1440, fit: "inside", withoutEnlargement: true }).flatten({ background: "#ffffff" }).jpeg({ quality: 78, mozjpeg: true }).toBuffer();
}
/** A tap on her page. False when the page has closed. Who tapped is never known here. */
export async function answerPicks(code: string, answer: PicksAnswer, db: DB = createSupabaseAdminClient()): Promise<boolean> {
  const found = await behind(db, code); if (!found?.open) return false;
  if (answer.do === "coming") {
    const said: Coming = { day: answer.day ?? null, part: answer.part }; if (comingProblem(said, indiaDay(new Date()))) throw new AuthError("Choose a day from today.", 400);
    wrote(await db.from("picks_links").update({ coming_on: said.day, coming_part: said.part, coming_at: new Date().toISOString() }).eq("id", found.link.id)); return true;
  }
  if (answer.do === "heart" && !(Number.isInteger(answer.n) && answer.n >= 1 && answer.n <= MOST && typeof answer.on === "boolean")) throw new AuthError("That piece is not here.", 400);
  if (answer.do !== "heart" && answer.do !== "open") throw new AuthError("That is not possible here.", 400);
  const { data, error } = await db.rpc("picks_answer", answer.do === "open" ? { p_code: code, p_kind: "open" } : { p_code: code, p_kind: answer.on ? "heart" : "unheart", p_item: answer.n }); if (error) throw new AuthError("Try again.", 503);
  return data !== null;
}
