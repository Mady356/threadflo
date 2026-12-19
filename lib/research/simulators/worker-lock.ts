/** One fixture worker owns a persistent synthetic source state file at a time. */
import { randomUUID } from "node:crypto";
import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
export function acquireFixtureWorkerLock(stateFile: string): () => void {
  mkdirSync(dirname(stateFile), { recursive: true });
  const path = `${stateFile}.worker-lock`, owner = { pid: process.pid, nonce: randomUUID() };
  const create = () => {
    const fd = openSync(path, "wx", 0o600);
    try { writeFileSync(fd, JSON.stringify(owner)); } finally { closeSync(fd); }
  };
  try { create(); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    let existing: { pid: number; nonce: string };
    try { existing = JSON.parse(readFileSync(path, "utf8")); }
    catch { throw new Error("Synthetic worker state lock is unreadable; inspect it before retrying"); }
    if (!Number.isSafeInteger(existing.pid) || existing.pid < 1) throw new Error("Synthetic worker state lock is invalid");
    try { process.kill(existing.pid, 0); }
    catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === "ESRCH") {
        // Delete only the stale owner inspected above, then contend atomically for exclusive creation again.
        if (readFileSync(path, "utf8") !== JSON.stringify(existing)) throw new Error("Synthetic worker state ownership changed");
        unlinkSync(path); create();
        return () => release();
      }
      throw cause;
    }
    throw new Error("A synthetic worker already owns this source state file; stop it or use another research development directory");
  }
  function release() {
    try { if (readFileSync(path, "utf8") === JSON.stringify(owner)) unlinkSync(path); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
  return release;
}
