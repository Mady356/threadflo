import type { AttributeDefinition, AttributeValueType } from "./contracts";

const definitions = [
  ["vision.pattern.surface_measurements", "measurement", "Surface motif measurements", "Normalised contrast-candidate measurements; visibility and perspective limit confidence.", "distribution", null],
  ["vision.quality.blur_variance", "measurement", "Blur variance", "Variance of a discrete luminance Laplacian.", "scalar", "variance"],
  ["vision.color.observed_lab_distribution", "primitive", "Observed Lab distribution", "Observed CIELAB distribution without claiming physical calibration.", "distribution", null],
  ["vision.color.white_balance_gains", "measurement", "Estimated white-balance gains", "Gray-world channel gains used for the standardized estimate.", "vector", null],
  ["vision.color.standardized_lab_distribution", "measurement", "Estimated standardized Lab distribution", "Distribution after estimated gray-world correction; illumination uncertainty applies.", "distribution", null],
  ["vision.geometry.width_height_ratio", "measurement", "Width-to-height ratio", "Image-space region width divided by height.", "scalar", "ratio"],
  ["vision.geometry.area_ratio", "measurement", "Image area coverage", "Region pixel area divided by input image area.", "scalar", "ratio"],
  ["vision.texture.gradient_orientation", "measurement", "Gradient orientation histogram", "Eight-bin gradient orientation histogram.", "histogram", null],
  ["vision.texture.local_contrast", "measurement", "Local contrast", "Standard deviation of luminance in the measured region.", "scalar", "luminance"],
  ["vision.texture.repeat_period", "measurement", "Horizontal repeat period", "Strongest horizontal grayscale autocorrelation lag normalized by region width.", "scalar", "ratio"],
  ["vision.pattern.motif_count", "measurement", "Motif count", "Count of connected decorative candidates passing measured size filters.", "scalar", "count"],
  ["vision.pattern.nearest_neighbor_spacing", "measurement", "Motif nearest-neighbor spacing", "Distribution of nearest motif centroid distances normalized by garment width.", "distribution", "ratio"],
  ["vision.pattern.coverage_ratio", "measurement", "Decorative coverage ratio", "Measured decorative candidate pixels divided by garment-region pixels.", "scalar", "ratio"],
  ["vision.semantic.component_class", "semantic", "Component interpretation", "Replaceable heuristic or model interpretation of a measured region.", "categorical", null],
] as const;

export const ATTRIBUTE_DEFINITIONS: AttributeDefinition[] = definitions.map(([id, namespace, name, description, valueType, unit]) => ({
  id,
  namespace,
  name,
  description,
  valueType: valueType as AttributeValueType,
  applicableEntityTypes: id.includes("quality") ? ["image"] : ["region"],
  unit,
  schemaVersion: 1,
  aliases: [],
  deprecated: false,
}));

export function validateAttributeRegistry(definitions: AttributeDefinition[]) {
  const ids = new Set<string>();
  const normalizedNames = new Set<string>();
  for (const definition of definitions) {
    if (ids.has(definition.id)) throw new Error(`Duplicate attribute id: ${definition.id}`);
    const name = `${definition.namespace}:${definition.name.toLowerCase().replace(/[^a-z0-9]+/g, "")}`;
    if (normalizedNames.has(name)) throw new Error(`Duplicate attribute name: ${definition.name}`);
    ids.add(definition.id);
    normalizedNames.add(name);
  }
  return true;
}

export function registerAttribute(definitions: AttributeDefinition[], definition: AttributeDefinition) {
  const next = [...definitions, definition];
  validateAttributeRegistry(next);
  return next;
}
