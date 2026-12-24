// What a cloud session uses to answer Threadflo HQ about its one job (docs/hq-cloud/instructions.md).
//   node scripts/hq-cloud.mjs plan     <job.json> <plan.json>
//   node scripts/hq-cloud.mjs progress <job.json> "what is being done"
//   node scripts/hq-cloud.mjs done     <job.json> <result.json>
//   node scripts/hq-cloud.mjs stopped  <job.json> "why"
// job.json is the payload HQ sent, saved outside the repository. It holds the job's key: never print or commit it.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const address = "https://hq.threadflo.in/api/internal/hq-cloud/report";
export function message(kind, job, value) {
  if (job?.format !== "threadflo-hq-cloud/brief/1") throw new Error("The first file is not a job from HQ.");
  const about = { goal: job.goal, fence: job.fence, key: job.key, kind };
  if (kind === "plan") return { ...about, plan: value };
  if (kind === "done") return { ...value, ...about };
  if (kind === "progress" || kind === "stopped") return { ...about, text: value };
  throw new Error("Use plan, progress, done or stopped.");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [kind, file, value] = process.argv.slice(2);
  if (!kind || !file || !value) throw new Error("Usage: node scripts/hq-cloud.mjs plan|progress|done|stopped <job.json> <file or text>");
  const read = path => JSON.parse(readFileSync(path, "utf8"));
  const body = JSON.stringify(message(kind, read(file), kind === "plan" || kind === "done" ? read(value) : value));
  // curl follows this session's own proxy settings. The body goes in on stdin, so the key is in no argument.
  const answer = execFileSync("curl", ["-sS", "--max-time", "70", "-X", "POST", "-H", "Content-Type: application/json", "--data-binary", "@-", address], { input: body, encoding: "utf8" });
  let said;
  try { said = JSON.parse(answer); } catch { said = { error: "unreadable", say: "HQ did not answer in a form this script knows. Is hq.threadflo.in allowed in this cloud environment?" }; }
  console.log(said.ok ? "HQ: " + said.say : "HQ refused: " + (said.say ?? said.error));
  if (!said.ok) process.exitCode = 1;
}
