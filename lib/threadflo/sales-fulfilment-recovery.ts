const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Retained requests are evidence, not a license to create a replacement.
 * Corrupt local state must block writes without erasing that evidence. */
export function validFulfilmentRecovery(
  value: unknown,
  entity: string,
  order: string,
) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const saved = value as Record<string, unknown>,
    request = saved.request as Record<string, unknown> | undefined;
  return (
    saved.entity === entity &&
    saved.order === order &&
    uuid.test(entity) &&
    uuid.test(order) &&
    typeof saved.operation === "string" &&
    uuid.test(saved.operation) &&
    Boolean(
      request &&
        typeof request === "object" &&
        !Array.isArray(request) &&
        [
          "reserve",
          "release",
          "preference",
          "advance",
          "matchPurchase",
        ].includes(String(request.action)) &&
        Number.isInteger(request.orderRevision) &&
        Number(request.orderRevision) >= 0 &&
        Number.isInteger(request.revision) &&
        Number(request.revision) >= 0,
    )
  );
}

export function canClearFulfilmentRejection(
  firstAttempt: boolean,
  outcome: unknown,
) {
  return firstAttempt && outcome === "not_applied";
}
