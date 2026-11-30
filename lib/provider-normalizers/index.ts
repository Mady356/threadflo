import type { Normalizer } from "./common";
import { razorpayNormalizers } from "./razorpay";
import { shiprocketNormalizers } from "./shiprocket";
import { shopifyNormalizers } from "./shopify";

export { emitter, recordHash, exponentFor } from "./common";
export type { Normalized, NormalizationIssue, Normalizer, SourceEvidence } from "./common";
export { shipmentStage } from "./shiprocket";

/**
 * Connect provider id (adapter manifest id) to the canonical provider family used in identity keys.
 * An adapter id can change with a release; the provider family cannot. Coordination item C2.
 */
export const CANONICAL_PROVIDER: Record<string, string> = {
  "shopify.research": "shopify",
  "razorpay.research": "razorpay",
  shiprocket: "shiprocket",
  "synthetic.shiprocket": "shiprocket",
};

export const NORMALIZERS: Normalizer[] = [...shopifyNormalizers, ...razorpayNormalizers, ...shiprocketNormalizers];

export function normalizerFor(provider: string, objectType: string): Normalizer | null {
  return NORMALIZERS.find((n) => n.provider === provider && n.objectTypes.includes(objectType)) ?? null;
}
