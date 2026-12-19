import { GRAPH_NODES, GRAPH_VERSION, nodeNeighbourhood, validateGraph } from "./graph";

export const ENGINEERING_SCHEMA_VERSION = 2;
const SHA = /^[0-9a-f]{40}$/;
const SLUG = /^[a-z][a-z0-9-]+$/;
const FINDING_ID = /^TF-[A-Z]?\d{2}$/;
const TASK_ID = /^ENG-\d{3}$/;

export type Finding = {
  id: string;
  severity: string;
  status: string;
  owner: string;
  summary: string;
  action: string;
  acceptance: string;
  evidence: readonly string[];
};

export type EngineeringTest =
  | { script: string; paths: readonly string[] }
  | { command: string; paths: readonly string[] };
export type Requirement = {
  authority: "owner_decision" | "repository_contract";
  revision: string;
  summary: string;
  reference: string;
};
type EvidenceBase = { id: string; revision: string; scope: string; reference: string };
export type EngineeringEvidence =
  | (EvidenceBase & { layer: "intended"; method: "repository_contract" | "owner_decision"; watches: readonly string[] })
  | (EvidenceBase & { layer: "verified"; method: "independent_fixture" | "release_team_fixture" | "github_actions"; result: "pass" | "fail"; watches: readonly string[]; testPaths: readonly string[] })
  | (EvidenceBase & { layer: "deployed"; method: "hosting_metadata" | "database_catalog"; environment: string; observedAt: string });

export type EngineeringCapability = {
  id: string;
  nodeIds: readonly string[];
  coverage?: "partial" | "unmapped";
  dependencies?: readonly string[];
  owner: string;
  critical: boolean;
  requirements: readonly Requirement[];
  invariants: readonly { id: string; text: string }[];
  authority: { data: string; transaction: string; authorization: string };
  source: readonly string[];
  limitations: readonly string[];
  tests: readonly EngineeringTest[];
  findings: readonly string[];
  evidence: readonly EngineeringEvidence[];
};

export type EngineeringTask = {
  id: string;
  baseCommit: string;
  capabilityId: string;
  owner: string;
  scope: string;
  ownedPaths: readonly string[];
  exclusions: readonly string[];
  dependencies: readonly string[];
  findings: readonly string[];
  assumptions: Readonly<Record<string, string>>;
};

export type EngineeringReleaseEvidence = {
  revision: string;
  method: "github_actions";
  scope: string;
  result: "pass" | "fail";
  reference: string;
};

export type EngineeringHandoff = {
  taskId: string;
  baseCommit: string;
  owner: string;
  scope: string;
  ownedPaths: readonly string[];
  exclusions: readonly string[];
  dependencies: readonly string[];
  findings: readonly string[];
  assumptions: Readonly<Record<string, string>>;
  reviewEvidence?: string;
  tests: readonly { command: string; result: "pass" | "fail" | "blocked"; evidence: string }[];
  evidence: readonly string[];
  remainingRisks: readonly string[];
  status: "planned" | "in_progress" | "ready_for_review" | "accepted" | "blocked";
};

export type DiagnosticTask = {
  taskId: string;
  objective: string;
  permittedSources: readonly { kind: "repository" | "synthetic_artifact"; reference: string }[];
  findings: readonly string[];
  hypotheses: readonly { statement: string; state: "supported" | "unverified" | "rejected" }[];
  reproduction: readonly { revision: string; method: "synthetic_fixture"; result: "pass" | "fail"; reference: string }[];
  recommendedVerification: readonly string[];
  diagnosis: { conclusion: string; limitations: readonly string[] };
  review: { status: "pending_human_review" }
    | { status: "accepted" | "changes_requested"; evidence: string };
};

export const diagnosticDenials = {
  productionAccess: false, readTenantRecords: false, providerAccess: false, writeCode: false,
  mutateRecords: false, deploy: false, callModel: false,
} as const;

export type Freshness =
  | { state: "current" }
  | { state: "stale"; changedPaths: readonly string[] }
  | { state: "unavailable"; reason: "revision_or_footprint_unavailable" };

export function engineeringEvidencePaths(record: Exclude<EngineeringEvidence, { layer: "deployed" }>) {
  return [...new Set(record.layer === "verified" ? [...record.watches, ...record.testPaths, "package-lock.json"] : record.watches)];
}

export function assessFreshness(
  record: Exclude<EngineeringEvidence, { layer: "deployed" }>,
  changedSince: (revision: string, paths: readonly string[]) => readonly string[] | null,
): Freshness {
  const changedPaths = changedSince(record.revision, engineeringEvidencePaths(record));
  if (!changedPaths) return { state: "unavailable", reason: "revision_or_footprint_unavailable" };
  return changedPaths.length ? { state: "stale", changedPaths } : { state: "current" };
}

export function isRepositoryPath(path: string) {
  return /^[a-zA-Z0-9_.@/\[\]-]+$/.test(path)
    && path.split("/").every(part => part !== "" && part !== "." && part !== ".." && part !== ".git");
}

function webReference(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.search
      && ["docs.google.com", "drive.google.com", "github.com", "vercel.com", "supabase.com", "developers.openai.com", "releases.electronjs.org"].includes(url.hostname);
  } catch { return false; }
}

function trackedReferenceExists(reference: string, hasPath: (path: string) => boolean) {
  const file = reference.split("#")[0];
  return isRepositoryPath(file) && hasPath(file);
}

function referenceExists(reference: string, hasPath: (path: string) => boolean) {
  return webReference(reference) || trackedReferenceExists(reference, hasPath);
}

export function validateEngineeringRegistry(
  capabilities: readonly EngineeringCapability[], tasks: readonly EngineeringTask[], findings: readonly Finding[],
  hasPath: (path: string) => boolean, scriptNames: ReadonlySet<string>, release?: EngineeringReleaseEvidence,
) {
  const problems = validateGraph();
  const record = (code: string, detail: string) => problems.push({ code, detail });
  const checkPath = (path: string) => {
    if (!isRepositoryPath(path) || !hasPath(path)) record("missing_path", path);
  };
  const checkRef = (reference: string) => {
    if (!referenceExists(reference, hasPath)) record("invalid_reference", reference);
  };
  const nodeIds = new Set(GRAPH_NODES.map(node => node.id));
  const capabilityIds = new Set(capabilities.map(item => item.id));
  const ids = new Set<string>(), invariantIds = new Set<string>(), evidenceIds = new Set<string>();
  const findingIds = new Set<string>(), taskIds = new Set(tasks.map(task => task.id));
  for (const finding of findings) {
    if (!FINDING_ID.test(finding.id) || findingIds.has(finding.id)) record("invalid_finding_id", finding.id);
    findingIds.add(finding.id);
    if (![finding.owner, finding.summary, finding.action, finding.acceptance].every(value => value.trim())) record("incomplete_finding", finding.id);
    if (!finding.evidence.length) record("missing_finding_evidence", finding.id);
    finding.evidence.forEach(checkRef);
  }
  const checkFinding = (id: string) => {
    if (!findingIds.has(id)) record("unknown_finding", id);
  };
  for (const node of GRAPH_NODES) {
    Object.values(node.evidence).flat().forEach(checkPath);
  }
  for (const item of capabilities) {
    if (!SLUG.test(item.id) || ids.has(item.id)) record("duplicate_or_invalid_capability", item.id);
    ids.add(item.id);
    if (!item.owner.trim()) record("missing_owner", item.id);
    if (!item.invariants.length || !item.requirements.length || !item.source.length
      || !Object.values(item.authority).every(value => value.trim())) record("missing_contract", item.id);
    if ((item.coverage === "unmapped") !== (item.nodeIds.length === 0) || item.nodeIds.some(id => !nodeIds.has(id))) {
      record("unknown_capability_node", item.id);
    }
    if (item.dependencies?.some(id => id === item.id || !capabilityIds.has(id))) record("invalid_capability_dependency", item.id);
    if (item.critical && !item.tests.length) record("critical_capability_without_tests", item.id);
    item.source.forEach(checkPath);
    for (const invariant of item.invariants) {
      if (!SLUG.test(invariant.id) || invariantIds.has(invariant.id) || !invariant.text.trim()) record("invalid_invariant", invariant.id);
      invariantIds.add(invariant.id);
    }
    for (const requirement of item.requirements) {
      if (!requirement.summary.trim() || !SHA.test(requirement.revision)) record("invalid_requirement", item.id);
      checkRef(requirement.reference);
    }
    for (const test of item.tests) {
      const name = "script" in test ? test.script : test.command;
      if (!test.paths.length || ("script" in test ? !scriptNames.has(name) : !name.trim())) {
        record("invalid_test_contract", name);
      }
      test.paths.forEach(checkPath);
    }
    item.findings.forEach(checkFinding);
    for (const evidence of item.evidence) {
      if (!SLUG.test(evidence.id) || evidenceIds.has(evidence.id) || !SHA.test(evidence.revision) || !evidence.scope.trim()) {
        record("invalid_evidence", evidence.id);
      }
      evidenceIds.add(evidence.id);
      checkRef(evidence.reference);
      if (evidence.layer === "deployed") {
        if (!evidence.environment.trim() || !Number.isFinite(Date.parse(evidence.observedAt))) record("invalid_deployment_observation", evidence.id);
      } else {
        if (!evidence.watches.length || (evidence.layer === "verified" && !evidence.testPaths.length)) {
          record("missing_evidence_dependencies", evidence.id);
        }
        engineeringEvidencePaths(evidence).forEach(checkPath);
      }
    }
  }
  if (taskIds.size !== tasks.length) record("duplicate_task", "Engineering tasks must be unique");
  for (const task of tasks) {
    if (!TASK_ID.test(task.id) || !SHA.test(task.baseCommit) || !ids.has(task.capabilityId)
      || !task.owner.trim() || !task.scope.trim() || !task.exclusions.length) {
      record("invalid_task", task.id);
    }
    if (new Set(task.dependencies).size !== task.dependencies.length || task.dependencies.some(id => !taskIds.has(id) || id === task.id)) {
      record("invalid_task_dependency", task.id);
    }
    if (Object.entries(task.assumptions).some(([key, value]) => !SLUG.test(key) || !value.trim())) record("invalid_task_assumption", task.id);
    task.findings.forEach(checkFinding);
    task.ownedPaths.forEach(checkPath);
  }
  if (release) {
    if (!SHA.test(release.revision) || !release.scope.trim()) record("invalid_release_evidence", release.reference);
    checkRef(release.reference);
  }
  return problems;
}

export function validateEngineeringHandoff(
  handoff: EngineeringHandoff, task: EngineeringTask, hasPath: (path: string) => boolean,
): string[] {
  const problems: string[] = [];
  const sameSet = (first: readonly string[], second: readonly string[]) =>
    first.length === second.length && new Set(first).size === first.length && first.every(item => second.includes(item));
  if (handoff.taskId !== task.id || handoff.baseCommit !== task.baseCommit) problems.push("Invalid task or base commit.");
  if (handoff.owner !== task.owner || handoff.scope !== task.scope || !sameSet(handoff.exclusions, task.exclusions)) {
    problems.push("Handoff contradicts the task owner, scope or exclusions.");
  }
  if (!sameSet(Object.keys(handoff.assumptions), Object.keys(task.assumptions))
    || Object.entries(handoff.assumptions).some(([key, value]) => task.assumptions[key] !== value)) {
    problems.push("Handoff contradicts the task assumptions.");
  }
  if (handoff.ownedPaths.some(path => !isRepositoryPath(path) || !hasPath(path) || !task.ownedPaths.includes(path))) {
    problems.push("File ownership falls outside the reviewed task.");
  }
  if (!sameSet(handoff.dependencies, task.dependencies)
    || handoff.findings.some(id => !task.findings.includes(id))) {
    problems.push("A dependency or finding is outside the reviewed task.");
  }
  if (!handoff.remainingRisks.length) problems.push("Remaining risks must be explicit.");
  const references = [...handoff.evidence, ...handoff.tests.map(test => test.evidence)];
  if (!references.length || references.some(reference => !referenceExists(reference, hasPath))) {
    problems.push("Required evidence reference is absent or unsupported.");
  }
  if (handoff.status === "accepted" && (!handoff.reviewEvidence || !referenceExists(handoff.reviewEvidence, hasPath))) {
    problems.push("Accepted handoff needs a human review reference.");
  }
  return problems;
}

export function validateDiagnosticTask(diagnostic: DiagnosticTask, task: EngineeringTask, hasPath: (path: string) => boolean) {
  const { review } = diagnostic;
  return diagnostic.taskId === task.id
    && (review.status === "pending_human_review" || referenceExists(review.evidence, hasPath))
    && Boolean(diagnostic.objective.trim() && diagnostic.diagnosis.conclusion.trim())
    && diagnostic.findings.every(id => task.findings.includes(id))
    && diagnostic.permittedSources.length > 0
    && diagnostic.permittedSources.every(source => trackedReferenceExists(source.reference, hasPath))
    && diagnostic.reproduction.length > 0
    && diagnostic.reproduction.every(witness => SHA.test(witness.revision) && trackedReferenceExists(witness.reference, hasPath))
    && diagnostic.recommendedVerification.length > 0 && diagnostic.diagnosis.limitations.length > 0;
}

function verificationLane<T>(records: T[]) {
  return records.length ? { state: "recorded" as const, records } : { state: "not_verified" as const, records };
}

export function buildEngineeringContext(input: {
  subject: string;
  capabilities: readonly EngineeringCapability[];
  tasks: readonly EngineeringTask[];
  findings: readonly Finding[];
  revision: string;
  graphDirty: boolean;
  release: EngineeringReleaseEvidence;
  freshness: (record: Exclude<EngineeringEvidence, { layer: "deployed" }>) => Freshness;
}) {
  const task = input.tasks.find(item => item.id === input.subject);
  const capabilities = input.capabilities.filter(item =>
    item.id === (task?.capabilityId ?? input.subject) || item.nodeIds.includes(input.subject),
  );
  const nodeIds = new Set(capabilities.flatMap(item => item.nodeIds));
  const selected = nodeNeighbourhood(input.subject);
  if (selected) nodeIds.add(selected.node.id);
  if (!nodeIds.size && !capabilities.length) return null;
  const coverage = capabilities.length
    ? capabilities.every(item => item.coverage === "unmapped") ? "unmapped"
      : capabilities.some(item => item.coverage === "partial") ? "partial" : "registered"
    : "graph_only";
  const scope = [...nodeIds].map(id => nodeNeighbourhood(id)!);
  const evidence = capabilities.flatMap(item => item.evidence);
  const intended = evidence.flatMap(item => item.layer === "intended" ? [{ ...item, freshness: input.freshness(item) }] : []);
  const verified = evidence.flatMap(item => item.layer === "verified" ? [{ ...item, freshness: input.freshness(item) }] : []);
  const findingIds = new Set([...capabilities.flatMap(item => item.findings), ...(task?.findings ?? [])]);
  return {
    schemaVersion: ENGINEERING_SCHEMA_VERSION,
    graphVersion: GRAPH_VERSION,
    subject: input.subject,
    coverage,
    task: task ?? null,
    evidence: {
      intended: {
        requirements: capabilities.flatMap(item => item.requirements),
        ...verificationLane(intended),
      },
      observed: {
        revision: input.revision,
        method: "living_map_registry" as const,
        workingTreeGraphModified: input.graphDirty,
        nodes: scope,
        capabilities: capabilities.map(({ id, owner, authority, invariants, source, limitations, coverage, dependencies }) =>
          ({ id, owner, authority, invariants, source, limitations, coverage: coverage ?? "registered", dependencies: dependencies ?? [] })),
      },
      verified: {
        state: verified.length ? verified.some(record => record.freshness.state === "current")
          ? "current_evidence" : "historical_only" : "not_verified",
        records: verified,
      },
      deployed: verificationLane(evidence.filter(item => item.layer === "deployed")),
    },
    findings: input.findings.filter(item => findingIds.has(item.id))
      .map(({ id, severity, status, owner, summary, action, acceptance, evidence }) =>
        ({ id, severity, status, owner, summary, action, acceptance, evidence })),
    release: input.release,
    requiredTests: [...new Map(capabilities.flatMap(item => item.tests)
      .map(test => ["script" in test ? test.script : test.command, test])).values()],
    permissions: { interface: "read_only_repository_context", reference: "AGENTS.md", deploy: false, mutateBusiness: false, readTenantRecords: false, invokeTools: false },
    contentOrigin: "reviewed_repository_metadata",
    trustedInstructions: null,
  };
}
