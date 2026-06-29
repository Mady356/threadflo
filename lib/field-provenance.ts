import type { FieldProvenance, FieldProvenanceSourceType } from "@/lib/os-foundation-types";

export type RecordFieldProvenanceInput = {
  businessId: string;
  entityType: string;
  entityId: string;
  fieldName: string;
  valueSnapshot: string;
  sourceType: FieldProvenanceSourceType;
  sourceRecordId?: string | null;
  createdByUserId?: string | null;
  approvedByUserId?: string | null;
  approvedAt?: string | null;
  createdAt?: string;
};

export function recordFieldProvenance(input: RecordFieldProvenanceInput): FieldProvenance {
  const created_at = input.createdAt || new Date().toISOString();
  return {
    id: `fp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    business_id: input.businessId,
    entity_type: input.entityType,
    entity_id: input.entityId,
    field_name: input.fieldName,
    value_snapshot: input.valueSnapshot,
    source_type: input.sourceType,
    source_record_id: input.sourceRecordId || null,
    created_by_user_id: input.createdByUserId || null,
    approved_by_user_id: input.approvedByUserId || null,
    created_at,
    approved_at: input.approvedAt || (input.approvedByUserId ? created_at : null),
  };
}

export function getFieldProvenanceForEntity(records: FieldProvenance[], entityType: string, entityId: string, fieldName?: string) {
  return records
    .filter((row) => row.entity_type === entityType && row.entity_id === entityId && (!fieldName || row.field_name === fieldName))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export function latestFieldProvenance(records: FieldProvenance[], entityType: string, entityId: string, fieldName: string) {
  return getFieldProvenanceForEntity(records, entityType, entityId, fieldName)[0] || null;
}
