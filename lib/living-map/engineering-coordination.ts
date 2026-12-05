import {
  engineeringEvidencePaths, type EngineeringCapability, type EngineeringHandoff, type EngineeringTask,
} from "./engineering";

export function pathsOverlap(first: string, second: string) {
  return first === second || first.startsWith(second + "/") || second.startsWith(first + "/");
}

export function taskCycles(tasks: readonly EngineeringTask[]) {
  const tasksById = new Map(tasks.map(task => [task.id, task]));
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const cycles = new Set<string>();
  function visit(id: string) {
    if (visiting.has(id)) { cycles.add(id); return; }
    if (visited.has(id) || !tasksById.has(id)) return;
    visiting.add(id);
    tasksById.get(id)!.dependencies.forEach(visit);
    visiting.delete(id);
    visited.add(id);
  }
  for (const task of tasks) visit(task.id);
  return [...cycles].sort();
}

export function analyzeCoordination(
  tasks: readonly EngineeringTask[], handoffs: readonly EngineeringHandoff[], selected: readonly string[],
) {
  const requested = tasks.filter(task => selected.includes(task.id));
  const reviewed = new Set(handoffs.filter(handoff => handoff.status === "accepted" && handoff.reviewEvidence).map(handoff => handoff.taskId));
  return {
    tasks: requested.map(task => task.id),
    unresolvedDependencies: requested.flatMap(task => task.dependencies.filter(id => !reviewed.has(id))
      .map(dependency => ({ task: task.id, dependency }))),
    overlaps: requested.flatMap((left, index) => requested.slice(index + 1).flatMap(right =>
      left.ownedPaths.flatMap(path => right.ownedPaths.filter(other => pathsOverlap(path, other))
        .map(other => ({ tasks: [left.id, right.id], paths: [path, other] }))))),
    conflictingAssumptions: requested.flatMap((left, index) => requested.slice(index + 1).flatMap(right =>
      Object.entries(left.assumptions).flatMap(([key, value]) =>
        right.assumptions[key] !== undefined && right.assumptions[key] !== value
          ? [{ tasks: [left.id, right.id], key, values: [value, right.assumptions[key]] }] : []))),
  };
}

export function affectedEngineering(capabilities: readonly EngineeringCapability[], paths: readonly string[]) {
  const known = capabilities.filter(capability => [...capability.source, ...capability.tests.flatMap(test => test.paths),
    ...capability.evidence.flatMap(record => record.layer === "deployed" ? [] : engineeringEvidencePaths(record))]
    .some(reference => paths.some(path => pathsOverlap(path, reference))));
  const affected = new Set(known.map(item => item.id));
  // Registered dependants need review. Propagation does not prove a broken invariant.
  for (let previous = -1; previous !== affected.size;) {
    previous = affected.size;
    for (const capability of capabilities) {
      if (capability.dependencies?.some(id => affected.has(id))) affected.add(capability.id);
    }
  }
  return {
    proposedPaths: paths,
    capabilities: capabilities.filter(item => affected.has(item.id)).map(item => ({
      id: item.id, owner: item.owner, match: known.includes(item) ? "declared_path" : "declared_dependant",
      findings: item.findings, invariants: item.invariants, tests: item.tests,
      invalidatedEvidence: item.evidence
        .filter(record => record.layer !== "deployed" && engineeringEvidencePaths(record)
          .some(reference => paths.some(path => pathsOverlap(path, reference))))
        .map(record => record.id),
    })),
  };
}
