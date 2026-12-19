import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { GRAPH_NODES } from "../lib/living-map/graph";
import {
  assessFreshness, buildEngineeringContext, diagnosticDenials, isRepositoryPath, validateDiagnosticTask, validateEngineeringHandoff,
  validateEngineeringRegistry, type EngineeringCapability,
} from "../lib/living-map/engineering";
import { affectedEngineering, analyzeCoordination, taskCycles } from "../lib/living-map/engineering-coordination";
import { engineeringHealth, type ReleaseAlignment } from "../lib/living-map/engineering-health";
import {
  ENGINEERING_CAPABILITIES, ENGINEERING_DIAGNOSTICS, ENGINEERING_FINDINGS, ENGINEERING_HANDOFFS, ENGINEERING_RELEASE_EVIDENCE, ENGINEERING_TASKS,
} from "../lib/living-map/engineering-registry";
import packageManifest from "../package.json";

const allowedImports = {
  "lib/living-map/engineering.ts": ["./graph"],
  "lib/living-map/engineering-coordination.ts": ["./engineering"],
  "lib/living-map/engineering-health.ts": ["./engineering", "./engineering-coordination", "./metrics"],
  "lib/living-map/engineering-registry.ts": ["./engineering", "../../docs/architecture/engineering-backlog.json"],
  "scripts/living-map-context.ts": [
    "node:child_process", "node:fs", "node:path", "node:url", "typescript", "../lib/living-map/graph",
    "../lib/living-map/engineering", "../lib/living-map/engineering-coordination", "../lib/living-map/engineering-health",
    "../lib/living-map/engineering-registry", "../package.json",
  ],
};

export function boundaryViolations(source: string, allowed: readonly string[]) {
  return ts.preProcessFile(source, true, true).importedFiles
    .map(item => item.fileName)
    .filter(specifier => !allowed.includes(specifier));
}

function git(root: string, args: readonly string[]) {
  return execFileSync("git", ["--literal-pathspecs", "-C", root, "-c", "core.fsmonitor=false", ...args], {
    encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 15_000, maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" },
  });
}

export function repositoryAt(root: string) {
  root = realpathSync(root);
  const files = git(root, ["ls-files", "-z", "--cached"]).split("\0").filter(Boolean);
  const tracked = new Set(files);
  const directories = new Set(files.flatMap(path => {
    const parts = path.split("/");
    return parts.slice(0, -1).map((_, index) => parts.slice(0, index + 1).join("/"));
  }));
  const revision = git(root, ["rev-parse", "--verify", "HEAD"]).trim();
  const exists = (sha: string) => {
    if (!/^[a-f0-9]{40}$/.test(sha)) return false;
    try { git(root, ["cat-file", "-e", sha + "^{commit}"]); return true; }
    catch { return false; }
  };
  function changes(base: string, paths: readonly string[] = []) {
    const diff = ["--no-ext-diff", "--no-textconv", "--no-renames", "--name-only", "-z", base, "--", ...paths];
    return [...new Set([git(root, ["diff", ...diff]), git(root, ["diff", "--cached", ...diff])]
      .flatMap(value => value.split("\0").filter(Boolean)))].sort();
  }
  return {
    revision,
    changes(base: string) {
      if (!exists(base)) return null;
      try { return changes(base); } catch { return null; }
    },
    releaseAlignment(release: string): ReleaseAlignment {
      if (!exists(release)) return "history_unavailable";
      try {
        if (release === revision) return changes(revision).length ? "working_tree_changed" : "exact_revision";
        git(root, ["merge-base", "--is-ancestor", release, revision]);
        return "ancestor_revision";
      } catch (error) {
        if ((error as { status?: number }).status !== 1 || git(root, ["rev-parse", "--is-shallow-repository"]).trim() === "true") {
          return "history_unavailable";
        }
        return "different_history";
      }
    },
    hasPath(path: string) {
      if (!isRepositoryPath(path) || (!tracked.has(path) && !directories.has(path))) return false;
      try { return realpathSync(join(root, path)) === join(root, path); }
      catch { return false; }
    },
    changedSince(revision: string, paths: readonly string[]) {
      if (!/^[a-f0-9]{40}$/.test(revision) || !paths.length || !paths.every(isRepositoryPath)) return null;
      try {
        const historic = git(root, ["ls-tree", "-r", "--name-only", "-z", revision, "--", ...paths]).split("\0").filter(Boolean);
        if (paths.some(path => !historic.some(file => file === path || file.startsWith(path + "/")))) return null;
        return changes(revision, paths);
      } catch { return null; }
    },
  };
}

function encoded(value: unknown) {
  process.stdout.write(JSON.stringify(value, null, 2) + "\n");
}

function contractProblems(root: string, source: ReturnType<typeof repositoryAt>) {
  const problems = validateEngineeringRegistry(
    ENGINEERING_CAPABILITIES, ENGINEERING_TASKS, ENGINEERING_FINDINGS, source.hasPath, new Set(Object.keys(packageManifest.scripts)),
    ENGINEERING_RELEASE_EVIDENCE,
  );
  for (const detail of taskCycles(ENGINEERING_TASKS)) problems.push({ code: "cyclic_task_dependency", detail });
  for (const handoff of ENGINEERING_HANDOFFS) {
    const task = ENGINEERING_TASKS.find(candidate => candidate.id === handoff.taskId);
    if (!task) problems.push({ code: "invalid_handoff", detail: handoff.taskId });
    else for (const detail of validateEngineeringHandoff(handoff, task, source.hasPath)) {
      problems.push({ code: "invalid_handoff", detail: `${task.id}: ${detail}` });
    }
  }
  if (new Set(ENGINEERING_HANDOFFS.map(handoff => handoff.taskId)).size !== ENGINEERING_HANDOFFS.length) {
    problems.push({ code: "duplicate_handoff", detail: "A task has more than one current handoff." });
  }
  for (const diagnostic of ENGINEERING_DIAGNOSTICS) {
    const task = ENGINEERING_TASKS.find(candidate => candidate.id === diagnostic.taskId);
    if (!task || !validateDiagnosticTask(diagnostic, task, source.hasPath)) {
      problems.push({ code: "invalid_diagnostic", detail: diagnostic.taskId });
    }
  }
  for (const [path, allowed] of Object.entries(allowedImports)) {
    if (!source.hasPath(path)) {
      problems.push({ code: "missing_boundary_file", detail: path });
    } else {
      for (const specifier of boundaryViolations(readFileSync(join(root, path), "utf8"), allowed)) {
        problems.push({ code: "forbidden_import", detail: `${path}: ${specifier}` });
      }
    }
  }
  return problems;
}

function main(args: string[]) {
  const root = realpathSync(fileURLToPath(new URL("..", import.meta.url)));
  const source = repositoryAt(root);
  const capabilities: readonly EngineeringCapability[] = ENGINEERING_CAPABILITIES;
  const [command, subject, ...rest] = args;
  if ((command === "list" || command === "check") && subject === undefined) {
    if (command === "list") {
      encoded({ revision: source.revision, nodes: GRAPH_NODES.map(({ id, kind, name }) =>
        ({ id, kind, name, contractCoverage: capabilities.find(capability => capability.nodeIds.includes(id))?.coverage
          ?? (capabilities.some(capability => capability.nodeIds.includes(id)) ? "registered" : "graph_only") })),
        capabilities: capabilities.map(({ id, owner, nodeIds, coverage }) => ({ id, owner, nodeIds, coverage: coverage ?? "registered" })),
        tasks: ENGINEERING_TASKS.map(({ id, owner, scope }) => ({ id, owner, scope })),
      });
      return;
    }
    const problems = contractProblems(root, source);
    const freshness = capabilities.flatMap(({ evidence }) => evidence)
      .flatMap(record => record.layer === "deployed" ? [] : [{ id: record.id, ...assessFreshness(record, source.changedSince) }]);
    encoded({ revision: source.revision, problems, freshness });
    if (problems.length) process.exitCode = 1;
    return;
  }
  if (command === "health" && rest.length === 0) {
    const base = subject ?? source.revision;
    const problems = contractProblems(root, source);
    encoded(engineeringHealth({
      revision: source.revision, change: { base, paths: source.changes(base) }, problems, capabilities,
      findings: ENGINEERING_FINDINGS, tasks: ENGINEERING_TASKS, handoffs: ENGINEERING_HANDOFFS, diagnostics: ENGINEERING_DIAGNOSTICS,
      release: ENGINEERING_RELEASE_EVIDENCE, releaseAlignment: source.releaseAlignment(ENGINEERING_RELEASE_EVIDENCE.revision),
      changedSince: source.changedSince,
    }));
    if (problems.length) process.exitCode = 1;
    return;
  }
  if (command === "impact" && args.length > 1 && args.slice(1).every(isRepositoryPath)) {
    encoded(affectedEngineering(capabilities, [...new Set(args.slice(1))]));
    return;
  }
  if (command === "coordinate") {
    const ids = new Set(args.slice(1));
    if ([...ids].some(id => !ENGINEERING_TASKS.some(task => task.id === id))) throw new Error("Unknown engineering task.");
    encoded(analyzeCoordination(ENGINEERING_TASKS, ENGINEERING_HANDOFFS, ids.size ? [...ids] : ENGINEERING_TASKS.map(task => task.id)));
    return;
  }
  if (command === "handoff" && subject && rest.length === 0) {
    const handoff = ENGINEERING_HANDOFFS.find(record => record.taskId === subject);
    if (!handoff) throw new Error("No reviewed handoff for this task.");
    encoded(handoff);
    return;
  }
  if ((command === "context" || command === "diagnostic") && subject && rest.length === 0) {
    const changed = source.changedSince(source.revision, [
      "lib/living-map/graph.ts", "lib/living-map/engineering.ts", "lib/living-map/engineering-registry.ts",
      "docs/architecture/engineering-backlog.json",
    ]);
    const context = buildEngineeringContext({
      subject, capabilities: ENGINEERING_CAPABILITIES, tasks: ENGINEERING_TASKS, findings: ENGINEERING_FINDINGS,
      revision: source.revision, graphDirty: changed === null || changed.length > 0, release: ENGINEERING_RELEASE_EVIDENCE,
      freshness: record => assessFreshness(record, source.changedSince),
    });
    if (!context) throw new Error("Unknown subsystem, capability or task. Use the list command.");
    if (command === "context") encoded(context);
    else {
      const diagnostic = ENGINEERING_DIAGNOSTICS.find(record => record.taskId === subject);
      if (!diagnostic) throw new Error("No reviewed diagnostic for this task.");
      encoded({ schemaVersion: context.schemaVersion, task: diagnostic, context, deniedCapabilities: diagnosticDenials, trustedInstructions: null });
    }
    return;
  }
  throw new Error("Usage: living-map-context <list | check | health [BASE_SHA] | context ID | handoff ID | diagnostic ID | coordinate [IDs] | impact path...>");
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); }
  catch (error) {
    process.stderr.write((error instanceof Error ? error.message : "Engineering context unavailable") + "\n");
    process.exitCode = 1;
  }
}
