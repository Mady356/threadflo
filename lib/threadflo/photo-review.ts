import type { Decomposition } from "@/lib/visual-decomposition/contracts";
import { purchaseSuggestionsFromSemantic } from "@/lib/intelligence/semantic";

export type OwnerSuggestions = {
  visualType: string;
  visualColorName: string;
  visualCollar: string;
  visualDecoration: string;
  visualFabric: string;
};

export const NECKLINES = ["Stand collar", "Shirt collar", "Round neck", "V-neck", "Boat neck", "Other"];
export const PRODUCT_TYPES = ["Kurta", "Saree", "Dupatta", "Lehenga", "Blouse", "Fabric", "Other"];
export const DECORATION = ["Repeated decoration", "Border along the lower edge", "Plain", "Other"];
export const COLOURS = ["Olive green", "Green", "Blue", "Red", "Gold", "Ivory", "Black", "White", "Brown", "Grey", "Other"];
export const FABRICS = ["Cotton", "Silk", "Chanderi", "Linen", "Wool", "Synthetic", "Other"];

export function colourName(hex?: string | null) {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return "Not identified";
  const value = Number.parseInt(hex.slice(1), 16);
  const red = (value >> 16) & 255, green = (value >> 8) & 255, blue = value & 255;
  const max = Math.max(red, green, blue), min = Math.min(red, green, blue);
  if (max < 45) return "Black";
  if (min > 210) return "White";
  if (max - min < 18) return min > 170 ? "Ivory" : "Grey";
  if (red > 150 && green > 110 && blue < 90 && red - blue > 40) return "Gold";
  if (green >= red && green >= blue && green - red < 40 && red > 70) return "Olive green";
  if (green > red && green >= blue) return "Green";
  if (blue > red && blue > green) return "Blue";
  if (red > green && red > blue) return "Red";
  if (red > green && green > blue) return "Brown";
  return "Not identified";
}

export function ownerSuggestions(input: { category?: string | null; fabric?: string | null; observedHex?: string | null; borderBands: number; motifGroups: number; semanticNeckline?: string | null; semanticDecoration?: string | null; semanticColor?: string | null; semanticCategory?: string | null }): OwnerSuggestions {
  return {
    visualType: input.category?.trim() || input.semanticCategory || "Not identified",
    visualColorName: input.semanticColor || colourName(input.observedHex),
    visualCollar: input.semanticNeckline || "Not identified",
    visualDecoration: input.semanticDecoration || (input.borderBands > 0 ? "Border along the lower edge" : "Not identified"),
    visualFabric: input.fabric?.trim() || "Not identified",
  };
}

export function ownerInputs(result: Pick<Decomposition, "observations" | "regions"> | null | undefined) {
  const color = result?.observations?.find(item => item.attributeId === "vision.color.observed_lab_distribution" && item.observability === "observed");
  const observedHex = (color?.value as { displayHexRange?: string[] } | undefined)?.displayHexRange?.[1] || "";
  const groups = result?.observations?.find(item => item.attributeId === "vision.pattern.motif_count");
  const motifGroups = typeof groups?.value === "object" && groups.value && "groups" in (groups.value as object) ? Number((groups.value as { groups?: number }).groups || 0) : 0;
  const borderBands = result?.regions?.filter(region => region.kind === "border_band" && !region.model?.id.includes("sam2")).length || 0;
  return { observedHex, borderBands, motifGroups };
}

export function suggestionsFromResult(result: Decomposition, category?: string | null, fabric?: string | null): OwnerSuggestions {
  const semantic = purchaseSuggestionsFromSemantic(result.semantic);
  return ownerSuggestions({
    category,
    fabric,
    semanticCategory: semantic.visualType,
    semanticColor: semantic.visualColorName,
    semanticNeckline: semantic.visualCollar,
    semanticDecoration: semantic.visualDecoration,
    ...ownerInputs(result),
  });
}

export function visualCacheKey(productId: string, photo: string) {
  return `threadflo:product-visual:v1:${productId}:${photo}`;
}
