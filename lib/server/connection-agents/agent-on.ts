import { releasedAgents } from "@/lib/connection-agents/release";
import type { OperationalActor } from "@/lib/server/operational/authz";
import { salesDatabase } from "@/lib/server/sales-database";
import type { Db } from "./module";
import { agentStates } from "./state";

/** Whether one agent is released, connected and switched on for a business, asked where there is no signed-in person. Not released: the database is not asked. */
export async function agentOn(business: string, key: string, db?: Db): Promise<boolean> {
  if (!releasedAgents(business).has(key)) return false;
  const { states } = await agentStates({ businessId: business, role: "owner", userId: "", businessGroupId: "", isDemo: false } as OperationalActor, db ?? salesDatabase());
  return states.some(state => state.on && state.info.key === key);
}
