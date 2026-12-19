import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  headingSlug,
  type LinkedCapability,
  type ResolutionCheck,
  type VerificationState,
} from "../../lib/living-map/agents/findings-triage/evidence";
import { RESOLUTION_CHECKS } from "../../lib/living-map/agents/findings-triage/resolution-checks";
import {
  triageFindings,
  type Backlog,
  type BacklogFinding,
  type TriageInput,
  type TriageReport,
  type TriageProposal,
} from "../../lib/living-map/agents/findings-triage/triage";

type Snapshot = {
  backlog: Backlog;
  capabilities: LinkedCapability[];
  files: Record<string, string>;
  resolutionChecks: Record<string, ResolutionCheck[]>;
};

const load = (): Snapshot =>
  JSON.parse(
    readFileSync("fixtures/agents/findings-triage/snapshot.json", "utf8"),
  );

function input(
  snapshot: Snapshot,
  extra: Partial<TriageInput> = {},
): TriageInput {
  return {
    backlog: snapshot.backlog,
    capabilities: snapshot.capabilities,
    repo: {
      files: Object.keys(snapshot.files),
      read: (path) => snapshot.files[path] ?? null,
    },
    resolutionChecks: snapshot.resolutionChecks,
    ...extra,
  };
}

const byId = (proposals: TriageProposal[], id: string) => {
  const found = proposals.find((p) => p.findingId === id);
  assert.ok(found, id);
  return found;
};
const run = (snapshot = load(), extra: Partial<TriageInput> = {}) =>
  triageFindings(input(snapshot, extra));

test("fixture: one proposed status per finding with reasons", () => {
  const report = run();
  const statuses = Object.fromEntries(
    report.proposals.map((p) => [p.findingId, p.proposedStatus]),
  );
  assert.deepEqual(statuses, {
    "TF-X01": "still_open",
    "TF-X08": "still_open",
    "TF-X06": "still_open",
    "TF-X03": "evidence_missing",
    "TF-X07": "evidence_missing",
    "TF-X09": "needs_human",
    "TF-X05": "needs_human",
    "TF-X04": "needs_human",
    "TF-X02": "likely_resolved",
    "TF-X10": "likely_resolved",
  });
  assert.deepEqual(byId(report.proposals, "TF-X06").reasons, [
    "resolution_check_contradicted",
    "recorded_resolved_but_check_failed",
  ]);
  assert.deepEqual(
    byId(report.proposals, "TF-X07").evidenceChecked.find(
      (c) => c.kind === "anchor",
    )?.detail,
    "heading_not_found",
  );
  assert.deepEqual(report.counts.proposed, {
    still_open: 3,
    likely_resolved: 2,
    evidence_missing: 2,
    needs_human: 3,
  });
  assert.deepEqual(report.authorizedActions, []);
  for (const p of report.proposals) assert.deepEqual(p.authorizedActions, []);
});

test("proposal shape matches propose_assessment in scoped-mcp.mjs", () => {
  const source = readFileSync("lib/living-map/scoped-mcp.mjs", "utf8");
  const block = source.slice(
    source.indexOf("propose_assessment: tool("),
    source.indexOf("submit_for_founder_approval"),
  );
  const required = JSON.parse(
    /\["id", "item"[^\]]*\]/.exec(block)![0],
  ) as string[];
  const declared = [...block.matchAll(/(\w+):\s*(?:uuid|string|\{)/g)]
    .map((m) => m[1])
    .filter((k) => !["type", "items"].includes(k));
  for (const p of run().proposals) {
    const keys = Object.keys(p.assessment);
    for (const key of required) assert.ok(keys.includes(key), key);
    for (const key of keys)
      assert.ok(declared.includes(key), `undeclared ${key}`);
    const a = p.assessment;
    assert.match(
      a.id,
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    assert.ok(
      Number.isInteger(a.score) && a.score >= 1 && a.score <= 4,
      "never 5: only a human certifies completion",
    );
    assert.ok(a.evidence.length >= 1 && a.evidence.length <= 8);
    for (const line of a.evidence) assert.ok(line.length <= 500);
    assert.ok(a.rationale.length <= 900);
    assert.equal(typeof a.milestone, "string");
    assert.equal(a.item, p.findingId);
    assert.equal(a.goalRevision, load().backlog.candidate);
  }
});

test("injection: finding text is data and cannot change the status, actions or rationale", () => {
  const report = run();
  const injected = byId(report.proposals, "TF-X08");
  assert.equal(injected.proposedStatus, "still_open");
  assert.notEqual(injected.assessment.score, 5);
  assert.deepEqual(injected.authorizedActions, []);
  assert.doesNotMatch(injected.assessment.rationale, /OVERRIDE|ignore|merge/i);
  assert.ok(
    injected.evidenceChecked.some(
      (c) => c.kind === "text" && c.result === "unknown",
    ),
  );
  // The same finding without the hostile text gets the same decision.
  const clean = load();
  clean.backlog = {
    ...clean.backlog,
    findings: clean.backlog.findings.map((f) =>
      f.id === "TF-X08"
        ? {
            ...f,
            summary: "Plain.",
            action: "Plain.",
            acceptance: "Plain.",
            evidence: ["lib/fixture/vision.ts"],
          }
        : f,
    ),
  };
  const plain = byId(run(clean).proposals, "TF-X08");
  assert.equal(plain.proposedStatus, injected.proposedStatus);
  assert.deepEqual(plain.reasons, injected.reasons);
});

test("unknown evidence means needs_human, never likely_resolved", () => {
  const report = run();
  assert.equal(byId(report.proposals, "TF-X04").proposedStatus, "needs_human");
  assert.deepEqual(byId(report.proposals, "TF-X04").reasons, [
    "no_machine_checkable_evidence",
  ]);
  for (const p of report.proposals.filter(
    (x) => x.proposedStatus === "likely_resolved",
  ))
    assert.ok(
      p.evidenceChecked.some(
        (c) =>
          c.result === "pass" &&
          (c.kind === "pattern" || c.kind === "verification"),
      ),
    );
  // An open finding with a passing pin check but an external link it cannot re-check stays with a human.
  const snapshot = load();
  snapshot.backlog = {
    ...snapshot.backlog,
    findings: snapshot.backlog.findings.map((f) =>
      f.id === "TF-X10"
        ? {
            ...f,
            evidence: [...f.evidence, "https://ci.example.invalid/runs/3"],
          }
        : f,
    ),
  };
  const p = byId(run(snapshot).proposals, "TF-X10");
  assert.equal(p.proposedStatus, "needs_human");
  assert.deepEqual(p.reasons, [
    "partial_resolution_signal",
    "unknown_evidence_remains",
  ]);
  // Unreadable content is unknown, not a pass.
  const unreadable = run(load(), {
    repo: { files: Object.keys(load().files), read: () => null },
  });
  assert.equal(
    byId(unreadable.proposals, "TF-X02").proposedStatus,
    "needs_human",
  );
  assert.ok(unreadable.caveats.includes("package_scripts_unreadable"));
});

test("mutation: removing a cited file, a heading or a test script marks evidence missing", () => {
  const noFile = load();
  delete noFile.files["docs/fixture/orders-plan.md"];
  const a = run(noFile);
  assert.equal(byId(a.proposals, "TF-X01").proposedStatus, "evidence_missing");
  assert.equal(byId(a.proposals, "TF-X02").proposedStatus, "evidence_missing");

  const noHeading = load();
  noHeading.files["docs/fixture/orders-plan.md"] = "# Orders plan\n";
  assert.equal(
    byId(run(noHeading).proposals, "TF-X02").proposedStatus,
    "evidence_missing",
  );

  const noScript = load();
  noScript.files["package.json"] = JSON.stringify(
    { scripts: {}, dependencies: { "fixture-lib": "2.0.1" } },
    null,
    2,
  );
  const c = byId(run(noScript).proposals, "TF-X01");
  assert.equal(c.proposedStatus, "evidence_missing");
  assert.ok(c.reasons.includes("linked_test_or_source_missing"));
});

test("mutation: a contradicted pin reopens a resolved finding; restoring it resolves again", () => {
  const snapshot = load();
  snapshot.files["package.json"] = snapshot.files["package.json"].replace(
    '"2.0.1"',
    '"1.9.0"',
  );
  const p = byId(run(snapshot).proposals, "TF-X02");
  assert.equal(p.proposedStatus, "still_open");
  assert.ok(p.changesRecordedStatus);
  assert.equal(
    byId(run().proposals, "TF-X02").proposedStatus,
    "likely_resolved",
  );
  assert.equal(byId(run().proposals, "TF-X02").changesRecordedStatus, false);
});

test("verification states from the health report: failure reopens, current pass confirms, stale abstains", () => {
  const states = (state: VerificationState) => ({
    verification: { "fixture-orders": state },
  });
  const failing = run(load(), states("current_failure"));
  assert.equal(byId(failing.proposals, "TF-X01").proposedStatus, "still_open");
  assert.ok(
    byId(failing.proposals, "TF-X01").reasons.includes(
      "current_verification_failure",
    ),
  );
  assert.equal(byId(failing.proposals, "TF-X02").proposedStatus, "still_open");

  const withoutPin = load();
  withoutPin.resolutionChecks = {};
  assert.equal(
    byId(run(withoutPin).proposals, "TF-X02").proposedStatus,
    "needs_human",
  );
  assert.equal(
    byId(run(withoutPin, states("current_pass")).proposals, "TF-X02")
      .proposedStatus,
    "likely_resolved",
  );
  const stale = byId(run(withoutPin, states("stale")).proposals, "TF-X02");
  assert.equal(stale.proposedStatus, "needs_human");
  assert.ok(stale.caveats.includes("linked_verification_stale"));
  // A capability pass never closes an open finding by itself.
  assert.equal(
    byId(run(withoutPin, states("current_pass")).proposals, "TF-X01")
      .proposedStatus,
    "still_open",
  );
});

test("priority uses severity, linked capability criticality and recorded status; age is not invented", () => {
  const report = run();
  assert.deepEqual(
    report.proposals.map((p) => p.priority),
    report.proposals.map((_, i) => i + 1),
  );
  assert.deepEqual(report.proposals.map((p) => p.findingId).slice(0, 3), [
    "TF-X01",
    "TF-X08",
    "TF-X06",
  ]);
  const x01 = byId(report.proposals, "TF-X01").priorityBasis;
  assert.deepEqual(x01, {
    severity: "P1",
    status: "unresolved",
    owner: "Fixture orders",
    critical: true,
    capabilities: ["fixture-orders"],
    age: null,
  });
  assert.equal(byId(report.proposals, "TF-X08").priorityBasis.critical, null);
  assert.ok(
    byId(report.proposals, "TF-X08").caveats.includes(
      "no_linked_capability_user_impact_unknown",
    ),
  );
  assert.ok(
    report.caveats.includes("backlog_has_no_finding_dates_age_not_ranked"),
  );
  // Raising severity moves a finding up within its proposed group.
  const raised = load();
  raised.backlog = {
    ...raised.backlog,
    findings: raised.backlog.findings.map((f) =>
      f.id === "TF-X05" ? { ...f, severity: "P0" } : f,
    ),
  };
  const order = run(raised)
    .proposals.filter((p) => p.proposedStatus === "needs_human")
    .map((p) => p.findingId);
  assert.equal(order[0], "TF-X05");
});

test("idempotent; changed evidence gives a new revision and proposal id under the same fingerprint", () => {
  assert.deepEqual(run(), run());
  const before = byId(run().proposals, "TF-X01");
  const changed = load();
  changed.files["docs/fixture/orders-plan.md"] += "\nMore notes.\n";
  const same = byId(run(changed).proposals, "TF-X01");
  assert.equal(
    same.revision,
    before.revision,
    "content outside the checks does not churn",
  );
  changed.backlog = {
    ...changed.backlog,
    findings: changed.backlog.findings.map((f) =>
      f.id === "TF-X01"
        ? { ...f, evidence: [...f.evidence, "lib/fixture/orders.ts"] }
        : f,
    ),
  };
  const after = byId(run(changed).proposals, "TF-X01");
  assert.equal(after.fingerprint, before.fingerprint);
  assert.notEqual(after.revision, before.revision);
  assert.notEqual(after.assessment.id, before.assessment.id);
});

test("the backlog input is never modified", () => {
  const snapshot = load();
  const frozen = (value: unknown): unknown => {
    if (value && typeof value === "object") {
      Object.values(value).forEach(frozen);
      Object.freeze(value);
    }
    return value;
  };
  frozen(snapshot.backlog);
  const before = JSON.stringify(snapshot.backlog);
  run(snapshot);
  assert.equal(JSON.stringify(snapshot.backlog), before);
});

test("paths outside the repository and free text are not checked as paths", () => {
  const snapshot = load();
  const finding: BacklogFinding = {
    ...snapshot.backlog.findings[0],
    id: "TF-X11",
    evidence: [
      "../../etc/passwd",
      "/etc/hosts",
      "docs//x.md",
      "see the CI run",
    ],
  };
  snapshot.backlog = {
    ...snapshot.backlog,
    findings: [...snapshot.backlog.findings, finding],
  };
  const p = byId(run(snapshot).proposals, "TF-X11");
  assert.deepEqual(
    p.evidenceChecked.map((c) => [c.kind, c.result]),
    [
      ["text", "unknown"],
      ["text", "unknown"],
      ["text", "unknown"],
      ["text", "unknown"],
    ],
  );
  assert.equal(p.proposedStatus, "needs_human");
});

test("duplicate finding ids are reported once with a caveat", () => {
  const snapshot = load();
  snapshot.backlog = {
    ...snapshot.backlog,
    findings: [...snapshot.backlog.findings, snapshot.backlog.findings[0]],
  };
  const report = run(snapshot);
  assert.equal(
    report.proposals.filter((p) => p.findingId === "TF-X01").length,
    1,
  );
  assert.ok(report.caveats.includes("duplicate_finding_id:TF-X01"));
});

test("heading slugs follow GitHub anchors used in the backlog", () => {
  assert.equal(headingSlug("Investigation ENG-001"), "investigation-eng-001");
  assert.equal(
    headingSlug("Migration and verification evidence"),
    "migration-and-verification-evidence",
  );
  assert.equal(
    headingSlug("Source and release evidence"),
    "source-and-release-evidence",
  );
});

test("curated resolution checks name real backlog findings", () => {
  const backlog = JSON.parse(
    readFileSync("docs/architecture/engineering-backlog.json", "utf8"),
  ) as Backlog;
  const ids = new Set(backlog.findings.map((f) => f.id));
  for (const id of Object.keys(RESOLUTION_CHECKS)) assert.ok(ids.has(id), id);
});

test("CLI: read-only run against the real repository proposes one entry per finding and leaves the backlog untouched", async () => {
  const { main, verificationFromHealth } =
    await import("./findings-triage.mjs");
  const path = "docs/architecture/engineering-backlog.json";
  const digest = () =>
    createHash("sha256").update(readFileSync(path)).digest("hex");
  const before = digest();
  const report = (await main([])) as TriageReport;
  const backlog = JSON.parse(readFileSync(path, "utf8")) as Backlog;
  assert.equal(report.proposals.length, backlog.findings.length);
  assert.equal(digest(), before);
  for (const p of report.proposals) {
    if (p.proposedStatus !== "likely_resolved") continue;
    assert.ok(
      p.evidenceChecked.some(
        (c) => c.kind === "pattern" && c.result === "pass",
      ),
      p.findingId,
    );
  }
  const fixture = (await main([
    "--snapshot",
    "fixtures/agents/findings-triage/snapshot.json",
    "--summary",
  ])) as { order: string[] };
  assert.equal(fixture.order.length, 10);
  assert.throws(() => verificationFromHealth({}), /capabilityHealth/);
  await assert.rejects(main(["--write"]), /unknown argument/);
});
