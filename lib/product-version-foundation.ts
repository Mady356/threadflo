import type * as T from "@/lib/os-types";

export function getCurrentProductVersion(productPassport: T.Product, versions: T.ProductVersion[]): T.ProductVersion | null {
  const productVersions = versions
    .filter((version) => version.product_passport_id === productPassport.id)
    .sort((a, b) => a.version_number - b.version_number);
  return productVersions.at(-1) || null;
}

export type CreateProductVersionFromEventInput = {
  productPassportId: string;
  versionNumber: number;
  versionLabel?: string | null;
  stage: T.ProductVersionStage;
  name: string;
  quantity: number;
  unit: string;
  locationId?: string | null;
  createdByUserId: string;
  createdFromEventId?: string | null;
  createdFromJobIssueId?: string | null;
  sourceVersionId?: string | null;
  notes?: string | null;
  availableQuantity?: number | null;
  issuedQuantity?: number | null;
  consumedQuantity?: number | null;
};

export function createProductVersionFromEvent(input: CreateProductVersionFromEventInput): T.ProductVersion {
  const created_at = new Date().toISOString();
  const available = input.availableQuantity ?? input.quantity;
  return {
    id: `ver-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    product_passport_id: input.productPassportId,
    version_number: input.versionNumber,
    stage: input.stage,
    name: input.name,
    location: input.locationId || null,
    quantity: input.quantity,
    unit: input.unit,
    original_quantity: input.quantity,
    available_quantity: available,
    issued_quantity: input.issuedQuantity ?? 0,
    consumed_quantity: input.consumedQuantity ?? 0,
    created_at,
    created_by: input.createdByUserId,
    source_version_id: input.sourceVersionId || null,
    linked_job_issue_id: input.createdFromJobIssueId || null,
    notes: input.notes || (input.versionLabel ? `Version: ${input.versionLabel}` : null),
  };
}

export function getVersionQuantitySummary(version: T.ProductVersion | null) {
  if (!version) {
    return {
      quantity: 0,
      unit: "pcs",
      available_quantity: 0,
      reserved_quantity: 0,
      issued_quantity: 0,
      received_quantity: 0,
      rejected_quantity: 0,
      sold_quantity: 0,
    };
  }

  const quantity = Number(version.quantity || 0);
  const available = Number(version.available_quantity ?? version.quantity ?? 0);
  const issued = Number(version.issued_quantity || 0);
  const consumed = Number(version.consumed_quantity || 0);
  const reserved = Math.max(0, quantity - available - issued);

  return {
    quantity,
    unit: version.unit || "pcs",
    available_quantity: available,
    reserved_quantity: reserved,
    issued_quantity: issued,
    received_quantity: consumed,
    rejected_quantity: 0,
    sold_quantity: version.stage === "sold" ? quantity : 0,
  };
}
