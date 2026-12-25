/** The owner's side: settings, the switch, and which ordered pieces came from a chat. Reads the store and never writes to it. */
import { ProviderError } from "@/lib/integrations/providers/store";
import { shopifyConfig, storeReader } from "@/lib/integrations/providers/shopify";
import { settle, TERMS, type Bought } from "./fees";
import { readBought } from "./orders";
import { monthStart, NotRight, settingsOf } from "./rules";
import { answerShopper, database, Refused } from "./server";
import { ownerView, type AgentRow, type ChatRow, type Rows, type SaleRow, type State } from "./view";

type DB = ReturnType<typeof database>;
const DAY = 86_400_000, AGENT = "shop,domains,live,settings,fee_share,fee_most,month_most,orders_to,orders_at";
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

const STORE = "query ThreadfloAgentStore { shop { myshopifyDomain primaryDomain { host } } }";
type Reader = Awaited<ReturnType<typeof storeReader>>;
/** Saves what the owner typed. The store and its addresses come from Shopify, so an agent can never be set up on somebody else's store. */
export async function saveAgent(business: string, input: { settings?: unknown; limit?: unknown }, db = database(), read: (business: string) => Promise<Reader> = storeReader) {
  const settings = settingsOf(input.settings), limit = Number(input.limit);
  if (!Number.isInteger(limit) || limit < 0 || limit > 100_000) throw new NotRight("The monthly limit should be a whole number of rupees, up to 1,00,000.");
  const reader = await read(business), { shop } = await reader.query<{ shop: { myshopifyDomain: string; primaryDomain: { host: string } } }>(STORE);
  if (shop.myshopifyDomain !== reader.shop) throw new ProviderError("Shopify answered for a different store. Connect again.", "shop_mismatch", 403);
  const row = { shop: reader.shop, domains: [...new Set([shop.primaryDomain.host.toLowerCase(), reader.shop])], settings, month_most: limit * 100, updated_at: new Date().toISOString() }, old = await agentOf(db, business);
  // The share and the most for one piece stay what this shop was told when it was set up.
  const { error } = old ? await db.from("online_agents").update({ ...row, ...(old.shop === row.shop ? {} : { live: false, orders_to: null }) }).eq("business_id", business) : await db.from("online_agents").insert({ business_id: business, ...row, fee_share: TERMS.share, fee_most: TERMS.most });
  if (error?.code === "23505") throw new Refused("Another Threadflo business already runs the agent on this store.", 409, "taken");
  got({ data: null, error });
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
/** Reads the store's changed orders, then settles what is due. If the reading stops early nothing is settled, because a return may be in the part not read. */
export async function readSales(business: string, now = Date.now(), db = database(), read: (business: string) => Promise<Reader> = storeReader) {
  const agent = await agentOf(db, business); if (!agent) return;
  const first = got<{ opened_at: string }[]>(await db.from("online_agent_chats").select("opened_at").eq("business_id", business).eq("trial", false).order("opened_at").limit(1))[0];
  if (!first) return;
  const reader = await read(business);
  if (reader.shop !== agent.shop) return;
  const { bought, upTo, complete } = await readBought(reader.query, agent.orders_to ?? first.opened_at, Date.now() + 40_000);
  const waiting = got<SaleRow[]>(await db.from("online_agent_sales").select("*").eq("business_id", business).is("settled_at", null).limit(1000)), all = new Map<string, Bought>();
  for (const s of waiting) all.set(s.line_id, { ref: "", line: s.line_id, order: s.order_id, name: s.order_name, title: s.title, orderedAt: s.ordered_at, sentAt: s.sent_at, quantity: s.quantity, kept: s.kept, each: s.each_paise, paid: s.paid, returning: s.coming_back, cancelled: s.cancelled });
  for (const b of bought) all.set(b.line, b);
  const rows = [...all.values()].map((b) => settle(b, now, { share: agent.fee_share, most: agent.fee_most }, complete));
  got({ data: null, error: (await db.rpc("online_agent_settle", { p_business: business, p_rows: rows, p_month: monthStart(now), p_now: new Date(now).toISOString(), p_orders_to: upTo })).error });
}
