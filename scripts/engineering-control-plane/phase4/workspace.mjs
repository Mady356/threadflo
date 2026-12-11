import { execFile, execFileSync } from "node:child_process";
import { chmodSync, closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { hash } from "../contract.mjs";
import { containsPrivateMaterial } from "../phase2/profiles.mjs";
import { containerName, inspectDiff } from "../phase2/sandbox.mjs";

import { canRead, canWrite, fixturePath, nativeChecks, origin, source } from "./workspace-policy.mjs";
export { canRead, canWrite, fixturePath, nativeChecks, origin, source };

import { git, gitEnv, safeGit, repository } from "./baseline.mjs";
export { git, repository };

const readRoots = ["app/internal/control-room", "lib/living-map", "scripts/control-room-tests.ts",
  "scripts/living-map-tests.ts", "scripts/living-map-engineering-tests.ts", "scripts/engineering-workspace-fixtures", "docs/architecture"];

const str = { type: "string" };
const tool = (name, description, properties) => ({ name, description,
  inputSchema: { type: "object", properties, required: Object.keys(properties), additionalProperties: false } });
const readTools = [
  tool("workspace_list", "List files under a permitted repository-relative directory. Use root as the path to see starting areas.", { path: str }),
  tool("workspace_search", "Literal, case-insensitive source search in the named folder. Use root to search all permitted areas.", { path: str, query: str }),
  tool("workspace_inspect", "Read up to four permitted files in one call. Use this after search to limit context round trips.", { paths: { type: "array", items: str } }),
  tool("workspace_read", "Read an authorized repository file. The line is one-based, returns up to 190 lines.", { path: str, line: { type: "number" } }),
];
const writeTools = [
  tool("workspace_edit", "Replace one exact unique snippet in an approved file. For a new approved file use an empty before value.", { path: str, before: str, after: str }),
  tool("workspace_check", "Run one offline repository check for the current edits. Candidate-test runs approved new regression modules; its result is advisory.", {
    id: { type: "string", enum: [...Object.keys(nativeChecks), "candidate-test"] },
  }),
];
export const toolsFor = stage => stage === "edit" ? [...readTools, ...writeTools] : readTools;

export function blob(repo, path, { nullable = false, revision = source } = {}) {
  const row = git(repo, "ls-tree", revision, "--", path).trim();
  if (!row && nullable) return null;
  if (!/^100644 blob [a-f0-9]{40}\t/.test(row) || row.split("\t")[1] !== path) throw new Error("workspace_path_denied");
  const value = git(repo, "show", revision + ":" + path);
  if (containsPrivateMaterial(value)) throw new Error("workspace_content_denied");
  return value;
}

export function workspace({ repo, root, reads = null, writes = [], prior = {}, runCheck, revision = source }) {
  const edits = { ...prior };
  const allowedRead = path => canRead(path) && (reads === null || reads.includes(path) || writes.includes(path));
  const current = path => Object.hasOwn(edits, path) ? edits[path] : blob(repo, path, { nullable: writes.includes(path), revision });
  function artifact() {
    const paths = Object.keys(edits).filter(path => edits[path] !== blob(repo, path, { nullable: true, revision })).sort();
    if (!paths.length) throw new Error("workspace_no_changes");
    const patch = paths.map(path => {
      const before = blob(repo, path, { nullable: true, revision });
      const diff = inspectDiff(root, path, before ?? "", edits[path]).patch;
      const header = "diff --git a/" + path + " b/" + path + "\n";
      return before === null ? header + "new file mode 100644\n--- /dev/null\n" + diff.slice(diff.indexOf("\n") + 1) : header + diff;
    }).join("");
    if (Buffer.byteLength(patch) > 64_000) throw new Error("workspace_patch_limit");
    return { patch, sha256: hash(patch), paths, name: "candidate.patch" };
  }
  function result(text, success = true) { return { text, success }; }
  async function handle(command, input, signal) {
    try {
      signal?.throwIfAborted();
      const path = input?.path;
      if (command === "workspace_list" || command === "workspace_search") {
        if (path !== "root" && !canRead(path)) return result("Directory outside scope", false);
        const prefix = path === "root" ? readRoots : [path];
        const paths = git(repo, "ls-tree", "-r", "--name-only", revision, "--", ...prefix).trim().split("\n")
          .filter(allowedRead).slice(0, 450);
        if (command === "workspace_list") return result([...new Set([...paths, ...Object.keys(edits).filter(p => path === "root" || p.startsWith(path + "/"))])].join("\n"));
        if (typeof input.query !== "string" || !input.query.trim() || input.query.length > 110 || /[\n\r\0]/.test(input.query)) return result("Invalid search", false);
        const needle = input.query.toLowerCase();
        const matches = [];
        for (const file of paths) {
          if (matches.length >= 32) break;
          let body;
          try { body = current(file); } catch { continue; }
          const lines = body?.split("\n") ?? [];
          const local = [];
          for (const [index, line] of lines.entries()) {
            if (local.length === 4) break;
            if (line.toLowerCase().includes(needle)) local.push(file + ":" + (index + 1) + ":" + line.slice(0, 240));
          }
          matches.push(...local);
        }
        return result(matches.slice(0, 32).join("\n") || "No matches");
      }
      if (command === "workspace_inspect") {
        if (!Array.isArray(input?.paths) || !input.paths.length || input.paths.length > 4 || !input.paths.every(allowedRead)) {
          return result("One or more files are outside the approved scope", false);
        }
        const chunks = input.paths.map(file => file + "\n" + (current(file) ?? "Approved new file has no content yet").slice(0, 5500));
        return result(chunks.join("\n\n"));
      }
      if (command === "workspace_read") {
        if (!allowedRead(path) || !Number.isSafeInteger(input.line) || input.line < 1 || input.line > 20_000) return result("File or offset outside scope", false);
        const lines = current(path)?.split("\n");
        if (!lines) return result("Approved new file has no content yet");
        return result(lines.slice(input.line - 1, input.line + 189).map((line, index) => (input.line + index) + " " + line).join("\n"));
      }
      if (command === "workspace_edit") {
        if (!writes.includes(path) || !canWrite(path) || typeof input.before !== "string" || typeof input.after !== "string"
          || input.before.length > 14_000 || input.after.length > 24_000 || /\0|@ts-(?:ignore|expect-error|nocheck)/.test(input.after)
          || containsPrivateMaterial(input.after)) return result("Edit outside approved scope", false);
        const body = current(path);
        const index = body?.indexOf(input.before) ?? 0;
        if ((body === null && input.before !== "") || (body !== null && (!input.before || index < 0 || body.indexOf(input.before, index + 1) !== -1))) {
          return result("Before snippet must match exactly once", false);
        }
        const next = body === null ? input.after : body.slice(0, index) + input.after + body.slice(index + input.before.length);
        if (!next || next.length > 120_000 || next === body) return result("No valid change", false);
        edits[path] = next.endsWith("\n") ? next : next + "\n";
        return result("Updated " + path);
      }
      if (command === "workspace_check" && runCheck && (Object.hasOwn(nativeChecks, input?.id) || input?.id === "candidate-test")) {
        const outcome = await runCheck(input.id, edits, signal);
        return result(outcome.output, outcome.passed);
      }
      return result("Tool or command unavailable in this stage", false);
    } catch (error) {
      if (signal?.aborted) throw error;
      return result("Requested operation is unavailable under the workspace policy", false);
    }
  }
  return { handle, edits, artifact };
}

const exec = promisify(execFile);
const checkScript = fileURLToPath(new URL("native-check.sh", import.meta.url));
const acceptanceRoot = join(dirname(checkScript), "../../../docs/release/engineering-v1");
let heavyCheck = false;
async function reserveHeavy(signal) {
  while (heavyCheck) await sleep(150, undefined, { signal });
  signal?.throwIfAborted();
  heavyCheck = true;
  return () => { heavyCheck = false; };
}

const environment = { PATH: "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin" };
export function nativeRunner({ repo, root, id, fence, image, revision = source, socket = process.env.THREADFLO_ENGINEERING_DOCKER_SOCKET }) {
  if (!/^sha256:[a-f0-9]{64}$/.test(image ?? "")) throw new Error("workspace_image_unavailable");
  const daemon = socket || (process.platform === "darwin" ? join(process.env.HOME || "/", ".docker/run/docker.sock") : "/var/run/docker.sock");
  if (!daemon.startsWith("/") || /[\r\n,"]/.test(daemon) || /[\r\n,"]/.test(root)) throw new Error("workspace_isolation_failed");
  const name = containerName(id, fence, "b");
  let archive;
  let pack;
  const lockDigest = hash(git(repo, "show", revision + ":package-lock.json"));
  const manifestDigest = hash(git(repo, "show", revision + ":package.json"));
  const trusted = Object.fromEntries([
    ["check.sh", checkScript], ["living-map-fixture-clock.patch", join(dirname(checkScript), "living-map-fixture-clock.patch")],
    ...["readiness-witness.ts", "conflict-order-witness.ts"].map(file => [file, join(acceptanceRoot, file)]),
  ].map(([file, path]) => [file, readFileSync(path)]));
  const recipeFiles = ["workspace.mjs", "workspace-policy.mjs", "contracts.mjs", "worker.mjs", "prepare-image.mjs", "Workspace.Dockerfile"];
  const recipe = hash(JSON.stringify([
    ...Object.entries(trusted).map(([file, bytes]) => [file, hash(bytes)]),
    ...recipeFiles.map(file => [file, hash(readFileSync(join(dirname(checkScript), file)))]),
  ]));

  const docker = (options, ...args) => exec("docker", ["--config", root, "--host", "unix://" + daemon, ...args],
    { env: environment, encoding: "utf8", maxBuffer: 1024 * 1024, timeout: 390_000, killSignal: "SIGKILL", ...options });

  async function cleanup() {
    try {
      const row = await docker({ timeout: 8_000 }, "inspect", "--format", '{{index .Config.Labels "org.threadflo.engineering"}}', name);
      if (row.stdout.trim() !== name) throw new Error("workspace_container_identity");
      await docker({ timeout: 8_000 }, "rm", "-f", name);
    } catch (error) {
      if (error.message === "workspace_container_identity") throw error;
      const row = await docker({ timeout: 8_000 }, "ps", "-a", "--filter", "name=^" + name + "$", "--format", "{{.Names}}");
      if (row.stdout.trim()) throw new Error("workspace_cleanup_unconfirmed");
    }
  }

  function baselineArchive() {
    if (archive) return archive;
    const directory = mkdtempSync(join(root, "baseline-"));
    archive = join(directory, "source.tar");
    const fd = openSync(archive, "wx", 0o644);
    try {
      execFileSync("/usr/bin/git", [...safeGit, "archive", "--format=tar", revision], {
        cwd: repo, env: gitEnv, stdio: ["ignore", fd, "pipe"], timeout: 45_000,
      });
    } finally { closeSync(fd); }
    chmodSync(archive, 0o444);
    return archive;
  }

  function gitSnapshot() {
    if (pack) return pack;
    const directory = dirname(baselineArchive());
    pack = join(directory, "source.pack");
    const tree = git(repo, "rev-parse", revision + "^{tree}").trim();
    const objects = git(repo, "ls-tree", "-r", "-t", revision).split("\n").flatMap(row => {
      const match = /^[0-9]+ (?:tree|blob) ([a-f0-9]{40})\t/.exec(row);
      return match ? [match[1]] : [];
    });
    const fd = openSync(pack, "wx", 0o444);
    try {
      execFileSync("/usr/bin/git", [...safeGit, "pack-objects", "--stdout"], {
        cwd: repo, env: gitEnv, input: [revision, tree, ...new Set(objects)].join("\n") + "\n",
        stdio: ["pipe", fd, "pipe"], timeout: 120_000,
      });
    } catch (error) {
      rmSync(pack, { force: true });
      pack = undefined;
      throw error;
    } finally { closeSync(fd); }
    return pack;
  }

  async function identity(signal) {
    const data = await docker({ timeout: 8_000, signal }, "image", "inspect", image, "--format", "{{json .Config.Labels}}");
    const labels = JSON.parse(data.stdout);
    if (labels?.["org.threadflo.lock"] !== lockDigest || labels?.["org.threadflo.manifest"] !== manifestDigest)
      throw new Error("workspace_lock_mismatch");
    return { image, lock: lockDigest, manifest: manifestDigest, recipe };
  }

  async function run(check, edits = {}, signal) {
    if (check !== "isolation" && check !== "candidate-test" && !Object.hasOwn(nativeChecks, check)) throw new Error("workspace_check_denied");
    const heavy = ["types", "build"].includes(check);
    let release = () => {};
    const runDir = mkdtempSync(join(root, "witness-"));
    const mount = join(runDir, "input");
    const changes = join(runDir, "changes");
    mkdirSync(mount, { mode: 0o755 });
    chmodSync(mount, 0o755);
    mkdirSync(changes);
    const outside = join(runDir, "canary");
    let archiveMount = [];
    try {
      if (heavy) release = await reserveHeavy(signal);
      writeFileSync(outside, "private host canary", { mode: 0o600 });
      writeFileSync(join(mount, "canary-path"), outside, { mode: 0o444 });
      writeFileSync(join(mount, "check.sh"), trusted["check.sh"], { mode: 0o444 });
      let paths = Object.keys(edits);
      if (paths.some(path => !canWrite(path))) throw new Error("workspace_path_denied");
      if (check === "lint" && !paths.length) return { passed: true, output: "No changed files to lint" };
      if (check === "candidate-test") {
        paths = paths.filter(fixturePath);
        if (!paths.length) return { passed: false, output: "No approved regression modules to run" };
      }
      if (check !== "isolation") {
        for (const [path, value] of Object.entries(edits)) {
          mkdirSync(dirname(join(changes, path)), { recursive: true });
          writeFileSync(join(changes, path), value);
        }
        const tar = join(mount, "approved.tar");
        execFileSync("/usr/bin/tar", ["--format", "ustar", "-cf", tar, "-C", changes, "--", "."], { env: { COPYFILE_DISABLE: "1" } });
        chmodSync(tar, 0o444);
        archiveMount = ["--mount", "type=bind,src=" + baselineArchive() + ",dst=/baseline.tar,readonly"];
        if (check === "engineering-context") {
          writeFileSync(join(mount, "revision"), revision + "\n", { mode: 0o444 });
          archiveMount.push("--mount", "type=bind,src=" + gitSnapshot() + ",dst=/source.pack,readonly");
        }
        if (check === "living-map") {
          writeFileSync(join(mount, "living-map-fixture-clock.patch"), trusted["living-map-fixture-clock.patch"], { mode: 0o444 });
        }
        if (check === "coordination-witness") {
          for (const filename of ["readiness-witness.ts", "conflict-order-witness.ts"]) {
            writeFileSync(join(mount, filename), trusted[filename], { mode: 0o444 });
          }
        }
      }
      const outcome = await docker({ signal }, "run", "--rm", "--pull=never", "--name", name, "--label", "org.threadflo.engineering=" + name,
        "--network=none", "--ipc=none", "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges", "--user=65534:65534",
        "--pids-limit=150", heavy ? "--cpus=4" : "--cpus=2", heavy ? "--memory=5200m" : "--memory=1800m",
        "--tmpfs=/work:rw,nosuid,nodev,size=2300m,mode=1777",
        "--tmpfs=/tmp:rw,nosuid,nodev,size=128m,mode=1777", "--mount", "type=bind,src=" + mount + ",dst=/input,readonly",
        ...archiveMount, "--workdir=/work", "--entrypoint=/usr/bin/timeout", image, "-k", "2s", heavy ? "360s" : "180s",
        "/bin/sh", "/input/check.sh", check, ...(check === "lint" || check === "candidate-test" ? paths : []));
      const output = outcome.stdout.slice(-12_000);
      return { passed: true, output: containsPrivateMaterial(output) ? "Output withheld by local policy" : output };
    } catch (error) {
      if (signal?.aborted) throw error;
      const output = ((error.stdout ?? "") + "\n" + (error.stderr ?? "")).slice(-12_000);
      return { passed: false, output: !output.trim() || containsPrivateMaterial(output) ? "Offline check failed" : output };
    } finally {
      try {
        await cleanup();
        rmSync(runDir, { recursive: true, force: true });
      } finally { release(); }
    }
  }
  return { run, identity, cleanup, close() { if (archive) rmSync(dirname(archive), { recursive: true, force: true }); } };
}
