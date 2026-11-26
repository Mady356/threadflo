import { customerUUID } from "./customer-master";
import type { SalesVisit } from "./sales-visit";

/** Adding the saved visit identity must not erase a pending user navigation
 * intent before the hydrated draft can run its save-first guard. */
export function salesVisitRoute(visit: string, query: string) {
  const params = new URLSearchParams(query);
  params.set("visit", visit);
  return `/sales?${params}`;
}

export function customerSaleTarget(
  customer: string | null,
  entity: string | null,
  activeEntity: string,
) {
  if (!customer) return null;
  if (
    !customerUUID.test(customer) ||
    !entity ||
    !customerUUID.test(entity) ||
    entity !== activeEntity
  )
    throw Error(
      "Open this customer's authorised store before starting a sale. The current sale is unchanged.",
    );
  return { customer, entity };
}
export function customerContinuationNeedsParking(visit: SalesVisit) {
  return Boolean(
    visit.document.lines.length ||
      visit.payments.length ||
      visit.credits?.length ||
      visit.advanceAllocations?.length,
  );
}
/** Only the selected profile's actual contact fields attach to a new empty
 * draft. A URL cannot inject a name, receipt, discount or contact permission. */
export function customerContinuationContact(value: unknown, expected: string) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw Error("The selected customer could not be verified.");
  const c = (value as { customer?: unknown }).customer;
  if (!c || typeof c !== "object" || Array.isArray(c))
    throw Error("The selected customer could not be verified.");
  const row = c as Record<string, unknown>;
  if (
    !customerUUID.test(expected) ||
    row.id !== expected ||
    typeof row.name !== "string" ||
    !row.name.trim() ||
    row.name.length > 150 ||
    typeof row.phone !== "string" ||
    row.phone.length > 30
  )
    throw Error("The selected customer could not be verified.");
  return { id: expected, name: row.name, phone: row.phone };
}
