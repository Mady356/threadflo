import {itemBusinessCode, validNamingRule, type ItemNamingRule, type NamingField} from '@/lib/threadflo/item-naming';
import type * as T from "@/lib/os-types";
import { productCodesFromId } from "@/lib/product-ids";

export type CodeGenerationStatus = "incomplete" | "draft" | "generated" | "manually_overridden";

export type BusinessProductCodeInput = {
  namingRule?: ItemNamingRule | null;
  namingParts?: Record<NamingField,string>;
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
  return raw;
}

export function getSupplierMasterCode(supplier?: Pick<T.ExternalParty, "name" | "party_type"> & {
  supplier_code?: string | null;
  metadata?: Record<string, unknown>;
} | null): string {
  if (!supplier) return "";
  const explicit = supplier.supplier_code || String(supplier.metadata?.supplier_code || "");
  if (explicit) return normalizeBusinessCodePart(explicit, 6);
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
  const parts = {supplierCode: input.supplierCode || '',designerCode: input.designerCode || '',categoryCode: input.categoryCode || '',designNumber: input.designNumber || '',pieceSerial: input.pieceSerial || ''};
  // Issued identities are immutable even after business settings or names change.
  if (input.currentCode) return {code:input.currentCode,parts,status:'generated',errors:[],duplicate:false};
  if (!input.namingRule || !validNamingRule(input.namingRule)) return {code:null,parts,status:'incomplete',errors:['Load the business naming rules before creating a code.'],duplicate:false};
  const values = input.namingParts || {who:parts.supplierCode || parts.designerCode,product:parts.categoryCode,design:parts.designNumber,colour:''};
  const missing = input.namingRule.fields.filter(key=>key!=='colour'&&!values[key]?.trim());
  const code = String(input.manualOverride || itemBusinessCode(input.namingRule,values)).trim();
  const duplicate = (input.existingProductCodes || []).some(existing=>String(existing || '').trim().toLocaleLowerCase()===code.toLocaleLowerCase());
  return {code:missing.length ? null : code || null,parts,status:missing.length?'incomplete':duplicate?'draft':'generated',errors:missing.length?[`Enter ${missing.join(', ')} for this business naming rule.`]:duplicate?['This code already exists. Choose the existing design or review the naming rule.']:code?[]:['The naming rule produced an empty code.'],duplicate};
}

export function getProductDisplayCode(product: Pick<T.Product, "id" | "barcode" | "palki_sku" | "business_product_code">): string {
  return product.business_product_code || product.barcode || product.palki_sku || product.id;
}

export function getProductBarcodeValue(product: Pick<T.Product, "id" | "barcode" | "palki_sku" | "business_product_code" | "barcode_value">): string {
  return product.barcode_value || product.barcode || product.business_product_code || product.palki_sku || product.id;
}

export function getProductShortCode(product: Pick<T.Product, "id" | "business_product_code">): string {
  if (product.business_product_code) {
    const parts = product.business_product_code.split("-");
    return parts.length >= 2 ? parts.slice(-2).join("-") : product.business_product_code;
  }
  return productCodesFromId(product.id).shortCode;
}
