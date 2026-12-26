/** Details staff tapped or typed when they first bought an item. The database keeps them with the item (`metadata.purchase_attributes`). */
const LABELS: Record<string, string> = { work: "Work", otherColours: "Other colours", fabric: "Fabric", pattern: "Pattern", fit: "Fit", productState: "Product state", collection: "Collection" };

export type SavedDetail = { label: string; value: string };
export function savedDetails(metadata: unknown): SavedDetail[] {
  const saved = (metadata as { purchase_attributes?: Record<string, unknown> } | null)?.purchase_attributes ?? {};
  return Object.entries(LABELS).flatMap(([key, label]) => { const value = saved[key]; return typeof value === "string" && value.trim() ? [{ label, value: value.trim() }] : []; });
}
/** The same details as plain words, for item search. */
export const savedDetailWords = (metadata: unknown) => savedDetails(metadata).map((detail) => detail.value).join(" ");
