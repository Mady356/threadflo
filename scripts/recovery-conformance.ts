/** Shared recovery expectations for isolated fixtures. Each owner maps its own durable state. */
import assert from "node:assert/strict";

type Disposition = "deferred" | "recovered" | "fenced" | "held" | "reconciled";

type RecoveryRequirement = {
  disposition: readonly Disposition[];
  duplicateEffects: 0;
};

export const recoveryConformance = {
  retryable_failure: { disposition: ["deferred"], duplicateEffects: 0 },
  provider_unavailable: { disposition: ["deferred"], duplicateEffects: 0 },
  expired_claim: { disposition: ["recovered", "held"], duplicateEffects: 0 },
  replaced_claim: { disposition: ["fenced"], duplicateEffects: 0 },
  lost_acknowledgement: { disposition: ["recovered", "held"], duplicateEffects: 0 },
  ambiguous_external_outcome: { disposition: ["held"], duplicateEffects: 0 },
  reconciliation: { disposition: ["reconciled"], duplicateEffects: 0 },
  duplicate_delivery: { disposition: ["fenced"], duplicateEffects: 0 },
  partial_execution: { disposition: ["recovered"], duplicateEffects: 0 },
  human_review: { disposition: ["held"], duplicateEffects: 0 },
} satisfies Record<string, RecoveryRequirement>;

export function assertRecovery(
  scenario: keyof typeof recoveryConformance,
  disposition: Disposition | null,
  duplicateEffects: number,
) {
  const expected: RecoveryRequirement = recoveryConformance[scenario];
  assert(disposition && expected.disposition.includes(disposition), `${scenario}: unexpected disposition ${disposition}`);
  assert.equal(duplicateEffects, expected.duplicateEffects, `${scenario}: duplicate effects`);
}
