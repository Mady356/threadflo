import { execFileSync } from "node:child_process";
import { createPublicKey, verify } from "node:crypto";
import { lstatSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { agentId, hash, json } from "../contract.mjs";
import { openState } from "../local-state.mjs";
import { alive } from "../store.mjs";
import { currentBaseline, git, gitEnv, repository, revisionPattern, safeGit } from "./baseline.mjs";
import { nativeRunner } from "./workspace.mjs";
import { WorkspaceStore } from "./state.mjs";

const workflow = ".github/workflows/engineering-control-plane.yml";
const allowedBranch = /^codex\/(?:engineering-v1(?:-integration)?|engineering-control-plane-phase[34])$/;
const headPrefix = "codex/engineering-review/";
const deployActions = "none";
const requireValue = (condition, message) => { if (!condition) throw new Error(message); };

export function destinationOf(value) {
  const fields = /^github:([a-zA-Z0-9][a-zA-Z0-9-]{0,38})\/([a-zA-Z0-9][a-zA-Z0-9._-]{0,90})#(.+)$/.exec(value ?? "");
  requireValue(fields && allowedBranch.test(fields[3]), "destination_unavailable");
  return { name: fields[1] + "/" + fields[2], owner: fields[1], branch: fields[3] };
}

export function checkedPolicy(packet, publicKey, target, source, now = Date.now()) {
  const { policy, signature } = packet ?? {};
  requireValue(policy && typeof signature === "string" && /^[A-Za-z0-9+/=]{80,110}$/.test(signature), "deployment_policy_unproven");
  const key = createPublicKey(publicKey);
  requireValue(key.asymmetricKeyType === "ed25519" && verify(null, Buffer.from(json(policy)), key, Buffer.from(signature, "base64")),
    "deployment_policy_unproven");
  requireValue(policy.repository === target.name && policy.base === target.branch && policy.source === source &&
    policy.headPrefix === headPrefix && policy.deploymentActions === deployActions && policy.externalDeployIntegrations === "none" &&
    Number.isSafeInteger(policy.repositoryId) && policy.repositoryId > 0 && Number.isSafeInteger(policy.observedAt) &&
    policy.observedAt <= now && now - policy.observedAt <= 15 * 60_000, "deployment_policy_unproven");
  requireValue(Array.isArray(policy.workflows) && policy.workflows.length > 0 && policy.workflows.length < 40 &&
    policy.workflows.every(row => /^[A-Za-z0-9_.-]+\.ya?ml$/.test(row.file) && /^[a-f0-9]{64}$/.test(row.sha256)) &&
    new Set(policy.workflows.map(row => row.file)).size === policy.workflows.length &&
    policy.workflows.some(row => ".github/workflows/" + row.file === workflow), "deployment_policy_unproven");
  return policy;
}

export async function verifyDestination(api, target, source, policy) {
  const prefix = "/repos/" + target.name;
  const [repo, base, hooks, workflows] = await Promise.all([
    api(prefix), api(prefix + "/git/ref/heads/" + target.branch), api(prefix + "/hooks?per_page=1"),
    api(prefix + "/contents/.github/workflows?ref=" + source),
  ]);
  requireValue(repo.id === policy.repositoryId && repo.full_name.toLowerCase() === target.name.toLowerCase() && repo.private &&
    !repo.archived && base.object?.sha === source && Array.isArray(hooks) && hooks.length === 0, "deployment_policy_unproven");
  requireValue(Array.isArray(workflows) && workflows.length === policy.workflows.length &&
    workflows.every(row => row.type === "file" && policy.workflows.some(expected => expected.file === row.name)), "destination_workflows_changed");
  const files = await Promise.all(policy.workflows.map(row => api(prefix + "/contents/.github/workflows/" + row.file + "?ref=" + source)));
  requireValue(files.every((file, i) => file.encoding === "base64" && hash(Buffer.from(file.content, "base64")) === policy.workflows[i].sha256),
    "destination_workflows_changed");
}

export async function publishDraft(api, push, target, delivery, policy) {
  const prefix = "/repos/" + target.name;
  requireValue(revisionPattern.test(delivery.candidate) && /^codex\/engineering-review\/[a-f0-9-]{36}-[a-f0-9]{12}$/.test(delivery.branch),
    "invalid_delivery_candidate");
  await verifyDestination(api, target, delivery.source, policy);
  const ref = prefix + "/git/ref/heads/" + delivery.branch;
  const exists = await api(ref, { absent: true });
  requireValue(!exists || exists.object?.sha === delivery.candidate, "delivery_ref_conflict");
  if (!exists) await push(target, delivery);
  requireValue((await api(ref)).object?.sha === delivery.candidate, "remote_candidate_mismatch");
  requireValue((await api(prefix + "/git/ref/heads/" + target.branch)).object?.sha === delivery.source, "baseline_advanced");
  const search = new URLSearchParams({ state: "all", head: target.owner + ":" + delivery.branch, base: target.branch });
  const prior = await api(prefix + "/pulls?" + search);
  requireValue(Array.isArray(prior) && prior.length <= 1, "draft_ref_conflict");
  const body = { title: "Review Threadflo engineering " + delivery.sha256.slice(0, 12), head: delivery.branch,
    base: target.branch, draft: true, body: "Verified source " + delivery.source + "\n\nArtifact SHA-256 " + delivery.sha256 };
  const result = prior[0] ?? await api(prefix + "/pulls", { method: "POST", body });
  requireValue(result.draft && result.state === "open" && result.head?.sha === delivery.candidate &&
    result.base?.sha === delivery.source && Number.isSafeInteger(result.number), "draft_ref_conflict");
  return { number: result.number, url: "https://github.com/" + target.name + "/pull/" + result.number };
}

export async function observeCandidateCI(api, target, delivery) {
  const prefix = "/repos/" + target.name;
  const data = await api(prefix + "/actions/workflows/engineering-control-plane.yml/runs?event=pull_request&head_sha=" +
    delivery.candidate + "&per_page=20");
  const run = data.workflow_runs?.find(item => item.head_sha === delivery.candidate && item.path === workflow &&
    item.event === "pull_request" && Number.isSafeInteger(item.id));
  const receipt = { candidate: delivery.candidate, artifact: delivery.sha256, state: "pending", failures: [], url: "" };
  if (!run) return receipt;
  receipt.url = "https://github.com/" + target.name + "/actions/runs/" + run.id;
  if (run.status !== "completed") return receipt;
  const jobs = await api(prefix + "/actions/runs/" + run.id + "/jobs");
  requireValue(Array.isArray(jobs.jobs) && jobs.jobs.every(job => job.head_sha === delivery.candidate), "ci_candidate_mismatch");
  receipt.state = run.conclusion === "success" ? "success" : ["failure", "timed_out", "action_required"].includes(run.conclusion) ? "failure" : "unavailable";
  if (receipt.state === "failure") {
    receipt.failures = [...new Set(jobs.jobs.flatMap(job => (job.steps ?? [])
      .filter(step => ["failure", "timed_out"].includes(step.conclusion))
      .map(step => String(step.name).replace(/[^a-zA-Z0-9 ._:/-]/g, "").slice(0, 110))))].slice(0, 8);
    if (!receipt.failures.length) receipt.failures.push("Deterministic engineering verification");
  }
  return receipt;
}

function privateFile(path) {
  requireValue(typeof path === "string" && path.startsWith("/"), "publisher_configuration_required");
  const info = lstatSync(path);
  requireValue(info.isFile() && info.uid === process.getuid() && !(info.mode & 0o077) && info.size <= 64_000, "publisher_configuration_required");
  return readFileSync(path, "utf8");
}

async function main() {
  const [action, id] = process.argv.slice(2);
  requireValue(["publish", "observe-ci"].includes(action) && agentId.test(id ?? ""), "invalid_delivery_command");
  const { root, store } = openState(process.env.THREADFLO_ENGINEERING_STATE_DIR, WorkspaceStore);
  let authority;
  let sealed = false;
  try {
    const goal = store.get(id);
    const phase = store.workspace(id);
    authority = phase.delivery_auth;
    const delivery = phase.delivery;
    requireValue(goal.status === "completed" && delivery && authority && delivery.sha256 === phase.pending_hash &&
      JSON.parse(authority).verification === delivery.verification, "delivery_not_authorized");
    const target = destinationOf(delivery.destination);
    const token = privateFile(process.env.THREADFLO_ENGINEERING_PUBLISHER_TOKEN_FILE).trim();
    requireValue(/^gh[sopue]_[A-Za-z0-9_]{20,250}$|^github_pat_[A-Za-z0-9_]{20,250}$/.test(token), "publisher_configuration_required");
    const api = async (path, { method = "GET", body, absent = false } = {}) => {
      const response = await fetch("https://api.github.com" + path, { method, redirect: "error", signal: AbortSignal.timeout(15_000),
        headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28",
          ...(body ? { "Content-Type": "application/json" } : {}) }, ...(body ? { body: json(body) } : {}) });
      if (absent && response.status === 404) return null;
      requireValue(response.ok, "publisher_github_request_failed");
      return response.json();
    };
    const repo = repository(process.cwd(), delivery.source);
    requireValue(git(repo, "rev-parse", delivery.candidate + "^").trim() === delivery.source &&
      git(repo, "rev-parse", delivery.candidate + "^{tree}").trim() === delivery.tree, "invalid_delivery_candidate");
    if (action === "observe-ci") {
      requireValue(store.deliveryEvent(id, ["delivery.published"])?.details.candidate === delivery.candidate, "draft_unavailable");
      const result = await observeCandidateCI(api, target, delivery);
      store.transaction(() => {
        if (store.workspace(id).delivery_auth === authority) store.event(id, null, "ci.observed", result);
      });
      console.log(json(result)); return;
    }
    const selected = currentBaseline(repo);
    const scratch = mkdtempSync(join(root, "publisher-verifier-"));
    try {
      const evidence = store.latestEvidence(id, delivery.sha256)?.result;
      const runner = nativeRunner({ repo, root: scratch, id, fence: goal.fence, revision: delivery.source,
        image: process.env.THREADFLO_ENGINEERING_NATIVE_IMAGE });
      const fresh = await runner.identity();
      requireValue(evidence?.passed && evidence.verification.key === delivery.verification &&
        ["image", "lock", "manifest", "recipe"].every(key => fresh[key] === evidence.verification.inputs[key]), "revalidation_required");
    } finally { rmSync(scratch, { recursive: true, force: true }); }
    requireValue(selected.baseline === delivery.source && selected.ref === (goal.spec.ref ?? goal.spec.baseline), "baseline_advanced");
    const policy = checkedPolicy(JSON.parse(privateFile(process.env.THREADFLO_ENGINEERING_DEPLOYMENT_AUDIT)),
      privateFile(process.env.THREADFLO_ENGINEERING_DEPLOYMENT_PUBLIC_KEY), target, delivery.source);
    store.transaction(() => {
      requireValue(store.workspace(id).delivery_auth === authority, "delivery_not_authorized");
      requireValue(store.knowledgeCurrent(store.knowledgeHandoff(id)), "revalidation_required");
      const prior = store.deliveryEvent(id, ["publication.started", "delivery.published", "delivery.failed"]);
      requireValue(prior?.kind !== "publication.started" || !alive(prior.details.pid), "publisher_already_running");
      if (prior?.kind === "delivery.published" && prior.details.candidate === delivery.candidate) return;
      store.event(id, null, "publication.started", { candidate: delivery.candidate, pid: process.pid });
      sealed = true;
    });
    if (!sealed) { console.log(json(store.deliveryEvent(id, ["delivery.published"]).details)); return; }
    const push = (what, artifact) => {
      requireValue(currentBaseline(repo).baseline === artifact.source, "baseline_advanced");
      checkedPolicy({ policy, signature: JSON.parse(privateFile(process.env.THREADFLO_ENGINEERING_DEPLOYMENT_AUDIT)).signature },
        privateFile(process.env.THREADFLO_ENGINEERING_DEPLOYMENT_PUBLIC_KEY), what, artifact.source);
      execFileSync("/usr/bin/git", [...safeGit, "push", "--porcelain", "https://github.com/" + what.name + ".git",
        artifact.candidate + ":refs/heads/" + artifact.branch], {
        cwd: repo, timeout: 120_000, stdio: "ignore", env: { ...gitEnv, GIT_ALLOW_PROTOCOL: "https", GIT_ASKPASS: "/usr/bin/false",
          GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "http.https://github.com/.extraHeader",
          GIT_CONFIG_VALUE_0: "Authorization: Basic " + Buffer.from("x-access-token:" + token).toString("base64") },
      });
    };
    const receipt = await publishDraft(api, push, target, delivery, policy);
    store.transaction(() => {
      requireValue(store.workspace(id).delivery_auth === authority, "delivery_not_authorized");
      store.event(id, null, "delivery.published", { ...receipt, candidate: delivery.candidate, artifact: delivery.sha256 });
    });
    console.log(json(receipt));
  } catch (error) {
    if (action === "publish" && authority) {
      store.transaction(() => {
        const prior = store.deliveryEvent(id, ["publication.started", "delivery.published"]);
        if (sealed || (prior?.kind !== "delivery.published" && !store.publishing(id))) {
          if (store.workspace(id).delivery_auth === authority) {
            store.event(id, null, "delivery.failed", { reason: /^[a-z][a-z_]+$/.test(error.message) ? error.message : "publisher_failed" });
          }
        }
      });
    }
    throw error;
  } finally { store.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(/^[a-z][a-z_]+$/.test(error.message) ? error.message : "publisher_failed"); process.exitCode = 1; });
}
