import {
  readAdvanceManagementIntent,
  readAdvanceManagementResult,
  type AdvanceManagementIntent,
} from "./sales-advance-management";

export type AdvanceManagementRecovery = {
  version: 1;
  business: string;
  actor: string;
  intent: AdvanceManagementIntent;
};
const object = (v: unknown): v is Record<string, unknown> =>
  Boolean(v && typeof v === "object" && !Array.isArray(v));
const canonical = (v: unknown): string =>
  JSON.stringify(v, (_key, value: unknown) =>
    object(value)
      ? Object.fromEntries(
          Object.entries(value).sort(([a], [b]) => a.localeCompare(b)),
        )
      : value,
  );

/** A retained operation is immutable evidence. Invalid device data is never erased. */
export function readAdvanceRecovery(
  value: unknown,
  scope: { business: string; actor: string; entity: string; orderId: string },
): AdvanceManagementRecovery {
  if (
    !object(value) ||
    value.version !== 1 ||
    value.business !== scope.business ||
    value.actor !== scope.actor ||
    Object.keys(value).some(
      (key) => !["version", "business", "actor", "intent"].includes(key),
    )
  )
    throw Error(
      "The retained advance request needs review. Keep this device data.",
    );
  const intent = readAdvanceManagementIntent(value.intent);
  if (intent.entity !== scope.entity || intent.orderId !== scope.orderId)
    throw Error("The retained advance request belongs to another source.");
  return value as AdvanceManagementRecovery;
}

/** Only a scoped, explicit absence permits resubmitting the identical request. */
export function readAdvanceReconciliation(
  value: unknown,
  intent: AdvanceManagementIntent,
) {
  if (
    !object(value) ||
    value.version !== 2 ||
    value.entity !== intent.entity ||
    value.orderId !== intent.orderId ||
    value.operation !== intent.operation ||
    typeof value.confirmedAbsent !== "boolean"
  )
    throw Error("The original advance operation could not be verified.");
  if (value.confirmedAbsent) {
    if (value.request !== null || value.result !== null)
      throw Error("The original advance operation has conflicting evidence.");
    return { confirmedAbsent: true as const, result: null };
  }
  const original = readAdvanceManagementIntent({
    ...intent,
    request: value.request,
  });
  if (canonical(original) !== canonical(intent))
    throw Error(
      "The saved advance operation does not match the original request.",
    );
  return {
    confirmedAbsent: false as const,
    result: readAdvanceManagementResult(value.result, intent),
  };
}

export function canClearAdvanceRejection(
  firstAttempt: boolean,
  status: number,
  value: unknown,
  confirmedAbsent = false,
) {
  return (
    (firstAttempt && (status === 401 || status === 403)) ||
    ((firstAttempt || confirmedAbsent) &&
      status === 409 &&
      object(value) &&
      value.rejectedUncommitted === true)
  );
}
