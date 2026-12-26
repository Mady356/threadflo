/**
 * Asking for a piece that is sold out: what a shopper's browser can reach, and the owner's side of it. Every check on a shopper is
 * made in the database, in one step. The store is read and never written to, and nobody is messaged from here.
 */
import { createHash, randomBytes } from "node:crypto";
import { shopifyConfig, storeReader } from "@/lib/integrations/providers/shopify";
import { emptyOrder, type ProductionOrder } from "@/lib/production/orders";
import { ASK, isBySize, itemLine, named, shopperPhone, soldOutView, VARIANT, waitingIn, wanted, worthSaying, type Facts, type Row, type ShopRow, type Size, type SoldOut } from "./asks";
import { addresses, type Reader } from "./owner";
import { agentShops } from "./release";
import { cut, dayOf, NotRight, storable } from "./rules";
import { database, floorOf, Refused } from "./server";

type DB = ReturnType<typeof database>;
type Read = (business: string) => Promise<Reader>;
const NO: Record<string, [number, string]> = {
  off: [404, "This is not available right now."], stopped: [409, "The shop is not making this one again."],
  slow: [429, "That is enough for one day. The shop can still help you."], resting: [429, "That is enough for one day. The shop can still help you."],
};
const refuse = (code: string): never => { const [status, message] = NO[code] ?? [503, "That did not work. Try again."]; throw new Refused(message, status, NO[code] ? code : "down"); };
export const askHash = (key: string) => createHash("sha256").update(`sold-out:${key}`).digest("hex");
/** A database that has not had this part's update yet has nothing to say. Everything else that goes wrong is a fault. */
export const notThere = (error: { code?: string } | null) => ["PGRST202", "PGRST205", "42883", "42P01"].includes(error?.code ?? "");
/** Shopify normally answers in under a second. Nobody waits long for one that does not. */
const within = <T,>(ms: number, work: () => Promise<T>) => new Promise<T>((yes, no) => { const late = setTimeout(() => no(Error("Shopify took too long")), ms); work().then(yes, no).finally(() => clearTimeout(late)); });

const gid = (kind: "Product" | "ProductVariant", n: string) => `gid://shopify/${kind}/${n}`, numberOf = (id: string) => /(\d+)$/.exec(id)?.[1] ?? "";
const SIZES = "query ThreadfloSoldOut($ids: [ID!]!) { nodes(ids: $ids) { ... on ProductVariant { id title availableForSale inventoryQuantity selectedOptions { name } product { id title handle hasOnlyDefaultVariant } } } }";
type Node = { id?: string; title: string; availableForSale: boolean; inventoryQuantity: number | null; selectedOptions: { name: string }[]; product: { id: string; title: string; handle: string; hasOnlyDefaultVariant: boolean } } | null;
const AT_ONCE = 50, FRESH = 5 * 60_000, DAY = 86_400_000;
/** The names, and whether each is on sale again, as the shop's own Shopify has them now. A size this store does not have is left out. */
async function readSizes(reader: Reader, variants: string[]): Promise<Size[]> {
  const found: Size[] = [];
  for (let at = 0; at < variants.length; at += AT_ONCE) {
    const { nodes } = await reader.query<{ nodes: Node[] }>(SIZES, { ids: variants.slice(at, at + AT_ONCE).map((v) => gid("ProductVariant", v)) });
    for (const n of nodes) if (n?.id) found.push({
      variant: numberOf(n.id), product: numberOf(n.product.id), handle: cut(n.product.handle, 255), title: cut(n.product.title, 200), choice: n.product.hasOnlyDefaultVariant ? "" : cut(n.title, 120),
      bySize: isBySize(n.selectedOptions.map((o) => o.name)), onSale: n.availableForSale, pieces: Number.isInteger(n.inventoryQuantity) ? n.inventoryQuantity : null,
    });
  }
  return found;
}

/** For the store's own pages: it is on here, and the sizes and whole pieces it is not making again. Null when it is off. */
export async function soldOutCard(shop: string, db: DB = database()): Promise<{ stopped: string[]; whole: string[] } | null> {
  const on = agentShops(); if (!on.length) return null;
  const { data, error } = await db.rpc("sold_out_card", { p_on: on, p_shop: shop });
  if (error && !notThere(error)) console.error("sold out, card:", error.code ?? "");
  return data ?? null;
}
type Here = { shop: string; variant: string; host: string; ip: string };
type With = { db?: DB; read?: Read; now?: number };
/** One step of a shopper. A size met for the first time is looked up at the shop's own Shopify before anything is written about it. */
async function step(name: string, here: Here, more: object, { db = database(), read = storeReader, now = Date.now() }: With) {
  const on = agentShops(); if (!on.length) refuse("off");
  const ask = async (): Promise<string | null> => {
    const { data, error } = await db.rpc(name, { p_on: on, p_shop: here.shop, p_host: here.host, p_variant: here.variant, p_ip: here.ip, p_day: dayOf(now), p_most: ASK, ...more });
    if (error) { console.error("sold out:", name, error.code ?? ""); refuse("down"); } return data;
  };
  let no = await ask();
  if (no?.startsWith("new ")) { // Followed by the business, which stays on this side.
    const business = no.slice(4), found = await within(6_000, async () => { const reader = await read(business); return reader.shop === here.shop ? readSizes(reader, [here.variant]) : []; }).catch((e: Error) => { console.error("sold out, Shopify:", e.message); return refuse("down"); });
    if (!found.length) refuse("off");
    const { error } = await db.rpc("sold_out_add", { p_business: business, p_size: storable(found[0]) }); if (error) { console.error("sold out, new size:", error.code ?? ""); refuse("down"); }
    no = await ask();
  }
  if (no) refuse(no);
}
/** One sold out size was picked, or its page was opened with nothing picked. Only a number goes up. */
export const tapped = (here: Here, open = false, at: With = {}) => step("sold_out_tap", here, { p_open: open }, at);
/** A shopper leaves her number. The key stays in her browser, and is the only way to take the number back. */
export async function askFor(here: Here & { phone: unknown }, at: With = {}) {
  const phone = shopperPhone(here.phone), key = randomBytes(24).toString("base64url");
  await step("sold_out_ask", here, { p_phone: phone, p_key_hash: askHash(key) }, at);
  return { key };
}
/** Works for as long as the number is kept, whether or not the shop still has this on. */
export async function takeBack(key: string, db: DB = database()) { const { error } = await db.rpc("sold_out_take_back", { p_key_hash: askHash(key) }); if (error) refuse("down"); }
/** Whether the number left with this key is still here. Her page asks, so it never says the shop has a number that is gone. */
export async function stillKept(key: string, db: DB = database()): Promise<boolean> { const { data, error } = await db.rpc("sold_out_kept", { p_key_hash: askHash(key) }); if (error) refuse("down"); return data === true; }

const got = <T,>(r: { data: T | null; error: { code?: string } | null }): T => { if (r.error) throw notThere(r.error) ? new Refused("This is not available yet.", 404, "off") : new Refused("That could not be opened. Try again.", 503, "down"); return r.data as T; };
const SHOP_ROW = "shop,domains,live,used_at", shopRowOf = async (db: DB, business: string) => got<ShopRow | null>(await db.from("sold_out_shops").select(SHOP_ROW).eq("business_id", business).maybeSingle());
type Shop = { rows: Row[]; shopRow: ShopRow | null; connection: { account_id: string; account_name: string | null } | null; stale: boolean };
/** Everything asked for at one shop, with today's names and stock. If Shopify cannot be read, the last known ones are used and the page says so. Without `read` Shopify is not asked. */
async function load(business: string, now: number, db: DB, read: Read | null, only?: string[]): Promise<Shop> {
  const [link, kept, board] = await Promise.all([
    // Named columns: the row also holds the store's tokens, which have no business here.
    db.from("provider_connections").select("account_id,account_name").eq("business_id", business).eq("provider", "shopify").maybeSingle(), shopRowOf(db, business), db.rpc("sold_out_board", { p_business: business, p_day: dayOf(now) }),
  ]);
  // Connected to another store since: what was asked at the old one is not this store's, and it can be switched on afresh.
  const connection = got<Shop["connection"]>(link), shopRow = connection && kept?.shop === connection.account_id ? kept : null, rows = shopRow ? got<Row[]>(board).filter((r) => !only || only.includes(r.variant)) : [];
  // Nobody waits for a size that was given up or that Shopify no longer has, so once a day is enough for those.
  const due = read ? rows.filter((r) => now - Date.parse(r.readAt) > (r.missing || r.stopped ? DAY : FRESH)) : []; let stale = false;
  if (read && due.length) try {
    const found = await within(8_000, async () => readSizes(await read(business), due.map((r) => r.variant))), by = new Map(found.map((s) => [s.variant, s]));
    for (const r of due) { const s = by.get(r.variant); if (s) Object.assign(r, s, { missing: false }); else Object.assign(r, { missing: true, onSale: false, pieces: null }); }
    const { error } = await db.rpc("sold_out_read", { p_business: business, p_asked: due.map((r) => r.variant), p_found: storable(found) }); if (error) console.error("sold out, names not kept:", error.code ?? "");
  } catch (e) { stale = true; console.error("sold out, Shopify:", (e as Error).message); }
  return { rows, shopRow, connection, stale };
}
export async function soldOutState(business: string, now = Date.now(), db: DB = database(), read: Read = storeReader): Promise<SoldOut> {
  // What is too old is deleted here too, so the promise made to a shopper does not hang on the daily run alone.
  await db.rpc("sold_out_clean", { p_business: business, p_day: dayOf(now) });
  const [shop, today] = await Promise.all([load(business, now, db, read), db.from("sold_out_days").select("asks").match({ business_id: business, day: dayOf(now), who: "" }).maybeSingle()]);
  return soldOutView({ ...shop, clientId: shopifyConfig().clientId, full: (today.data?.asks ?? 0) >= ASK.dayAsks });
}
/** For the chat's own page: whether this is on, and how many are waiting. The page goes without it when the database has not had its update. */
export async function soldOutBrief(business: string, now = Date.now(), db: DB = database()): Promise<{ live: boolean; waiting: number }> { const { live, waiting } = soldOutView(await load(business, now, db, null)); return { live, waiting }; }
/** The store comes from the shop's own connection, so this can never be switched on for somebody else's. */
export async function setSoldOut(business: string, live: boolean, db: DB = database(), read: Read = storeReader) {
  let old = await shopRowOf(db, business); const updated_at = new Date().toISOString();
  if (!live) { if (old) got(await db.from("sold_out_shops").update({ live: false, updated_at }).eq("business_id", business)); return; }
  const row = await within(20_000, async () => { const reader = await read(business); return { shop: reader.shop, domains: await addresses(reader), live: true, updated_at }; });
  // Another store now: what was asked for at the old one means nothing here.
  if (old && old.shop !== row.shop) { got(await db.rpc("sold_out_stop", { p_business: business })); old = null; }
  const { error } = old ? await db.from("sold_out_shops").update(row).eq("business_id", business) : await db.from("sold_out_shops").insert({ business_id: business, ...row });
  if (error?.code === "23505") throw new Refused("Another Threadflo business already uses this store.", 409, "taken");
  got({ data: null, error });
}
const variantOf = (value: unknown) => { const v = String(value ?? ""); if (!VARIANT.test(v)) throw new NotRight("That piece could not be found."); return v; };
/** "Not making it again", in this size or in any: its numbers are deleted, and the box is gone from the store's page within a minute or two. */
export async function giveUp(business: string, variant: unknown, stopped: boolean, whole = false, db: DB = database()) { got(await db.rpc("sold_out_give_up", { p_business: business, p_variant: variantOf(variant), p_stopped: stopped, p_whole: whole })); }
/** The owner opened WhatsApp for this person, and the piece is on the store again. Whether they pressed send there, nobody here can know. */
export async function markMessaged(business: string, id: unknown, db: DB = database()) { if (!/^[0-9a-f-]{36}$/.test(String(id))) throw new NotRight("That could not be found."); got(await db.rpc("sold_out_messaged", { p_business: business, p_id: id })); }

type Match = { variant: string; item: string };
/** Sizes the owner has matched to a Threadflo item. A match Shopify has since changed is not used. */
async function matches(db: DB, business: string, shop: string, by: { variants: string[] } | { items: string[] }): Promise<Match[]> {
  const here = { business_id: business, provider: "shopify", provider_account_id: shop }, [column, ids] = "variants" in by ? ["external_variant_id", by.variants.map((v) => gid("ProductVariant", v))] : ["product_id", by.items]; if (!ids.length) return [];
  const { data: decided, error } = await db.from("channel_variant_mappings").select("external_variant_id,product_id,decided_fingerprint").match({ ...here, decision: "confirmed" }).in(column, ids); if (error || !decided?.length) return [];
  const { data: seen } = await db.from("channel_variant_observations").select("external_variant_id,fingerprint").match(here).is("deleted_at", null).in("external_variant_id", decided.map((d: { external_variant_id: string }) => d.external_variant_id)), now = new Map((seen ?? []).map((s: { external_variant_id: string; fingerprint: string }) => [s.external_variant_id, s.fingerprint]));
  return decided.filter((d: { external_variant_id: string; decided_fingerprint: string }) => now.get(d.external_variant_id) === d.decided_fingerprint).map((d: { external_variant_id: string; product_id: string }) => ({ variant: numberOf(d.external_variant_id), item: d.product_id }));
}
const groupOf = async (db: DB, business: string): Promise<string> => (await db.from("business_groups").select("id").or(`auth_business_id.eq.${business},id.eq.${business}`).maybeSingle()).data?.id ?? business;
const whole = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
/** What Threadflo knows about the matched item. Null when nothing is matched: then the page shows only what was asked for. */
export async function factsFor(business: string, variant: unknown, db: DB = database()): Promise<Facts | null> {
  const v = variantOf(variant), row = await shopRowOf(db, business); if (!row) return null;
  const [match] = await matches(db, business, row.shop, { variants: [v] }); if (!match) return null;
  const { data: piece } = await db.from("sold_out_pieces").select("product_id,choice").eq("business_id", business).eq("variant_id", v).maybeSingle(), group = await groupOf(db, business);
  const [facts, floor, item] = await Promise.all([
    db.rpc("sold_out_facts", { p_business: business, p_group: group, p_product: match.item }), piece?.product_id ? floorOf(db, business, row.shop)([gid("Product", piece.product_id)]).catch(() => null) : null,
    db.from("products").select("metadata").eq("business_group_id", group).eq("id", match.item).maybeSingle(),
  ]);
  if (facts.error || !facts.data) return null;
  const f = facts.data as { entity: string; planned: unknown; making: unknown; unsaid: unknown; made: { pieces: unknown; began: string | null; done: string | null } | null; bought: { pieces: unknown; day: string | null; supplier: string | null } | null };
  const began = Date.parse(f.made?.began ?? ""), done = Date.parse(f.made?.done ?? ""), days = done >= began ? Math.max(1, Math.round((done - began) / DAY)) : null;
  return {
    item: match.item, entity: f.entity, shop: floor?.get(gid("Product", piece?.product_id ?? ""))?.find((o) => numberOf(o.variant) === v)?.pieces ?? null, planned: whole(f.planned), making: whole(f.making), unsaid: whole(f.unsaid), allSizes: Boolean(piece?.choice) && !item.data?.metadata?.size,
    made: f.made ? { pieces: whole(f.made.pieces), days } : null, bought: f.bought ? { pieces: whole(f.bought.pieces), day: f.bought.day, supplier: f.bought.supplier } : null,
  };
}
/** The one line on an item's own page, for the item and its sizes. Null when nobody asked, and then the page shows nothing. */
export async function itemAsked(business: string, item: string, now = Date.now(), db: DB = database(), read: Read = storeReader): Promise<{ line: string; variant: string } | null> {
  if (!/^[0-9a-f-]{36}$/.test(item)) throw new NotRight("That item could not be found.");
  const row = await shopRowOf(db, business); if (!row) return null;
  const { data: family } = await db.from("products").select("id").eq("business_group_id", await groupOf(db, business)).or(`id.eq.${item},parent_product_id.eq.${item}`).limit(300);
  const found = await matches(db, business, row.shop, { items: (family ?? []).map((p: { id: string }) => p.id) }); if (!found.length) return null;
  const { rows } = await load(business, now, db, read, found.map((m) => m.variant)), line = itemLine(rows), first = rows.find(worthSaying);
  return line && first ? { line, variant: first.variant } : null;
}
/** "Make more": a production order, filled in and not saved. It has no karigar, rate or date; the owner adds those and saves it, or does not. */
export async function planFor(business: string, input: { variant?: unknown; entity?: unknown }, now = Date.now(), db: DB = database(), read: Read = storeReader): Promise<ProductionOrder> {
  const v = variantOf(input.variant), entity = String(input.entity ?? ""); if (!/^[0-9a-f-]{36}$/.test(entity)) throw new NotRight("Choose a branch first.");
  const { rows: [row] } = await load(business, now, db, read, [v]); if (!row) throw new NotRight("That piece could not be found.");
  // When nobody said which size, the order names none, and the owner chooses.
  const facts = await factsFor(business, v, db), waiting = waitingIn(row), { choice, words } = wanted(row), one = facts?.entity === entity && (choice || !row.choice || facts.allSizes), said = [waiting ? `${waiting} waiting` : "", words].filter(Boolean).join(", ");
  return { ...emptyOrder(entity), items: [{ id: crypto.randomUUID(), description: cut(named({ ...row, choice }), 500), ...(one ? { productId: facts.item } : {}), quantity: Math.max(1, waiting), unit: "pcs", instructions: { text: `Asked for online: ${said || "sold out"}.`, version: 1, attachmentIds: [] } }] };
}
/** Shopify was disconnected: every number, count and name goes now. */
export async function forgetAsks(business: string, db: DB = database()) { const { error } = await db.rpc("sold_out_stop", { p_business: business }); if (error && !notThere(error)) console.error("sold out, disconnect:", error.code ?? ""); }
/** Once a day, for every shop: old numbers and counts are deleted. A database that has not had this part's update has nothing to clean. */
export async function cleanAsks(now = Date.now(), db: DB = database()) { const { error } = await db.rpc("sold_out_daily", { p_day: dayOf(now) }); return !error || notThere(error); }
/** Once a day: a shop's new web address is learnt, or its page would go on showing a box that answers nobody. */
export async function freshAddresses(shops: string[], db: DB = database(), read: Read = storeReader) {
  for (const business of shops) try {
    const row = await shopRowOf(db, business); if (!row?.live) continue;
    const domains = await within(15_000, async () => { const reader = await read(business); return reader.shop === row.shop ? addresses(reader) : row.domains; });
    got(await db.from("sold_out_shops").update({ domains }).eq("business_id", business));
  } catch (e) { if (!(e instanceof Refused && e.code === "off")) console.error("sold out, addresses:", (e as Error).message); } // "off": the database has not had this part's update.
}
