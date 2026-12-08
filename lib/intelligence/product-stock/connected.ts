import { currentRecords, type DestinationState } from "@/lib/provider-normalizers/projection-worker";
import { inventoryHealth, salesByVariant } from "@/lib/provider-normalizers/reports";
import { reconcile } from "@/lib/provider-normalizers/reconciliation";
import { reportWindow } from "@/lib/provider-normalizers/report-reader";
import type { NormalizedRecord } from "@/lib/canonical/normalize";
import type { Ref, Sale } from "./profile";

const ref = (record: NormalizedRecord, role: string) =>
  record.referencedKeys.find(key => key.role === role && key.semanticsEstablished)?.externalId;
const attr = (r: NormalizedRecord, key: string) => {
  const entry = r.attributes[key];
  return entry?.state === "value" ? entry.value : null;
};
const safeInt = (value: string | bigint | null | undefined) => value != null && /^\d+$/.test(String(value)) &&
  Number.isSafeInteger(Number(value)) ? Number(value) : null;
export type Mapping = { account: string; variant: string; location: string; accountSales: boolean };

export function connectedProduct(state: DestinationState, mapping: Mapping, from: string, to: string, asOf: string) {
  const quarantined = (consent: string) => state.holds.some(hold =>
    hold.kind === "tenant_purge" || (["revocation", "privacy_purge"].includes(hold.kind) &&
      (!hold.provider || hold.provider === "shopify") && (!hold.providerAccountId || hold.providerAccountId === mapping.account) &&
      (!hold.consentId || hold.consentId === consent)));
  const rows = currentRecords(state).filter(({ record, subject }) => record.provider === "shopify" &&
    record.providerAccountId === mapping.account && subject.consentId && !quarantined(subject.consentId) && record.collectedAt <= asOf);
  const subject = rows.find(({ record }) => record.kind === "catalogue_variant" && record.identity?.externalId === mapping.variant && record.identity.objectType === record.objectType);
  if (!subject) return null;
  const consent = subject.subject.consentId!;
  const currentIds = new Set(rows.filter(row => row.subject.consentId === consent).map(row => row.subject.identityId));
  const evidenceState: DestinationState = { ...state, subjects: Object.fromEntries(Object.entries(state.subjects).filter(([, item]) =>
    item.key.provider === "shopify" && item.key.providerAccountId === mapping.account &&
    (currentIds.has(item.identityId) || item.consentId === null))) };
  const window = reportWindow(from, to);
  const inv = inventoryHealth(evidenceState, reconcile(evidenceState), window, asOf, 180, { providerAccountId: mapping.account });
  const stock = inv.rows.find(row => row.variantRef === mapping.variant);
  if (!stock || !stock.inventoryItemRef || ref(subject.record, "inventory_item") !== stock.inventoryItemRef) return null;
  const observed = stock.locations.find(location => location.locationRef === mapping.location);
  const snapshots = rows.filter(({ record, subject }) => subject.consentId === consent && record.kind === "inventory_snapshot" &&
    attr(record, "inventory_item_ref") === stock.inventoryItemRef && attr(record, "location_ref") === mapping.location);
  const current = snapshots.length && snapshots.every(({ record }) => Date.parse(asOf) - Date.parse(record.collectedAt) <= 2 * 86_400_000);
  const conflict = stock.flags.includes("stock_conflict") || (observed?.available !== null && observed?.available !== undefined &&
    new Set(snapshots.filter(({ record }) => record.quantityKind === "available_to_sell").map(({ record }) =>
      record.quantity.amount?.state === "value" ? record.quantity.amount.value.amount.toString() : null)).size > 1);
  const available = current && !conflict && stock.tracked === "true" ? safeInt(observed?.available) : null;
  const variant = subject.record;
  const relevant = new Map<string, NormalizedRecord>();
  [variant, ...snapshots.map(row => row.record)].forEach(row => relevant.set(row.sourceVersionId, row));

  const sales: Sale[] = [];
  const report = salesByVariant(evidenceState, window, asOf, { providerAccountId: mapping.account });
  if (mapping.accountSales) {
    const matched = report.rows.find(row => row.variantRef === mapping.variant);
    const units = safeInt(matched?.unitsOrdered);
    const orderIds = new Set(rows.filter(({ record, subject }) => subject.consentId === consent && record.kind === "commerce_order" &&
      record.occurredAt && record.occurredAt >= window.from && record.occurredAt < window.to && !attr(record, "cancelled_at") &&
      subject.sourceState === "present").map(({ record }) => record.identity!.externalId));
    const authorizedRefs = new Set(report.evidenceRefs);
    for (const { record, subject } of rows) {
      if (subject.consentId === consent && authorizedRefs.has(record.sourceVersionId) &&
          ((record.kind === "commerce_line" && ref(record, "variant") === mapping.variant && orderIds.has(ref(record, "order") ?? "")) ||
           (record.kind === "commerce_order" && orderIds.has(record.identity?.externalId ?? "")))) relevant.set(record.sourceVersionId, record);
    }
    if (matched && units !== null) sales.push({ id: `shopify:${mapping.account}:${mapping.variant}`,
      unit: "unit", quantity: units, returned: null, revenueMinor: safeInt(matched.grossLineAmount?.minor),
      discountMinor: safeInt(matched.discountAllocated?.minor), currency: matched.grossLineAmount?.currency ?? null });
  }
  const refs: Ref[] = [...relevant.values()].sort((a, b) => a.sourceVersionId.localeCompare(b.sourceVersionId))
    .map(row => ({ system: "shopify", kind: row.kind, id: row.sourceVersionId, at: row.collectedAt }));
  return { consent, available, conflict, sales, refs, title: attr(variant, "title") || mapping.variant, sku: stock.sku,
    productRef: ref(variant, "product") ?? null,
    siblingVariants: ref(variant, "product") ? [...new Set(rows.filter(({ record, subject }) =>
      subject.consentId === consent && record.kind === "catalogue_variant" && ref(record, "product") === ref(variant, "product") &&
      record.identity?.externalId !== mapping.variant).map(({ record }) => record.identity!.externalId))].sort().slice(0, 6) : [],
    coverage: sales.length ? "partial" as const : "missing" as const,
    gaps: ["Channel order lines describe recorded online sales. Exact returns and complete historical in-stock periods need verified coverage.",
      ...(!mapping.accountSales ? ["Account-wide sales are outside this location's approved scope."] : []),
      ...(available === null ? ["Fresh, tracked availability for the exact channel location is unavailable."] : [])] };
}
