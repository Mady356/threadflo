import { insertRow, requireFields, selectRows, updateRows } from "@/services/db";

export async function importLegacyRows(input: { business_group_id: string; company_entity_id: string; legacy_system_name: string; rows: Array<Record<string, unknown>>; record_type?: string }) {
  requireFields(input, ["business_group_id", "company_entity_id", "legacy_system_name"], "Legacy import");
  return Promise.all(input.rows.map((row) => insertRow("legacy_erp_records", {
    business_group_id: input.business_group_id,
    company_entity_id: input.company_entity_id,
    legacy_system_name: input.legacy_system_name,
    record_type: input.record_type,
    raw_payload: row,
    enrichment_status: "not_started",
  }, "legacy")));
}

export async function searchLegacyRecords(business_group_id: string, query: string) {
  const rows = await selectRows<Record<string, unknown>>("legacy_erp_records", { business_group_id });
  return rows.filter((row) => JSON.stringify(row.raw_payload).toLowerCase().includes(query.toLowerCase()));
}

export async function linkLegacyRecord(legacyRecordId: string, linked_entity_type: string, linked_entity_id: string, created_by?: string) {
  const link = await insertRow("legacy_links", { legacy_record_id: legacyRecordId, linked_entity_type, linked_entity_id, link_reason: "manual enrichment", created_by }, "legacy-link");
  const patch = linked_entity_type === "product" ? { linked_product_id: linked_entity_id, enrichment_status: "partially_enriched" } : { enrichment_status: "partially_enriched" };
  await updateRows("legacy_erp_records", { id: legacyRecordId }, patch);
  return link;
}

export const legacyService = { importLegacyRows, searchLegacyRecords, linkLegacyRecord };
