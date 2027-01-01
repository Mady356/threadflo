/**
 * Which agents a business has, and whether each is on. Three things must all hold before an agent says anything:
 * Threadflo released it for the business, one of its connections is there, and an owner or admin switched it on.
 * While nothing is released, nothing here asks the database anything.
 */
import type { OperationalActor } from "@/lib/server/operational/authz";
import { salesDatabase } from "@/lib/server/sales-database";
import { AGENTS, agentInfo, settingsOf, type AgentInfo, type Connection } from "@/lib/connection-agents/registry";
import { releasedAgents } from "@/lib/connection-agents/release";
import type { Db } from "./module";

export type AgentState = { info: AgentInfo; on: boolean; settings: Record<string, number> };
export type States = { states: AgentState[]; connected: Map<Connection, string> };
const nothing = (): States => ({ states: [], connected: new Map() });
export const manages = (actor: OperationalActor) => ["owner", "admin"].includes(actor.role);

/** The connections this business has now. A look-up that fails leaves its connection out: it can hide a line, never add one. */
export async function connectedTo(db: Db, business: string): Promise<Map<Connection, string>> {
  const found = new Map<Connection, string>();
  const [providers, books, ads] = await Promise.all([
    db.from("provider_connections").select("provider,account_id").eq("business_id", business),
    db.from("accounting_connections").select("provider,status,provider_organization_id").eq("business_id", business).eq("provider", "zoho_books").eq("status", "connected"),
    db.from("meta_ads_connections").select("ad_account_id").eq("business_id", business),
  ]);
  for (const row of (providers.error ? [] : providers.data ?? []) as { provider: string; account_id: string }[])
    if (["shopify", "shiprocket", "delhivery", "razorpay"].includes(row.provider) && row.account_id) found.set(row.provider as Connection, row.account_id);
  for (const row of (books.error ? [] : books.data ?? []) as { provider_organization_id: string | null }[]) if (row.provider_organization_id) found.set("zoho_books", row.provider_organization_id);
  for (const row of (ads.error ? [] : ads.data ?? []) as { ad_account_id: string | null }[]) if (row.ad_account_id) found.set("meta_ads", row.ad_account_id);
  return found;
}

/** Every released agent one of whose connections is there, on or off. */
export async function agentStates(actor: OperationalActor, db: Db = salesDatabase()): Promise<States> {
  const released = releasedAgents(actor.businessId);
  if (!released.size) return nothing();
  const [connected, switches] = await Promise.all([connectedTo(db, actor.businessId), db.rpc("connection_agent_switches_of", { p_business: actor.businessId })]);
  // Where the database update is not there yet, everything stays off.
  if (switches.error || !switches.data || typeof switches.data !== "object") return nothing();
  const stored = switches.data as Record<string, { on?: boolean; settings?: Record<string, unknown> }>;
  // An agent about the shop's money does not exist for anyone but an owner or admin.
  const states = AGENTS.filter(info => released.has(info.key) && info.homes.some(home => connected.has(home)) && (!info.ownerOnly || manages(actor)))
    .map(info => ({ info, on: stored[info.key]?.on === true, settings: settingsOf(info, stored[info.key]?.settings) }));
  return { states, connected };
}

/**
 * What a browser needs to know before it asks for anything: which agents are on, and (for an owner or admin) which
 * connections have a list to open. Null while nothing is released, so the screens then ask nothing at all.
 */
export async function agentsForBootstrap(actor: OperationalActor): Promise<{ on: string[]; lists: Connection[] } | null> {
  try {
    const { states } = await agentStates(actor);
    if (!states.length) return null;
    const lists = manages(actor) ? [...new Set(states.flatMap(state => state.info.homes))] : [];
    return { on: states.filter(state => state.on).map(state => state.info.key), lists };
  } catch { return null; }
}

export class SwitchError extends Error { constructor(message: string, readonly status = 400) { super(message); } }
/** Only an owner or admin, only an agent Threadflo released, and only while one of its connections is there. */
export async function setAgent(actor: OperationalActor, input: { key: unknown; on: unknown; settings?: unknown }, db: Db = salesDatabase()) {
  if (!manages(actor)) throw new SwitchError("Only an owner or admin can change this.", 403);
  const info = typeof input.key === "string" ? agentInfo(input.key) : null;
  const { states } = await agentStates(actor, db), state = info ? states.find(one => one.info.key === info.key) : undefined;
  if (!info || !state) throw new SwitchError("Not found.", 404);
  if (typeof input.on !== "boolean") throw new SwitchError("Choose on or off.");
  let settings: Record<string, number> | null = null;
  if (input.settings !== undefined) {
    if (!input.settings || typeof input.settings !== "object" || Array.isArray(input.settings)) throw new SwitchError("These numbers could not be read.");
    settings = {};
    for (const one of info.settings ?? []) {
      const value = (input.settings as Record<string, unknown>)[one.key];
      if (value === undefined) { settings[one.key] = state.settings[one.key]; continue; }
      if (typeof value !== "number" || !Number.isInteger(value) || value < one.min || value > one.max) throw new SwitchError(`${one.label}: choose a whole number from ${one.min} to ${one.max}.`);
      settings[one.key] = value;
    }
  }
  const { error } = await db.rpc("set_connection_agent", { p_business: actor.businessId, p_user: actor.userId, p_key: info.key, p_on: input.on, p_settings: settings });
  if (error) throw new SwitchError("This could not be saved. Try again.", 503);
  return { key: info.key, on: input.on, settings: settings ?? state.settings };
}
