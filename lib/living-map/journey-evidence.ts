import { JOURNEYS } from "./journeys";
import { componentAudit, journeyAudit } from "./map-audit";

type Evidence = { observed: string; score?: number; url: string };
const directories: Record<string, Evidence> = {
  agents: {
    observed: "Five roles have registered capabilities. Storefront has a separate experiment. Messaging remains optional.",
    url: "https://github.com/Mady356/threadflo/blob/8e2c76fa6f08dac70f162430c4d07a3e70c59009/lib/intelligence/agent-roles.ts",
  },
  integrations: {
    observed: "Zoho Books delivery and Bridge printing exist in the repository. The staging check had no test company configured. Desktop setup still needs a review on the intended devices.",
    url: "https://github.com/Mady356/threadflo/blob/8e2c76fa6f08dac70f162430c4d07a3e70c59009/docs/bridge/IMPLEMENTATION_STATUS.md",
  },
  tech: {
    observed: "Invoice recovery, barcode routing and visual suggestions have separate tests. Review the device and accuracy limits for each.",
    url: "https://github.com/Mady356/threadflo/blob/8e2c76fa6f08dac70f162430c4d07a3e70c59009/docs/release/unified-integration/README.md",
  },
};

// Snapshot suggestions are never used by progress, approvals or task execution.
export const journeyEvidence: Record<string, Evidence> = Object.fromEntries(
  Object.keys(JOURNEYS).map(id => {
    const finding = journeyAudit(id);
    // Items added from the engineering catalogue keep its reference review, without a suggested score.
    const reference = finding ? undefined : componentAudit(JOURNEYS[id].componentId);
    if (reference) return [id, { observed: reference.observed, url: reference.sources[0][1] }];
    if (!finding) return [id, directories[id]];
    return [id, { observed: finding.observed, score: finding.score, url: finding.sources[0][1] }];
  }),
);
