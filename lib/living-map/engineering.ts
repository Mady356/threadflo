import { GRAPH_NODES, GRAPH_VERSION, nodeNeighbourhood, validateGraph } from "./graph";

export const ENGINEERING_SCHEMA_VERSION = 1;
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
  | (EvidenceBase & { layer: "verified"; method: "independent_fixture" | "release_team_fixture"; result: "pass" | "fail"; watches: readonly string[] })
  | (EvidenceBase & { layer: "deployed"; method: "hosting_metadata" | "database_catalog"; environment: string; observedAt: string });

export type EngineeringCapability = {
  id: string;
  nodeIds: readonly string[];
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
  capabilityId: string;
  owner: string;
  scope: string;
  ownedPaths: readonly string[];
  exclusions: readonly string[];
  dependencies: readonly string[];
  findings: readonly string[];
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
  tests: readonly { command: string; result: "pass" | "fail" | "blocked"; evidence: string }[];
  evidence: readonly string[];
  remainingRisks: readonly string[];
  status: "planned" | "in_progress" | "ready_for_review" | "blocked";
};

export type Freshness =
  | { state: "current" }
  | { state: "stale"; changedPaths: readonly string[] }
  | { state: "unavailable"; reason: "revision_unavailable" };

export function assessFreshness(
  record: Exclude<EngineeringEvidence, { layer: "deployed" }>,
  changedSince: (revision: string, paths: readonly string[]) => readonly string[] | null,
): Freshness {
  const changedPaths = changedSince(record.revision, record.watches);
  if (!changedPaths) return { state: "unavailable", reason: "revision_unavailable" };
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

function referenceExists(reference: string, hasPath: (path: string) => boolean) {
  if (webReference(reference)) return true;
  const file = reference.split("#")[0];
  return isRepositoryPath(file) && hasPath(file);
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
    if (!item.nodeIds.length || item.nodeIds.some(id => !nodeIds.has(id))) record("unknown_capability_node", item.id);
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
        if (!evidence.watches.length) record("missing_evidence_dependencies", evidence.id);
        evidence.watches.forEach(checkPath);
      }
    }
  }
  if (taskIds.size !== tasks.length) record("duplicate_task", "Engineering tasks must be unique");
  for (const task of tasks) {
    if (!TASK_ID.test(task.id) || !ids.has(task.capabilityId) || !task.owner.trim() || !task.scope.trim() || !task.exclusions.length) {
      record("invalid_task", task.id);
    }
    if (task.dependencies.some(id => !taskIds.has(id) || id === task.id)) record("invalid_task_dependency", task.id);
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
  if (handoff.taskId !== task.id || !SHA.test(handoff.baseCommit)) problems.push("Invalid task or base commit.");
  if (!handoff.owner.trim() || !handoff.scope.trim() || !handoff.exclusions.length) problems.push("Missing owner, scope or exclusions.");
  if (handoff.ownedPaths.some(path => !isRepositoryPath(path) || !hasPath(path) || !task.ownedPaths.includes(path))) {
    problems.push("File ownership falls outside the reviewed task.");
  }
  if (handoff.dependencies.some(id => !task.dependencies.includes(id))
    || handoff.findings.some(id => !task.findings.includes(id))) {
    problems.push("A dependency or finding is outside the reviewed task.");
  }
  if (!handoff.remainingRisks.length) problems.push("Remaining risks must be explicit.");
  const references = [...handoff.evidence, ...handoff.tests.map(test => test.evidence)];
  if (!references.length || references.some(reference => !referenceExists(reference, hasPath))) {
    problems.push("Required evidence reference is absent or unsupported.");
  }
  return problems;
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
  if (!nodeIds.size) return null;
  const coverage = capabilities.length ? "registered" : "graph_only";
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
        capabilities: capabilities.map(({ id, owner, authority, invariants, source, limitations }) =>
          ({ id, owner, authority, invariants, source, limitations })),
      },
      verified: verificationLane(verified),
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
