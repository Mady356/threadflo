/** Supplies the legacy suite's explicit disposable prerequisites; original assertions are unchanged. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { startCluster } from "./vision-real-schema-harness";

async function main() {
  const cluster = await startCluster("garment_release_leases");
  if (typeof cluster === "string") { console.log(`BLOCKED ${cluster}`); process.exitCode = 2; return; }
  try {
    const env = {...process.env, THREADFLO_GARMENT_DATABASE_URL: `postgresql://postgres@127.0.0.1:${cluster.port}/garment_release_leases`};
    const run = (args: string[]) => new Promise<number | null>((resolve, reject) => {
      const child = spawn(args[0], args.slice(1), {env, stdio: "inherit"});
      child.once("error", reject); child.once("close", resolve);
    });
    assert.equal(await run([process.execPath, "--import", "tsx", "scripts/garment-local-db.ts"]), 0, "New minimal legacy lease fixture is initialized once");
    assert.equal(await run(["npm", "run", "test:garment-leases"]), 0, "Original multiprocess lease/recovery assertions pass");
  } finally { await cluster.stop(); }
}
void main().catch(error => {console.error(error); process.exitCode = 1;});
