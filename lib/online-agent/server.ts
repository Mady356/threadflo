/** What a shopper's browser can reach. Everything it sends is doubted: the store, the chat and every limit are checked in the database, in one step. */
import { createHash, randomBytes, randomInt } from "node:crypto";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { appUrl } from "@/lib/marketing";
import { saleableUnit } from "@/lib/threadflo/retail-workflow";
import { openaiModel } from "./model";
import { agentShops } from "./release";
import { dayOf, hostOf, MOST, said, storable, waLink, type Line, type Settings } from "./rules";
import { PRODUCT, shopifyShop, type Place, type Shop } from "./shop";
import { reply, Unanswered, type Card, type Floor, type Model, type OnFloor, type Reply } from "./talk";

/** The generated types do not know these tables yet. */
type DB = any;
export const database = (): DB => createSupabaseAdminClient();
export class Refused extends Error { constructor(message: string, readonly status: number, readonly code: string) { super(message); } }
const NO: Record<string, [number, string]> = {
  off: [404, "This assistant is not available right now."],
  busy: [409, "One moment, still answering your last message."], slow: [429, "That is a lot of messages for one day. The shop can still help you."], resting: [429, "The assistant is resting for today. The shop can still help you."],
};
const refuse = (code: string): never => { const [status, message] = NO[code] ?? [503, "I could not answer just now. Try again."]; throw new Refused(message, status, code); };
export const hashOf = (key: string) => createHash("sha256").update(`online-agent:${key}`).digest("hex");
const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";
const newRef = () => Array.from({ length: 12 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
/** One home or phone. An IPv6 home owns a whole /64, so only its first half counts, written out in full. */
export function visitorOf(ip: string | null) {
  const v = (ip ?? "").split(",")[0].trim().toLowerCase(); if (!v.includes(":")) return v || "unknown";
  const [left, right] = v.split("::"), head = left ? left.split(":") : [], tail = right ? right.split(":") : [];
  return [...head, ...(right === undefined ? [] : Array(Math.max(0, 8 - head.length - tail.length)).fill("0")), ...tail].slice(0, 4).map((h) => h.replace(/^0+(?=.)/, "")).join(":");
}

const same = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim().toLowerCase();
/**
 * Whether a piece is the size (or colour) Shopify is selling. One Threadflo item can hold several sizes, written on each piece,
 * so the owner's match alone is not enough. A piece is what its own label says, or else what its item says. With neither, nobody
 * knows its size, and it is not counted for one. Sell refuses the wrong size by the same rule (pieceMatchesRequested).
 */
const fits = (piece: unknown, item: unknown, option: unknown) => { const p = same(piece), i = same(item), o = same(option); return p ? p === i || p === o || (!i && !o) : !o || Boolean(i); };
const optionOf = (options: Record<string, string>, name: RegExp) => Object.entries(options).find(([k]) => name.test(k))?.[1];
/** Pieces free to sell for each size the owner has matched to a Threadflo item. A match Shopify has since changed is not used, and a piece with a karigar or on its way is not in the shop. */
export function floorOf(db: DB, business: string, shop: string): Floor {
  const here = { business_id: business, provider: "shopify", provider_account_id: shop }, got = <T,>(r: { data: T | null; error: unknown }): T => { if (r.error || !r.data) throw Error("Stock could not be read"); return r.data; };
  return async (products) => {
    const out = new Map<string, OnFloor[]>(); if (!products.length) return out;
    const seen = got<{ external_variant_id: string; external_product_id: string; options: Record<string, string>; fingerprint: string }[]>(await db.from("channel_variant_observations").select("external_variant_id,external_product_id,options,fingerprint").match(here).is("deleted_at", null).in("external_product_id", products));
    if (!seen.length) return out;
    const matched = got<{ external_variant_id: string; product_id: string; decided_fingerprint: string }[]>(await db.from("channel_variant_mappings").select("external_variant_id,product_id,decided_fingerprint").match({ ...here, decision: "confirmed" }).in("external_variant_id", seen.map((v) => v.external_variant_id)));
    const items = new Map(matched.map((m) => [m.external_variant_id, m])), ids = [...new Set(matched.map((m) => m.product_id))]; if (!ids.length) return out;
    const group = (await db.from("business_groups").select("id").or(`auth_business_id.eq.${business},id.eq.${business}`).maybeSingle()).data?.id ?? business;
    const [stock, known] = await Promise.all([db.rpc("sales_catalogue_stock_summary", { p_group: group, p_products: ids }), db.from("products").select("id,color,metadata").eq("business_group_id", group).in("id", ids)]);
    const units = got<{ product_id: string; location_id: string; status: string; quantity: unknown; metadata: Record<string, unknown> }[]>(stock), facts = new Map(got<{ id: string; color: string | null; metadata: Record<string, unknown> | null }[]>(known).map((p) => [p.id, { size: p.metadata?.size, colour: p.metadata?.colour || p.color }]));
    const places = [...new Set(units.map((u) => u.location_id).filter(Boolean))], away = new Set(places.length ? got<{ id: string }[]>(await db.from("inventory_locations").select("id").in("id", places).in("location_type", ["external_party", "transit"])).map((l) => l.id) : []);
    for (const v of seen) {
      const m = items.get(v.external_variant_id); if (m?.decided_fingerprint !== v.fingerprint) continue;
      const item = facts.get(m.product_id), size = optionOf(v.options, /\bsizes?\b/), colour = optionOf(v.options, /\bcolou?rs?\b/);
      const pieces = units.filter((u) => u.product_id === m.product_id && saleableUnit(u) && !away.has(u.location_id) && fits(u.metadata?.pieceSize || u.metadata?.size, item?.size, size) && fits(u.metadata?.pieceColour, item?.colour, colour)).reduce((n, u) => n + Number(u.quantity), 0);
      // "Default Title" is what Shopify calls the only choice of a piece without sizes, like a saree.
      out.set(v.external_product_id, [...(out.get(v.external_product_id) ?? []), { variant: v.external_variant_id, label: Object.values(v.options).filter((o) => o !== "Default Title").join(" / ") || "One size", pieces }]);
    }
    return out;
  };
}
export type Outside = { db: DB; model: (label: string) => Model; shop: (domain: string, place: Place, signal: AbortSignal) => Shop; floor: (business: string, shop: string) => Floor };
export function outside(db = database()): Outside {
  // Its own key, with its own monthly limit at OpenAI. The app's other key also reads bills, and a flood of strangers must not use that up.
  const key = process.env.THREADFLO_ONLINE_AGENT_KEY?.trim();
  return {
    db, floor: (business, shop) => floorOf(db, business, shop),
    model: (label) => { if (!key) return refuse("down"); return openaiModel({ key, label }); },
    shop: (domain, place, signal) => shopifyShop({ domain, place, signal, profile: appUrl("/api/shop-chat/profile") }),
  };
}

export type Asked = { shop: string; chat?: string; say: string; product?: string | null; place?: Place; host: string; ip: string; /** The owner trying it, by business id. */ trial?: string };
export type Told = { chat: string; ref: string; say: string; pieces: Card[]; choices: string[]; whatsapp: string | null };
export async function answerShopper(ask: Asked, out = outside(), now = Date.now()): Promise<Told> {
  const on = ask.trial ? [ask.trial] : agentShops(), say = said(ask.say), day = dayOf(now), base = { p_on: on, p_host: ask.host, p_trial: Boolean(ask.trial), p_ip: ask.ip, p_day: day, p_most: MOST };
  if (!on.length) refuse("off");
  if (!say) throw new Refused("Type a message first.", 400, "empty");
  const call = async (name: string, args: object) => { const { data, error } = await out.db.rpc(name, args); if (error) { console.error("online agent:", name, error.code ?? ""); refuse("down"); } return data; };
  let key = ask.chat ?? "", got = key ? await call("online_agent_ask", { ...base, p_key_hash: hashOf(key) }) : { no: "ended" };
  // A first message, a chat left for a day or one that grew too long: a new chat starts by itself.
  if (got.no === "ended" || got.no === "long") {
    key = randomBytes(24).toString("base64url");
    const opened = await call("online_agent_open", { ...base, p_shop: ask.shop, p_key_hash: hashOf(key), p_ref: newRef() });
    got = opened.no ? opened : await call("online_agent_ask", { ...base, p_key_hash: hashOf(key) });
  }
  if (got.no) refuse(got.no);
  const chat = got as { chat: string; ref: string; talk: Line[]; business: string; shop: string; domains: string[]; settings: Settings; called: string | null };
  const line = (who: Line["who"], text: string, pieces?: Line["pieces"]): Line => ({ who, text, at: new Date(now).toISOString(), ...(pieces?.length ? { pieces } : {}) });
  /** The cost has to be counted even when the words cannot be stored, or the day's limit would not hold. */
  const note = async (lines: Line[], more: { shown?: string[]; wanted?: unknown; person?: boolean; cost: number }) => {
    const args = { p_chat: chat.chat, p_lines: storable(lines), p_shown: more.shown ?? [], p_wanted: storable(more.wanted ?? null), p_person: more.person ?? false, p_cost: more.cost, p_hold: MOST.hold, p_day: day };
    const { error } = await out.db.rpc("online_agent_said", args); if (!error) return;
    console.error("online agent: words not stored", error.code ?? ""); const again = await out.db.rpc("online_agent_said", { ...args, p_lines: [], p_wanted: null }); if (again.error) console.error("online agent: cost not stored", again.error.code ?? "");
  };
  let r: Reply;
  try {
    const signal = AbortSignal.timeout(27_000), product = ask.product && PRODUCT.test(ask.product) ? ask.product : null;
    r = await reply({ say, talk: chat.talk, product, shopName: chat.called || chat.settings.name, settings: chat.settings, now }, { model: out.model(`online-agent:${chat.business}`), shop: out.shop(chat.domains[0], ask.place ?? {}, signal), floor: out.floor(chat.business, chat.shop) }, signal);
  } catch (e) {
    // The chat is freed and what it cost is counted, so a bad minute at the AI provider neither blocks a shopper nor hides a cost.
    await note([line("shopper", say)], { cost: e instanceof Unanswered ? e.cost : 0 });
    if (e instanceof Refused) throw e;
    if (!(e instanceof Unanswered)) console.error("online agent:", (e as Error).message);
    return refuse("down");
  }
  if (r.stopped.length) console.warn("online agent: a reply was held back:", r.stopped.join(","));
  await note([line("shopper", say), line("agent", r.text, r.pieces.map((p) => ({ id: p.id, title: p.title, price: p.price })))], { shown: r.pieces.map((p) => p.id), wanted: r.wanted, person: r.person, cost: r.cost });
  const about = r.pieces[0]?.title ?? chat.talk.flatMap((l) => l.pieces ?? []).pop()?.title;
  return { chat: key, ref: chat.ref, say: r.text, pieces: r.pieces, choices: r.choices, whatsapp: r.person ? waLink(chat.settings.whatsapp, about ? `Hi, I was looking at "${about}" on your website.` : "Hi, I have a question about your website.") : null };
}
export async function pieceAdded(ask: { chat: string; host: string }, db = database()) { const on = agentShops(); if (on.length) await db.rpc("online_agent_added", { p_on: on, p_host: ask.host, p_key_hash: hashOf(ask.chat) }); }
export async function agentCard(shop: string, db = database()): Promise<{ on: false } | { on: true; name: string; whatsapp: string | null }> {
  const on = agentShops(); if (!on.length) return { on: false };
  const { data } = await db.rpc("online_agent_card", { p_on: on, p_shop: shop });
  return data?.name ? { on: true, name: data.name, whatsapp: waLink(data.whatsapp ?? "", "Hi, I have a question about your website.") } : { on: false };
}
