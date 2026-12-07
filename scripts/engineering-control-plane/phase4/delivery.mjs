import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agentId, hash, json } from "../contract.mjs";
import { canWrite, git, origin } from "./workspace.mjs";

export function deliverLocal(store, root, repo, id, { selection, inputs } = {}) {
  if (!agentId.test(id)) throw new Error("invalid_goal");
  if (!store.knowledgeCurrent(store.knowledgeHandoff(id))) throw new Error("revalidation_required");
  const goal = store.get(id);
  const phase = store.workspace(id);
  const source = goal.spec.baseline;
  const authority = phase.delivery_auth && JSON.parse(phase.delivery_auth);
  if (goal.status !== "completed" || !authority || authority.repository !== origin
      || authority.source !== source || authority.plan !== phase.approved
      || authority.patch !== phase.pending_hash) throw new Error("delivery_not_authorized");
  if (!selection || selection.baseline !== source || selection.ref !== (goal.spec.ref ?? source)) throw new Error("baseline_advanced");
  if (phase.delivery) return phase.delivery;
  const patch = store.workspaceArtifact(id);
  const independent = store.latestEvidence(id, patch.sha256)?.result;
  const verification = independent?.verification;
  if (!patch.verified || hash(patch.patch) !== authority.patch || !independent?.passed || independent.source !== source ||
      verification?.key !== authority.verification) throw new Error("delivery_invalid_evidence");
  if (!inputs || ["image", "lock", "manifest", "recipe"].some(key => inputs[key] !== verification.inputs[key])) throw new Error("revalidation_required");
  const scopes = new Set(phase.plan.tasks.flatMap(task => task.writes));
  const branch = "codex/engineering-review/" + id + "-" + patch.sha256.slice(0, 12);
  const temporary = mkdtempSync(join(root, "delivery-"));
  const checkout = join(temporary, "checkout");
  try {
    git(repo, "worktree", "add", "--quiet", "--detach", checkout, source);
    const filename = join(temporary, "approved.patch");
    writeFileSync(filename, patch.patch, { flag: "wx", mode: 0o600 });
    git(checkout, "apply", "--check", "--index", filename);
    git(checkout, "apply", "--index", filename);
    const files = git(checkout, "diff", "--cached", "--no-renames", "--name-status").trim().split("\n").map(row => row.split("\t"));
    if (!files.length || files.some(([mode, path]) => !["A", "M"].includes(mode) || !canWrite(path) || !scopes.has(path))) {
      throw new Error("delivery_scope_denied");
    }
    git(checkout, "diff", "--cached", "--check");
    const tree = git(checkout, "write-tree").trim();
    let prior = null;
    try { prior = git(repo, "rev-parse", "--verify", "refs/heads/" + branch).trim(); } catch { /* Initial delivery. */ }
    if (prior && (git(repo, "rev-parse", prior + "^{tree}").trim() !== tree || git(repo, "rev-parse", prior + "^").trim() !== source)) {
      throw new Error("delivery_ref_conflict");
    }
    if (!prior) {
      git(checkout, "-c", "user.name=Threadflo Engineering", "-c", "user.email=engineering@example.invalid", "-c", "commit.gpgsign=false",
        "commit", "--quiet", "-m", "Prepare reviewed engineering goal " + id + " [skip vercel]");
      prior = git(checkout, "rev-parse", "HEAD").trim();
      git(repo, "update-ref", "refs/heads/" + branch, prior, "0".repeat(40));
    }
    const receipt = { source, destination: authority.destination, verification: authority.verification, sha256: patch.sha256, candidate: prior, tree, branch, files: files.map(([, path]) => path) };
    store.transaction(() => {
      const refreshed = store.workspace(id);
      if (refreshed.delivery_auth !== phase.delivery_auth) throw new Error("delivery_not_authorized");
      if (!refreshed.delivery) {
        store.write("UPDATE workspace_goals SET delivery=? WHERE goal=?", json(receipt), id);
        store.event(id, null, "delivery.recorded", receipt);
      }
    });
    return receipt;
  } finally {
    try { git(repo, "worktree", "remove", "--force", checkout); } catch { /* The checkout may never have been created. */ }
    rmSync(temporary, { recursive: true, force: true });
  }
}
