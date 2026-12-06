import {
  engineeringEvidencePaths, type EngineeringCapability, type EngineeringHandoff, type EngineeringTask,
} from "./engineering";

export function pathsOverlap(first: string, second: string) {
  return first === second || first.startsWith(second + "/") || second.startsWith(first + "/");
}

export function taskCycles(tasks: readonly EngineeringTask[]) {
  const tasksById = new Map(tasks.map(task => [task.id, task]));
  const dependantsById = new Map<string, string[]>();
  for (const id of tasksById.keys()) dependantsById.set(id, []);
  for (const [id, task] of tasksById) {
    for (const dependency of task.dependencies) {
      dependantsById.get(dependency)?.push(id);
    }
  }

  // Record finish order for the first pass of Kosaraju's algorithm.
  const visited = new Set<string>();
  const finished: string[] = [];
  for (const [id, task] of tasksById) {
    if (visited.has(id)) continue;
    visited.add(id);
    const stack = [{ id, dependencies: task.dependencies[Symbol.iterator]() }];
    while (stack.length) {
      const frame = stack[stack.length - 1]!;
      const next = frame.dependencies.next();
      if (next.done) {
        finished.push(frame.id);
        stack.pop();
        continue;
      }
      const dependency = next.value;
      const dependencyTask = tasksById.get(dependency);
      if (!dependencyTask || visited.has(dependency)) continue;
      visited.add(dependency);
      stack.push({ id: dependency, dependencies: dependencyTask.dependencies[Symbol.iterator]() });
    }
  }

  // Walk the reversed edges in decreasing finish order to find strongly connected components.
  visited.clear();
  const cycles: string[] = [];
  for (const id of finished.reverse()) {
    if (visited.has(id)) continue;
    visited.add(id);
    const component: string[] = [];
    const stack = [id];
    while (stack.length) {
      const member = stack.pop()!;
      component.push(member);
      for (const dependant of dependantsById.get(member)!) {
        if (visited.has(dependant)) continue;
        visited.add(dependant);
        stack.push(dependant);
      }
    }
    if (component.length > 1 || tasksById.get(id)!.dependencies.includes(id)) {
      for (const member of component) cycles.push(member);
    }
  }
  return cycles.sort();
}

type TaskReadiness = {
  task: string;
  status: "ready" | "blocked";
  blockers: (
    | { reason: "dependency_cycle" }
    | { reason: "missing_reviewed_handoff"; dependency: string }
  )[];
};

function compareStrings(first: string, second: string) {
  if (first < second) return -1;
  if (first > second) return 1;
  return 0;
}

export function analyzeCoordination(
  tasks: readonly EngineeringTask[], handoffs: readonly EngineeringHandoff[], selected: readonly string[],
) {
  const requested = tasks.filter(task => selected.includes(task.id));
  const registeredTaskIds = new Set(tasks.map(task => task.id));
  const reviewed = new Set(handoffs.filter(handoff => handoff.status === "accepted" && handoff.reviewEvidence).map(handoff => handoff.taskId));
  const cycleMembers = new Set(taskCycles(tasks));
  const dependencies = requested.map(task => ({
    task: task.id,
    unresolved: task.dependencies.filter(id => !registeredTaskIds.has(id) || !reviewed.has(id)),
  }));

  const overlaps = requested.flatMap((left, index) => requested.slice(index + 1).flatMap(right =>
    left.ownedPaths.flatMap(path => right.ownedPaths.filter(other => pathsOverlap(path, other))
      .map<{ tasks: [string, string]; paths: [string, string] }>(other => {
        const order = compareStrings(left.id, right.id) || compareStrings(path, other);
        return order <= 0
          ? { tasks: [left.id, right.id], paths: [path, other] }
          : { tasks: [right.id, left.id], paths: [other, path] };
      }))));
  overlaps.sort((first, second) =>
    compareStrings(first.tasks[0], second.tasks[0])
    || compareStrings(first.tasks[1], second.tasks[1])
    || compareStrings(first.paths[0], second.paths[0])
    || compareStrings(first.paths[1], second.paths[1]));

  return {
    tasks: requested.map(task => task.id),
    unresolvedDependencies: dependencies.flatMap(({ task, unresolved }) =>
      unresolved.map(dependency => ({ task, dependency }))),
    overlaps,
    conflictingAssumptions: requested.flatMap((left, index) => requested.slice(index + 1).flatMap(right =>
      Object.entries(left.assumptions).flatMap(([key, value]) =>
        right.assumptions[key] !== undefined && right.assumptions[key] !== value
          ? [{ tasks: [left.id, right.id], key, values: [value, right.assumptions[key]] }] : []))),
    readiness: dependencies.map<TaskReadiness>(({ task, unresolved }) => {
      const blockers: TaskReadiness["blockers"] = [];
      if (cycleMembers.has(task)) blockers.push({ reason: "dependency_cycle" });
      for (const dependency of unresolved) {
        blockers.push({ reason: "missing_reviewed_handoff", dependency });
      }
      return { task, status: blockers.length ? "blocked" : "ready", blockers };
    }),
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
