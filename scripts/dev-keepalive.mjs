import { spawn } from "node:child_process";
import { existsSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const port = process.argv[2] || "3001";
const root = process.cwd();
const runtimeDir = "/private/tmp";
const pidFile = resolve(runtimeDir, `satvaseekr-dev-${port}.pid`);
const childPidFile = resolve(runtimeDir, `satvaseekr-dev-${port}-child.pid`);
let child = null;
let stopping = false;

function writePidFiles() {
  writeFileSync(pidFile, String(process.pid));
  if (child?.pid) writeFileSync(childPidFile, String(child.pid));
}

function clearPidFiles() {
  for (const file of [pidFile, childPidFile]) {
    if (existsSync(file)) unlinkSync(file);
  }
}

function start() {
  console.log(`[satvaseekr] starting Next dev server on port ${port}`);
  child = spawn("npm", ["run", "dev", "--", "-p", port], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, PORT: port },
  });
  writePidFiles();
  child.on("exit", (code, signal) => {
    if (stopping) return;
    console.log(`[satvaseekr] dev server exited (${signal || code}). Restarting in 2s...`);
    setTimeout(start, 2000);
  });
}

function stop() {
  stopping = true;
  console.log("[satvaseekr] stopping keep-alive dev server");
  if (child && !child.killed) child.kill("SIGTERM");
  clearPidFiles();
  process.exit(0);
}

process.on("SIGINT", stop);
process.on("SIGTERM", stop);
process.on("exit", () => {
  if (stopping) clearPidFiles();
});

start();
