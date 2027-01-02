/**
 * What one agent's code is. Each agent lives in its own file under ./agents and fills in only what it has.
 * Everything here reads. Nothing calls a provider from a screen: the readers store what they read, and these read the store.
 */
import type { OperationalActor } from "@/lib/server/operational/authz";
import type { salesDatabase } from "@/lib/server/sales-database";
import type { Connection, Slot } from "@/lib/connection-agents/registry";
import type { Line, View } from "@/lib/connection-agents/lines";

export type Db = ReturnType<typeof salesDatabase>;
export type AgentContext = {
  actor: OperationalActor;
  db: Db;
  /** The store the person is working in, and every store they may see. */
  entity: string;
  entities: string[];
  now: Date;
  /** This agent's own numbers, the shop's or the starting ones. */
  settings: Record<string, number>;
  /** The connections the business has, with the account each is signed in to. */
  connected: Map<Connection, string>;
  /** The keys of the agents that are on, for an agent that builds on another. */
  on: Set<string>;
  /** What every other agent that is on has found that needs a person. Asked once for each request, however often it is called. */
  needs: () => Promise<Need[]>;
  /**
   * What another agent that is on adds to the same screen, so that nothing is said twice on it. Empty when it is off, silent or
   * failed, and outside `lines`. Ask only one that never asks back: 1 asks 10, 11 and 12; 3 and 21 ask 1; 17 asks 1, 10, 11 and 12.
   */
  says: (key: string) => Promise<Line[]>;
};

/**
 * Something that needs a person, for "Orders that need you" to gather. `order` is Shopify's own number for the order
 * (the one in a Threadflo address), or null when it is not about one order. `what` names the kind, one and many:
 * ["failed delivery", "failed deliveries"]. `rank`: lower comes first; `urgency(key)` of the registry gives it.
 */
export type Need = { order: string | null; title: string; text: string; value?: string; href?: string; what: [one: string, many: string]; rank: number };

export type AgentModule = {
  /** The words for its row in "What Threadflo tells you" while it is on: "2 to answer". Null: on, with nothing to say. */
  count?: (ctx: AgentContext) => Promise<string | null>;
  lines?: Partial<Record<Slot, (ctx: AgentContext, params: URLSearchParams) => Promise<Line[]>>>;
  views?: Record<string, (ctx: AgentContext, params: URLSearchParams) => Promise<View | null>>;
  needs?: (ctx: AgentContext) => Promise<Need[]>;
  /** A file the shop chose on one of its views. The answer is the view to show next. Keep nothing a customer could be known by. */
  file?: (ctx: AgentContext, view: string, file: { name: string; text: string }) => Promise<View | null>;
};
