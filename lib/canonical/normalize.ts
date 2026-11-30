import type { Presence } from "./presence";
import type { Money, Quantity } from "./money";
import type { IdentityKey } from "./identity";
import type { QuantityKind } from "./measures";
import { CANONICAL_CONTRACT_VERSION } from "./registry";

export { CANONICAL_CONTRACT_VERSION };

export type NormalizedKind =
  | "commerce_order"
  | "commerce_line"
  | "catalogue_product"
  | "catalogue_variant"
  | "inventory_snapshot"
  | "payment"
  | "refund"
  | "settlement"
  | "settlement_allocation"
  | "shipment"
  | "tracking_event"
  | "return_record"
  | "accounting_voucher"
  | "expense"
  | "ad_daily"
  | "party"
  | "purchase_document";

export type NormalizedRecord = {
  contractVersion: typeof CANONICAL_CONTRACT_VERSION;
  kind: NormalizedKind;
  businessId: string;
  provider: string;
  providerAccountId: string;
  datasetKey: string | null;
  objectType: string;
  identity: IdentityKey | null;
  referencedKeys: Array<{ role: string; externalId: string; semanticsEstablished: boolean }>;
  occurredAt: string | null;
  sourceUpdatedAt: string | null;
  collectedAt: string;
  normalizedAt: string;
  sourceVersionId: string;
  sourceRecordVersion: string | null;
  normalizerId: string;
  normalizerVersion: string;
  currency: string | null;
  timezone: string | null;
  financialBasis: "tax_inclusive" | "tax_exclusive" | "unknown" | "not_applicable";
  completeness: "partial" | "summary" | "detail" | "document";
  evidenceQuality: "source_native" | "file_import" | "manual_entry" | "threadflo_operational";
  originalRef: { sourceVersionId: string };
  money: Record<string, Presence<Money>>;
  quantity: Record<string, Presence<Quantity>>;
  quantityKind: QuantityKind | null;
  attributes: Record<string, Presence<string>>;
};

export function validateNormalizedRecord(record: NormalizedRecord): { ok: true } | { ok: false; reason: string } {
  if (record.contractVersion !== CANONICAL_CONTRACT_VERSION) return { ok: false, reason: "contract_version" };
  if (record.originalRef.sourceVersionId !== record.sourceVersionId) return { ok: false, reason: "original_ref_mismatch" };
  if (!record.identity && record.kind !== "party") return { ok: false, reason: "identity_required" };
  for (const [field, presence] of Object.entries(record.money)) {
    if (presence.state === "value") {
      if (typeof presence.value.minor !== "bigint") return { ok: false, reason: `money_not_bigint:${field}` };
      if (presence.value.minor < 0n && record.kind !== "accounting_voucher") return { ok: false, reason: `negative_money:${field}` };
    }
  }
  if ((record.kind === "payment" || record.kind === "refund") && record.money.amount?.state === "missing") {
    return { ok: false, reason: "amount_missing_not_zero" };
  }
  if (record.kind === "payment" && record.money.amount?.state === "value" && record.attributes.negative_means_refund?.state === "value") {
    return { ok: false, reason: "refund_is_not_a_negative_payment" };
  }
  if (record.kind === "settlement" && record.attributes.bank_receipt_verified?.state === "value" && record.attributes.bank_receipt_verified.value === "assumed") {
    return { ok: false, reason: "settlement_is_not_bank_receipt" };
  }
  if (record.kind === "inventory_snapshot" && !record.quantityKind) return { ok: false, reason: "quantity_kind_required" };
  if (record.kind === "ad_daily" && !record.attributes.attribution) return { ok: false, reason: "attribution_required" };
  if (record.kind === "commerce_order" && record.provider === "tally") return { ok: false, reason: "voucher_is_not_an_order" };
  if (record.kind === "shipment" && record.attributes.delivered?.state === "value" && record.attributes.delivered.value === "booked") {
    return { ok: false, reason: "booking_is_not_delivery" };
  }
  return { ok: true };
}
