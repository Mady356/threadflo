export const MERCHANT_CAP_SUMMARY_FIELDS = new Set([
  "cap.colour.primary",
  "cap.visor.shape",
]);
type Value = { availability: string; value: unknown };
/** Missing/hidden attributes are evidence, not positive merchant suggestions. Reviewed facts remain available. */
export function usefulCapField(
  attribute: string,
  accepted: Value | undefined,
  suggestion: Value | undefined,
  conflicts: readonly Value[] = [],
) {
  const positive = (v: Value | undefined) =>
    v?.availability === "value" && v.value !== null;
  return Boolean(
    positive(accepted) ||
    (MERCHANT_CAP_SUMMARY_FIELDS.has(attribute) &&
      (positive(suggestion) || conflicts.some(positive))),
  );
}
