import { createHash } from "node:crypto";
import { captureDB } from "./smart-capture";
// Server configuration is shared by web and worker. Consent is collected per submitted photo.
export function capMatchEnabled(businessId: string, entityId: string) {
  return Boolean(
    process.env.THREADFLO_CAP_COMPARISON_EXPERIMENT === '1' &&
    businessId &&
    entityId &&
    process.env.THREADFLO_CAP_MATCH_BUSINESS_ID === businessId &&
    process.env.THREADFLO_CAP_MATCH_ENTITY_ID === entityId,
  );
}

export const capScopeId = (businessId: string, entityId: string) =>
  createHash("sha256")
    .update(JSON.stringify([businessId, entityId]))
    .digest("hex");

export async function capWorkerReady(businessId: string, entityId: string) {
  if (!capMatchEnabled(businessId, entityId)) return false;
  const { data, error } = await captureDB()
    .from("product_worker_heartbeats")
    .select("capabilities")
    .is("capabilities->>classificationScope", null)
    .gte("last_seen", new Date(Date.now() - 90_000).toISOString());
  const scope = capScopeId(businessId, entityId);
  return (
    !error &&
    !!data?.length &&
    data.every((row) => row.capabilities?.capDesignScope === scope)
  );
}
