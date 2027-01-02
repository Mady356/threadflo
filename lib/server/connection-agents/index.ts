/**
 * What the screens ask the agents. Only agents that are released, connected and switched on are ever asked anything,
 * and one agent failing never takes a screen down: its lines are simply not there.
 */
import { AuthError } from "@/lib/server/auth";
import type { OperationalActor } from "@/lib/server/operational/authz";
import { salesDatabase } from "@/lib/server/sales-database";
import { allowedEntities } from "@/lib/server/sales-workspace";
import { AGENTS, agentInfo, agentsOf, urgency, type AgentInfo, type Connection, type Slot } from "@/lib/connection-agents/registry";
import type { AgentLine, Line, View } from "@/lib/connection-agents/lines";
import { oneGroupEach, oneParcel } from "@/lib/connection-agents/once";
import type { AgentContext, AgentModule, Need } from "./module";
import { MODULES } from "./modules";
import { agentStates, manages, type AgentState } from "./state";

const order = new Map(AGENTS.map((info, index) => [info.key, index]));
type Asked = { states: AgentState[]; context: (state: AgentState) => AgentContext };

/** Which stores a person may see. Tests pass their own. */
export type Stores = (actor: OperationalActor) => Promise<string[]>;

async function asked(actor: OperationalActor, entity: string | null, modules: Record<string, AgentModule>, stores: Stores): Promise<Asked | null> {
  const db = salesDatabase(), { states, connected } = await agentStates(actor, db);
  if (!states.length) return null;
  const entities = await stores(actor);
  if (entity !== null && !entities.includes(entity)) throw new AuthError("Store not authorised.", 403);
  const on = new Set(states.filter(state => state.on).map(state => state.info.key)), now = new Date(), store = entity ?? entities[0] ?? "";
  let gathered: Promise<Need[]> | null = null;
  const context = (state: AgentState): AgentContext => ({
    actor, db, entity: store, entities, now, settings: state.settings, connected, on,
    needs: () => (gathered ||= Promise.all(states.filter(other => other.on && other.info.key !== "orders-need-you" && modules[other.info.key]?.needs)
      .map(other => modules[other.info.key].needs!(context(other)).catch(() => [] as Need[]))).then(all => all.flat())),
    says: async () => [],
  });
  return { states, context };
}

/** The lines every switched-on agent adds to one screen, in the agents' own order. On Online orders the most urgent come first, and each order is in one group. */
export async function linesFor(actor: OperationalActor, slot: Slot, entity: string, params: URLSearchParams, modules = MODULES, stores: Stores = allowedEntities): Promise<AgentLine[]> {
  const found = await asked(actor, entity, modules, stores);
  if (!found) return [];
  const speaking = found.states.filter(state => state.on && state.info.slots.includes(slot) && modules[state.info.key]?.lines?.[slot]);
  // Each is asked once, also when another agent asks what it says.
  const said = new Map<string, Promise<Line[]>>();
  const says = (key: string): Promise<Line[]> => {
    const state = speaking.find(one => one.info.key === key);
    if (!state) return Promise.resolve([]);
    if (!said.has(key)) said.set(key, modules[key].lines![slot]!({ ...found.context(state), says }, params).catch(() => [] as Line[]));
    return said.get(key)!;
  };
  const all = await Promise.all(speaking.map(async state => (await says(state.info.key)).map((line): AgentLine => ({ ...line, agent: state.info.key }))));
  const first = (key: string) => (slot === "online_orders" ? urgency(key) : 0);
  const lines = all.flat().sort((a, b) => first(a.agent) - first(b.agent) || order.get(a.agent)! - order.get(b.agent)!);
  return slot === "online_orders" ? oneGroupEach(lines) : slot === "online_order" ? oneParcel(lines) : lines;
}

/** One of an agent's own pages. Null: the agent is not on, has no such page, or has nothing to show there. */
export async function viewFor(actor: OperationalActor, key: string, view: string, params: URLSearchParams, entity: string | null, modules = MODULES, stores: Stores = allowedEntities): Promise<View | null> {
  const found = await asked(actor, entity, modules, stores), state = found?.states.find(one => one.info.key === key && one.on), reader = state && Object.hasOwn(modules[key]?.views ?? {}, view) ? modules[key].views![view] : null;
  return found && state && reader ? reader(found.context(state), params) : null;
}

/** A file the shop chose on one of an agent's pages. Owner or admin only: a file can bring money figures in. */
export async function fileFor(actor: OperationalActor, key: string, view: string, file: { name: string; text: string }, entity: string | null, modules = MODULES, stores: Stores = allowedEntities): Promise<View | null> {
  if (!manages(actor)) throw new AuthError("Only an owner or admin can read a file in.", 403);
  const found = await asked(actor, entity, modules, stores), state = found?.states.find(one => one.info.key === key && one.on), reader = state ? modules[key]?.file : null;
  return found && state && reader ? reader(found.context(state), view, file) : null;
}

export type ListedAgent = { key: string; number: number; name: string; on: boolean; count: string | null };
/** One connection's list for "What Threadflo tells you". Empty while nothing is released for the business or the connection is not there. */
export async function listFor(actor: OperationalActor, connection: Connection, modules = MODULES, stores: Stores = allowedEntities): Promise<ListedAgent[]> {
  const found = await asked(actor, null, modules, stores);
  if (!found) return [];
  const keys = new Set(agentsOf(connection).map(info => info.key));
  return Promise.all(found.states.filter(state => keys.has(state.info.key)).map(async state => ({
    key: state.info.key, number: state.info.number, name: state.info.name, on: state.on,
    count: state.on && modules[state.info.key]?.count ? await modules[state.info.key].count!(found.context(state)).catch(() => null) : null,
  })));
}

export type AgentPage = { info: AgentInfo; on: boolean; settings: Record<string, number>; count: string | null; canChange: boolean };
/** One agent's own switch page. Null: not released for this business, or none of its connections is there. */
export async function pageFor(actor: OperationalActor, key: string, modules = MODULES, stores: Stores = allowedEntities): Promise<AgentPage | null> {
  const info = agentInfo(key), found = info ? await asked(actor, null, modules, stores) : null, state = found?.states.find(one => one.info.key === key);
  if (!info || !found || !state) return null;
  const count = state.on && modules[key]?.count ? await modules[key].count!(found.context(state)).catch(() => null) : null;
  return { info, on: state.on, settings: state.settings, count, canChange: manages(actor) };
}
