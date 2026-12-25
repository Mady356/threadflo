import type { CheckReader } from "./index";
import { tallyReason, type TallyReasonView } from "@/lib/app-checks/tally-reason";
import { requireBridgeContext } from "@/lib/bridge/context";
import { isOnline } from "@/lib/bridge/service";
import { getBridgeStore, type BridgeStore } from "@/lib/bridge/store";
import type { BridgeDeviceRow, ErpConnectionRow } from "@/lib/bridge/types";
import { AuthError } from "@/lib/server/auth";
import { requireOperationalActor } from "@/lib/server/operational/authz";
import { loadBranchFacts, uuidPattern, type BranchGrantFact } from "@/lib/server/operational/branch-facts";
import { salesLocalDB } from "@/lib/server/sales-database";

/** One connection of this business, only while its screen says Unavailable. */
export async function readTallyReason(store: Pick<BridgeStore, "select">, businessId: string, connectionId: string, now = Date.now()): Promise<TallyReasonView | null> {
  if (!uuidPattern.test(connectionId)) throw new AuthError("Invalid connection.", 400);
  const [connection] = await store.select<ErpConnectionRow>("erp_connections",
    { business_id: businessId, id: connectionId, provider: "tally", disconnected_at: null },
    { columns: "id,status,connection_mode,device_id,last_sync_at,last_error_code", limit: 1 });
  if (!connection) throw new AuthError("Connection not found.", 404);
  if (!connection.device_id || !connection.connection_mode.startsWith("bridge_") || !["connected", "needs_attention"].includes(connection.status)) return null;
  const [device] = await store.select<BridgeDeviceRow>("bridge_devices", { business_id: businessId, id: connection.device_id },
    { columns: "id,last_seen_at,revoked_at", limit: 1 });
  if (!device || isOnline(device, now)) return null;
  return tallyReason({
    id: connection.id,
    status: connection.status,
    lastSyncAt: connection.last_sync_at,
    lastErrorCode: connection.last_error_code,
    device: { id: device.id, lastSeenAt: device.last_seen_at, revoked: Boolean(device.revoked_at) },
  }, new Date(now).toISOString());
}

/** The Tally screen is for the whole business; the branch it is opened from must still be one the person may see. */
export function assertBranchVisible(entity: string, facts: { groupEntities: string[]; grants: BranchGrantFact[] }) {
  if (!facts.groupEntities.includes(entity) || facts.grants.some((grant) => grant.company_entity_id === entity && grant.permissions?.view === false))
    throw new AuthError("Branch permission denied.", 403);
}

export const tallyReasonCheck: CheckReader = async ({ entity, params }) => {
  const context = await requireBridgeContext();
  const actor = await requireOperationalActor();
  assertBranchVisible(entity, await loadBranchFacts(actor, { includeGrants: true, local: salesLocalDB(), unavailableMessage: "Could not verify branch access." }));
  return readTallyReason(getBridgeStore(), context.businessId, params.get("connection") || "");
};
