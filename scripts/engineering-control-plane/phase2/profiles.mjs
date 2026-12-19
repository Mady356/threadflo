import ts from "typescript";
import { hash, json } from "../contract.mjs";

export const baseline = "693b050819728e01d9e97886d6d150848cfce6fd";
export const origin = "https://github.com/Mady356/threadflo.git";
const budget = { turns: 3, wallMs: 240_000, turnMs: 85_000, reportedTokens: 180_000, reservePerTurn: 52_000 };

export const profiles = {
  "evidence-time": {
    title: "Evidence timestamps",
    task: "ENG-006",
    path: "app/internal/control-room/control-room-model.ts",
    name: "formatTime",
    dependencies: [],
    criteria: [
      ["explicit-zone", "Reject timestamps without an explicit timezone."],
      ["valid-calendar", "Reject impossible calendar days and time fields."],
      ["valid-utc", "Keep valid timestamps, including offsets and fractions, in the existing UTC display format."],
    ],
    invariant: "Operational evidence without a valid absolute timestamp must display Time unavailable.",
  },
  "task-cycles": {
    title: "Engineering task cycles",
    task: "ENG-006",
    path: "lib/living-map/engineering-coordination.ts",
    name: "taskCycles",
    dependencies: ["lib/living-map/engineering.ts", "lib/living-map/graph.ts"],
    criteria: [
      ["cycle-members", "Report every task in a directed dependency cycle, including overlapping cycles."],
      ["acyclic-excluded", "Exclude tasks outside a cycle and ignore unknown dependencies."],
      ["stable-order", "Return unique IDs in sorted order, independent of traversal order."],
    ],
    invariant: "Dependencies and ownership findings remain separate. A missing dependency must not invent a cycle.",
  },
};

export const publicProfiles = () => Object.entries(profiles).map(([id, { title, task, path, name, criteria, invariant }]) =>
  ({ id, title, task, path, name, criteria, invariant, baseline, budget, verification: "Isolated Node behavior checks" }));

export const containsPrivateMaterial = text =>
  /(?:\/Users\/|\/private\/|\/home\/|\/var\/folders\/|\/tmp\/|sk-[A-Za-z0-9_-]{24,}|eyJ[A-Za-z0-9_-]{12,}\.)/.test(text);

export function draftSpec(input) {
  if (!input || Object.keys(input).sort().join() !== "objective,profile,requirements"
    || typeof input.profile !== "string" || !Object.hasOwn(profiles, input.profile)
    || typeof input.objective !== "string" || !input.objective.trim() || input.objective.length > 500 || containsPrivateMaterial(input.objective)
    || !Array.isArray(input.requirements) || input.requirements.length > 5
    || input.requirements.some(value => typeof value !== "string" || !value.trim() || value.length > 240 || containsPrivateMaterial(value))) {
    throw new Error("invalid_goal");
  }
  const policy = publicProfiles().find(item => item.id === input.profile);
  return {
    version: 2, profile: input.profile, objective: input.objective.trim(),
    requirements: input.requirements.map(value => value.trim()),
    repository: { origin, baseline, writePath: policy.path }, policy,
    budget, stop: ["verified", "unchanged_failed_change", "budget", "paused", "cancelled", "blocked", "failed"],
  };
}

export function approvedProfile(spec, digest) {
  const input = { profile: spec.profile, objective: spec.objective, requirements: spec.requirements };
  const current = draftSpec(input);
  if (hash(json(spec)) !== digest || json(current) !== json(spec)) throw new Error("reviewed_policy_changed");
  return profiles[spec.profile];
}

export const sourceSchema = {
  type: "object", additionalProperties: false, required: ["replacement"],
  properties: { replacement: { type: "string" } },
};

const disallowed = new Set(["global", "globalThis", "process", "eval", "Function", "require", "module", "exports", "constructor", "__proto__", "prototype"]);

export function inspectReplacement(source, name, response, { guardOnly = false } = {}) {
  if (typeof response !== "string" || Buffer.byteLength(response) > 20_000) throw new Error("invalid_proposal");
  const { replacement, ...extra } = JSON.parse(response);
  if (Object.keys(extra).length || typeof replacement !== "string" || !replacement.trim() || Buffer.byteLength(replacement) > 10_000
    || /[@]ts-(?:ignore|expect-error|nocheck)|[\u0000-\u0008\u000e-\u001f]/.test(replacement)) throw new Error("invalid_proposal");
  const parse = text => ts.createSourceFile("candidate.ts", text, ts.ScriptTarget.ESNext, true, ts.ScriptKind.TS);
  const original = parse(source);
  const candidate = parse(replacement);
  const previous = original.statements.find(statement => ts.isFunctionDeclaration(statement) && statement.name?.text === name);
  const [next] = candidate.statements;
  if (!previous?.body || candidate.parseDiagnostics.length || candidate.statements.length !== 1
    || !next || !ts.isFunctionDeclaration(next) || next.name?.text !== name || !next.body) throw new Error("patch_scope_denied");
  const head = (document, fn) => document.text.slice(fn.getStart(document), fn.body.getStart(document)).trim();
  if (head(original, previous) !== head(candidate, next)
    || replacement.slice(0, next.getStart(candidate)).trim()
    || replacement.slice(next.end).trim()) throw new Error("patch_scope_denied");
  if (guardOnly) {
    const [guard, ...remaining] = next.body.statements;
    if (!guard || !ts.isIfStatement(guard) || guard.elseStatement
      || json(remaining.map(statement => statement.getText())) !== json(previous.body.statements.map(statement => statement.getText()))) {
      throw new Error("patch_scope_denied");
    }
  }
  function inspect(node) {
    if (node.kind === ts.SyntaxKind.ImportKeyword || ((ts.isIdentifier(node) || ts.isStringLiteral(node)) && disallowed.has(node.text))) {
      throw new Error("patch_scope_denied");
    }
    ts.forEachChild(node, inspect);
  }
  inspect(next.body);
  return source.slice(0, previous.getStart(original)) + replacement.trim() + source.slice(previous.end);
}
