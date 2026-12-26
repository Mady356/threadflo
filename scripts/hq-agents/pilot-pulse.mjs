#!/usr/bin/env node
// Pilot Pulse (offline, read-only). Reads snapshot JSON from disk and prints the
// report. It never connects to a database, never uses the network and never
// writes to HQ.
//
//   Report from a snapshot (digest by default, --json for everything):
//     node --import tsx scripts/hq-agents/pilot-pulse.mjs --snapshot fixtures/agents/pilot-pulse/healthy-pilot.json
//     node --import tsx scripts/hq-agents/pilot-pulse.mjs --snapshot now.json --previous last-week.json --json
//
//   Print the one read-only query a founder runs by hand (nothing is run here):
//     node --import tsx scripts/hq-agents/pilot-pulse.mjs --print-sql --from 2026-12-01T00:00:00Z --to 2026-12-25T00:00:00Z
//
//   Turn that query's JSON result into a snapshot file:
//     node --import tsx scripts/hq-agents/pilot-pulse.mjs --rows rows.json --labels labels.json \
//       --from 2026-12-01T00:00:00Z --to 2026-12-25T00:00:00Z --generated-at 2026-12-25T04:00:00Z > snapshot.json
//
// labels.json: { "<organisation id>": { "label": "Shop A", "kind": "real" | "demo" | "test" } }
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { runPilotPulse } from "../../lib/intelligence/pilot-pulse/pulse.ts";
import {
  assembleSnapshot,
  validateSnapshot,
} from "../../lib/intelligence/pilot-pulse/snapshot.ts";
import { combinedQuery } from "../../lib/intelligence/pilot-pulse/snapshot.sql.ts";

const VALUE_FLAGS = new Set([
  "--snapshot",
  "--previous",
  "--rows",
  "--labels",
  "--from",
  "--to",
  "--generated-at",
  "--now",
]);
const BARE_FLAGS = new Set(["--json", "--print-sql"]);

export function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    const key = flag.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    if (BARE_FLAGS.has(flag)) args[key] = true;
    else if (VALUE_FLAGS.has(flag)) {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--"))
        throw new Error(`${flag} needs a value`);
      args[key] = next;
      i += 1;
    } else throw new Error(`unknown argument ${flag}`);
  }
  return args;
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function loadSnapshot(path) {
  const check = validateSnapshot(readJson(path));
  if (!check.ok)
    throw new Error(
      `${path} is not a Pilot Pulse snapshot:\n- ${check.errors.join("\n- ")}`,
    );
  return check.snapshot;
}

/** The query result may be the bare object, or wrapped as [{ pilot_pulse_rows: {...} }] by a SQL editor export. */
export function unwrapRows(value) {
  let rows = value;
  if (Array.isArray(rows) && rows.length === 1) rows = rows[0];
  if (rows && typeof rows === "object" && "pilot_pulse_rows" in rows)
    rows = rows.pilot_pulse_rows;
  if (typeof rows === "string") rows = JSON.parse(rows);
  if (!rows || typeof rows !== "object" || Array.isArray(rows))
    throw new Error(
      "rows file must hold the pilot_pulse_rows object the query returns",
    );
  return rows;
}

export function run(argv) {
  const args = parseArgs(argv);
  if (args.printSql) {
    if (!args.from || !args.to)
      throw new Error("--print-sql needs --from and --to");
    return (
      "-- Pilot Pulse. Read-only: run inside a read-only transaction.\n" +
      "begin transaction read only;\n" +
      "set local statement_timeout = '30s';\n" +
      combinedQuery({ from: args.from, to: args.to }) +
      ";\nrollback;\n"
    );
  }
  if (args.rows) {
    if (!args.from || !args.to || !args.generatedAt)
      throw new Error("--rows needs --from, --to and --generated-at");
    const { snapshot, caveats } = assembleSnapshot({
      generatedAt: args.generatedAt,
      window: { from: args.from, to: args.to },
      rows: unwrapRows(readJson(args.rows)),
      organisations: args.labels ? readJson(args.labels) : {},
    });
    const check = validateSnapshot(JSON.parse(JSON.stringify(snapshot)));
    if (!check.ok)
      throw new Error(
        `could not build a snapshot:\n- ${check.errors.join("\n- ")}`,
      );
    for (const caveat of caveats)
      process.stderr.write(`note: ${caveat.detail}\n`);
    return JSON.stringify(snapshot, null, 1) + "\n";
  }
  if (!args.snapshot)
    throw new Error(
      "usage: pilot-pulse.mjs --snapshot <file> [--previous <file>] [--now <UTC time>] [--json] | --print-sql --from <UTC> --to <UTC> | --rows <file> [--labels <file>] --from <UTC> --to <UTC> --generated-at <UTC>",
    );
  const report = runPilotPulse(loadSnapshot(args.snapshot), {
    previous: args.previous ? loadSnapshot(args.previous) : null,
    now: args.now,
  });
  return args.json
    ? JSON.stringify(report, null, 2) + "\n"
    : report.digest + "\n";
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    process.stdout.write(run(process.argv.slice(2)));
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : error}\n`);
    process.exit(2);
  }
}
