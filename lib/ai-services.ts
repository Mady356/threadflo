import { fingerprints, harmonyMatrices, products } from "@/lib/mock-data";

export async function suggestDesignAttributes(image: string) {
  return {
    image,
    source: "local_ai",
    attributes: [
      { attribute_type: "motif", attribute_value: "floral jaal", confidence_score: 0.78 },
      { attribute_type: "technique", attribute_value: "zari", confidence_score: 0.72 },
      { attribute_type: "density", attribute_value: "medium", confidence_score: 0.69 }
    ]
  };
}

export async function normalizeVocabularyTerm(rawTerm: string, category: string) {
  return {
    rawTerm,
    category,
    canonical_name: rawTerm.trim().toLowerCase(),
    review_status: "pending_review" as const,
    confidence_score: 0.74
  };
}

export async function findSimilarProducts(productId: string) {
  const product = products.find((item) => item.id === productId);
  return products.filter((item) => item.id !== productId && (item.category === product?.category || item.color === product?.color)).slice(0, 5);
}

export async function generateProductSummary(productId: string) {
  const product = products.find((item) => item.id === productId);
  return product ? `${product.sku} is a ${product.color} ${product.category} in ${product.fabric}, suited for ${product.occasion}.` : "Product not found.";
}

export async function generateSpatialFingerprint(image: string) {
  return {
    image,
    component_bounding_boxes: { body: [8, 12, 70, 78], border: [0, 72, 100, 94] },
    motif_coordinates: [{ x: 22, y: 34, size: 8 }, { x: 58, y: 62, size: 11 }],
    density_vectors: [22, 28, 36, 31]
  };
}

export async function generateHarmonyMatrix(productId: string) {
  return harmonyMatrices.filter((item) => item.product_id === productId);
}

export async function getSeedFingerprint(productId: string) {
  return fingerprints.find((item) => item.product_id === productId);
}
