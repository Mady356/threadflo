import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { GRAPH_NODES } from "../lib/living-map/graph";
import {
  assessFreshness, buildEngineeringContext, isRepositoryPath, validateEngineeringHandoff,
  validateEngineeringRegistry, type EngineeringCapability,
} from "../lib/living-map/engineering";
import {
  ENGINEERING_CAPABILITIES, ENGINEERING_FINDINGS, ENGINEERING_RELEASE_EVIDENCE, ENGINEERING_TASKS, INVESTIGATION_HANDOFF,
} from "../lib/living-map/engineering-registry";
import packageManifest from "../package.json";

const allowedImports = {
  "lib/living-map/engineering.ts": ["./graph"],
  "lib/living-map/engineering-registry.ts": ["./engineering", "../../docs/architecture/engineering-backlog.json"],
  "scripts/living-map-context.ts": [
    "node:child_process", "node:fs", "node:path", "node:url", "typescript", "../lib/living-map/graph",
    "../lib/living-map/engineering", "../lib/living-map/engineering-registry", "../package.json",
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
  return {
    revision: git(root, ["rev-parse", "--verify", "HEAD"]).trim(),
    hasPath(path: string) {
      if (!isRepositoryPath(path) || (!tracked.has(path) && !directories.has(path))) return false;
      try { return realpathSync(join(root, path)) === join(root, path); }
      catch { return false; }
    },
    changedSince(revision: string, paths: readonly string[]) {
      if (!/^[a-f0-9]{40}$/.test(revision) || !paths.length || !paths.every(isRepositoryPath)) return null;
      try {
        git(root, ["cat-file", "-e", `${revision}^{commit}`]);
        return git(root, ["diff", "--no-ext-diff", "--no-textconv", "--name-only", "-z", revision, "--", ...paths])
          .split("\0").filter(Boolean);
      } catch { return null; }
    },
  };
}

function encoded(value: unknown) {
  process.stdout.write(JSON.stringify(value, null, 2) + "\n");
}

function main(args: string[]) {
  const root = realpathSync(fileURLToPath(new URL("..", import.meta.url)));
  const source = repositoryAt(root);
  const capabilities: readonly EngineeringCapability[] = ENGINEERING_CAPABILITIES;
  const [command, subject, ...rest] = args;
  if ((command === "list" || command === "check") && subject === undefined) {
    if (command === "list") {
      const owned = new Set(capabilities.flatMap(item => item.nodeIds));
      encoded({ revision: source.revision, nodes: GRAPH_NODES.map(({ id, kind, name }) =>
        ({ id, kind, name, contractCoverage: owned.has(id) ? "registered" : "graph_only" })),
        capabilities: ENGINEERING_CAPABILITIES.map(({ id, owner, nodeIds }) => ({ id, owner, nodeIds })),
        tasks: ENGINEERING_TASKS.map(({ id, owner, scope }) => ({ id, owner, scope })),
      });
      return;
    }
    const problems = validateEngineeringRegistry(
      ENGINEERING_CAPABILITIES, ENGINEERING_TASKS, ENGINEERING_FINDINGS, source.hasPath, new Set(Object.keys(packageManifest.scripts)),
      ENGINEERING_RELEASE_EVIDENCE,
    );
    const handoff = validateEngineeringHandoff(INVESTIGATION_HANDOFF, ENGINEERING_TASKS[0], source.hasPath);
    for (const detail of handoff) problems.push({ code: "invalid_handoff", detail });
    for (const [path, allowed] of Object.entries(allowedImports)) {
      if (!source.hasPath(path)) {
        problems.push({ code: "missing_boundary_file", detail: path });
      } else {
        for (const specifier of boundaryViolations(readFileSync(join(root, path), "utf8"), allowed)) {
          problems.push({ code: "forbidden_import", detail: `${path}: ${specifier}` });
        }
      }
    }
    const freshness = capabilities.flatMap(({ evidence }) => evidence)
      .flatMap(record => record.layer === "deployed" ? [] : [{ id: record.id, ...assessFreshness(record, source.changedSince) }]);
    encoded({ revision: source.revision, problems, freshness });
    if (problems.length) process.exitCode = 1;
    return;
  }
  if (command === "handoff" && subject === INVESTIGATION_HANDOFF.taskId && rest.length === 0) {
    encoded(INVESTIGATION_HANDOFF);
    return;
  }
  if (command === "context" && subject && rest.length === 0) {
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
    encoded(context);
    return;
  }
  throw new Error("Usage: living-map-context <list | check | context ID | handoff ENG-001>");
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); }
  catch (error) {
    process.stderr.write((error instanceof Error ? error.message : "Engineering context unavailable") + "\n");
    process.exitCode = 1;
  }
}
