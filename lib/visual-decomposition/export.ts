import type { Decomposition } from "./contracts";

export function annotationExport(result: Decomposition) {
  const categories = Array.from(new Set(result.regions.map(region => region.label || region.kind))).map((name, index) => ({ id: index + 1, name }));
  const categoryId = new Map(categories.map(category => [category.name, category.id]));
  return {
    format: "threadflo-visual-annotations-v1",
    generatedAt: new Date().toISOString(),
    splitKey: result.image.sha256,
    images: [{ id: result.image.id, fileName: result.image.name, width: result.image.width, height: result.image.height, sha256: result.image.sha256 }],
    categories,
    regions: result.regions.map(region => ({ id: region.id, imageId: result.image.id, parentId: region.parentId, categoryId: categoryId.get(region.label || region.kind), bbox: region.bboxOriginal, polygon: region.polygonOriginal, mask: region.mask, confidence: region.confidence, verification: region.semanticStatus === "human_corrected" ? "human_verified" : "needs_review" })),
    landmarks: result.landmarks,
    relationships: result.relationships,
    provenance: { pipelineRun: result.pipelineRun, capabilities: result.capabilities },
  };
}
