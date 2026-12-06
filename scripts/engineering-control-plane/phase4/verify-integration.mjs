import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { agentId, hash } from "../contract.mjs";
import { openState } from "../local-state.mjs";
import { currentBaseline, git, gitEnv, repository, revisionPattern, safeGit } from "./baseline.mjs";
import { verifierIdentity } from "./contracts.mjs";
import { integrationEnvironment } from "./integration-receipt.mjs";
import { WorkspaceStore } from "./state.mjs";
import { blob, nativeRunner } from "./workspace.mjs";

export function assertIntegratedTree(repo, root, subject, patch, revision) {
  if (![subject.source, subject.candidate, subject.candidateTree, revision].every(value => revisionPattern.test(value)) ||
      revision === subject.source || revision === subject.candidate || hash(patch) !== subject.artifact ||
      git(repo, "show", "-s", "--format=%P", subject.candidate).trim() !== subject.source ||
      git(repo, "rev-parse", subject.candidate + "^{tree}").trim() !== subject.candidateTree) throw new Error("integration_candidate_mismatch");
  try { git(repo, "merge-base", "--is-ancestor", subject.source, revision); }
  catch { throw new Error("integration_wrong_base"); }

  const candidateFiles = git(repo, "diff", "--name-only", "--no-renames", subject.source, subject.candidate).trim().split("\n");
  if (JSON.stringify([...candidateFiles].sort()) !== JSON.stringify([...subject.files].sort())) throw new Error("integration_candidate_mismatch");
  const filename = join(root, "approved.patch");
  writeFileSync(filename, patch, { flag: "wx", mode: 0o600 });
  const indexed = (...args) => execFileSync("/usr/bin/git", [...safeGit, ...args], {
    cwd: repo, env: { ...gitEnv, GIT_INDEX_FILE: join(root, "index") }, encoding: "utf8", timeout: 15000,
    stdio: ["ignore", "pipe", "pipe"],
  });
  indexed("read-tree", subject.source);
  indexed("apply", "--cached", "--whitespace=error", filename);
  if (indexed("write-tree").trim() !== subject.candidateTree) throw new Error("integration_candidate_mismatch");

  // Compare modes and object IDs for every reviewed path. A conflict resolution
  // that changes those bytes must go through the existing scoped review again.
  if (git(repo, "ls-tree", subject.candidate, "--", ...subject.files) !== git(repo, "ls-tree", revision, "--", ...subject.files)) {
    throw new Error("integration_candidate_changed");
  }
}

async function main() {
  const [id, revision, extra] = process.argv.slice(2);
  if (extra || !agentId.test(id ?? "") || !revisionPattern.test(revision ?? "")) throw new Error("invalid_integration_command");
  const repo = repository(process.cwd(), revision);
  const selected = currentBaseline(repo);
  if (selected.baseline !== revision || !selected.ref.startsWith("refs/heads/codex/")) throw new Error("integration_baseline_mismatch");
  const { root, store } = openState(process.env.THREADFLO_ENGINEERING_STATE_DIR, WorkspaceStore);
  let temporary;
  let runner;
  try {
    const subject = store.integrationSubject(id);
    temporary = mkdtempSync(join(root, "integration-"));
    assertIntegratedTree(repo, temporary, subject, store.workspaceArtifact(id).patch, revision);
    const run = randomUUID();
    const signal = AbortSignal.timeout(480_000);
    runner = nativeRunner({ repo, root: temporary, id: run, fence: 0,
      image: process.env.THREADFLO_ENGINEERING_NATIVE_IMAGE, revision });
    const inputs = { ...await runner.identity(signal), integration: hash(readFileSync(new URL(import.meta.url))), checks: subject.checks };
    const verifier = verifierIdentity({ repository: subject.repository, baseline: revision }, subject.artifact, inputs);
    const prior = store.integrationHistory(id, revision)[0];
    if (prior?.passed && prior.verifier.key === verifier.key && JSON.stringify(prior.subject) === JSON.stringify(subject)) {
      console.log(JSON.stringify(prior));
      return;
    }

    const probe = await runner.run("isolation", {}, signal);
    const isolation = probe.passed ? JSON.parse(probe.output) : {};
    if (!["hostReadDenied", "mountsReadOnly", "loopbackOnly", "egressDenied", "noCredentials", "noDockerSocket", "workspaceWritable"]
      .every(key => isolation[key] === true)) throw new Error("workspace_isolation_failed");
    // The verifier needs the changed-path list for lint and fixture selection.
    // Each overlay is read from the exact integrated Git tree, so no file changes.
    const exactFiles = Object.fromEntries(subject.files.map(path => [path, blob(repo, path, { revision })]));
    const checks = [];
    for (const check of subject.checks) {
      const began = Date.now();
      const result = await runner.run(check, exactFiles, signal);
      checks.push({ check, passed: result.passed, elapsedMs: Date.now() - began, source: revision, artifact: subject.artifact,
        verification: verifier.key, ...(result.passed ? {} : { summary: result.output.slice(-650) }) });
      console.error(check + (result.passed ? " passed" : " failed"));
    }
    const current = currentBaseline(repo);
    if (current.ref !== selected.ref || current.baseline !== revision) throw new Error("integration_baseline_advanced");
    const receipt = store.recordIntegration(id, { id: run, subject, revision, observedAt: new Date().toISOString(),
      environment: integrationEnvironment, verifier, checks });
    console.log(JSON.stringify(receipt));
    if (!receipt.passed) process.exitCode = 1;
  } finally {
    runner?.close();
    if (temporary) rmSync(temporary, { recursive: true, force: true });
    store.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error instanceof Error && /^[a-z_]+$/.test(error.message) ? error.message : "integration_verifier_failed");
    process.exitCode = 1;
  });
}
