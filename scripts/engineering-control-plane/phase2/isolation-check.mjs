import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { checksFor } from "./checks.mjs";
import { profiles } from "./profiles.mjs";
import { containerName, dockerClient, evaluate, proveIsolation } from "./sandbox.mjs";
import { authorizedSources } from "./worker.mjs";

process.umask(0o077);
const directory = mkdtempSync(join(tmpdir(), "threadflo-isolation-check-"));
const name = containerName(randomUUID(), 1);
let docker;
try {
  docker = dockerClient(directory);
  console.log(JSON.stringify(await proveIsolation(docker, directory, name)));
  for (const [id, profile] of Object.entries(profiles)) {
    const { files } = authorizedSources(process.argv[2] ?? process.cwd(), profile);
    const checks = await evaluate({ docker, root: directory, name, profile, files,
      candidate: files[profile.path], checks: checksFor(id) });
    assert(checks.some(result => !result.passed && result.checked > 0), "Expected a reproduced baseline regression");
    console.log(JSON.stringify({ id, baseline: checks }));
  }
} finally {
  docker?.close();
  rmSync(directory, { recursive: true, force: true });
}
