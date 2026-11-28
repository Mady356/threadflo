import type { Box, Decomposition } from "@/lib/visual-decomposition/contracts";

export type ExtractionPreview = {
  width: number;
  height: number;
  swatches: string[];
  crops: { label: "Motif" | "Border"; box: Box }[];
};

/** Coordinates refer to the oriented source image returned for this saved run. */
export function extractionPreview(result: Decomposition): ExtractionPreview {
  const { width, height } = result.image;
  const observed = result.observations.find(row =>
    row.subjectId === result.summary.garmentRegionId &&
    row.attributeId === "vision.color.observed_lab_distribution"
  )?.value as { displayHexRange?: unknown } | undefined;
  const swatches = Array.isArray(observed?.displayHexRange)
    ? observed.displayHexRange.filter((hex): hex is string => typeof hex === "string" && /^#[0-9a-f]{6}$/i.test(hex))
    : [];
  const crops: ExtractionPreview["crops"] = [];
  for (const kind of ["motif", "border_band"] as const) {
    const region = result.regions.find(row => {
      const box = row.bboxOriginal;
      return row.kind === kind && !row.model.parameters.suppressed &&
        (kind !== "motif" || row.model.parameters.representative === true) &&
        box.x >= 0 && box.y >= 0 && box.width > 0 && box.height > 0 &&
        box.x + box.width <= width && box.y + box.height <= height;
    });
    if (region) crops.push({ label: kind === "motif" ? "Motif" : "Border", box: region.bboxOriginal });
  }
  return { width, height, swatches, crops };
}
