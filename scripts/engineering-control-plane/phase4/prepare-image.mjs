import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hash } from "../contract.mjs";
import { git, repository, revisionPattern } from "./baseline.mjs";

const [revision] = process.argv.slice(2);
if (!revisionPattern.test(revision ?? "")) throw new Error("Supply the approved full baseline commit SHA");
const repo = repository(process.cwd(), revision);
const root = mkdtempSync(join(tmpdir(), "threadflo-dependencies-"));
const daemon = process.env.THREADFLO_ENGINEERING_DOCKER_SOCKET ||
  (process.platform === "darwin" ? join(process.env.HOME ?? "/", ".docker/run/docker.sock") : "/var/run/docker.sock");
if (!daemon.startsWith("/") || /[\r\n,"]/.test(daemon)) throw new Error("Docker must use a local Unix socket");
const config = join(root, "docker-config");
const context = join(root, "context");
mkdirSync(config);
mkdirSync(context);
const desktopBuildx = "/Applications/Docker.app/Contents/Resources/cli-plugins/docker-buildx";
if (existsSync(desktopBuildx)) {
  mkdirSync(join(config, "cli-plugins"));
  symlinkSync(desktopBuildx, join(config, "cli-plugins/docker-buildx"));
}
const tool = { env: { PATH: "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin", DOCKER_BUILDKIT: "1" }, encoding: "utf8", timeout: 600_000 };
const run = (args, custom = {}) => execFileSync("docker", ["--config", config, "--host", "unix://" + daemon, ...args], { ...tool, ...custom });
try {
  const manifest = git(repo, "show", revision + ":package.json");
  const lockfile = git(repo, "show", revision + ":package-lock.json");
  for (const item of Object.values(JSON.parse(lockfile).packages)) {
    if (item.resolved && (new URL(item.resolved).origin !== "https://registry.npmjs.org" || !item.integrity))
      throw new Error("Unapproved dependency provenance");
  }
  writeFileSync(join(context, "package.json"), manifest);
  writeFileSync(join(context, "package-lock.json"), lockfile);
  copyFileSync(new URL("Workspace.Dockerfile", import.meta.url), join(context, "Dockerfile"));
  const tag = "threadflo-engineering-workspace:" + hash(lockfile + manifest).slice(0, 20);
  run(["build", "--provenance=false", "--build-arg", "LOCK_SHA256=" + hash(lockfile),
    "--build-arg", "MANIFEST_SHA256=" + hash(manifest), "-t", tag, context], { stdio: ["ignore", 2, 2] });
  const id = run(["image", "inspect", tag, "--format", "{{.Id}}"]).trim();
  if (!/^sha256:[a-f0-9]{64}$/.test(id)) throw new Error("Expected immutable image ID");
  console.log(id);
} finally { rmSync(root, { recursive: true, force: true }); }
