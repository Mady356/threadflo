import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { origin } from "./workspace-policy.mjs";

export const gitEnv = { PATH: "/usr/bin:/bin", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "", GIT_TERMINAL_PROMPT: "0", GIT_NO_REPLACE_OBJECTS: "1" };
export const safeGit = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.attributesFile=/dev/null"];
export const revisionPattern = /^[a-f0-9]{40}$/;
export const integrationRef = /^refs\/heads\/codex\/[a-z0-9][a-z0-9/-]{0,100}$/;

export function git(root, ...args) {
  return execFileSync("/usr/bin/git", [...safeGit, ...args], { cwd: root, env: gitEnv, encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"], timeout: args[0] === "worktree" ? 45_000 : 8_000, maxBuffer: 4_194_304 });
}

export function repository(directory, revision, expected = origin) {
  const root = realpathSync(directory);
  if (expected !== origin || git(root, "rev-parse", "--show-toplevel").trim() !== root || git(root, "remote", "get-url", "origin").trim() !== expected ||
      (revision && (!revisionPattern.test(revision) || git(root, "rev-parse", "--verify", revision + "^{commit}").trim() !== revision))) {
    throw new Error("workspace_source_unavailable");
  }
  return root;
}

export function currentBaseline(directory = process.cwd(), ref = process.env.THREADFLO_ENGINEERING_BASE_REF) {
  if (!ref || (!revisionPattern.test(ref) && !integrationRef.test(ref))) throw new Error("baseline_configuration_required");
  const root = repository(directory);
  try {
    const revision = git(root, "rev-parse", "--verify", ref + "^{commit}").trim();
    // The v1 integration starts with the two independently reviewed coordination changes.
    git(root, "merge-base", "--is-ancestor", "ce7df1d839aa9ca095b8abe910b9e87f6c937922", revision);
    return { repository: origin, baseline: revision, ref };
  } catch { throw new Error("baseline_not_approved"); }
}
