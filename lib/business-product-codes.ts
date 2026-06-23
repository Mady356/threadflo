import type * as T from "@/lib/os-types";
import { categoryCode, productCodesFromId } from "@/lib/product-ids";

export type CodeGenerationStatus = "incomplete" | "draft" | "generated" | "manually_overridden";

export type BusinessProductCodeInput = {
  supplierCode?: string | null;
  designerCode?: string | null;
  categoryCode?: string | null;
  designNumber?: string | null;
  pieceSerial?: string | null;
  manualOverride?: string | null;
  existingProductCodes?: Array<string | null | undefined>;
  currentCode?: string | null;
};

export type BusinessProductCodeResult = {
  code: string | null;
  parts: {
    supplierCode: string;
    designerCode: string;
    categoryCode: string;
    designNumber: string;
    pieceSerial: string;
  };
  status: CodeGenerationStatus;
  errors: string[];
  duplicate: boolean;
};

const CATEGORY_MASTER_CODES: Record<string, string> = {
  saree: "SAR",
  lehenga: "LEH",
  "ghagra set": "GHS",
  set: "GHS",
  suit: "SUT",
  dupatta: "DUP",
  blouse: "BLU",
  fabric: "FAB",
  component: "CMP",
  other: "OTH",
};

const KNOWN_SUPPLIER_CODES: Record<string, string> = {
  "rajesh textiles": "RJ",
  rajesh: "RJ",
  "advayam studio": "ADV",
  advayam: "ADV",
  palki: "PK",
};

const KNOWN_DESIGNER_CODES: Record<string, string> = {
  "advayam studio": "AV",
  advayam: "AV",
  aarav: "AV",
  palki: "PK",
};

export function normalizeBusinessCodePart(value?: string | null, maxLength?: number): string {
  const normalized = String(value || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "")
    .replace(/[^A-Z0-9-]/g, "");
  return maxLength ? normalized.slice(0, maxLength) : normalized;
}

export function getCategoryMasterCode(category?: string | null, productType?: string | null): string {
  const raw = String(category || productType || "other").trim().toLowerCase();
  return CATEGORY_MASTER_CODES[raw] || categoryCode(category, productType) || "OTH";
}

export function getSupplierMasterCode(supplier?: Pick<T.ExternalParty, "name" | "party_type"> & {
  supplier_code?: string | null;
  metadata?: Record<string, unknown>;
} | null): string {
  if (!supplier) return "";
  const explicit = supplier.supplier_code || String(supplier.metadata?.supplier_code || "");
  if (explicit) return normalizeBusinessCodePart(explicit, 6);
  const known = KNOWN_SUPPLIER_CODES[supplier.name.trim().toLowerCase()];
  if (known) return known;
  const words = supplier.name.split(/\s+/).filter(Boolean);
  const initials = words.length > 1 ? words.map((word) => word[0]).join("") : supplier.name.slice(0, 2);
  return normalizeBusinessCodePart(initials, 4);
}

export function getDesignerMasterCode(designer?: Pick<T.User | T.PersonProfile | T.ExternalParty, "name"> & {
  designer_code?: string | null;
  metadata?: Record<string, unknown>;
} | null): string {
  if (!designer) return "";
  const explicit = designer.designer_code || String(designer.metadata?.designer_code || "");
  if (explicit) return normalizeBusinessCodePart(explicit, 6);
  const known = KNOWN_DESIGNER_CODES[designer.name.trim().toLowerCase()];
  if (known) return known;
  const words = designer.name.split(/\s+/).filter(Boolean);
  const initials = words.length > 1 ? words.map((word) => word[0]).join("") : designer.name.slice(0, 2);
  return normalizeBusinessCodePart(initials, 4);
}

export function getNextPieceSerial({
  supplierCode,
  designerCode,
  categoryCode: categoryCodeValue,
  designNumber,
  existingProductCodes,
}: {
  supplierCode?: string | null;
  designerCode?: string | null;
  categoryCode?: string | null;
  designNumber?: string | null;
  existingProductCodes: Array<string | null | undefined>;
}): string {
  const prefixParts = [
    normalizeBusinessCodePart(supplierCode),
    normalizeBusinessCodePart(designerCode),
    normalizeBusinessCodePart(categoryCodeValue),
    normalizeBusinessCodePart(designNumber),
  ];
  if (prefixParts.some((part) => !part)) return "001";
  const prefix = `${prefixParts.join("-")}-`;
  const next = existingProductCodes
    .map((code) => normalizeBusinessCodePart(code))
    .filter((code) => code.startsWith(prefix))
    .map((code) => Number.parseInt(code.slice(prefix.length), 10))
    .filter((serial) => Number.isFinite(serial))
    .reduce((max, serial) => Math.max(max, serial), 0) + 1;
  return String(next).padStart(3, "0");
}

export function generateBusinessProductCode(input: BusinessProductCodeInput): BusinessProductCodeResult {
  const override = normalizeBusinessCodePart(input.manualOverride);
  const existingCodes = (input.existingProductCodes || []).map((code) => normalizeBusinessCodePart(code)).filter(Boolean);
  const currentCode = normalizeBusinessCodePart(input.currentCode);

  if (override) {
    const duplicate = existingCodes.some((code) => code === override && code !== currentCode);
    return {
      code: override,
      parts: { supplierCode: "", designerCode: "", categoryCode: "", designNumber: "", pieceSerial: "" },
      status: "manually_overridden",
      errors: duplicate ? ["This code already exists."] : [],
      duplicate,
    };
  }

  const parts = {
    supplierCode: normalizeBusinessCodePart(input.supplierCode),
    designerCode: normalizeBusinessCodePart(input.designerCode),
    categoryCode: normalizeBusinessCodePart(input.categoryCode),
    designNumber: normalizeBusinessCodePart(input.designNumber),
    pieceSerial: normalizeBusinessCodePart(input.pieceSerial),
  };
  const missing = [
    ["supplier code", parts.supplierCode],
    ["designer code", parts.designerCode],
    ["category code", parts.categoryCode],
    ["design number", parts.designNumber],
    ["piece serial", parts.pieceSerial],
  ].filter(([, value]) => !value).map(([label]) => String(label));
  if (missing.length) {
    return {
      code: null,
      parts,
      status: "incomplete",
      errors: [`Missing ${missing.join(", ")}.`],
      duplicate: false,
    };
  }

  const code = `${parts.supplierCode}-${parts.designerCode}-${parts.categoryCode}-${parts.designNumber}-${parts.pieceSerial}`;
  const duplicate = existingCodes.some((existing) => existing === code && existing !== currentCode);
  return {
    code,
    parts,
    status: duplicate ? "draft" : "generated",
    errors: duplicate ? ["This code already exists."] : [],
    duplicate,
  };
}

export function getProductDisplayCode(product: Pick<T.Product, "id" | "barcode" | "palki_sku" | "business_product_code">): string {
  return product.business_product_code || product.barcode || product.palki_sku || product.id;
}

export function getProductBarcodeValue(product: Pick<T.Product, "id" | "barcode" | "palki_sku" | "business_product_code" | "barcode_value">): string {
  return product.barcode_value || product.business_product_code || product.barcode || product.palki_sku || product.id;
}

export function getProductShortCode(product: Pick<T.Product, "id" | "business_product_code">): string {
  if (product.business_product_code) {
    const parts = product.business_product_code.split("-");
    return parts.length >= 2 ? parts.slice(-2).join("-") : product.business_product_code;
  }
  return productCodesFromId(product.id).shortCode;
}
