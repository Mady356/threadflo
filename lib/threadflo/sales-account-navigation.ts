import { customerUUID } from "./customer-master";
import { readStoreCreditHistory } from "./sales-store-credit";
/** A retained account return is a scoped local destination, never a free-form
 * redirect and never authority to change the active customer or store. */
export function salesAccountReturn(
  value: string | null,
  customer: string,
  entity: string,
  invoice: string,
): string | null {
  if (!value || !customerUUID.test(customer) || !customerUUID.test(entity))
    return null;
  try {
    const url = new URL(value, "http://threadflo.local");
    if (
      url.origin !== "http://threadflo.local" ||
      url.hash ||
      url.pathname !== `/more/customers/${customer}/account` ||
      url.searchParams.get("entity") !== entity ||
      [...url.searchParams.keys()].some(
        (key) => !["entity", "sale", "entry", "source"].includes(key),
      )
    )
      return null;
    const sale = url.searchParams.get("sale"),
      source = url.searchParams.get("source"),
      entry = url.searchParams.get("entry");
    if (
      (sale && !customerUUID.test(sale)) ||
      (source && source !== invoice) ||
      (entry && !["sale", "empty-sale"].includes(entry))
    )
      return null;
    return url.pathname + url.search;
  } catch {
    return null;
  }
}

/** Open an existing invoice with a validated route back to the same account.
 * Payment is opt-in: reading an invoice never starts a collection. */
export function salesAccountInvoiceHref(
  invoice: string,
  customer: string,
  entity: string,
  context: {
    sale?: string;
    source?: string;
    entry?: string;
    payment?: boolean;
  } = {},
): string | null {
  if (!customerUUID.test(invoice)) return null;
  const query = new URLSearchParams({ entity });
  if (context.sale) query.set("sale", context.sale);
  if (context.entry) query.set("entry", context.entry);
  // A focus on a different invoice is not authority to retarget that source.
  if (context.source === invoice) query.set("source", invoice);
  const accountReturn = salesAccountReturn(
    `/more/customers/${customer}/account?${query}`,
    customer,
    entity,
    invoice,
  );
  if (!accountReturn) return null;
  return `/sales?${new URLSearchParams({ visit: invoice, ...(context.payment ? { action: "payment" } : {}), accountReturn })}`;
}

/** A source-specific credit view needs the complete genuine SC projection,
 * never one visible ledger row or a numeric balance alone. */
export function salesAccountCreditHref(
  value: unknown,
  spendable: number,
  customer: string,
  entity: string,
): string | null {
  if (!customerUUID.test(customer) || !customerUUID.test(entity)) return null;
  const query = new URLSearchParams({ entity, customer });
  const generic = `/sales/customer-account?${query}`;
  try {
    const history = readStoreCreditHistory(value, { entity, customer }, 0);
    const document = history.documents[0];
    if (
      !Number.isFinite(spendable) ||
      spendable <= 0 ||
      !Number.isSafeInteger(Math.round(spendable * 100)) ||
      Math.abs(spendable * 100 - Math.round(spendable * 100)) > 1e-5 ||
      history.next !== null ||
      history.documents.length !== 1 ||
      !document ||
      document.source_kind !== "return" ||
      !document.snapshot.returnReference?.trim() ||
      Math.round(document.remaining * 100) !==
        Math.round(history.available * 100) ||
      Math.round(history.available * 100) !== Math.round(spendable * 100) ||
      history.allocations.some(
        (allocation) =>
          allocation.source_visit_id !== document.visit_id ||
          allocation.document_event_id !== document.event_id ||
          !document.snapshot.grants.some(
            (grant) => grant.id === allocation.grant_id,
          ),
      )
    )
      return generic;
    query.set("from", document.visit_id);
    query.set("view", "source");
    return `/sales/customer-account?${query}`;
  } catch {
    return generic;
  }
}
