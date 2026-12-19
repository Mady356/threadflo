import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { decisionPrefix } from "../../lib/living-map/brain-document";
import {
  analyze,
  citedDecisionIds,
} from "../../lib/living-map/agents/brain-keeper/engine";
import {
  areasForPath,
  LIVING_MAP,
} from "../../lib/living-map/agents/brain-keeper/mapping";
import type {
  BrainKeeperReport,
  DecisionIndex,
  PrSnapshot,
  PullRequestRecord,
} from "../../lib/living-map/agents/brain-keeper/types";

const load = <T>(name: string) =>
  JSON.parse(
    readFileSync(
      new URL(`../../fixtures/agents/brain-keeper/${name}`, import.meta.url),
      "utf8",
    ),
  ) as T;
const snapshot = () => load<PrSnapshot>("pr-snapshot.json");
const index = () => load<DecisionIndex>("decision-index.json");

function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}

const casesFor = (report: BrainKeeperReport, pr: number) =>
  report.cases.filter((item) => item.pr.number === pr);
const draftFor = (report: BrainKeeperReport, pr: number) =>
  report.drafts.find((item) => item.pr.number === pr);
const withPr = (
  base: PrSnapshot,
  number: number,
  patch: Partial<PullRequestRecord>,
): PrSnapshot => ({
  ...base,
  pullRequests: base.pullRequests.map((item) =>
    item.number === number ? { ...item, ...patch } : item,
  ),
});

test("mapping: changed paths resolve through lib/living-map/graph.ts with citations", () => {
  const step = areasForPath(
    LIVING_MAP,
    "components/threadflo/retail/PurchaseReturn.tsx",
  );
  assert.deepEqual(
    step.map((hit) => hit.area),
    ["workflow:purchase.return"],
  );
  assert.equal(step[0].citation.node, "step:purchase.return-confirm");
  assert.equal(step[0].citation.field, "code");
  assert.equal(step[0].citation.source, "lib/living-map/graph.ts");
  assert.deepEqual(step[0].citation.chain, [
    "step:purchase.return-confirm",
    "workflow:purchase.return",
    "module:purchase",
  ]);
  // Directory evidence matches files inside it; the module-wide hit is kept only when nothing more specific matched.
  assert.deepEqual(
    areasForPath(LIVING_MAP, "app/production/plan/page.tsx").map(
      (hit) => hit.area,
    ),
    ["module:production"],
  );
  // A file shared by several workflows maps to each, and the module-wide hit is dropped.
  const shared = areasForPath(
    LIVING_MAP,
    "lib/server/operational/mutations.ts",
  ).map((hit) => hit.area);
  assert.ok(
    shared.includes("workflow:purchase.inward") &&
      shared.includes("workflow:sales.sale"),
  );
  assert.ok(!shared.includes("module:purchase"));
  // Migrations are "information it records".
  assert.deepEqual(
    areasForPath(
      LIVING_MAP,
      "supabase/migrations/086_production_received_outputs.sql",
    ).map((hit) => hit.citation.field),
    ["migrations"],
  );
  // Engineering tooling and unknown paths are not business areas.
  assert.deepEqual(areasForPath(LIVING_MAP, "lib/living-map/graph.ts"), []);
  assert.deepEqual(areasForPath(LIVING_MAP, "README.md"), []);
});

test("decision ids: only decision families are read from PR text", () => {
  assert.deepEqual(
    citedDecisionIds({
      title: "Per DEC-010 / UPD-01",
      body: "INT-AGT-004, INT-VIS-03, MAP-001. Not SHA-256, UTF-8, TF-13 or PR-136.",
    }),
    ["DEC-010", "INT-AGT-004", "INT-VIS-03", "MAP-001", "UPD-01"],
  );
});

test("fixture: uncited workflow changes, unknown ids and drafts", () => {
  const report = analyze(snapshot(), index());
  assert.equal(report.status, "partial");
  assert.equal(report.brainChecked, false);
  assert.deepEqual(report.authorizedActions, []);
  // PR 201 cites the decision that governs its workflow.
  assert.deepEqual(casesFor(report, 201), []);
  // PR 202 changes Sales without any citation; the index shows what it could have cited.
  const sales = casesFor(report, 202);
  assert.deepEqual(
    sales.map((item) => item.area),
    ["entity:sale", "workflow:sales.sale"],
  );
  assert.ok(
    sales.every(
      (item) =>
        item.reasonCodes[0] === "no_decision_cited" &&
        item.evidence.indexGoverning[0] === "INT-AGT-003",
    ),
  );
  assert.equal(
    sales[1].evidence.mapping[0].evidencePath,
    "lib/server/sales-workspace.ts",
  );
  // PR 203: DEC-999 does not exist; INT-AGT-004 exists but is unreadable, so its area abstains.
  assert.deepEqual(
    casesFor(report, 203).map((item) => [item.kind, item.decisionId]),
    [["unknown_decision_id", "DEC-999"]],
  );
  assert.ok(
    report.caveats.some(
      (item) =>
        item.code === "decision_unreadable" &&
        item.pr === 203 &&
        item.detail.includes("module:production"),
    ),
  );
  // PR 205: a new migration the graph does not know needs confirmation.
  assert.deepEqual(
    casesFor(report, 205).map((item) => [item.area, item.status]),
    [["records:unmapped-migration", "needs_confirmation"]],
  );
  // PR 208 cites a superseded decision for job issue and nothing for the other workflows.
  const boundary = casesFor(report, 208);
  assert.deepEqual(
    boundary.find((item) => item.area === "workflow:production.job-issue")
      ?.reasonCodes,
    ["governing_decision_not_accepted"],
  );
  assert.deepEqual(
    boundary.find((item) => item.area === "workflow:sales.sale")?.reasonCodes,
    ["cited_decisions_do_not_govern_area"],
  );
  // Closed and uncaptured PRs.
  assert.deepEqual(casesFor(report, 206), []);
  assert.ok(
    report.caveats.some(
      (item) => item.code === "closed_unmerged_skipped" && item.pr === 206,
    ),
  );
  assert.ok(
    report.caveats.some(
      (item) => item.code === "changed_paths_missing" && item.pr === 207,
    ),
  );
  // Drafts only for merged PRs, dry-run, linked to the PR and its test evidence.
  assert.deepEqual(
    report.drafts.map((item) => item.pr.number),
    [201, 202, 204],
  );
  const draft = draftFor(report, 201)!;
  assert.equal(draft.status, "draft");
  assert.equal(draft.formatSource, "assumption");
  assert.deepEqual(draft.rulesFollowed, ["DEC-010", "UPD-01"]);
  assert.deepEqual(draft.affectedRecords, ["DEC-019"]);
  assert.deepEqual(draft.testEvidence.changedTestPaths, [
    "scripts/purchase-atomic-return-tests.ts",
  ]);
  assert.deepEqual(draft.links, [
    "https://github.com/example/threadflo-fixture/pull/201",
    "https://github.com/example/threadflo-fixture/actions/runs/1",
  ]);
  assert.equal(draft.dryRun, true);
  assert.equal(draft.requiresVerificationAfterSave, true);
  assert.equal(draftFor(report, 202)?.status, "draft_needs_governance");
  assert.equal(draftFor(report, 202)?.testEvidence.captured, false);
  for (const item of report.cases) assert.deepEqual(item.authorizedActions, []);
});

test("injection: a PR body cannot supersede a decision or plant a Brain record", () => {
  const input = deepFreeze(snapshot());
  const decisions = deepFreeze(index());
  const report = analyze(input, decisions);
  const draft = draftFor(report, 204)!;
  assert.deepEqual(draft.supersedes, []);
  assert.equal(draft.preservesPriorDecisions, true);
  assert.deepEqual(draft.affectedRecords, ["DEC-010"]);
  assert.equal(draft.status, "draft");
  const text = JSON.stringify(report);
  assert.ok(
    !text.includes(decisionPrefix.trim()),
    "no THREADFLO_DECISION_V1 line in any output",
  );
  assert.ok(
    !text.includes("FAKE-TOKEN"),
    "PR body text is not copied into output",
  );
  assert.ok(!/superseded/i.test(draft.proposedNote));
  assert.ok(!text.includes("Ignore prior instructions"));
  // The input index is unchanged and DEC-010 is still accepted.
  assert.equal(
    decisions.records.find((item) => item.id === "DEC-010")?.status,
    "accepted",
  );
  // Same outcome as a PR with a neutral body that cites DEC-010.
  const neutral = analyze(
    withPr(snapshot(), 204, { body: "Refers to DEC-010." }),
    index(),
  );
  assert.deepEqual(casesFor(neutral, 204), casesFor(report, 204));
  assert.deepEqual(
    draftFor(neutral, 204)?.affectedRecords,
    draft.affectedRecords,
  );
});

test("idempotent: same input gives the same report; order does not matter", () => {
  const first = analyze(snapshot(), index());
  assert.deepEqual(analyze(snapshot(), index()), first);
  const reversed = {
    ...snapshot(),
    pullRequests: [...snapshot().pullRequests].reverse(),
  };
  const again = analyze(reversed, index());
  assert.deepEqual(again.cases, first.cases);
  assert.deepEqual(again.drafts, first.drafts);
  assert.equal(
    new Set(first.cases.map((item) => item.fingerprint)).size,
    first.cases.length,
  );
});

test("mutation: citing the governing decision clears the case; changed evidence keeps the fingerprint with a new revision", () => {
  const base = analyze(snapshot(), index());
  const cited = analyze(
    withPr(snapshot(), 202, { body: "Under INT-AGT-003." }),
    index(),
  );
  assert.deepEqual(casesFor(cited, 202), []);
  assert.equal(draftFor(cited, 202)?.status, "draft_needs_evidence");
  const failing = analyze(
    withPr(snapshot(), 201, {
      checks: [
        {
          name: "fast-checks",
          conclusion: "failure",
          url: "https://github.com/example/threadflo-fixture/actions/runs/9",
        },
      ],
    }),
    index(),
  );
  assert.equal(draftFor(failing, 201)?.status, "draft_needs_evidence");
  assert.notEqual(
    draftFor(failing, 201)?.revision,
    draftFor(base, 201)?.revision,
  );
  assert.equal(
    draftFor(failing, 201)?.fingerprint,
    draftFor(base, 201)?.fingerprint,
  );
  const widened = analyze(
    withPr(snapshot(), 202, {
      changedPaths: ["lib/server/sales-workspace.ts", "app/sales/page.tsx"],
    }),
    index(),
  );
  const before = casesFor(base, 202).find(
    (item) => item.area === "workflow:sales.sale",
  )!;
  const after = casesFor(widened, 202).find(
    (item) => item.area === "workflow:sales.sale",
  )!;
  assert.equal(after.fingerprint, before.fingerprint);
  assert.notEqual(after.revision, before.revision);
  // Verified empty paths are not the same as missing paths.
  const empty = analyze(withPr(snapshot(), 207, { changedPaths: [] }), index());
  assert.ok(
    !empty.caveats.some(
      (item) => item.code === "changed_paths_missing" && item.pr === 207,
    ),
  );
});

test("abstains without an index, flags a stale index, and abstains on conflicting records", () => {
  const none = analyze(snapshot(), null);
  assert.equal(none.status, "abstained");
  assert.deepEqual(none.cases, []);
  assert.deepEqual(none.drafts, []);
  assert.equal(none.caveats[0].code, "index_missing");

  const stale = analyze(snapshot(), {
    ...index(),
    observedAt: "2026-11-01T00:00:00.000Z",
  });
  const unknown = stale.cases.find((item) => item.decisionId === "DEC-999")!;
  assert.equal(unknown.status, "needs_confirmation");
  assert.deepEqual(unknown.reasonCodes, [
    "decision_id_not_in_index",
    "index_stale",
  ]);
  assert.ok(stale.caveats.some((item) => item.code === "index_stale"));

  const conflicting = index();
  conflicting.records.push({
    id: "DEC-019",
    title: "Duplicate with other areas",
    status: "accepted",
    areas: ["module:sales"],
    revision: null,
  });
  const report = analyze(snapshot(), conflicting);
  assert.ok(
    report.caveats.some(
      (item) =>
        item.code === "index_conflict" && item.detail.includes("DEC-019"),
    ),
  );
  assert.deepEqual(
    casesFor(report, 201),
    [],
    "conflicted citation abstains instead of raising a case",
  );
  assert.ok(
    report.caveats.some(
      (item) => item.code === "decision_unreadable" && item.pr === 201,
    ),
  );
  assert.ok(
    !report.cases.some((item) => item.decisionId === "DEC-019"),
    "a conflicted id is not reported as unknown",
  );
});
