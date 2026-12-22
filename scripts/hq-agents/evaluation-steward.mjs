#!/usr/bin/env node
// Evaluation Steward (offline). Runs one registered evaluation locally, diffs it
// against the last recorded baseline for the same adapter and prints the diff.
//
//   node --import tsx scripts/hq-agents/evaluation-steward.mjs --list
//   node --import tsx scripts/hq-agents/evaluation-steward.mjs \
//     --evaluation intelligence-owner-questions --adapter oracle \
//     [--history <file.jsonl>] [--append-history <file.jsonl>] [--report <report.json>] [--text]
//
// Nothing is written unless --append-history is given. --report scores an
// existing report instead of running the command. No network is used: the
// registered command is a local Node script run without a shell.
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  EVALUATIONS,
  findEvaluation,
  resolveCommand,
} from "../../lib/living-map/agents/evaluation-steward/registry.ts";
import { stewardRun } from "../../lib/living-map/agents/evaluation-steward/steward.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export function parseArgs(argv) {
  const args = { text: false, list: false };
  const value = (i, flag) => {
    const next = argv[i + 1];
    if (next === undefined || next.startsWith("--"))
      throw new Error(`${flag} needs a value`);
    return next;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--evaluation") args.evaluation = value(i++, a);
    else if (a === "--adapter") args.adapter = value(i++, a);
    else if (a === "--history") args.history = value(i++, a);
    else if (a === "--append-history") args.append = value(i++, a);
    else if (a === "--report") args.report = value(i++, a);
    else if (a === "--sha") args.sha = value(i++, a);
    else if (a === "--recorded-at") args.recordedAt = value(i++, a);
    else if (a === "--text") args.text = true;
    else if (a === "--list") args.list = true;
    else throw new Error(`unknown argument ${a}`);
  }
  return args;
}

function localSha() {
  try {
    return execFileSync("git", ["-C", ROOT, "rev-parse", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

function adapterAllowed(evaluation, adapter) {
  if (evaluation.adapters.some((a) => a.value === adapter)) return true;
  // Any other adapter must be a local module file inside the repository.
  const path = resolve(ROOT, adapter);
  return (
    path.startsWith(ROOT + "/") && /\.m?js$/.test(path) && existsSync(path)
  );
}

function runEvaluation(evaluation, adapter) {
  const dir = mkdtempSync(join(tmpdir(), "evaluation-steward-"));
  const reportPath = join(dir, "report.json");
  try {
    const [cmd, ...rest] = resolveCommand(evaluation, {
      adapter,
      report: reportPath,
    });
    // The scorer's own console lines are not forwarded: only the diff is printed.
    execFileSync(cmd, rest, {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 120_000,
    });
    return JSON.parse(readFileSync(reportPath, "utf8"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function main(argv) {
  const args = parseArgs(argv);
  if (args.list) {
    return {
      evaluations: EVALUATIONS.map(({ id, ownerAgent, caseSet, adapters }) => ({
        id,
        ownerAgent,
        caseSet,
        adapters: adapters.map((a) => `${a.value} (${a.role})`),
      })),
    };
  }
  if (!args.evaluation || !args.adapter)
    throw new Error("pass --evaluation <id> and --adapter <value>, or --list");
  const evaluation = findEvaluation(args.evaluation);
  if (!evaluation) throw new Error(`unknown evaluation ${args.evaluation}`);
  if (!adapterAllowed(evaluation, args.adapter))
    throw new Error(
      `adapter ${args.adapter} is not registered or a local module`,
    );

  const report = args.report
    ? JSON.parse(readFileSync(resolve(args.report), "utf8"))
    : runEvaluation(evaluation, args.adapter);
  const historyPath = args.append ?? args.history;
  const historyText =
    historyPath && existsSync(historyPath)
      ? readFileSync(historyPath, "utf8")
      : "";
  const result = stewardRun({
    evaluation,
    adapter: args.adapter,
    report,
    historyText,
    sha: args.sha ?? localSha(),
    recordedAt: args.recordedAt ?? new Date().toISOString(),
  });
  if (!result.ok) return { ok: false, errors: result.errors };
  if (args.append) appendFileSync(args.append, result.line);
  return {
    ok: true,
    appendedTo: args.append ?? null,
    diff: result.diff,
    text: result.text,
    historyRejected: result.historyRejected,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const argv = process.argv.slice(2);
    const output = main(argv);
    if (argv.includes("--text") && output.text) console.log(output.text);
    else console.log(JSON.stringify(output, null, 2));
    if (output.ok === false) process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}
