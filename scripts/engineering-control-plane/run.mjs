import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { agentId, fixtureDigest, goalId, hash, json, normalizeCases, outputSchema, parseProposal, verifyFixture } from "./contract.mjs";
import { codexTurn, localEnvironment } from "./codex.mjs";
import { Store } from "./store.mjs";

const contextScript = "scripts/living-map-context.ts";
const recoveryScript = "scripts/recovery-conformance.ts";
const repositoryEnv = {
  ...localEnvironment, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_TERMINAL_PROMPT: "0", GIT_ALLOW_PROTOCOL: "",
};

const git = (cwd, ...args) => execFileSync("/usr/bin/git", ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args], {
  cwd, env: repositoryEnv, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 45_000, maxBuffer: 1_048_576,
});

function privateDirectory(path) {
  if (!existsSync(path)) mkdirSync(path, { mode: 0o700 });
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0) throw new Error("State directories must be private and owned by this operator");
  return realpathSync(path);
}

function openState(directory) {
  if (!isAbsolute(directory) || resolve(directory) === sep) throw new Error("State directory must be an absolute, dedicated path");
  const normalized = resolve(directory);
  const parent = realpathSync(dirname(normalized));
  const path = join(parent, basename(normalized));
  if (path.split(sep).some(part => [".git", ".codex"].includes(part))) throw new Error("State must use a dedicated directory");
  let repositoryParent = false;
  try { repositoryParent = git(parent, "rev-parse", "--is-inside-work-tree").trim() === "true"; }
  catch (error) { if (error.status !== 128) throw error; }
  if (repositoryParent) throw new Error("State must be outside source worktrees");
  const root = privateDirectory(path);
  const database = join(root, "state.sqlite");
  for (const file of [database, database + "-shm", database + "-wal"]) {
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0)) {
      throw new Error("State database must use private regular local files");
    }
  }
  return { root, store: new Store(database) };
}

function prepareCheckout(source, directory, spec) {
  const repo = realpathSync(source);
  if (git(repo, "rev-parse", "--show-toplevel").trim() !== repo
    || git(repo, "remote", "get-url", "origin").trim() !== spec.repository.origin) {
    throw new Error("Repository origin or root is outside the goal authority");
  }
  const baseline = spec.repository.baseline;
  if (git(repo, "rev-parse", "--verify", `${baseline}^{commit}`).trim() !== baseline) throw new Error("Approved baseline object unavailable");
  const checkout = join(directory, "checkout");
  if (!existsSync(checkout)) git(repo, "worktree", "add", "--detach", checkout, baseline);
  if (!lstatSync(checkout).isDirectory() || git(checkout, "rev-parse", "HEAD").trim() !== baseline
    || git(checkout, "rev-parse", "--path-format=absolute", "--git-common-dir").trim() !== git(repo, "rev-parse", "--path-format=absolute", "--git-common-dir").trim()
    || git(checkout, "status", "--porcelain=v1", "--untracked-files=all").trim() || existsSync(join(checkout, spec.repository.writePath))) {
    throw new Error("Isolated checkout no longer matches the approved baseline");
  }
  const dependencies = realpathSync(join(repo, "node_modules"));
  const modules = join(checkout, "node_modules");
  if (!existsSync(modules)) symlinkSync(dependencies, modules, "dir");
  if (realpathSync(modules) !== dependencies) throw new Error("Unexpected dependencies in isolated checkout");
  return checkout;
}

function engineerContext(checkout, task, baseline) {
  const stdout = execFileSync(process.execPath, ["--import", "tsx", contextScript, "context", task], {
    cwd: checkout, env: repositoryEnv, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 20_000, maxBuffer: 262_144,
  });
  const exported = JSON.parse(stdout);
  if (exported.task?.id !== task || exported.evidence.observed.revision !== baseline) {
    throw new Error("Engineering context did not match the approved task and revision");
  }
  const { task: engineeringTask } = exported;
  return { task, capability: engineeringTask.capabilityId, owner: engineeringTask.owner,
    invariants: exported.evidence.observed.capabilities.flatMap(capability => capability.invariants),
    assumptions: engineeringTask.assumptions };
}

export function newPatch(path, fixture) {
  const body = JSON.stringify(fixture, null, 2).split("\n").map(line => "+" + line);
  return [`diff --git a/${path} b/${path}`, "new file mode 100644", "--- /dev/null", `+++ b/${path}`,
    `@@ -0,0 +1,${body.length} @@`, ...body, ""].join("\n");
}

function promptFor(spec, context, feedback) {
  return [
    "You are implementing one authorized Threadflo synthetic regression fixture. Return a bounded plan and the complete JSON cases. Your response must conform to the supplied schema.",
    "Use only the approved material below. Use no tools, shell, file reads, web, or provider calls. Do not propose changes to the verifier or to runtime behavior. The controller alone runs checks.",
    json({ objective: spec.objective, requirements: spec.requirements, acceptance: spec.acceptance, invariants: spec.invariants, context }),
    feedback ? `Previous independent verification result: ${json(feedback)}. Correct the fixture while preserving every original criterion.` : "",
  ].filter(Boolean).join("\n\n");
}

async function run(store, root, id, repository, exercise) {
  const claimed = store.claim(id);
  const { spec, fence, deadline } = claimed;
  const controls = () => store.owned(id, fence).control;
  const pause = () => store.control(id, "pause");
  process.on("SIGINT", pause);
  process.on("SIGTERM", pause);
  let failure = "preflight_failed";
  try {
    const directory = privateDirectory(join(root, id));
    const checkout = prepareCheckout(repository, directory, spec);
    const context = engineerContext(checkout, spec.task.context, spec.repository.baseline);
    const { assertRecovery } = await import(pathToFileURL(join(checkout, recoveryScript)).href);
    store.progress(id, fence, null, "context.loaded", { task: spec.task.context, revision: spec.repository.baseline, digest: hash(json(context)) });
    const sessionDirectory = privateDirectory(join(directory, "codex"));
    const schema = join(directory, `output-schema-${fence}.json`);
    writeFileSync(schema, json(outputSchema), { flag: "wx", mode: 0o600 });
    const checkpoint = store.status(id).evidence.at(-1);
    let feedback = checkpoint?.result;
    let priorDigest = checkpoint?.fixture_digest;
    for (;;) {
      const attempt = store.begin(id, fence, spec.budget);
      if (!attempt) {
        store.stop(id, fence, "blocked", "budget");
        return;
      }
      const thread = store.one("SELECT thread FROM sessions WHERE goal=?", id)?.thread;
      if (thread && !agentId.test(thread)) throw new Error("Invalid persisted session");
      failure = "codex_interrupted";
      const turn = await codexTurn({
        directory: sessionDirectory, schema, thread, prompt: promptFor(spec, context, feedback),
        timeout: Math.max(1, Math.min(spec.budget.turnMs, deadline - Date.now())),
        poll: controls,
        progress: (kind, details) => store.progress(id, fence, attempt.id, kind, details),
      });
      store.verifying(id, fence, attempt.id, turn.usage);
      if (controls()) { store.stop(id, fence, "paused", "requested"); return; }
      if (Date.now() >= deadline || store.one("SELECT sum(tokens) total FROM attempts WHERE goal=?", id).total > spec.budget.reportedTokens) {
        store.stop(id, fence, "blocked", "budget");
        return;
      }
      failure = "invalid_proposal";
      const proposal = parseProposal(turn.finalText);
      store.progress(id, fence, attempt.id, "plan.validated", { steps: proposal.planSteps });
      const fixture = normalizeCases(proposal.cases);
      if (exercise && attempt.turn === 1 && fixture.length > 0) {
        fixture.pop();
        store.progress(id, fence, attempt.id, "exercise.case_removed");
      }
      const digest = fixtureDigest(fixture);
      failure = "verification_failed";
      const result = verifyFixture(fixture, assertRecovery);
      let artifact;
      if (result.passed) {
        const patch = newPatch(spec.repository.writePath, fixture);
        const name = `attempt-${attempt.id}.patch`;
        const filename = join(directory, name);
        writeFileSync(filename, patch, { flag: "wx", mode: 0o600 });
        git(checkout, "apply", "--check", filename);
        artifact = { name, sha256: hash(patch) };
      }
      if (!store.verified(id, fence, attempt.id, digest, result, artifact)) {
        store.stop(id, fence, "paused", "requested");
        return;
      }
      if (result.passed) return;
      if (digest === priorDigest) {
        store.stop(id, fence, "blocked", "unchanged_failed_fixture");
        return;
      }
      feedback = result;
      priorDigest = digest;
    }
  } catch (error) {
    const terminal = error.message === "unexpected_tool_event" ? "failed" : failure === "codex_interrupted" ? "paused" : "failed";
    const reason = failure === "codex_interrupted" && /^[a-z_]+$/.test(error.message) ? error.message : failure;
    store.stop(id, fence, terminal, reason);
    if (failure === "preflight_failed") throw error;
  } finally {
    process.off("SIGINT", pause);
    process.off("SIGTERM", pause);
  }
}

async function main() {
  if (!["linux", "darwin"].includes(process.platform)) throw new Error("Phase 1 requires a local POSIX host");
  const [state, action, input, ...args] = process.argv.slice(2);
  if (!state || !action || !input) throw new Error("Usage: run.mjs /absolute/private/state submit GOAL.json | approve ID DIGEST REFERENCE | run ID REPO [--exercise-repair] | status|pause|cancel|recover ID");
  if (action !== "submit" && !goalId.test(input)) throw new Error("Invalid goal ID");
  process.umask(0o077);
  const { root, store } = openState(state);
  try {
    if (action === "submit" && args.length === 0) {
      const raw = readFileSync(input, "utf8");
      if (Buffer.byteLength(raw) > 8192) throw new Error("Goal document is too large");
      console.log(store.submit(JSON.parse(raw)));
    } else if (action === "approve" && args.length === 2) {
      store.approve(input, ...args);
    } else if (action === "run" && (args.length === 1 || (args.length === 2 && args[1] === "--exercise-repair"))) {
      await run(store, root, input, args[0], args.length === 2);
      const result = store.status(input);
      console.log(JSON.stringify(result, null, 2));
      if (result.goal.status !== "completed") process.exitCode = 2;
    } else if (action === "status" && !args.length) {
      console.log(JSON.stringify(store.status(input), null, 2));
    } else if (action === "recover" && !args.length) {
      store.recover(input);
    } else if (["pause", "cancel"].includes(action) && !args.length) {
      store.control(input, action);
    } else {
      throw new Error("Unknown action or invalid arguments");
    }
  } finally {
    store.close();
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
