import { deliveryBranch } from "./engine";
import type { Job } from "./types";

/**
 * Phase 2 (GitHub App delivery to a draft PR) is out of scope. This describes
 * what would be pushed and opened, for review only. It makes no network call,
 * holds no credential and is never executable in phase 1.
 */
export type DeliveryPlan = {
  kind: "handoff_worker.delivery_plan";
  phase: 2;
  dryRun: true;
  network: "none";
  executable: false;
  jobId: string;
  repository: string;
  push: {
    branch: string;
    base: string;
    expectedCandidateDigest: string;
    verifierReceipt: string;
  };
  pullRequest: {
    draft: true;
    title: string;
    /** Handoff title, quoted as data. Never used in the branch name or any command. */
    quotedHandoffTitle: string;
    session: string;
    approvedPlanDigest: string | null;
    requiredChecks: string[];
  };
  credential: {
    kind: "github_app_installation";
    permissions: ["contents:write", "pull_requests:write"];
    scope: "this_repository_only";
    provisioned: false;
  };
  authorizedBy: string;
  authorizedActions: [];
};

export type DeliveryBlocker =
  | "not_awaiting_delivery"
  | "no_candidate"
  | "delivery_not_authorized"
  | "authorization_digest_mismatch"
  | "baseline_unknown"
  | "hosted_source";

export type DeliveryPlanResult =
  | { plan: DeliveryPlan; blockers: [] }
  | { plan: null; blockers: DeliveryBlocker[] };

/** Strip control characters and collapse whitespace so quoted text stays one inert line. */
export function quoteText(text: string, limit = 200) {
  const flat = Array.from(text, (char) =>
    char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ? " " : char,
  )
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length > limit ? `${flat.slice(0, limit - 1)}…` : flat;
}

export function deliveryPlan(job: Job, repository: string): DeliveryPlanResult {
  const blockers: DeliveryBlocker[] = [];
  if (job.source === "hosted") blockers.push("hosted_source");
  if (job.state !== "awaiting_delivery") blockers.push("not_awaiting_delivery");
  if (!job.candidate) blockers.push("no_candidate");
  if (!job.deliveryAuthorization) blockers.push("delivery_not_authorized");
  else if (
    job.candidate &&
    job.deliveryAuthorization.candidateDigest !== job.candidate.digest
  ) {
    blockers.push("authorization_digest_mismatch");
  }
  const base = job.handoff.pinned.repository;
  if (!base) blockers.push("baseline_unknown");
  if (blockers.length || !job.candidate || !job.deliveryAuthorization || !base)
    return { plan: null, blockers };
  return {
    plan: {
      kind: "handoff_worker.delivery_plan",
      phase: 2,
      dryRun: true,
      network: "none",
      executable: false,
      jobId: job.id,
      repository,
      push: {
        branch: deliveryBranch(job.id),
        base,
        expectedCandidateDigest: job.candidate.digest,
        verifierReceipt: job.candidate.verifierReceipt,
      },
      pullRequest: {
        draft: true,
        title: `Engineering review: ${job.id}`,
        quotedHandoffTitle: quoteText(job.title),
        session: job.handoff.session,
        approvedPlanDigest: job.approvedPlanDigest,
        requiredChecks: [...job.requiredChecks].sort(),
      },
      credential: {
        kind: "github_app_installation",
        permissions: ["contents:write", "pull_requests:write"],
        scope: "this_repository_only",
        provisioned: false,
      },
      authorizedBy: job.deliveryAuthorization.founder,
      authorizedActions: [],
    },
    blockers: [],
  };
}
