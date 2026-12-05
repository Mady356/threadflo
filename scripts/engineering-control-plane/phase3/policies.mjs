import { hash, json } from "../contract.mjs";
import { containsPrivateMaterial } from "../phase2/profiles.mjs";

export const baseline = "ff62d198c65e90cf2e84d602ef271cbf8523f045";
export const repository = "https://github.com/Mady356/threadflo.git";
const version = 1;
const codeRoot = /^(app\/internal\/control-room\/|lib\/living-map\/)[a-zA-Z0-9_./-]+\.(ts|js|mjs)$/;
const readableDocument = /^docs\/architecture\/[a-zA-Z0-9_.-]+\.md$/;
const protectedSource = /\/(?:page|route|layout|middleware|proxy|access|auth)\.(?:ts|js|mjs)$|\/(?:goals|plans)\/|\/(?:engineering-health|engineering-registry|engineering|control-room-sources)\.ts$/;
const budget = { turns: 6, wallMs: 480_000, turnMs: 90_000, reservePerTurn: 45_000, reportedTokens: 220_000 };

export const policies = {
  investigation: { label: "Read-only investigation", writes: 0, review: false, purpose: "Inspect authorized source and produce an evidence-backed report." },
  repair: { label: "Bug investigation and repair", writes: 3, review: true, purpose: "Reproduce incorrect behavior, then repair it within the approved internal module paths." },
  regression: { label: "Regression test development", writes: 3, review: true, purpose: "Write only isolated test and fixture modules." },
  internal: { label: "Internal tooling implementation", writes: 4, review: true, purpose: "Build bounded internal tooling across approved modules." },
  performance: { label: "Performance investigation and optimization", writes: 3, review: true, purpose: "Optimize a bounded internal module while keeping independently checked behavior. Managed latency requires separate evidence." },
};

export const policyCatalog = () => Object.entries(policies).map(([id, policy]) => ({ id, version, ...policy, budget }));
const clean = (value, length) => typeof value === "string" && value.trim().length > 0 && value.length <= length && !containsPrivateMaterial(value);
const keys = (value, expected) => value && typeof value === "object" && Object.keys(value).sort().join() === expected;
const safePath = path => typeof path === "string" && path.length <= 140 && !path.split("/").some(part => !part || part.startsWith("."));
export const mayWrite = path => safePath(path) && codeRoot.test(path) && !protectedSource.test(path);
const policyAllowsWrite = (policy, path) => mayWrite(path) &&
  (policy !== "regression" || /(?:\.test|\.fixture)\.(?:ts|js|mjs)$/.test(path));
const mayRead = path => safePath(path) && (codeRoot.test(path) || readableDocument.test(path));

const invariants = [
  "Engineering changes preserve the existing operator and business authorization boundaries.",
  "Only approved repository paths are sent to the model. Candidate edits cannot change the control plane, policy or verifier.",
  "A result is verified only through independently approved checks on the exact candidate bytes.",
];

export function goalSpec(input) {
  if (!keys(input, "checks,instructions,objective,paths,policy") || !Object.hasOwn(policies, input.policy)
    || !clean(input.objective, 700) || !Array.isArray(input.paths) || input.paths.length < 1 || input.paths.length > 12
    || new Set(input.paths).size !== input.paths.length || !input.paths.every(mayRead)
    || !Array.isArray(input.instructions) || input.instructions.length > 6 || !input.instructions.every(text => clean(text, 300))
    || !Array.isArray(input.checks) || input.checks.length > 24 || (policies[input.policy].writes > 0 && !input.checks.length)) throw new Error("invalid_goal");
  const checks = input.checks.map(row => {
    if (!keys(row, "args,expected,file,name") || !input.paths.includes(row.file) || !mayWrite(row.file)
      || typeof row.name !== "string" || !/^[A-Za-z_$][A-Za-z0-9_$]{0,55}$/.test(row.name)
      || !Array.isArray(row.args) || row.args.length > 8 || json(row).length > 1700 || containsPrivateMaterial(json(row))) {
      throw new Error("invalid_check");
    }
    return { file: row.file, name: row.name, args: row.args, expected: row.expected };
  });
  return {
    policy: input.policy, version, objective: input.objective.trim(), paths: [...input.paths].sort(),
    instructions: input.instructions.map(value => value.trim()), checks, baseline, repository, invariants, budget,
  };
}

const textField = { type: "string" };
export const discoverySchema = {
  type: "object", additionalProperties: false, required: ["summary", "files", "risks", "verification"],
  properties: { summary: textField, files: { type: "array", items: textField }, risks: { type: "array", items: textField }, verification: textField },
};

export const implementationSchema = {
  type: "object", additionalProperties: false, required: ["changes"],
  properties: { changes: { type: "array", items: {
    type: "object", additionalProperties: false, required: ["path", "source"],
    properties: { path: textField, source: textField },
  } } },
};

export const reviewSchema = {
  type: "object", additionalProperties: false, required: ["recommendation", "finding"],
  properties: { recommendation: { type: "string", enum: ["ready", "human_review"] }, finding: textField },
};

function readProposal(text, maximum = 65_536) {
  if (typeof text !== "string" || Buffer.byteLength(text) > maximum || containsPrivateMaterial(text)) throw new Error("invalid_proposal");
  try { return JSON.parse(text); } catch { throw new Error("invalid_proposal"); }
}

export function readPlan(text, spec) {
  const plan = readProposal(text, 6500);
  const policy = policies[spec.policy];
  if (!keys(plan, "files,risks,summary,verification") || !clean(plan.summary, 1600) || !clean(plan.verification, 850)
    || !Array.isArray(plan.risks) || plan.risks.length > 6 || !plan.risks.every(value => clean(value, 400))
    || !Array.isArray(plan.files) || new Set(plan.files).size !== plan.files.length || plan.files.length > policy.writes
    || plan.files.some(path => !spec.paths.includes(path) || !policyAllowsWrite(spec.policy, path))
    || (policy.writes > 0 && plan.files.length === 0)) throw new Error("plan_scope_denied");
  return { summary: plan.summary, files: [...plan.files].sort(), risks: plan.risks, verification: plan.verification };
}

export function readChange(text, scope) {
  const output = readProposal(text);
  if (!keys(output, "changes") || !Array.isArray(output.changes) || !output.changes.length || output.changes.length > scope.length) throw new Error("invalid_proposal");
  const changes = {};
  for (const entry of output.changes) {
    if (!keys(entry, "path,source") || !scope.includes(entry.path) || !mayWrite(entry.path) || Object.hasOwn(changes, entry.path)
      || !clean(entry.source, 30_000) || /\u0000|@ts-(?:ignore|expect-error|nocheck)/.test(entry.source)) throw new Error("patch_scope_denied");
    changes[entry.path] = entry.source.endsWith("\n") ? entry.source : entry.source + "\n";
  }
  return Object.fromEntries(Object.entries(changes).sort(([a], [b]) => a.localeCompare(b)));
}

export function readReview(text) {
  const review = readProposal(text, 3000);
  if (!keys(review, "finding,recommendation") || !["ready", "human_review"].includes(review.recommendation) || !clean(review.finding, 700)) {
    throw new Error("invalid_review");
  }
  return review;
}

export const planDigest = (spec, plan, snapshot) => hash(json({ spec, plan, snapshot }));
