import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";

const root = dirname(fileURLToPath(import.meta.url));
const deps = "threadflo-release-acceptance-d265cbbf:latest";
const digest = "sha256:2cb13dbccf4cf80796fab78d6875ca4edd394209a4d77828793e909214618ac0";
const run = (...args) => execFileSync("docker", args, { encoding: "utf8", maxBuffer: 100_000, timeout: 420_000 });
if (run("image", "inspect", deps, "--format", "{{.Id}}").trim() !== digest) throw new Error("Reviewed local dependency image is unavailable");
const tag = "threadflo-engineering-workspace:phase4";
run("build", "--network=none", "--pull=false", "--build-arg", "DEPENDENCY_IMAGE=" + deps,
  "-f", fileURLToPath(new URL("Workspace.Dockerfile", import.meta.url)), "-t", tag, root);
console.log(run("image", "inspect", tag, "--format", "{{.Id}}").trim());
