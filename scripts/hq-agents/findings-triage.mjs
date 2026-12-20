#!/usr/bin/env node
// Findings Triage (offline, read-only). Re-checks backlog evidence against the
// local repository (or a JSON snapshot) and prints proposed statuses and a
// priority order. It never edits the backlog and never uses the network.
//
//   node --import tsx scripts/hq-agents/findings-triage.mjs [--summary]
//   node --import tsx scripts/hq-agents/findings-triage.mjs --health /tmp/health.json
//   node --import tsx scripts/hq-agents/findings-triage.mjs --snapshot fixtures/agents/findings-triage/snapshot.json
//
// --health takes the JSON written by `npm run -s engineering:context -- health`
// and uses its controlRoom.capabilityHealth verification states.
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { RESOLUTION_CHECKS } from "../../lib/living-map/agents/findings-triage/resolution-checks.ts";
import { triageFindings } from "../../lib/living-map/agents/findings-triage/triage.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const MAX_BYTES = 4 * 1024 * 1024;

export function parseArgs(argv) {
  const args = { summary: false };
  const value = (i, flag) => {
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--"))
      throw new Error(`${flag} needs a value`);
    return next;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--snapshot") args.snapshot = value(i++, a);
    else if (a === "--backlog") args.backlog = value(i++, a);
    else if (a === "--health") args.health = value(i++, a);
    else if (a === "--summary") args.summary = true;
    else throw new Error(`unknown argument ${a}`);
  }
  return args;
}

function repositoryView(root) {
  const files = execFileSync(
    "git",
    ["-C", root, "ls-files", "-z", "--cached"],
    {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: 64 * 1024 * 1024,
    },
  )
    .split("\0")
    .filter(Boolean);
  const read = (path) => {
    try {
      const full = join(root, path);
      if (statSync(full).size > MAX_BYTES) return null;
      return readFileSync(full, "utf8");
    } catch {
      return null;
    }
  };
  return { files, read };
}

export function verificationFromHealth(health) {
  const rows = health?.controlRoom?.capabilityHealth;
  if (!Array.isArray(rows))
    throw new Error("health JSON has no controlRoom.capabilityHealth");
  return Object.fromEntries(rows.map((row) => [row.id, row.verification]));
}

export async function main(argv) {
  const args = parseArgs(argv);
  let input;
  if (args.snapshot) {
    const snapshot = JSON.parse(readFileSync(resolve(args.snapshot), "utf8"));
    const files = snapshot.files ?? {};
    input = {
      backlog: snapshot.backlog,
      capabilities: snapshot.capabilities ?? [],
      repo: {
        files: Object.keys(files),
        read: (path) => (typeof files[path] === "string" ? files[path] : null),
      },
      resolutionChecks: snapshot.resolutionChecks ?? {},
      verification: snapshot.verification,
    };
  } else {
    const { ENGINEERING_CAPABILITIES } =
      await import("../../lib/living-map/engineering-registry.ts");
    const backlogPath =
      args.backlog ?? join(ROOT, "docs/architecture/engineering-backlog.json");
    input = {
      backlog: JSON.parse(readFileSync(backlogPath, "utf8")),
      capabilities: ENGINEERING_CAPABILITIES,
      repo: repositoryView(ROOT),
      resolutionChecks: RESOLUTION_CHECKS,
    };
  }
  if (args.health)
    input.verification = verificationFromHealth(
      JSON.parse(readFileSync(resolve(args.health), "utf8")),
    );
  const report = triageFindings(input);
  if (!args.summary) return report;
  return {
    backlogCandidate: report.backlogCandidate,
    counts: report.counts,
    caveats: report.caveats,
    order: report.proposals.map(
      (p) =>
        `${String(p.priority).padStart(2)} ${p.findingId.padEnd(7)} ${p.priorityBasis.severity} ${p.recordedStatus.padEnd(10)} → ${p.proposedStatus.padEnd(16)} ${p.reasons.join(", ")}`,
    ),
    authorizedActions: [],
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main(process.argv.slice(2))
    .then((output) => console.log(JSON.stringify(output, null, 2)))
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 2;
    });
}
