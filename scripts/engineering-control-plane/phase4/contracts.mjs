import { hash, json } from "../contract.mjs";
import { containsPrivateMaterial } from "../phase2/profiles.mjs";
import { canRead, canWrite, fixturePath, nativeChecks, origin, requiredChecks, source } from "./workspace-policy.mjs";

export const budget = Object.freeze({ turns: 10, turnMs: 210_000, wallMs: 960_000, reservePerTurn: 95_000, reportedTokens: 650_000 });
export const priorities = { normal: 0, high: 1 };
const text = (value, limit) => typeof value === "string" && value.trim() && value.length <= limit && !containsPrivateMaterial(value);
const exact = (value, expected) => value && typeof value === "object" && Object.keys(value).sort().join() === expected;
const list = (input, limit, validator) => Array.isArray(input) && input.length <= limit
  && new Set(input).size === input.length && input.every(validator);
const string = { type: "string" };
const strings = { type: "array", items: string };
const schema = properties => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });

export const planSchema = schema({
  interpretation: string, systems: strings, reads: strings, checks: strings, acceptance: strings, risks: strings, requirements: string,
  tasks: { type: "array", items: schema({ id: string, title: string, depends: strings, writes: strings }) },
});
export const reviewSchema = schema({
  result: { type: "string", enum: ["ready", "human_review", "changes_requested"] },
  source: string, artifact: string, verification: string,
  finding: string, limitations: strings, paths: strings,
});

export function intake(objective, priority = "normal", selection = { repository: origin, baseline: source, ref: source }) {
  if (!text(objective, 850) || !Object.hasOwn(priorities, priority)) throw new Error("invalid_objective");
  if (selection.repository !== origin || !/^[a-f0-9]{40}$/.test(selection.baseline) ||
      !/^([a-f0-9]{40}|refs\/heads\/codex\/[a-z0-9][a-z0-9/-]{0,100})$/.test(selection.ref)) throw new Error("baseline_not_approved");
  return { objective: objective.trim(), priority, baseline: selection.baseline, repository: selection.repository,
    ref: selection.ref, policy: "offline-internal-v1", budget };
}

export function approvedPlan(jsonText, snapshot) {
  if (typeof jsonText !== "string" || jsonText.length > 16_000 || containsPrivateMaterial(jsonText)) throw new Error("invalid_plan");
  const plan = JSON.parse(jsonText);
  if (!exact(plan, "acceptance,checks,interpretation,reads,requirements,risks,systems,tasks")
    || !text(plan.interpretation, 1600) || !text(plan.requirements, 800)
    || !list(plan.acceptance, 8, value => text(value, 400)) || !plan.acceptance.length
    || !list(plan.risks, 8, value => text(value, 400)) || !list(plan.systems, 8, value => text(value, 180))
    || !list(plan.reads, 18, path => canRead(path) && snapshot(path)) || !plan.reads.length
    || !list(plan.checks, 6, id => Object.hasOwn(nativeChecks, id))
    || !Array.isArray(plan.tasks) || !plan.tasks.length || plan.tasks.length > 4) throw new Error("invalid_plan");
  const ids = new Set();
  for (const task of plan.tasks) {
    if (!exact(task, "depends,id,title,writes") || !/^[a-z][a-z0-9-]{0,30}$/.test(task.id) || ids.has(task.id)
      || !text(task.title, 230) || !list(task.depends, 4, id => typeof id === "string")
      || !list(task.writes, 5, canWrite) || !task.writes.length) throw new Error("invalid_task");
    ids.add(task.id);
  }
  const ready = new Set();
  const ordered = [];
  while (ordered.length < plan.tasks.length) {
    const task = plan.tasks.find(item => !ready.has(item.id) && item.depends.every(id => ready.has(id)));
    if (!task) throw new Error("task_dependency_invalid");
    ready.add(task.id);
    ordered.push(task);
  }
  const used = ordered.flatMap(task => task.writes.map(path => path.toLowerCase()));
  if (used.length > 8 || new Set(used).size !== used.length) throw new Error("task_scope_overlap");
  const existing = ordered.flatMap(task => task.writes).filter(path => !fixturePath(path));
  if (existing.some(path => !snapshot(path))) throw new Error("task_source_unavailable");
  const required = requiredChecks(ordered.flatMap(task => task.writes));
  return { ...plan, required, reads: [...plan.reads].sort(), tasks: ordered,
    checks: [...new Set([...required, ...plan.checks])], reviewRequired: true };
}

export const contractDigest = (spec, plan) => hash(json({ spec, plan }));
export function readReview(answer, subject, writable) {
  if (typeof answer !== "string" || answer.length > 7000 || containsPrivateMaterial(answer)) throw new Error("invalid_review");
  let parsed;
  try { parsed = JSON.parse(answer); } catch { throw new Error("invalid_review"); }
  if (!exact(parsed, "artifact,finding,limitations,paths,result,source,verification") ||
      !["ready", "human_review", "changes_requested"].includes(parsed.result) ||
      parsed.source !== subject.source || parsed.artifact !== subject.artifact || parsed.verification !== subject.key ||
      !text(parsed.finding, 1200) || !list(parsed.limitations, 8, value => text(value, 400)) ||
      !list(parsed.paths, 8, value => writable.includes(value)) || (parsed.result === "changes_requested" && !parsed.paths.length)) {
    throw new Error("invalid_review");
  }
  return parsed;
}

export const verifierIdentity = (spec, artifact, inputs) => {
  const subject = { source: spec.baseline, repository: spec.repository, artifact, inputs };
  return { ...subject, key: hash(json(subject)) };
};
