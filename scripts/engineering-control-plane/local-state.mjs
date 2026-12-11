import { execFileSync } from "node:child_process";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { Store } from "./store.mjs";

export function privateDirectory(path) {
  if (!existsSync(path)) mkdirSync(path, { mode: 0o700 });
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0) throw new Error("State directories must be private and owned by this operator");
  return realpathSync(path);
}

export function openState(directory, Ledger = Store) {
  if (!isAbsolute(directory) || resolve(directory) === sep) throw new Error("State directory must be an absolute, dedicated path");
  const normalized = resolve(directory);
  const parent = realpathSync(dirname(normalized));
  const path = join(parent, basename(normalized));
  if (path.split(sep).some(part => [".git", ".codex"].includes(part))) throw new Error("State must use a dedicated directory");
  let repositoryParent = false;
  try {
    repositoryParent = execFileSync("/usr/bin/git", ["rev-parse", "--is-inside-work-tree"], {
      cwd: parent, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 2_000,
      env: { PATH: "/usr/bin:/bin", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
    }).trim() === "true";
  } catch (error) { if (error.status !== 128) throw error; }
  if (repositoryParent) throw new Error("State must be outside source worktrees");
  const root = privateDirectory(path);
  const database = join(root, "state.sqlite");
  try { closeSync(openSync(database, "wx", 0o600)); }
  catch (error) { if (error.code !== "EEXIST") throw error; }
  for (const file of [database, database + "-shm", database + "-wal"]) {
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0)) {
      throw new Error("State database must use private regular local files");
    }
  }
  return { root, store: new Ledger(database) };
}
