import { cloudFormat } from "./hq-cloud-view";

/**
 * Big or small, as a hint for people reading a plan (docs/architecture/hq-shared-worker.md, "Big and small jobs").
 * The Mac decides, from the plan it derives itself (`hq-mac/size.mjs`). HQ never sends this anywhere and nothing depends
 * on it. The same rule, held equal by `scripts/hq-work-tests.ts`. Pure: safe for the browser.
 */
export type JobSize = { size: "big" | "small"; reason: string };

export const sizeLimits = { tasks: 2, starts: 12 };
// The lists of hq-mac/difficulty.mjs (sensitivePaths) and hq-mac/size.mjs.
const sensitive = [
  /pay|invoice|billing|pric(?:e|ing)|ledger|financ|tax|gst|hsn|voucher|refund|wallet|money|tally|account|credit|amount|cost|discount/i,
  /inventor|stock|warehouse|purchase|sales|order|reconcil|receipt|return/i,
  /auth|login|password|session|permission|rbac|token|secret|security|middleware|access|role|enrol|device/i,
  /migrat|schema|prisma|supabase|\.sql$|database|(?:^|\/)db(?:\/|\.)/i,
  /^lib\/server\/|^app\/api\/|package\.json$|lock\.(?:json|yaml)$|yarn\.lock$|next\.config|vercel\.json|tsconfig|eslint|^scripts\/ci\//i,
  /bank|cash|checkout|payroll|wage|barcode|staff|invite|credential|crypto|founder|zoho|upi(?![a-z])/i,
];
const settings = [/^\.|\/\./, /^(?:scripts|e2e|supabase|hq-mac|hq-whatsapp-mac|bridge-agent)\//i, /(?:^|\/)(?:package|vercel|tsconfig[^/]*|components|manifest)\.json$/i,
  /(?:^|\/)[^/]*(?:lock|lock\.json|lock\.ya?ml|lockb)$/i, /\.config\.[cm]?[jt]s$/i, /\.(?:sql|sh|ya?ml|toml|plist|swift)$/i,
  /(?:^|\/)(?:dockerfile|makefile|procfile|next-env\.d\.ts|instrumentation\.[jt]s)$/i];
// What hq-mac/handoff.mjs (safePath) refuses in any change.
const unsafe = /^(?:\.{1,2}|\.git|\.gitattributes|\.gitmodules|\.gitconfig|\.env(?:\..*)?|\.ssh|\.npmrc|\.netrc|\.cursor|\.claude|\.codex|\.gemini|\.grok|\.vscode|\.mcp\.json|agents\.md|claude\.md|gemini\.md|credentials.*|secrets?\..*|id_rsa|.*\.(?:pem|p12|pfx|key|dump|sqlite|db|csv))$/i;
// eslint-disable-next-line no-control-regex
const readable = (file: unknown): file is string => typeof file === "string" && file.length > 0 && file.length < 512 && !/[\x00-\x1f\\]/.test(file) && !file.startsWith("/") && !file.split("/").some(part => unsafe.test(part));
const object = (value: unknown): Record<string, unknown> | null => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
const unread: JobSize = { size: "big", reason: "its plan could not be read" };
const big = (reason: string): JobSize => ({ size: "big", reason });
const small = (reason: string): JobSize => ({ size: "small", reason });

/** Why files are kept away from GitHub and from small jobs, in words that follow "it", or null. Shared with cloud jobs (hq-cloud.ts). */
export function sensitiveReason(files: string[]): string | null {
  if (!files.every(readable)) return "is a file no agent may change";
  if (files.some(file => settings.some(pattern => pattern.test(file)))) return "changes settings, scripts or the database";
  return files.some(file => sensitive.some(pattern => pattern.test(file))) ? "touches money, stock, sign-in, access or server files" : null;
}

export function jobSize(value: unknown): JobSize {
  const plan = object(value);
  if (!plan) return unread;
  if (plan.format === "threadflo-hq-mac/assess/1") return small("it only reads and judges");
  if (plan.format === "threadflo-hq-mac/steward/1") return small("it only reads and reports");
  if (plan.format === cloudFormat) return big("it runs in the cloud");
  if (plan.format === "threadflo-hq-mac/part/1") return big("it builds a whole part of a plan");
  if (plan.format !== "threadflo-hq-mac/v5-objective/1" || !Array.isArray(plan.tasks) || !plan.tasks.length) return unread;
  const tasks = plan.tasks.map(object), files: string[] = [];
  for (const task of tasks) {
    if (!task || !Array.isArray(task.files) || !task.files.length || !task.files.every(readable) || typeof task.checks !== "string" || !task.checks) return unread;
    files.push(...task.files as string[]);
  }
  if (plan.openModel !== undefined || tasks.some(task => task!.builder === "cloud")) return big("it sends code to an outside model");
  if (!tasks.every(task => ["claude", "codex", "gemini", "cursor", "local"].includes(String(task!.builder)) && ["claude", "codex", "gemini", "cursor"].includes(String(task!.reviewer)) &&
    (task!.backup === undefined || ["claude", "codex", "gemini", "cursor"].includes(String(task!.backup))))) return unread;
  const until = plan.loop === undefined ? [] : object(plan.loop)?.until;
  if (!Array.isArray(until)) return unread;
  if (until.length) return big("it runs the app’s own tests on this Mac");
  if (files.some(file => settings.some(pattern => pattern.test(file)))) return big("it changes settings, scripts or the database");
  if (files.some(file => sensitive.some(pattern => pattern.test(file)))) return big("it touches money, stock, sign-in, access or server files");
  if (tasks.length > sizeLimits.tasks) return big("it has more than " + sizeLimits.tasks + " tasks");
  const starts = object(plan.limits)?.maxStarts;
  if (typeof starts !== "string" || !/^[1-9][0-9]{0,3}$/.test(starts)) return unread;
  if (Number(starts) > sizeLimits.starts) return big("it could start agents " + starts + " times");
  return small((tasks.length === 1 ? "1 task" : tasks.length + " tasks") + ", at most " + starts + " agent starts, and no sensitive files");
}

/** One line for the job page, Slack and chats. Always labelled as the Mac's decision, which may differ. */
export function sizeLine({ size, reason }: JobSize) {
  if (reason === "it runs in the cloud") return "Runs in the cloud: it starts there when a founder approves the plan, and no Mac is asked.";
  const why = reason.replace("this Mac", "the Mac");
  return size === "big" ? "Looks big: " + why + ". The Mac decides, and asks a person there once before a big job starts."
    : "Looks small: " + why + ". The Mac decides. It starts by itself where “Run small jobs without asking” is on; otherwise a person confirms it on the Mac.";
}
