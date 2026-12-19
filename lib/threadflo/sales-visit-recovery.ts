import { validateVisit, type SalesVisit } from "./sales-visit";

export class ScannerDraftSaveUnconfirmed extends Error {}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** A successful HTTP response is not, on its own, proof about this operation.
 * Reconciliation additionally requires a complete scoped event list and a
 * revision no older than the original submitted snapshot. */
export function assertVisitSource(
  value: unknown,
  id: string,
  entity: string,
  operation?: Record<string, unknown> | null,
) {
  if (
    !object(value) ||
    value.id !== id ||
    value.company_entity_id !== entity ||
    !Number.isSafeInteger(value.revision) ||
    Number(value.revision) < 0 ||
    !object(value.document) ||
    (value.document.id !== undefined && value.document.id !== id) ||
    !object(value.document.document) ||
    !object(value.document.document.h) ||
    (value.document.document.h.company_entity_id !== undefined &&
      value.document.document.h.company_entity_id !== entity) ||
    !Array.isArray(value.document.document.lines)
  )
    throw Error(
      "The original invoice source could not be verified for this visit and store. Nothing has been resubmitted.",
    );
  if (
    operation &&
    (Number(value.revision) < Number(operation.revision) ||
      !Array.isArray(value.events) ||
      value.events.some(
        (event) =>
          !object(event) ||
          typeof event.id !== "string" ||
          !uuid.test(event.id) ||
          typeof event.kind !== "string",
      ))
  )
    throw Error(
      "The original operation history could not be verified. Keep the saved request; do not submit another invoice or payment.",
    );
}
export function validVisitRecovery(
  value: unknown,
  id: string,
  entity: string,
): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, any>;
  return (
    v.id === id &&
    typeof v.eventId === "string" &&
    uuid.test(v.eventId) &&
    Number.isInteger(v.revision) &&
    v.revision >= 0 &&
    [
      "save",
      "confirm",
      "no_purchase",
      "discard",
      "payment",
      "handover",
      "return",
      "exchange",
      "alteration_status",
    ].includes(v.action) &&
    v.document?.id === id &&
    v.document?.document?.h?.company_entity_id === entity &&
    (v.payload === undefined ||
      (v.payload !== null &&
        typeof v.payload === "object" &&
        !Array.isArray(v.payload)))
  );
}

/** Review the same immutable checkout that retry will send, not a newer draft
 * returned by a reconciliation read. The server revision remains authoritative
 * for accepting/rejecting that original command; this changes display only. */
export function retainedConfirmationVisit(
  operation: Record<string, unknown> | null,
  id: string,
  entity: string,
): SalesVisit | null {
  if (!operation || !["confirm", "exchange"].includes(String(operation.action)))
    return null;
  if (!validVisitRecovery(operation, id, entity))
    throw Error("The retained checkout source could not be verified.");
  const original = operation.document as SalesVisit;
  validateVisit(original);
  return original;
}
