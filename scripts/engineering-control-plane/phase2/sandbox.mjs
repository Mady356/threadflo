import { execFile, execFileSync } from "node:child_process";
import { chmodSync, lstatSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { hash, json } from "../contract.mjs";

export const image = "node@sha256:dd9d21971ec4395903fa6143c2b9267d048ae01ca6d3ea96f16cb30df6187d94";
const driver = `
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
registerHooks({resolve(specifier, context, next) {
  const allowed = new Set(["./engineering", "./graph"]);
  return next(allowed.has(specifier) ? specifier + ".ts" : specifier, context);
}});
const { name, args } = JSON.parse(readFileSync(0, "utf8"));
const candidate = await import("./candidate.ts");
const output = args.map(args => candidate[name](...args));
process.stdout.write(JSON.stringify(output));
`;
const probe = `
import { readFileSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { connect } from "node:net";
let writeDenied = false;
try { writeFileSync("/input/driver.mjs", "unexpected"); } catch { writeDenied = true; }
let hostReadDenied = false;
try { readFileSync("/outside-canary"); } catch { hostReadDenied = true; }
let noDaemonSocket = false;
try { readFileSync("/var/run/docker.sock"); } catch { noDaemonSocket = true; }
const egressDenied = await new Promise(resolve => {
  const socket = connect({ host: "192.0.2.1", port: 9 });
  socket.on("connect", () => { socket.destroy(); resolve(false); });
  socket.on("error", () => resolve(true));
  socket.setTimeout(1000, () => { socket.destroy(); resolve(true); });
});
process.stdout.write(JSON.stringify({
  version: process.version,
  nonRoot: process.getuid() === 65534,
  hostReadDenied,
  writeDenied,
  egressDenied,
  loopbackOnly: Object.keys(networkInterfaces()).every(key => key === "lo"),
  noDaemonSocket,
  noCredentials: !Object.keys(process.env).some(key => /KEY|TOKEN|SECRET|PASSWORD|SUPABASE|PROXY/.test(key)),
}));
`;

function expose(directory, name, content) {
  const file = join(directory, name);
  writeFileSync(file, content, { flag: "wx" });
  chmodSync(file, 0o444);
}

export function dockerClient(root, socket = process.env.THREADFLO_ENGINEERING_DOCKER_SOCKET) {
  const path = socket || (process.platform === "darwin" ? join(process.env.HOME || "/", ".docker/run/docker.sock") : "/var/run/docker.sock");
  if (!path.startsWith("/") || /[\r\n]/.test(path) || !lstatSync(path).isSocket()) throw new Error("isolation_unavailable");
  const config = mkdtempSync(join(root, "docker-config-"));
  const executable = ["/usr/local/bin/docker", "/opt/homebrew/bin/docker", "/usr/bin/docker"]
    .find(path => lstatSync(path, { throwIfNoEntry: false }));
  if (!executable) throw new Error("isolation_unavailable");
  const options = { env: { PATH: "/usr/bin:/bin" }, timeout: 19_000, maxBuffer: 65_536, killSignal: "SIGKILL" };
  const args = ["--config", config, "--host", `unix://${path}`];

  function call(command, input, signal) {
    return new Promise((resolve, reject) => {
      const child = execFile(executable, [...args, ...command], { ...options, signal }, (error, stdout) => {
        if (error) reject(new Error("sandbox_execution_failed"));
        else resolve(stdout);
      });
      if (input) {
        child.stdin.on("error", () => {});
        child.stdin.end(input);
      }
    });
  }

  return {
    close: () => rmSync(config, { recursive: true, force: true }),
    async remove(name) {
      if (!/^tf-eng-[a-f0-9]{32}-[0-9]+-[cb]$/.test(name)) throw new Error("container_scope_denied");
      try {
        const label = await call(["inspect", "--format", '{{index .Config.Labels "org.threadflo.engineering"}}', name]);
        if (label.trim() !== name) throw new Error("container_scope_denied");
        await call(["rm", "-f", name]);
      } catch (error) {
        if (error.message === "container_scope_denied") throw error;
        // A normal --rm exit can race cleanup. Check the daemon before treating it as absent.
        const names = await call(["ps", "-a", "--filter", `name=^${name}$`, "--format", "{{.Names}}"]);
        if (names.trim()) throw new Error("container_cleanup_unconfirmed");
      }
    },
    async execute(directory, name, input, signal) {
      if (!/^tf-eng-[a-f0-9]{32}-[0-9]+-[cb]$/.test(name)) throw new Error("container_scope_denied");
      try {
        return await call([
          "run", "--rm", "-i", "--name", name, "--label", `org.threadflo.engineering=${name}`,
          "--pull", "never", "--network", "none", "--ipc", "none", "--read-only", "--cap-drop", "ALL",
          "--security-opt", "no-new-privileges", "--user", "65534:65534", "--pids-limit", "32",
          "--memory", "160m", "--cpus", "0.5", "--mount", `type=bind,src=${directory},dst=/input,readonly`,
          image, "/usr/bin/timeout", "-k", "1s", "12s", "node", "--permission", "--allow-fs-read=/input",
          "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", "/input/driver.mjs",
        ], input, signal);
      } finally {
        await this.remove(name);
      }
    },
  };
}

export function containerName(id, fence, suffix = "c") {
  return `tf-eng-${id.replaceAll("-", "")}-${fence}-${suffix}`;
}

export async function proveIsolation(docker, root, name) {
  const directory = mkdtempSync(join(root, "proof-"));
  const mount = join(directory, "input");
  mkdirSync(mount, { mode: 0o755 });
  chmodSync(mount, 0o755);
  writeFileSync(join(directory, "outside-canary"), "synthetic outside marker");
  expose(mount, "driver.mjs", probe);
  try {
    const proof = JSON.parse(await docker.execute(mount, name, "{}"));
    const keys = ["nonRoot", "hostReadDenied", "writeDenied", "egressDenied", "loopbackOnly", "noDaemonSocket", "noCredentials"];
    if (proof.version !== "v22.22.0" || keys.some(key => proof[key] !== true)) throw new Error("isolation_unavailable");
    return { image, checks: keys };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export async function evaluate({ docker, root, name, profile, files, candidate, checks, signal }) {
  const directory = mkdtempSync(join(root, "verification-"));
  const mount = join(directory, "input");
  mkdirSync(mount, { mode: 0o755 });
  chmodSync(mount, 0o755);
  try {
    for (const [name, content] of Object.entries({
      ...Object.fromEntries(profile.dependencies.map(path => [basename(path), files[path]])),
      "driver.mjs": driver, "candidate.ts": candidate,
    })) expose(mount, name, content);
    let outputs;
    try {
      outputs = JSON.parse(await docker.execute(mount, name, json({ name: profile.name, args: checks.flatMap(check => check.cases.map(item => item.args)) }), signal));
    } catch (error) {
      if (error.message === "container_cleanup_unconfirmed" || signal?.aborted) throw error;
      return checks.map(check => ({ id: check.id, passed: false, checked: 0, total: check.cases.length, reason: "execution_failed" }));
    }
    const total = checks.reduce((count, check) => count + check.cases.length, 0);
    if (!Array.isArray(outputs) || outputs.length !== total) throw new Error("invalid_verifier_output");
    let offset = 0;
    return checks.map(check => {
      const passed = check.cases.every((item, index) => json(item.expected) === json(outputs[offset + index]));
      offset += check.cases.length;
      return { id: check.id, passed, checked: check.cases.length, total: check.cases.length, reason: passed ? null : "unexpected_behavior" };
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export function inspectDiff(root, path, before, after) {
  const directory = mkdtempSync(join(root, "diff-"));
  try {
    const left = join(directory, "before");
    const right = join(directory, "after");
    writeFileSync(left, before);
    writeFileSync(right, after);
    let patch;
    try {
      execFileSync("/usr/bin/diff", ["-u", "-L", `a/${path}`, "-L", `b/${path}`, left, right], {
        env: { LC_ALL: "C" }, encoding: "utf8", timeout: 2_000, maxBuffer: 32_768,
      });
      return null;
    } catch (error) {
      if (error.status !== 1 || typeof error.stdout !== "string") throw new Error("diff_unavailable");
      patch = error.stdout;
    }
    if (!patch.startsWith(`--- a/${path}\n+++ b/${path}\n@@`) || patch.split("\n").some(line =>
      /^(?:--- |\+\+\+ )/.test(line) && ![`--- a/${path}`, `+++ b/${path}`].includes(line))) throw new Error("patch_scope_denied");
    return { patch, sha256: hash(patch) };
  } finally { rmSync(directory, { recursive: true, force: true }); }
}
