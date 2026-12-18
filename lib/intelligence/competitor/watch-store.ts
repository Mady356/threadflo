/**
 * File store for competitor snapshots (Node only).
 *
 * Layout: `<dir>/<host>/<observed_at>.json`, one file per observation, never
 * rewritten. A change report is derived from consecutive files, so the
 * evidence behind every change stays on disk with its timestamp and sources.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { compareSnapshots, SNAPSHOT_SCHEMA, type ChangeReport, type StoreSnapshot } from "./watch";

const safe = (s: string) => s.replace(/[^a-z0-9.\-]+/gi, "-");

export function saveSnapshot(dir: string, snap: StoreSnapshot): string {
  if (snap.schema !== SNAPSHOT_SCHEMA) throw new Error(`Not a snapshot: ${snap.schema}`);
  const d = join(dir, safe(snap.host));
  mkdirSync(d, { recursive: true });
  const path = join(d, `${safe(snap.observed_at)}.json`);
  if (existsSync(path)) throw new Error(`Snapshot already stored: ${path}`);
  writeFileSync(path, JSON.stringify(snap, null, 1) + "\n");
  return path;
}

export function history(dir: string, host: string): StoreSnapshot[] {
  const d = join(dir, safe(host));
  if (!existsSync(d)) return [];
  return readdirSync(d)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(d, f), "utf8")) as StoreSnapshot)
    .sort((a, b) => a.observed_at.localeCompare(b.observed_at));
}

/** Every consecutive comparison for a host, each confirmed against the one before. */
export function changeHistory(dir: string, host: string): ChangeReport[] {
  const snaps = history(dir, host);
  const out: ChangeReport[] = [];
  for (let i = 1; i < snaps.length; i++) out.push(compareSnapshots(snaps[i - 1], snaps[i], out[out.length - 1]));
  return out;
}
