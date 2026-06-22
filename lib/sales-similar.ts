import { getCustomerFacingProductImage } from "@/lib/customerFacingImages";
import type * as T from "@/lib/os-types";

export type DesiredSalesAttributes = {
  product_type?: string;
  colour_family?: string;
  fabric_type?: string;
  work_type?: string;
  work_density?: string;
  occasion?: string;
  motif_type?: string;
  budget_max?: number | null;
  catalogue_ready?: boolean;
};

export type SalesVisualSummary = {
  productType: string;
  colourPalette: string[];
  fabric: string;
  workType: string;
  occasion: string;
  workDensity: string;
  motifType: string;
};

export type SimilarProductMatch = {
  product: T.Product;
  reasons: string[];
  score: number;
  summary: SalesVisualSummary;
};

export type SalesSimilarityData = {
  productVersions: T.ProductVersion[];
  inventoryUnits: T.InventoryUnit[];
  visualFingerprints: T.ProductVisualFingerprint[];
  visualAttributes: T.ProductVisualAttribute[];
  media: T.ProductMedia[];
  interactions?: T.CustomerInteraction[];
};

const lower = (value?: string | null) => String(value || "").trim().toLowerCase();

const attributeValue = (attributes: T.ProductVisualAttribute[], key: string) =>
  attributes.find((attribute) => attribute.attribute_key === key)?.attribute_value || "";

const currentVersionFor = (productId: string, versions: T.ProductVersion[]) =>
  versions
    .filter((version) => version.product_passport_id === productId)
    .sort((a, b) => b.version_number - a.version_number || b.created_at.localeCompare(a.created_at))[0] || null;

export function getProductSalesVisualSummary(product: T.Product, data: SalesSimilarityData): SalesVisualSummary {
  const fingerprint = data.visualFingerprints.find((item) => item.product_passport_id === product.id) || null;
  const attributes = data.visualAttributes.filter((item) => item.product_passport_id === product.id);
  const colours = [
    attributeValue(attributes, "primary_colour"),
    attributeValue(attributes, "secondary_colour"),
    attributeValue(attributes, "accent_colour"),
    attributeValue(attributes, "colour_family") || fingerprint?.colour_family || product.color_note,
  ].filter((item, index, list) => Boolean(item) && list.indexOf(item) === index);

  return {
    productType: attributeValue(attributes, "product_type") || fingerprint?.product_type || product.product_type || "Product",
    colourPalette: colours.length ? colours : product.color_note ? [product.color_note] : [],
    fabric: attributeValue(attributes, "fabric_type") || fingerprint?.fabric || "",
    workType: attributeValue(attributes, "work_type") || fingerprint?.work_type || "",
    occasion: attributeValue(attributes, "occasion") || fingerprint?.occasion || "",
    workDensity: attributeValue(attributes, "work_density") || "",
    motifType: attributeValue(attributes, "motif_type") || "",
  };
}

export function findSimilarProductsByDesiredAttributes({
  baseProduct,
  desiredAttributes,
  products,
  data,
  customerContext,
}: {
  baseProduct?: T.Product | null;
  desiredAttributes: DesiredSalesAttributes;
  products: T.Product[];
  data: SalesSimilarityData;
  customerContext?: T.CustomerPassport | null;
}): SimilarProductMatch[] {
  const baseSummary = baseProduct ? getProductSalesVisualSummary(baseProduct, data) : null;
  const rejectedIds = new Set(
    data.interactions
      ?.filter((interaction) => customerContext && interaction.customer_passport_id === customerContext.id && interaction.interaction_type === "rejected")
      .map((interaction) => interaction.product_id) || [],
  );

  const target = {
    productType: desiredAttributes.product_type || baseSummary?.productType || "",
    colour: desiredAttributes.colour_family || baseSummary?.colourPalette[0] || "",
    fabric: desiredAttributes.fabric_type || baseSummary?.fabric || "",
    workType: desiredAttributes.work_type || baseSummary?.workType || "",
    workDensity: desiredAttributes.work_density || baseSummary?.workDensity || "",
    occasion: desiredAttributes.occasion || baseSummary?.occasion || "",
    motifType: desiredAttributes.motif_type || baseSummary?.motifType || "",
  };

  return products
    .filter((product) => product.id !== baseProduct?.id && product.status !== "sold" && !rejectedIds.has(product.id))
    .map((product) => {
      const summary = getProductSalesVisualSummary(product, data);
      const unit = data.inventoryUnits.find((item) => item.product_id === product.id);
      const version = currentVersionFor(product.id, data.productVersions);
      const image = getCustomerFacingProductImage(data.media.filter((item) => item.product_id === product.id));
      const price = unit?.selling_price || Number(product.price_band.match(/\d+/)?.[0] || 0) * 1000 || 0;
      const reasons: string[] = [];
      let score = 0;

      if (lower(target.productType) && lower(summary.productType) === lower(target.productType)) {
        score += 4;
        reasons.push("Same product type");
      }
      if (lower(target.colour) && summary.colourPalette.some((colour) => lower(colour) === lower(target.colour))) {
        score += 3;
        reasons.push("Matching colour");
      }
      if (lower(target.fabric) && lower(summary.fabric) === lower(target.fabric)) {
        score += 3;
        reasons.push("Similar fabric");
      }
      if (lower(target.workType) && lower(summary.workType) === lower(target.workType)) {
        score += 3;
        reasons.push("Similar work type");
      }
      if (lower(target.occasion) && lower(summary.occasion) === lower(target.occasion)) {
        score += 2;
        reasons.push("Same occasion");
      }
      if (lower(target.workDensity) && lower(summary.workDensity) === lower(target.workDensity)) {
        score += 1;
        reasons.push("Similar work density");
      }
      if (lower(target.motifType) && lower(summary.motifType) === lower(target.motifType)) {
        score += 1;
        reasons.push("Similar motif");
      }
      if (desiredAttributes.budget_max && price > 0 && price <= desiredAttributes.budget_max) {
        score += 2;
        reasons.push("Within budget");
      }
      if (desiredAttributes.catalogue_ready && image.status === "available") {
        score += 1;
        reasons.push("Catalogue ready");
      }
      if (unit && unit.status !== "sold" && version?.stage !== "sold") {
        score += 1;
        reasons.push("Available");
      }

      return { product, reasons: reasons.slice(0, 4), score, summary };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.product.title.localeCompare(b.product.title));
}
