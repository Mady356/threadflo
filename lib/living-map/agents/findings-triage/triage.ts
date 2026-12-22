// Findings Triage: re-checks each backlog finding's machine-checkable evidence
// and proposes a status and a priority order. Read/propose only; the backlog is
// never edited. Finding text is data: it is quoted into the fields the
// assessment shape expects and never interpreted.
import { createHash } from "node:crypto";
import {
  checkCapability,
  checkCitedEvidence,
  checkResolution,
  checkVerification,
  repositoryIndex,
  STRUCTURAL_KINDS,
  type EvidenceCheck,
  type LinkedCapability,
  type RepositoryView,
  type ResolutionCheck,
  type VerificationState,
} from "./evidence";

/** Field names as in docs/architecture/engineering-backlog.json. */
export type BacklogFinding = {
  readonly id: string;
  readonly severity: string;
  readonly status: string;
  readonly owner: string;
  readonly summary: string;
  readonly action: string;
  readonly acceptance: string;
  readonly evidence: readonly string[];
};

export type Backlog = {
  readonly schemaVersion: number;
  readonly candidate: string;
  readonly findings: readonly BacklogFinding[];
};

export type ProposedStatus =
  "still_open" | "likely_resolved" | "evidence_missing" | "needs_human";

/** Same fields as `propose_assessment` in lib/living-map/scoped-mcp.mjs. */
export type AssessmentProposal = {
  id: string;
  item: string;
  goal: string;
  goalRevision: string;
  score: 1 | 2 | 3 | 4;
  rationale: string;
  evidence: string[];
  milestone: string;
};

export type TriageProposal = {
  findingId: string;
  fingerprint: string;
  revision: string;
  priority: number;
  recordedStatus: string;
  proposedStatus: ProposedStatus;
  changesRecordedStatus: boolean;
  reasons: string[];
  caveats: string[];
  priorityBasis: {
    severity: string;
    status: string;
    owner: string;
    critical: boolean | null;
    capabilities: string[];
    /** The backlog records no per-finding dates. */
    age: null;
  };
  evidenceChecked: EvidenceCheck[];
  assessment: AssessmentProposal;
  authorizedActions: [];
};

export type TriageInput = {
  backlog: Backlog;
  capabilities: readonly LinkedCapability[];
  repo: RepositoryView;
  resolutionChecks?: Readonly<Record<string, readonly ResolutionCheck[]>>;
  /** capability id → verification state from `engineering:context -- health`. */
  verification?: Readonly<Record<string, VerificationState>>;
};

export type TriageReport = {
  schemaVersion: 1;
  backlogCandidate: string;
  proposals: TriageProposal[];
  counts: {
    recorded: Record<string, number>;
    proposed: Record<ProposedStatus, number>;
  };
  caveats: string[];
  authorizedActions: [];
};

const RECORDED = ["unresolved", "partial", "revalidate", "resolved"] as const;
const SCORE: Record<ProposedStatus, 1 | 2 | 3 | 4> = {
  evidence_missing: 1,
  still_open: 2,
  needs_human: 3,
  likely_resolved: 4,
};
const GROUP: Record<ProposedStatus, number> = {
  still_open: 0,
  evidence_missing: 1,
  needs_human: 2,
  likely_resolved: 3,
};
/** Proposed status vs recorded status, for `changesRecordedStatus`. */
const MATCHES: Record<ProposedStatus, readonly string[]> = {
  still_open: ["unresolved", "partial"],
  likely_resolved: ["resolved"],
  evidence_missing: [],
  needs_human: ["revalidate"],
};

const severityRank = (severity: string) => {
  const match = /^P(\d)$/.exec(severity);
  return match ? Number(match[1]) : 9;
};
const statusRank = (status: string) => {
  const index = (RECORDED as readonly string[]).indexOf(status);
  return index === -1 ? RECORDED.length : index;
};
const criticalRank = (critical: boolean | null) =>
  critical === true ? 0 : critical === null ? 1 : 2;

const clip = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const uuidFrom = (hex: string) =>
  `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${((parseInt(hex[16], 16) & 3) | 8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;

export function decideStatus(
  recorded: string,
  checks: readonly EvidenceCheck[],
): { status: ProposedStatus; reasons: string[] } {
  const reasons: string[] = [];
  if (!(RECORDED as readonly string[]).includes(recorded))
    return {
      status: "needs_human",
      reasons: ["recorded_status_not_recognised"],
    };
  const structuralFails = checks.filter(
    (c) => c.result === "fail" && STRUCTURAL_KINDS.includes(c.kind),
  );
  if (structuralFails.length) {
    reasons.push("cited_evidence_missing");
    if (structuralFails.some((c) => c.origin !== "finding"))
      reasons.push("linked_test_or_source_missing");
    return { status: "evidence_missing", reasons };
  }
  const contradicting = checks.filter((c) => c.result === "fail");
  if (contradicting.length) {
    if (contradicting.some((c) => c.kind === "pattern"))
      reasons.push("resolution_check_contradicted");
    if (contradicting.some((c) => c.kind === "verification"))
      reasons.push("current_verification_failure");
    if (recorded === "resolved")
      reasons.push("recorded_resolved_but_check_failed");
    return { status: "still_open", reasons };
  }
  const known = checks.filter((c) => c.result !== "unknown");
  const unknown = checks.filter((c) => c.result === "unknown");
  const confirmations = checks.filter(
    (c) =>
      c.result === "pass" &&
      (c.kind === "pattern" || c.kind === "verification"),
  );
  if (!known.length)
    return {
      status: "needs_human",
      reasons: ["no_machine_checkable_evidence"],
    };
  if (recorded === "resolved") {
    if (confirmations.length)
      return {
        status: "likely_resolved",
        reasons: ["resolution_confirmed_by_check"],
      };
    return {
      status: "needs_human",
      reasons: ["resolution_not_machine_confirmed"],
    };
  }
  const patternPasses = confirmations.filter((c) => c.kind === "pattern");
  if (patternPasses.length) {
    // An open finding is only proposed resolved when nothing it cites is unknown.
    if (!unknown.length)
      return {
        status: "likely_resolved",
        reasons: ["resolution_confirmed_by_check", "no_unknown_evidence"],
      };
    return {
      status: "needs_human",
      reasons: ["partial_resolution_signal", "unknown_evidence_remains"],
    };
  }
  if (recorded === "revalidate")
    return { status: "needs_human", reasons: ["recorded_revalidate"] };
  return {
    status: "still_open",
    reasons: ["cited_evidence_present", "no_resolution_check"],
  };
}

function rationale(
  proposed: ProposedStatus,
  recorded: string,
  reasons: readonly string[],
  checks: readonly EvidenceCheck[],
): string {
  const count = (result: string) =>
    checks.filter((c) => c.result === result).length;
  return clip(
    `Proposed ${proposed} (recorded ${recorded}). Reasons: ${reasons.join(", ")}. ` +
      `Checked ${checks.length} evidence items: ${count("pass")} pass, ${count("fail")} fail, ${count("unknown")} unknown. ` +
      "Automated triage proposal; a founder must review it and the backlog is unchanged.",
    900,
  );
}

function evidenceLines(checks: readonly EvidenceCheck[]): string[] {
  const order = { fail: 0, unknown: 1, pass: 2 } as const;
  return [...checks]
    .sort((a, b) => order[a.result] - order[b.result])
    .slice(0, 8)
    .map((c) =>
      clip(`${c.kind} ${c.ref} (${c.origin}): ${c.result} ${c.detail}`, 500),
    );
}

export function triageFindings(input: TriageInput): TriageReport {
  const repo = repositoryIndex(input.repo);
  const caveats = ["backlog_has_no_finding_dates_age_not_ranked"];
  if (repo.scripts() === null) caveats.push("package_scripts_unreadable");
  if (!input.verification) caveats.push("verification_states_not_supplied");
  const seen = new Set<string>();

  const unordered = input.backlog.findings.flatMap((finding) => {
    if (seen.has(finding.id)) {
      caveats.push(`duplicate_finding_id:${finding.id}`);
      return [];
    }
    seen.add(finding.id);
    const linked = input.capabilities.filter((c) =>
      c.findings.includes(finding.id),
    );
    const checks: EvidenceCheck[] = [
      ...finding.evidence.flatMap((value) =>
        checkCitedEvidence(String(value), repo),
      ),
      ...linked.flatMap((capability) => checkCapability(capability, repo)),
      ...(input.resolutionChecks?.[finding.id] ?? []).map((check) =>
        checkResolution(check, repo),
      ),
      ...linked.flatMap((capability) => {
        const check = checkVerification(
          capability.id,
          input.verification?.[capability.id],
        );
        return check ? [check] : [];
      }),
    ];
    const { status, reasons } = decideStatus(finding.status, checks);
    const findingCaveats: string[] = [];
    if (checks.some((c) => c.kind === "link"))
      findingCaveats.push("external_links_not_rechecked");
    if (checks.some((c) => c.detail === "stale"))
      findingCaveats.push("linked_verification_stale");
    if (!linked.length)
      findingCaveats.push("no_linked_capability_user_impact_unknown");
    const revision = hash(
      JSON.stringify([finding, checks, input.backlog.candidate]),
    );
    const proposal: TriageProposal = {
      findingId: finding.id,
      fingerprint: hash(`finding:${finding.id}`).slice(0, 24),
      revision: revision.slice(0, 24),
      priority: 0,
      recordedStatus: finding.status,
      proposedStatus: status,
      changesRecordedStatus: !MATCHES[status].includes(finding.status),
      reasons,
      caveats: findingCaveats,
      priorityBasis: {
        severity: finding.severity,
        status: finding.status,
        owner: finding.owner,
        critical: linked.length ? linked.some((c) => c.critical) : null,
        capabilities: linked.map((c) => c.id),
        age: null,
      },
      evidenceChecked: checks,
      assessment: {
        id: uuidFrom(revision),
        item: finding.id,
        goal: clip(String(finding.acceptance), 850),
        goalRevision: input.backlog.candidate,
        score: SCORE[status],
        rationale: rationale(status, finding.status, reasons, checks),
        evidence: evidenceLines(checks),
        milestone: clip(String(finding.action), 350),
      },
      authorizedActions: [],
    };
    return [proposal];
  });

  const proposals = unordered.sort(
    (a, b) =>
      GROUP[a.proposedStatus] - GROUP[b.proposedStatus] ||
      severityRank(a.priorityBasis.severity) -
        severityRank(b.priorityBasis.severity) ||
      criticalRank(a.priorityBasis.critical) -
        criticalRank(b.priorityBasis.critical) ||
      statusRank(a.recordedStatus) - statusRank(b.recordedStatus) ||
      (a.findingId < b.findingId ? -1 : a.findingId > b.findingId ? 1 : 0),
  );
  proposals.forEach((p, index) => (p.priority = index + 1));

  const recorded: Record<string, number> = {};
  const proposed: Record<ProposedStatus, number> = {
    still_open: 0,
    likely_resolved: 0,
    evidence_missing: 0,
    needs_human: 0,
  };
  for (const p of proposals) {
    recorded[p.recordedStatus] = (recorded[p.recordedStatus] ?? 0) + 1;
    proposed[p.proposedStatus] += 1;
  }
  return {
    schemaVersion: 1,
    backlogCandidate: input.backlog.candidate,
    proposals,
    counts: { recorded, proposed },
    caveats,
    authorizedActions: [],
  };
}
