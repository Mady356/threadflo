/** Reconcile explicit local evidence and human reviews. This is not a test run,
 * an automatic screenshot verdict, a historical-status rewrite or a release gate bypass. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const qa =
  process.env.THREADFLO_SALES_EVIDENCE_DIR ||
  "/private/tmp/threadflo-sales-v2-qa";
const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const hash = (file) =>
  fs.existsSync(file)
    ? createHash("sha256").update(fs.readFileSync(file)).digest("hex")
    : null;
const reportFiles = [
  "owned-final-visual-review.json",
  "final-visual-review-F-X.json",
  "visual-audit/root-review.json",
  "visual-audit/safety-review.json",
];
const asIds = (value) =>
  Array.isArray(value) ? value : Object.values(value || {}).flat();
const stateOf = (frame) =>
  frame.name.match(/·\s*([A-Z]+\d{2})\s*·/)?.[1] || null;
const extensionKey = "manage-advance-2026-11-24";
const testedManifestFile = path.join(
  repo,
  "docs/sales-v2/evidence/tested-code-manifest.json",
);
function testedMetadata() {
  const manifest = fs.existsSync(testedManifestFile)
    ? read(testedManifestFile)
    : null;
  const fingerprint = manifest?.fingerprint;
  if (fingerprint !== undefined)
    assert(
      typeof fingerprint === "string" &&
        /^(?:sha256:)?[a-f0-9]{64}$/i.test(fingerprint),
      "Tested-code manifest fingerprint must be an actual SHA256",
    );
  const testedCommit = process.env.THREADFLO_SALES_TESTED_COMMIT || null;
  if (testedCommit)
    assert(
      /^[a-f0-9]{40}$/i.test(testedCommit),
      "Tested commit metadata must be the exact40-character Git SHA",
    );
  return {
    codeFingerprint: fingerprint || "pending final freeze; not a tested commit",
    testedCommit,
    baseline:
      testedCommit ||
      "6680ad5f33fe7671dd740887f3ddbdff6af21fa4 plus uncommitted implementation",
  };
}
export function appendApprovedAdvance(registry) {
  const source = read(
    path.join(repo, "docs/sales-v2/manage-advance-source.json"),
  );
  const frames = registry.sections.flatMap((section) => section.frames),
    existing = frames.filter((frame) => frame.sourceExtension === extensionKey);
  assert.equal(source.frames.length, 29);
  assert.equal(new Set(source.frames.map((row) => row.node)).size, 29);
  if (existing.length) {
    assert.equal(existing.length, 29);
    assert.deepEqual(
      existing.map((row) => row.id),
      source.frames.map((row) => row.node),
    );
    return registry;
  }
  assert.equal(
    frames.length,
    396,
    "Append only to the preserved historical396-frame registry",
  );
  const section = registry.sections.find((row) => row.id === source.parent);
  assert(section, "Exact native parent section must exist");
  for (const row of source.frames) {
    assert(
      !frames.some((frame) => frame.id === row.node),
      "Never overwrite an original native frame",
    );
    section.frames.push({
      id: row.node,
      name: `APPROVED · ${row.name}`,
      reviewerOnly: false,
      route: source.route,
      component: source.component,
      api: source.api,
      guard:
        "Authenticated actor/business/entity/customer/source/revision/actual unallocated advance; original operation identity and immutable financial source; candidate mapping until executed.",
      test: null,
      status: "unverified",
      sourceExtension: extensionKey,
      sourceApproval: source.approval,
      nativeReference: row.native,
      verificationScope:
        "Latest explicit owner-approved source inventory only. Native reference exported, operational implementation and all per-state behavior/visual proof still pending.",
    });
  }
  registry.approvedExtensions = [
    ...(registry.approvedExtensions || []),
    {
      id: extensionKey,
      parent: source.parent,
      source: "docs/sales-v2/manage-advance-source.json",
      authority: source.approval,
      historical: source.historical,
      current: source.current,
      supersedesPresentation: {
        state: "I32",
        scope:
          "Presentation only; original receipt/advance history is preserved.",
      },
    },
  ];
  return registry;
}
const unique = (values) => [...new Set(values.filter(Boolean))];
// Latest owner decision replaces only saved linked-detail presentations.
// O28/O43 creation confirmations are deliberately not included.
const linkedDetailSupersessions = new Map([
  ["2464:15759", "O38"],
  ["2471:9974", "F33"],
  ["2471:10470", "F35"],
]);
const linkedDetailAuthority = {
  date: "2026-11-25",
  status: "SUPERSEDED",
  canonicalNode: "2774:6085",
  component: "ProductionOrderAmendments",
  decision: "Owner: Use C01 for all linked Production Order details",
  evidence: "docs/sales-v2/production-c01-entry-2026-11-25.md",
};
const linkedDetailSupersededReason =
  "Owner's 25 November decision supersedes this saved linked-detail presentation with Production C01 (2774:6085). Old native/app evidence is historical, not a current C01 parity verdict. Scoped current entry tests are documented separately; no automatic PASS.";
const noteText = (value) =>
  typeof value === "string"
    ? value
    : value && typeof value === "object" && typeof value.note === "string"
      ? `${value.source || "Evidence note"}: ${value.note}`
      : value
        ? JSON.stringify(value)
        : null;

// Explicit unresolved native-control differences retained by the human owners.
// Real IDs/prices, latest owner search overrides and preview-only device chrome
// are separately recorded, not silently replaced with prototype example facts.
const visualFailures = {
  S09: "Older S09 cart conflicts with later canonical C01: For later / checkout entry cannot simultaneously match both.",
  S12: "Older S12 resumed cart conflicts with later canonical C01: For later / checkout entry cannot simultaneously match both.",
  O01: "Existing Customer alterations / Saved drafts destinations are visible supplemental navigation absent from this older native frame.",
  O22: "Existing secondary navigation remains supplemental to the native filtered Orders frame.",
  O28: "Native linked-PRD Edit has no approved target/fields/revision semantics; no misleading dead Edit is rendered.",
  O43: "Native linked-PRD Edit has no approved target/fields/revision semantics; actual source remains read-only.",
  N22: "Essential existing Invoice actions disclosure has no approved replacement entry and differs from this native frame.",
  N25: "Existing optional Split payment control and actual staff-recorded evidence remain supplemental to the native frame.",
  N27: "Existing optional Split payment control and actual staff-recorded evidence remain supplemental to the native frame.",
  A14: "Actual multi-line source requires a safe original-line selector absent from the native single-item correction example.",
  A15: "Actual multi-line selector plus essential legal/actual-money attestation have no exact native counterpart.",
  T35: "Essential existing Split payment link is absent from this native frame; retained pending an approved replacement entry.",
  T41: "Essential existing Split payment link is absent from this native frame; retained pending an approved replacement entry.",
};
for (const id of ["A07", "A08", "A09", "A21", "A22"])
  visualFailures[id] =
    "Essential legal/actual-money attestation and disabled-until-confirmed safeguard are absent from the exact native frame; not removed to obtain visual parity.";
const visualPending = {
  I32: "Latest explicit owner approval supersedes the old I32 presentation with ADV01–29. Historical capture is retained, not accepted as new Manage advance visual proof.",
  ...Object.fromEntries(
    [...linkedDetailSupersessions.values()].map((state) => [state, linkedDetailSupersededReason]),
  ),
};
const functionalPending = {
  I27: "Native I27 is a Section6 source preview, superseded by actual M01/X01/A01 routes; no preview-only merchant screen was invented.",
  I32: "Latest owner-approved ADV workflow supersedes this ledger presentation; original ledger proof is historical, not new refund/transfer acceptance.",
  O18: "Production-impact resolution choices/issued-job reconciliation remain undefined; only review/pending obligation is evidenced.",
  O19: "Saved revision and pending Production-review obligation are tested, not an approved resolution command.",
  O29: "The direct actions destination is tested, but the owner declined the invented header entry; no approved entry is asserted.",
  O42: "Source-derived plan status/navigation is tested; a Production-impact resolution operation remains an authority gap.",
  ...Object.fromEntries(
    [...linkedDetailSupersessions.values()].map((state) => [state, linkedDetailSupersededReason]),
  ),
};
const functionalFailures = {
  O28: visualFailures.O28,
  O43: visualFailures.O43,
};

// Named assertions personally inspected while implementing these families.
// Each statement is intentionally bounded to the local UI fixture, not DB/roles/device.
const ownedInteractions = {
  T13: "Existing actual JI source link opens the exact scoped immutable worker-custody PDF with unchanged POST count. Separate real HTTP proof checks401/403/404/bad400, original snapshot after renames and unchanged custody/stock/money/counters.",
  T29: "After custody handover/history, the same original actual JI event link opens the immutable PDF without a new write; real scoped read proof remains separate from browser fixtures and physical printing.",
  S12: "Root explicitly verified actual resumed Cart rather than Sell; original retained sale/counter identity and native Cart entry asserted.",
  C15: "Root explicitly verified wholesale credit-only selection uses the approved existing soft selected surface and creates no receipt by selection.",
  C26: "Root explicitly verified existing-line Quantity updated versus different-price Added to cart; returned line ID/quantity and both actual prices preserved.",
  I16: "Root explicitly verified actual linked payment receipt Share entry and native summary/row geometry; no receipt is created by viewing/sharing.",
  O01: "Read open Orders; search and navigation are read-only; current canonical canvas asserted.",
  O02: "Stage actual ready/custom demand in new SO; no invoice/reservation/receipt by editing.",
  O03: "Open actual three-piece Cart and stage SO without changing stock or money.",
  O04: "Open new custom Make sheet; explicit item intent stays in the order draft.",
  O05: "Open Instructions from new custom item; nested Close/Escape preserves parent draft and no financial write.",
  O06: "Select Source for a new custom item; retain original new-order underlay and explicit intent.",
  O07: "Open saved SO; one primary next action and actual saved source data asserted.",
  O08: "Open saved Make demand; Create Production Order href and remaining source quantity asserted.",
  O09: "Choose explicit Work type/actual scoped worker/date; save exact direct plan intent only after review.",
  O10: "Open actual linked PRD via exact source/entity/reference, not a fabricated Job Issue.",
  O11: "Read partially planned source6of10; remaining4 action and original allocations asserted.",
  O12: "Read fully planned10of10; actual scoped Production Orders destination asserted.",
  O13: "Inspect Source demand with no actual receipt match; no receipt/stock inferred.",
  O14: "Search actual received items; select eligible candidate and review without a write; unavailable/scope/recovery assertions retained.",
  O15: "Review explicit source match; exact received article/line/lot/location preserved; no write before confirmation.",
  O16: "Save actual scoped Source match; source/price/source-item identity retained and later invoice entry tested.",
  O17: "Edit instruction draft using existing actual SO revision, without mutating issued snapshots.",
  O20: "Review cancellation of remaining demand only; original invoices/receipts/issued work retained.",
  O21: "Confirm one cancellation operation; saved revision/result and original financial/stock history asserted.",
  O22: "Apply actual needs-Production filter; source-linked cards and current filter hit target asserted.",
  O23: "Read ready-only saved SO; Back destination asserted, no plan or inventory side effect.",
  O24: "Open Source-only demand; no unproven receipt availability or implicit stock creation.",
  O25: "Select actual pending source lines; candidates/availability/scope remain authoritative.",
  O26: "Select/deselect multiple actual source lines and review retained quantities.",
  O27: "Aggregate only identical specifications; exact source allocations/quantity caps and44px control target asserted.",
  O28: "Create same-spec batch with exact two-SO allocations and follow saved actual PRD; Edit remains unimplemented.",
  O30: "Open partial quantity dialog; retain original source caps and explicit quantity.",
  O31: "Apply partial quantity to planning draft; no automatic job issue/receipt.",
  O32: "Stage a Source order and actual customer/advance fields; demand save semantics retained.",
  O33: "Save Source SO with actual original draft/customer/source UUIDs; no physical receipt or invoice created.",
  O34: "Open named-customer requirement from actual two-piece Cart; Save disabled until chosen.",
  O35: "Save actual two-piece Ready SO; correct saved source counts/reference asserted.",
  O36: "Choose real phone-distinguished customer in staged order; no write by selection.",
  O37: "Selected customer retains two actual pieces; original current sale/customer/demand scope asserted.",
  O39: "Open actual direct planning source; explicit work type/worker/date and remaining demand retained.",
  O40: "Execution-only private Add upload; capability/claim/retry and delayed upload Close/Escape pause assertions; original SO unchanged.",
  O41: "Job Issue composer uses actual source PRD and material item; exact same-lot/per-item guards and durable incomplete local Save draft tested.",
  O44: "Actual order invoice entry uses grouped quantities/variant/location/source/rate;205piece paging, together guard, Back and source bindings tested.",
  N03: "Open actual customer balance chip; scoped account read and retained active sale navigation tested.",
  N04: "Follow balance chip to actual linked customer account; original sale UUID retained.",
  N05: "Open account chip from distinct customer/cart context; actual scoped balance only.",
  N06: "Open exact customer account; original invoice/RC/ADJ source grouping and bounded paging tested.",
  N07: "Open chip with actual balance state; read failure/foreign/malformed never becomes zero.",
  N08: "Open exact account from active sale; Back returns same retained active sale.",
  N17: "Open actual linked customer account through source context; original balances and entries are read-only.",
  N23: "Start account-origin partial collection; actual due/customer/entity and accountReturn retained.",
  N24: "Review explicit partial collection; no receipt by review and exact actual amounts retained.",
  N25: "Confirm partial collection once; genuine receipt/source account return and original invoice unchanged.",
  N26: "Start final account-origin collection for remaining actual due only.",
  N27: "Review final actual receipt; explicit original operation retained and account context preserved.",
  N28: "Confirm final collection; zero balance is settled from actual receipts/adjustments, not fabricated paid money.",
  N34: "Open actual customer account chip from long/unavailable real-data catalogue; active cart not discarded.",
  N35: "Follow actual long-customer balance link to exact source-linked account; no foreign/guessed balance.",
};
const correctionEdit = [
  "A01",
  "A02",
  "A03",
  "A04",
  "A05",
  "A06",
  "A07",
  "A08",
  "A09",
  "A17",
  "A19",
  "A20",
  "A21",
  "A22",
  "A31",
  "A32",
  "A33",
  "A34",
];
for (const id of correctionEdit)
  ownedInteractions[id] =
    "Actual original correction editor/settlement/review state is explicitly selected and closed; all edit/sheet/review/cancel cases assert zero commits; method, formatted price, geometry and disabled-before-attestation guards retained.";
for (const id of ["A10", "A11", "A12", "A23", "A24"])
  ownedInteractions[id] =
    "Explicit attested correction commits once in fictional HTTP; original immutable SI retained; actual linked result card navigates to saved ADJ.";
for (const id of ["A25", "A26", "A27", "A28", "A29", "A30"])
  ownedInteractions[id] =
    "Open actual saved ADJ; original/new totals and actual settlement are asserted; View original invoice returns to actual source without rewriting SI.";
ownedInteractions.A13 =
  "Inline Correct amount is one unwrapped line, >=84px wide and>=44px target; opens actual source editor.";
ownedInteractions.A14 =
  "Select actual original wholesale line and stage corrected rate; no original invoice rewrite.";
ownedInteractions.A15 =
  "Open wholesale correction review with actual affected kept units and balance; attestation still required.";
ownedInteractions.A16 =
  "Confirm wholesale correction; source due19900 and actual Adjustment link asserted.";
ownedInteractions.A18 =
  "Attempt correction with canCorrect=false; explicit existing eligibility guard prevents a commit.";

export function verificationStatus({
  state,
  hasRepresentation,
  hasHumanReview,
  hasFunctionalProof,
  visualOverride,
  visualUnresolved,
  functionalOverride,
}) {
  return {
    visual: visualOverride
      ? "FAIL"
      : visualUnresolved
        ? "NOT VERIFIED"
        : hasRepresentation && hasHumanReview
          ? "PASS"
          : "NOT VERIFIED",
    functional:
      functionalOverride ||
      (!hasRepresentation || !hasFunctionalProof ? "NOT VERIFIED" : "PASS"),
  };
}
export function historicalRegistry(value) {
  const copy = structuredClone(value);
  delete copy.currentVerification;
  for (const section of copy.sections)
    for (const frame of section.frames) delete frame.currentVerification;
  return copy;
}
function packetValid(file) {
  if (!fs.existsSync(file)) return false;
  const p = read(file);
  if (p.status && p.status !== "PASS") return false;
  for (const key of [
    "errors",
    "pageErrors",
    "consoleErrors",
    "unexpectedConsole",
  ])
    if (Array.isArray(p[key]) && p[key].length) return false;
  return true;
}
export function build() {
  const tested = testedMetadata();
  const registry = read(path.join(repo, "docs/sales-v2/figma-registry.json"));
  const prior = historicalRegistry(registry),
    review = read(path.join(qa, "state-review.json"));
  const reports = reportFiles.map((name) => ({
    file: path.join(qa, name),
    data: read(path.join(qa, name)),
  }));
  const reviews = new Map();
  for (const report of reports) {
    const ids =
      report.data.rows?.map((r) => r.state) ||
      report.data.reviewedIds ||
      asIds(report.data.reviewedStates);
    for (const state of ids) {
      if (!reviews.has(state)) reviews.set(state, []);
      reviews.get(state).push(report.file);
    }
  }
  const safety = read(path.join(qa, "issued-return-credit-state-matrix.json"));
  const scopedProof = new Map(
    safety.states
      .filter(
        (r) => r.interaction && !r.interaction.startsWith("See exact captured"),
      )
      .filter((r) => r.node)
      .map((r) => [r.node, r]),
  );
  const fxFile =
    ["final-functional-attestation-F-X-T.json", "functional-review-F-X.json"]
      .map((name) => path.join(qa, name))
      .find(fs.existsSync) || path.join(qa, "functional-review-F-X.json");
  if (fs.existsSync(fxFile))
    for (const row of read(fxFile).states || [])
      if (row.node && (row.interaction || row.functionalScope))
        scopedProof.set(row.node, {
          ...row,
          interaction: row.interaction || row.functionalScope,
        });
  if (fs.existsSync(fxFile))
    for (const group of read(fxFile).groups || [])
      for (const state of group.states || []) {
        const frame = registry.sections
          .flatMap((s) => s.frames)
          .find((f) => stateOf(f) === state);
        assert(frame, `Unknown named functional assertion ${state}`);
        if (group.asserted || group.verifiedSubset)
          scopedProof.set(frame.id, {
            state,
            node: frame.id,
            browserScript: group.script,
            packet: group.packet,
            functional: group.functional,
            interaction: group.asserted || group.verifiedSubset,
            remainingDifference: group.gap || null,
          });
      }
  const rootProofFile = path.join(qa, "functional-review-root.json");
  if (fs.existsSync(rootProofFile))
    for (const row of read(rootProofFile).states || [])
      if (row.node && row.interaction) scopedProof.set(row.node, row);
  const sciProofFile = path.join(qa, "functional-state-attribution-sci.json");
  if (fs.existsSync(sciProofFile))
    for (const row of read(sciProofFile).states || []) {
      if (
        row.node &&
        row.functionalStatus === "PASS" &&
        row.testedBehavior &&
        row.sourceEvidence?.path &&
        row.runLog &&
        fs.existsSync(row.runLog) &&
        /PASS/.test(fs.readFileSync(row.runLog, "utf8"))
      )
        scopedProof.set(row.node, {
          ...row,
          previousSourceLabels: unique([
            ...(scopedProof.get(row.node)?.previousSourceLabels || []),
            scopedProof.get(row.node)?.state,
          ]).filter((label) => label !== row.state),
          interaction: row.testedBehavior,
          browserScript: row.sourceEvidence.path,
          packet: sciProofFile,
        });
    }
  const viewRows = new Map(review.rows.map((row) => [row.state, row]));
  const advancePacketFile = path.join(qa, "advance/results.json"),
    advanceReviewFile = path.join(qa, "advance/independent-visual-review.json"),
    advancePairsFile = path.join(qa, "advance/independent-pairs/sources.json");
  const advanceReview = fs.existsSync(advanceReviewFile)
    ? read(advanceReviewFile)
    : null;
  if (
    advanceReview?.status === "REVIEWED" &&
    packetValid(advancePacketFile) &&
    fs.existsSync(advancePairsFile)
  ) {
    const packet = read(advancePacketFile),
      pairs = read(advancePairsFile);
    for (const capture of packet.captures || []) {
      if (
        !/^ADV\d{2}$/.test(capture.name) ||
        !capture.interaction ||
        !advanceReview.reviewedIds.includes(capture.name)
      )
        continue;
      const frame = registry.sections
          .flatMap((s) => s.frames)
          .find((f) => stateOf(f) === capture.name),
        pair = pairs.find((p) => p.id === capture.name);
      assert.equal(
        capture.node,
        frame?.id,
        "Advance capture must bind exact approved native node",
      );
      assert(
        pair &&
          fs.existsSync(pair.pair) &&
          fs.existsSync(capture.path) &&
          fs.existsSync(capture.native),
        "Advance visual proof needs actual native/app/pair files",
      );
      reviews.set(capture.name, [advanceReviewFile]);
      viewRows.set(capture.name, {
        state: capture.name,
        node: capture.node,
        name: frame.name,
        sourceFrame: `https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=${frame.id.replace(":", "-")}`,
        screenshotRepresentation: true,
        actualRecordedUrl: capture.url,
        app: capture.path,
        native: capture.native,
        comparison: pair.pair,
        resultPackets: [advancePacketFile],
        passingSuiteSources: [
          path.join(
            repo,
            "scripts/sales-v2-advance-management-browser-tests.cjs",
          ),
        ],
        differences: advanceReview.truthfulDynamicDifferences || [],
      });
      scopedProof.set(frame.id, {
        state: capture.name,
        node: frame.id,
        interaction: capture.interaction,
        packet: advancePacketFile,
        browserScript: "scripts/sales-v2-advance-management-browser-tests.cjs",
      });
    }
  }
  const rows = [];
  for (const section of registry.sections)
    for (const frame of section.frames) {
      if (frame.reviewerOnly) {
        frame.currentVerification = {
          classification: "Reviewer utility, excluded",
          visualStatus: "NOT VERIFIED",
          functionalStatus: "NOT VERIFIED",
          reason:
            "No merchant operational route; historical exclusion metadata is preserved.",
        };
        continue;
      }
      const state = stateOf(frame),
        r =
          viewRows.get(state) ||
          (frame.sourceExtension === extensionKey
            ? {
                state,
                node: frame.id,
                name: frame.name,
                sourceFrame: `https://www.figma.com/design/ecM1Kq4dgHe4s4uuesqtK7?node-id=${frame.id.replace(":", "-")}`,
                screenshotRepresentation: false,
                actualRecordedUrl: null,
                app: null,
                native: frame.nativeReference,
                comparison: null,
                resultPackets: [],
                passingSuiteSources: [],
                differences: [
                  "Latest explicit owner-approved Manage advance state: native exported, implementation/actual runtime/independent visual and attributable functional proof are pending.",
                ],
              }
            : null);
      assert(r, `Missing explicit state-review row ${state}`);
      assert.equal(r.node, frame.id);
      // State labels in older packets can be aliases (notably stock/tax C32/33).
      // Only the immutable native node can bind evidence to a registry frame.
      const proof = scopedProof.get(frame.id),
        manual = ownedInteractions[state];
      const packets = unique([
        ...(r.resultPackets || []),
        proof?.evidencePacket,
        proof?.packet,
      ]);
      const availablePackets = packets.filter(packetValid),
        scripts = unique([
          ...(r.passingSuiteSources || []),
          proof?.browserScript && path.resolve(repo, proof.browserScript),
        ]);
      const functionalProof = Boolean(
        (proof?.interaction || manual) &&
          availablePackets.length &&
          scripts.some(fs.existsSync),
      );
      const statuses = verificationStatus({
        state,
        hasRepresentation:
          r.screenshotRepresentation &&
          fs.existsSync(r.app || "") &&
          fs.existsSync(r.native || ""),
        hasHumanReview: reviews.has(state),
        hasFunctionalProof: functionalProof,
        visualOverride: visualFailures[state],
        visualUnresolved: visualPending[state],
        functionalOverride: functionalFailures[state]
          ? "FAIL"
          : functionalPending[state]
            ? "NOT VERIFIED"
            : null,
      });
      let differences = unique(
        [
          ...(r.differences || []),
          ...(r.visualReviewNotes || []),
          visualFailures[state],
          visualPending[state],
          functionalFailures[state],
          functionalPending[state],
          proof?.remainingDifference,
        ].map(noteText),
      );
      const closedFindings = [];
      if (["T36", "T42"].includes(state)) {
        closedFindings.push({
          finding:
            "Earlier underlay-scroll/header and decoded-asset capture followups",
          resolution:
            "Root independently reviewed fresh actual390screens and exact native contexts2551:14102/2553:13795. Review resets inner form scrollTop0; all images decode with positive naturalWidth before capture. Native foreground/underlay match minus32px device chrome. Real UTR/date remain actual fixture values.",
          evidence:
            "/private/tmp/threadflo-sales-v2-qa/logs/current-completion-collections-browser-2.log",
        });
        differences = differences.filter(
          (note) =>
            !/scrolled about33px|blank Close square|later decoded-image capture passed|Later Collections11|underlay-scroll difference/.test(
              note,
            ),
        );
      }
      const current = {
        state,
        figmaId: frame.id,
        figma: r.sourceFrame,
        uiState: frame.name,
        route: {
          actualRecordedUrl: r.actualRecordedUrl || null,
          contract: frame.route,
          proofRoute: proof?.route || null,
          missingActualUrl: !r.actualRecordedUrl,
        },
        visualStatus: statuses.visual,
        functionalStatus: statuses.functional,
        visualScope:
          statuses.visual === "PASS"
            ? "Explicit human native/app390x844 comparison reported no unresolved control/layout mismatch for this state. Not pixel/device/merchant approval."
            : visualFailures[state] ||
              visualPending[state] ||
              "No accepted runtime native/app comparison: source-only or insufficient evidence.",
        functionalScope:
          functionalFailures[state] ||
          functionalPending[state] ||
          proof?.interaction ||
          manual ||
          "Named state is represented, but no attributable state-specific interaction assertion was reconciled; capture/build/suite count is insufficient.",
        evidence: {
          representation:
            state === "I32" || linkedDetailSupersessions.has(frame.id)
              ? "historical-superseded-presentation"
              : state === "I27"
                ? "source-only-preview"
                : "current-operational-state",
          native: r.native,
          application: r.app,
          comparison: r.comparison,
          applicationSHA256: r.app ? hash(r.app) : null,
          nativeSHA256: r.native ? hash(r.native) : null,
          comparisonSHA256: r.comparison ? hash(r.comparison) : null,
          humanReports: reviews.get(state) || [],
          packets: availablePackets.map((file) => ({
            file,
            sha256: hash(file),
          })),
          scripts: scripts.map((file) => ({ file, sha256: hash(file) })),
          functionalMapping: proof
            ? {
                sourceLabel: proof.state,
                exactNode: proof.node,
                labelAlias: proof.state !== state,
                previousSourceLabels: proof.previousSourceLabels || [],
              }
            : manual
              ? {
                  sourceLabel: state,
                  exactNode: frame.id,
                  labelAlias: false,
                  source:
                    "Explicit scoped assertions reconciled by the named family owner",
                }
              : null,
          additional: [],
        },
        remainingDifference: differences,
        closedFindings,
        sourceOnlyPreview: state === "I27",
        supersededBy:
          state === "I32"
            ? registry.sections
                .flatMap((s) => s.frames)
                .filter((f) => f.sourceExtension === extensionKey)
                .map(stateOf)
            : linkedDetailSupersessions.has(frame.id)
              ? [linkedDetailAuthority.canonicalNode]
              : r.supersededBy || [],
        supersededPresentation: state === "I32" || linkedDetailSupersessions.has(frame.id),
        ...(linkedDetailSupersessions.has(frame.id)
          ? { authorityUpdate: linkedDetailAuthority }
          : {}),
        acceptance: {
          merchant: false,
          device: false,
          hosted: false,
          allRoleRoutes: false,
          fullSystemParity: false,
        },
      };
      if (["T13", "T29"].includes(state))
        current.evidence.additional.push({
          scope:
            "Actual saved worker-custody source PDF read, no new UI or physical print certification",
          browser:
            "/private/tmp/threadflo-sales-v2-qa/logs/current-custody-worker-document-browser-2.log",
          api: "/private/tmp/threadflo-sales-v2-qa/logs/current-custody-worker-document-api.log",
          pure: "/private/tmp/threadflo-sales-v2-qa/logs/current-custody-worker-document-pure.log",
          document:
            "/private/tmp/threadflo-sales-v2-qa/custody-worker-document/actual-api-worker-receipt.pdf",
        });
      frame.currentVerification = {
        state,
        visualStatus: current.visualStatus,
        functionalStatus: current.functionalStatus,
        matrix: "docs/sales-v2/state-matrix.json",
        record: state,
        baseline: `${tested.baseline}; ${tested.codeFingerprint}`,
        ...(current.authorityUpdate ? { authorityUpdate: current.authorityUpdate } : {}),
      };
      rows.push(current);
    }
  const extensionCount = registry.sections
    .flatMap((s) => s.frames)
    .filter((f) => f.sourceExtension === extensionKey).length;
  assert([0, 29].includes(extensionCount));
  assert.equal(rows.length, 386 + extensionCount);
  assert.equal(
    rows.filter((r) => !r.sourceOnlyPreview).length,
    385 + extensionCount,
  );
  assert.deepEqual(
    historicalRegistry(registry),
    prior,
    "Never overwrite historical registry fields/statuses",
  );
  const count = (field) =>
    Object.fromEntries(
      ["PASS", "FAIL", "NOT VERIFIED"].map((status) => [
        status,
        rows.filter((r) => r[field] === status).length,
      ]),
    );
  const summary = {
    generatedAt: new Date().toISOString(),
    ...tested,
    historicalRegistryFrames: 396,
    historicalMerchantFrames: 386,
    approvedExtensions: extensionCount,
    registryFrames: 396 + extensionCount,
    reviewerUtilities: 10,
    merchantFrames: 386 + extensionCount,
    activeCaptured: rows.filter(
      (r) =>
        r.evidence.application &&
        !r.supersededPresentation &&
        !r.sourceOnlyPreview,
    ).length,
    currentRuntimeReferences: rows.filter(
      (r) => !r.supersededPresentation && !r.sourceOnlyPreview,
    ).length,
    representedReferencePairs: rows.filter((r) => r.evidence.comparison).length,
    historicalRuntimeCaptures: rows
      .filter((r) => r.supersededPresentation && r.evidence.application)
      .map((r) => r.state),
    runtimePending: rows
      .filter(
        (r) =>
          !r.sourceOnlyPreview &&
          !r.supersededPresentation &&
          !r.evidence.application,
      )
      .map((r) => r.state),
    sourceOnly: ["I27"],
    linkedDetailSupersessions: rows
      .filter((row) => row.authorityUpdate)
      .map((row) => ({ state: row.state, oldNode: row.figmaId, ...row.authorityUpdate })),
    visual: count("visualStatus"),
    functional: count("functionalStatus"),
    missingActualRecordedUrl: rows
      .filter((r) => !r.sourceOnlyPreview && r.route.missingActualUrl)
      .map((r) => r.state),
    historicalStatusesChanged: 0,
  };
  registry.currentVerification = {
    ...summary,
    matrix: "docs/sales-v2/state-matrix.json",
    method:
      "Explicit human review plus attributable local functional assertions only; capture counts and builds never create verification.",
  };
  return {
    registry,
    matrix: {
      schemaVersion: 1,
      ...summary,
      definitions: {
        PASS: "Only the stated local visual/functional scope was demonstrated; not blanket parity or production acceptance.",
        FAIL: "A known unresolved native control/layout or required behavior difference is retained explicitly; unsafe/invented behavior is not added to make this green.",
        "NOT VERIFIED":
          "Source-only, authority-blocked, pending explicit review or insufficient per-state proof; no absence-to-PASS inference.",
      },
      inputs: [
        path.join(qa, "state-review.json"),
        ...reports.map((r) => r.file),
        path.join(qa, "issued-return-credit-state-matrix.json"),
        ...(fs.existsSync(fxFile) ? [fxFile] : []),
        ...(fs.existsSync(sciProofFile) ? [sciProofFile] : []),
        ...(advanceReview?.status === "REVIEWED"
          ? [advancePacketFile, advanceReviewFile, advancePairsFile]
          : []),
        ...(fs.existsSync(rootProofFile) ? [rootProofFile] : []),
        ...(fs.existsSync(testedManifestFile) ? [testedManifestFile] : []),
      ],
      rows,
    },
  };
}
function markdown(matrix) {
  const escape = (v) =>
    String(v ?? "")
      .replace(/\|/g, "\\|")
      .replace(/\n/g, " ");
  const lines = [
    "# Sales current per-state verification matrix",
    "",
    "Baseline: `" +
      matrix.baseline +
      "`. Code fingerprint: `" +
      matrix.codeFingerprint +
      "`; tested commit: `" +
      (matrix.testedCommit || "pending final freeze") +
      "`. Historical registry metadata and statuses are unchanged.",
    "",
    "This is a scoped evidence reconciliation, not a release or merchant sign-off. PASS refers only to the stated local comparison/assertions. Known source/control/authority differences remain FAIL or NOT VERIFIED; native sample data is never fabricated. Browser packets use fictional HTTP unless an additional actual-API proof is explicitly named.",
    "",
    "25 November authority update: O38/F33/F35 linked detail presentations are SUPERSEDED by Production C01 `2774:6085`. Their old verdicts are NOT VERIFIED/historical, not new C01 passes; they no longer count as active runtime references. See [actual C01 entry verification](production-c01-entry-2026-11-25.md). Other rows retain their earlier scoped evidence; this reconciliation is not a fresh full current-head 415-state acceptance sweep. Creation confirmations O28/O43 are not superseded.",
    "",
    "| Inventory | Count |",
    "| --- | ---: |",
    `| Historical registry / merchant references | ${matrix.historicalRegistryFrames} / ${matrix.historicalMerchantFrames} |`,
    `| Current runtime references / captured | ${matrix.currentRuntimeReferences} / ${matrix.activeCaptured} |`,
    `| Represented comparison references (includes historical I32) | ${matrix.representedReferencePairs} |`,
    `| Current registry / reviewer utilities / merchant references | ${matrix.registryFrames} / ${matrix.reviewerUtilities} / ${matrix.merchantFrames} |`,
    `| Owner-approved new Manage advance states, initially NOT VERIFIED | ${matrix.approvedExtensions} |`,
    `| Active runtime captures / source-only preview | ${matrix.activeCaptured} / 1 |`,
    `| Visual PASS / FAIL / NOT VERIFIED | ${matrix.visual.PASS} / ${matrix.visual.FAIL} / ${matrix.visual["NOT VERIFIED"]} |`,
    `| Functional PASS / FAIL / NOT VERIFIED | ${matrix.functional.PASS} / ${matrix.functional.FAIL} / ${matrix.functional["NOT VERIFIED"]} |`,
    "",
    "I27 is a Section6 source preview, not an omitted invented merchant screen. I32's older render/pair is retained as explicitly historical evidence: ADV01–29 supersedes its presentation, so it is not counted as a current runtime workflow or accepted parity. The owner-declined O29 entry, separate creation-confirmation differences and Production-impact resolution remain explicit. Actual URL is not inferred where old packets did not record one; the route contract is labelled separately. Full source hashes, native/application/pair paths, scripts, packets, human reports and exact remaining differences are in [state-matrix.json](state-matrix.json).",
    "",
    "| State / exact Figma node | Operational route / UI state | Visual | Functional | Evidence / remaining difference |",
    "| --- | --- | --- | --- | --- |",
  ];
  for (const row of matrix.rows) {
    const href = row.figma,
      route =
        row.route.actualRecordedUrl || `Contract only: ${row.route.contract}`;
    const differences = row.remainingDifference.filter(
      (v) =>
        !/No additional visible mismatch|No additional state-specific difference/.test(
          v,
        ),
    );
    lines.push(
      `| [${row.state} · ${row.figmaId}](${href})${row.authorityUpdate ? " · SUPERSEDED → Production C01" : ""} | ${escape(route)} · ${escape(row.uiState)} | ${row.visualStatus} | ${row.functionalStatus} | ${row.evidence.comparison ? `[${row.authorityUpdate ? "historical " : ""}native/app](evidence/comparisons/${row.state}-native-app.png)` : "Exact source linked above; runtime comparison not verified"}${differences.length ? " — " + escape(differences.join(" ")) : ""} |`,
    );
  }
  return lines.join("\n") + "\n";
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  if (process.argv.includes("--append-approved-advance")) {
    const file = path.join(repo, "docs/sales-v2/figma-registry.json"),
      registry = read(file);
    fs.writeFileSync(
      file,
      JSON.stringify(appendApprovedAdvance(registry), null, 2) + "\n",
    );
  }
  const { registry, matrix } = build();
  if (process.argv.includes("--write")) {
    // Mechanical additive metadata generation, with exact historical-field equality checked above.
    fs.writeFileSync(
      path.join(repo, "docs/sales-v2/figma-registry.json"),
      JSON.stringify(registry, null, 2) + "\n",
    );
    fs.writeFileSync(
      path.join(repo, "docs/sales-v2/state-matrix.json"),
      JSON.stringify(matrix, null, 2) + "\n",
    );
    fs.writeFileSync(
      path.join(repo, "docs/sales-v2/state-matrix.md"),
      markdown(matrix),
    );
  }
  console.log(
    JSON.stringify(
      { ...matrix, rows: undefined, inputs: matrix.inputs },
      null,
      2,
    ),
  );
}
