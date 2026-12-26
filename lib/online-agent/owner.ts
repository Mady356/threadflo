/** The owner's side: settings, the switch, and which ordered pieces came from a chat. Reads the store and never writes to it. */
import { ProviderError } from "@/lib/integrations/providers/store";
import { shopifyConfig, storeReader } from "@/lib/integrations/providers/shopify";
import { settle, TERMS, type Bought } from "./fees";
import { readBought } from "./orders";
import { cut, dayOf, monthStart, NotRight, said, settingsOf, storable, type Line } from "./rules";
import { SAMPLE_SETTINGS, SAMPLE_SHOP, sampleFloor, sampleShop } from "./sample";
import { answerShopper, database, outside, Refused, type Told } from "./server";
import { PRODUCT } from "./shop";
import { reply, type Model } from "./talk";
import { ownerView, type AgentRow, type ChatRow, type Rows, type SaleRow, type State } from "./view";

type DB = ReturnType<typeof database>;
const DAY = 86_400_000, AGENT = "shop,domains,live,settings,fee_share,fee_most,month_most,orders_to,orders_cursor,orders_at";
const got = <T,>(r: { data: T | null; error: unknown }): T => { if (r.error) throw new Refused("The online agent could not be opened. Try again.", 503, "down"); return r.data as T; };
const agentOf = async (db: DB, business: string) => got<AgentRow | null>(await db.from("online_agents").select(AGENT).eq("business_id", business).maybeSingle());

async function loadRows(business: string, now: number, db: DB): Promise<Rows> {
  const chats = (cols: string, options?: object) => db.from("online_agent_chats").select(cols, options).eq("business_id", business).eq("trial", false), month = new Date(now - 30 * DAY).toISOString(), starts = [monthStart(now), monthStart(now, 1)];
  const count = async (i: number, added: boolean) => { let q = chats("id", { count: "exact", head: true }).gte("opened_at", starts[i]); if (i) q = q.lt("opened_at", starts[0]); if (added) q = q.gt("adds", 0); const r = await q; got(r); return (r.count as number | null) ?? 0; };
  const [connection, agent, recent, wanted, waiting, settled, ever, ...n] = await Promise.all([
    // Named columns: the row also holds the store's tokens, which have no business here.
    db.from("provider_connections").select("account_id,account_name,granted_scope").eq("business_id", business).eq("provider", "shopify").maybeSingle(), agentOf(db, business),
    chats("id,opened_at,asks,adds,person,talk,wanted").gte("last_at", month).order("opened_at", { ascending: false }).limit(60), chats("wanted,opened_at").gte("opened_at", month).not("wanted", "is", null).limit(1000),
    db.from("online_agent_sales").select("*").eq("business_id", business).is("settled_at", null).limit(1000), db.from("online_agent_sales").select("*").eq("business_id", business).gte("settled_at", starts[1]).limit(2000),
    chats("id").limit(1), count(0, false), count(0, true), count(1, false), count(1, true),
  ]);
  return {
    connection: got(connection), agent, chats: got<ChatRow[]>(recent), wanted: got<Rows["wanted"]>(wanted), sales: [...got<SaleRow[]>(waiting), ...got<SaleRow[]>(settled)], ever: got<unknown[]>(ever).length > 0,
    counts: [{ chats: n[0], added: n[1] }, { chats: n[2], added: n[3] }],
  };
}
export const ownerState = async (business: string, now = Date.now(), db = database()): Promise<State> => ownerView(await loadRows(business, now, db), now, shopifyConfig().clientId);

const STORE = "query ThreadfloAgentStore { shop { myshopifyDomain primaryDomain { host } domainsPaginated(first: 15) { nodes { host } } } }";
export type Reader = Awaited<ReturnType<typeof storeReader>>;
/** Every address of the store, the main one first: a shop may have one for each country. They come from Shopify, never from what was typed. */
export async function addresses(reader: Reader) {
  const { shop } = await reader.query<{ shop: { myshopifyDomain: string; primaryDomain: { host: string }; domainsPaginated: { nodes: { host: string }[] } } }>(STORE);
  if (shop.myshopifyDomain !== reader.shop) throw new ProviderError("Shopify answered for a different store. Connect again.", "shop_mismatch", 403);
  return [...new Set([shop.primaryDomain.host, ...shop.domainsPaginated.nodes.map((d) => d.host), reader.shop].map((h) => h.toLowerCase()))].slice(0, 20);
}
/** Saves what the owner typed. The store comes from the shop's own connection, so an agent can never be set up on somebody else's. */
export async function saveAgent(business: string, input: { settings?: unknown; limit?: unknown }, db = database(), read: (business: string) => Promise<Reader> = storeReader) {
  const settings = settingsOf(input.settings), limit = Number(input.limit);
  if (!Number.isInteger(limit) || limit < 500 || limit > 100_000) throw new NotRight("The monthly limit should be between 500 and 1,00,000 rupees. To pay nothing, turn the agent off.");
  const reader = await read(business), row = { shop: reader.shop, domains: await addresses(reader), settings, month_most: limit * 100, updated_at: new Date().toISOString() }, old = await agentOf(db, business), moved = old && old.shop !== row.shop;
  // The share and the most for one piece stay what this shop was told when it was set up.
  const { error } = old ? await db.from("online_agents").update({ ...row, ...(moved ? { live: false, orders_to: null, orders_cursor: null } : {}) }).eq("business_id", business) : await db.from("online_agents").insert({ business_id: business, ...row, fee_share: TERMS.share, fee_most: TERMS.most });
  if (error?.code === "23505") throw new Refused("Another Threadflo business already runs the agent on this store.", 409, "taken");
  got({ data: null, error });
  // The old store can no longer be read, so nobody can say whether its last pieces were kept. They bring no fee.
  if (moved) got({ data: null, error: (await db.from("online_agent_sales").update({ state: "not_kept", why: "too_late", settled_at: new Date().toISOString() }).eq("business_id", business).is("settled_at", null)).error });
}
export async function setLive(business: string, live: boolean, db = database()) {
  const rows = got<unknown[]>(await db.from("online_agents").update({ live, updated_at: new Date().toISOString() }).eq("business_id", business).select("shop"));
  if (!rows.length) throw new Refused("Set the agent up first.", 409, "not_set");
}
/** The owner asking their own agent. It answers from the real store, and is never counted or charged. */
export async function tryAgent(business: string, say: string, chat?: string) {
  const agent = await agentOf(database(), business);
  if (!agent) throw new Refused("Save the agent's settings first.", 409, "not_set");
  return answerShopper({ shop: agent.shop, say, chat, host: "", ip: "owner", trial: business });
}
const EXAMPLES = 100, tried = new Map<string, number>();
/**
 * The owner asking the example shop, which needs no store of their own. The AI and every check are the real ones; the pieces are
 * made up. Nothing is stored, so the page sends back what was said, and each server counts how many a business asked today.
 */
export async function tryExample(business: string, input: { say?: unknown; talk?: unknown }, now = Date.now(), model: () => Model = () => outside().model("online-agent:example")): Promise<Told> {
  const say = said(input.say), today = dayOf(now), key = `${business} ${today}`, asked = tried.get(key) ?? 0; if (!say) throw new Refused("Type a message first.", 400, "empty");
  if (asked >= EXAMPLES) throw new Refused("That is enough examples for one day. It works again tomorrow.", 429, "slow");
  for (const k of tried.keys()) if (!k.endsWith(today)) tried.delete(k); tried.set(key, asked + 1);
  const talk = (Array.isArray(input.talk) ? input.talk : []).slice(-12).map((l: Partial<Line> | null): Line => ({ who: l?.who === "agent" ? "agent" : "shopper", text: cut(String(l?.text ?? ""), 600), at: new Date(now).toISOString(), pieces: (Array.isArray(l?.pieces) ? l.pieces : []).filter((p) => PRODUCT.test(String(p?.id))).slice(0, 3).map((p) => ({ id: p.id, title: cut(String(p.title), 120), price: cut(String(p.price), 40) })) }));
  const r = await reply({ say, talk, shopName: SAMPLE_SHOP, settings: SAMPLE_SETTINGS, now }, { model: model(), shop: sampleShop(), floor: sampleFloor }, AbortSignal.timeout(27_000)).catch((e) => { if (e instanceof Refused) throw e; throw new Refused("I could not answer just now. Try again.", 503, "down"); });
  return { chat: "example", ref: "example", say: r.text, pieces: r.pieces, choices: r.choices, whatsapp: null };
}
/** Reads the store's changed orders, then settles what is due. If the reading runs out of time nothing is settled, because a return may be in the part not read. Says whether there was anything to read. */
export async function readSales(business: string, now = Date.now(), db = database(), read: (business: string) => Promise<Reader> = storeReader, budget = 40_000) {
  const agent = await agentOf(db, business); if (!agent) return false;
  const reader = await read(business); if (reader.shop !== agent.shop) return false;
  // A new web address would otherwise leave a button that answers nobody.
  got({ data: null, error: (await db.from("online_agents").update({ domains: await addresses(reader) }).eq("business_id", business)).error });
  const first = got<{ opened_at: string }[]>(await db.from("online_agent_chats").select("opened_at").eq("business_id", business).eq("trial", false).order("opened_at").limit(1))[0];
  if (!first || !reader.scopes.includes("read_orders")) return false;
  const since = agent.orders_to ?? first.opened_at, { bought, upTo, cursor } = await readBought(reader.query, { since, cursor: agent.orders_cursor }, Date.now() + budget), all = new Map<string, Bought>();
  if (!cursor) for (const s of got<SaleRow[]>(await db.from("online_agent_sales").select("*").eq("business_id", business).is("settled_at", null).limit(1000)))
    all.set(s.line_id, { ref: "", line: s.line_id, order: s.order_id, name: s.order_name, product: "", title: s.title, orderedAt: s.ordered_at, sentAt: s.sent_at, quantity: s.quantity, kept: s.kept, each: s.each_paise, paid: s.paid, returning: s.coming_back, cancelled: s.cancelled });
  for (const b of bought) all.set(b.line, b);
  const rows = storable([...all.values()].map((b) => settle(b, now, { share: agent.fee_share, most: agent.fee_most }, cursor === null)));
  got({ data: null, error: (await db.rpc("online_agent_settle", { p_business: business, p_rows: rows, p_month: monthStart(now), p_now: new Date(now).toISOString(), p_orders_to: cursor ? agent.orders_to : upTo, p_cursor: cursor })).error });
  return true;
}
/** Once a day: old chats are deleted for every shop, then each shop's orders are read. A shop that cannot be read does not hold up the next. */
export async function daily(shops: string[], now = Date.now(), db = database(), read: (business: string) => Promise<Reader> = storeReader) {
  const cleaned = !(await db.rpc("online_agent_daily", { p_day: dayOf(now) })).error; let sales = 0;
  for (const business of shops) try { if (await readSales(business, now, db, read, 100_000)) sales += 1; } catch (e) { console.error("online agent, daily:", (e as Error).message); }
  return { cleaned, shops: shops.length, read: sales };
}
/** Shopify was disconnected: the agent goes off, and what shoppers wrote is deleted now. A database without the agent has nothing to forget. */
export async function forgetAgent(business: string, db = database()) { const { error } = await db.rpc("online_agent_stop", { p_business: business }); if (error && !["PGRST202", "42883"].includes(error.code)) console.error("online agent, disconnect:", error.code); }
