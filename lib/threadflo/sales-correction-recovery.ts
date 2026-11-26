export type CorrectionRequest = {
  revision: number;
  date: string;
  lines: { lineId: string; unitPrice: number }[];
  reason: string;
  settlement: string;
  method: string;
  paymentReference: string;
  paymentSent: boolean;
  legalReview: {
    annualReturnNotFiled: boolean;
    taxEligibilityReviewed: boolean;
    recipientTaxReviewed: boolean;
  };
};
export type CorrectionScope = {
  business: string;
  actor: string;
  entity: string;
  visit: string;
};
export type CorrectionIntent = {
  action: "commit";
  visit: string;
  operation: string;
  request: CorrectionRequest;
  scope?: CorrectionScope;
};
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));
/** Local evidence is never silently discarded. Legacy requests may be adopted
 * only after reading their original scoped invoice and every original line. */
export function validCorrectionIntent(
  value: unknown,
  scope: CorrectionScope,
  lineIds: ReadonlySet<string>,
  allowLegacy = false,
): value is CorrectionIntent {
  if (!object(value) || !object(value.request)) return false;
  const request = value.request,
    savedScope = value.scope,
    legalReview = request.legalReview;
  const sameScope = object(savedScope)
    ? Object.entries(scope).every(
        ([key, expected]) => savedScope[key] === expected,
      )
    : allowLegacy;
  return Boolean(
    sameScope &&
      scope.business &&
      scope.actor &&
      uuid.test(scope.entity) &&
      uuid.test(scope.visit) &&
      value.visit === scope.visit &&
      value.action === "commit" &&
      typeof value.operation === "string" &&
      uuid.test(value.operation) &&
      Number.isInteger(request.revision) &&
      Number(request.revision) >= 1 &&
      typeof request.date === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(request.date) &&
      typeof request.reason === "string" &&
      request.reason.trim().length >= 3 &&
      request.reason.length <= 2000 &&
      ["Refund later", "Store credit", "Refund paid"].includes(
        String(request.settlement),
      ) &&
      ["Cash", "UPI", "Bank transfer"].includes(String(request.method)) &&
      typeof request.paymentReference === "string" &&
      request.paymentReference.length <= 200 &&
      typeof request.paymentSent === "boolean" &&
      object(legalReview) &&
      [
        "annualReturnNotFiled",
        "taxEligibilityReviewed",
        "recipientTaxReviewed",
      ].every((key) => typeof legalReview[key] === "boolean") &&
      Array.isArray(request.lines) &&
      request.lines.length > 0 &&
      request.lines.length <= 150 &&
      new Set(
        request.lines.map((line) => (object(line) ? line.lineId : undefined)),
      ).size === request.lines.length &&
      request.lines.every(
        (line) =>
          object(line) &&
          typeof line.lineId === "string" &&
          uuid.test(line.lineId) &&
          lineIds.has(line.lineId) &&
          typeof line.unitPrice === "number" &&
          Number.isFinite(line.unitPrice) &&
          line.unitPrice >= 0,
      ),
  );
}
/** A later permission/conflict response cannot prove an earlier uncertain
 * commit absent. Only the first, known non-application may clear new intent. */
export const clearCorrectionRejection = (
  firstAttempt: boolean,
  outcome: unknown,
) => firstAttempt && outcome === "not_applied";
/** A denied source read cannot validate a retained operation. Only an absent
 * cache or an explicit current-format draft with no operation is known clear.
 * Malformed/legacy data is retained for reconciliation, never discarded. */
export function correctionCacheHasUnverifiedIntent(raw: string | null) {
  if (raw === null) return false;
  try {
    const value: unknown = JSON.parse(raw);
    return !(
      object(value) &&
      value.version === 2 &&
      object(value.draft) &&
      Object.hasOwn(value, "pending") &&
      value.pending === null
    );
  } catch {
    return true;
  }
}
export function validCorrectionResult(
  value: unknown,
  intent: CorrectionIntent,
) {
  return (
    object(value) &&
    value.id === intent.operation &&
    typeof value.reference === "string" &&
    value.reference.trim().length > 0 &&
    typeof value.amount === "number" &&
    Number.isFinite(value.amount) &&
    value.amount > 0 &&
    (value.settlement === intent.request.settlement ||
      (value.settlement === "Balance adjustment" &&
        value.refundDue === 0 &&
        value.creditIssued === 0 &&
        typeof value.balanceDue === "number" &&
        Number.isFinite(value.balanceDue) &&
        value.balanceDue >= 0))
  );
}
