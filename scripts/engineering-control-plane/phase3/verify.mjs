import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import ts from "typescript";
import { hash, json } from "../contract.mjs";
import { compileModules } from "../isolated-modules.mjs";
import { containsPrivateMaterial } from "../phase2/profiles.mjs";
import { evaluateModules, inspectDiff } from "../phase2/sandbox.mjs";
import { baseline, mayWrite, repository } from "./policies.mjs";

const git = (cwd, ...args) => execFileSync("/usr/bin/git", ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args], {
  cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 7_000, maxBuffer: 196_608,
  env: { PATH: "/usr/bin:/bin", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "", GIT_TERMINAL_PROMPT: "0" },
});

export function snapshot(directory, spec) {
  const root = realpathSync(directory);
  if (git(root, "rev-parse", "--show-toplevel").trim() !== root || git(root, "remote", "get-url", "origin").trim() !== repository
      || git(root, "rev-parse", "--verify", baseline + "^{commit}").trim() !== baseline) throw new Error("snapshot_unavailable");
  function read(path) {
    const entry = git(root, "ls-tree", baseline, "--", path).trim();
    if (!entry && mayWrite(path)) return null;
    if (!/^100644 blob [a-f0-9]{40}\t/.test(entry) || entry.split("\t")[1] !== path) throw new Error("snapshot_path_denied");
    return git(root, "show", baseline + ":" + path);
  }
  const files = Object.fromEntries(spec.paths.map(path => [path, read(path)]));
  if (containsPrivateMaterial(json(files))) throw new Error("snapshot_path_denied");
  if (Buffer.byteLength(json(files)) > 100_000) throw new Error("snapshot_limit");
  const registry = read("lib/living-map/engineering-registry.ts");
  const start = registry.indexOf('    id: "ENG-006"');
  const end = registry.indexOf("\n  },", start);
  if (start < 0 || end < start || end - start > 1_400) throw new Error("context_unavailable");
  const context = {
    brain: { source: "Threadflo Brain / 06 Internal OS and Living Map", boundary: "Operator-only engineering evidence. Preserve observation coverage, freshness and revision provenance. No business or provider data." },
    livingMap: { revision: baseline, digest: hash(registry), excerpt: registry.slice(start, end).trim() },
  };
  return { files, context, digest: hash(json({ files, context })) };
}

export function patchFor(root, files, changes, scope) {
  const directory = mkdtempSync(join(root, "application-"));
  const entries = Object.entries(changes).filter(([path, source]) => files[path] !== source);
  try {
    if (!entries.length) throw new Error("no_progress");
    const patches = entries.map(([path, source]) => {
      if (!scope.includes(path) || !Object.hasOwn(files, path) || !mayWrite(path)) throw new Error("patch_scope_denied");
      const local = join(directory, path);
      mkdirSync(dirname(local), { recursive: true });
      const before = files[path];
      if (before !== null) writeFileSync(local, before, { flag: "wx" });
      const diff = inspectDiff(root, path, before ?? "", source).patch;
      const header = "diff --git a/" + path + " b/" + path + "\n";
      return before === null ? header + "new file mode 100644\n--- /dev/null\n" + diff.slice(diff.indexOf("\n") + 1) : header + diff;
    });
    const patch = patches.join("");
    if (Buffer.byteLength(patch) > 64_000) throw new Error("patch_limit");
    const filename = join(directory, "candidate.patch");
    writeFileSync(filename, patch, { flag: "wx" });
    git(directory, "apply", "--check", filename);
    git(directory, "apply", filename);
    if (entries.some(([path, source]) => readFileSync(join(directory, path), "utf8") !== source)) throw new Error("patch_readback_failed");
    return { patch, sha256: hash(patch), paths: entries.map(([path]) => path) };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export function architecture(files, changes) {
  const code = Object.fromEntries(Object.entries(files).filter(([path, body]) => body !== null && !path.endsWith(".md")));
  compileModules(code);
  for (const [path, content] of Object.entries(changes)) {
    const parsed = ts.createSourceFile(path, content, ts.ScriptTarget.ESNext, true);
    const unauthorized = node => {
      // Dynamic module and process entry points are outside this worker's source contract.
      if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && ["require", "eval", "Function", "fetch"].includes(node.expression.text)))) return true;
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && !node.isTypeOnly &&
        ts.isStringLiteral(node.moduleSpecifier) && !/^\.|^@\//.test(node.moduleSpecifier.text)) return true;
      return ts.forEachChild(node, unauthorized) === true;
    };
    if (unauthorized(parsed)) throw new Error("candidate_capability_denied");
  }
  return code;
}

export async function verify({ docker, root, name, files, changes = {}, checks, signal }) {
  const code = architecture(files, changes);
  const callSpecs = checks.map(({ file, name, args }) => ({ file, name, args }));
  if (!callSpecs.length) return { passed: true, cases: [] };
  const outputs = await evaluateModules({ docker, root, name, files: code, calls: callSpecs, signal });
  if (!Array.isArray(outputs) || outputs.length !== checks.length) throw new Error("invalid_verifier_output");
  const cases = checks.map(({ expected, file, name }, index) => ({
    index: index + 1, file, name, passed: outputs[index]?.ok === true && isDeepStrictEqual(expected, outputs[index].value),
    observed: outputs[index]?.ok === true ? "returned" : "unavailable",
  }));
  return { passed: cases.every(item => item.passed), cases };
}
