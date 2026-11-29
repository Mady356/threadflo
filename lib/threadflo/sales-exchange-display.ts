import type { VisitRecord } from "./sales-visit";
import {
  validSalesExchangeLink,
  type SalesExchangeLink,
} from "./sales-exchange-links";

/** Credit settles value, but is never presented as cash received. */
export function exchangeRecordSettlement(
  link: SalesExchangeLink,
  visitId: string,
) {
  if (
    !validSalesExchangeLink(link, visitId) ||
    link.replacementVisitId !== visitId
  )
    return null;
  const received =
    link.payments.reduce((sum, row) => sum + Math.round(row.amount * 100), 0) /
    100;
  const methods = [
    ...new Set(
      link.payments.map((row) =>
        row.method === "Bank transfer" ? "Bank" : row.method,
      ),
    ),
  ].join(" + ");
  return {
    settlementLabel: received
      ? `Settled · Exchange + ${methods}`
      : "Settled · Exchange credit",
    settledValue: link.replacementTotal,
    status: received
      ? `Settled · Exchange + ${methods}`
      : "Settled · Exchange credit",
    received,
    receivedLabel: received ? `${methods} received` : "Extra received",
    returnValue: link.returnDocument?.amount ?? null,
  };
}

export function validExchangePage(
  value: unknown,
  visit: string,
  offset: number,
): value is {
  available: true;
  links: SalesExchangeLink[];
  next: number | null;
} {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const page = value as {
    available: boolean;
    links: SalesExchangeLink[];
    next: number | null;
  };
  return (
    page.available === true &&
    Array.isArray(page.links) &&
    page.links.length <= 30 &&
    page.links.every((link) => validSalesExchangeLink(link, visit)) &&
    new Set(page.links.map((link) => link.operationId)).size ===
      page.links.length &&
    (page.next === null ||
      (Number.isSafeInteger(page.next) &&
        page.next === offset + 30 &&
        page.links.length === 30))
  );
}

export function replacementExchangeFor(record: VisitRecord) {
  const page = {
    available: record.exchangeLinksAvailable,
    links: record.exchangeLinks,
    next: record.exchangeLinksNext ?? null,
  };
  if (!validExchangePage(page, record.id, 0)) return undefined;
  return page.links.find(
    (link) =>
      link.replacementVisitId === record.id &&
      Math.round(link.replacementTotal * 100) ===
        Math.round(record.total * 100),
  );
}
