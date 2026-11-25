import assert from "node:assert/strict";
import {
  historicalRegistry,
  verificationStatus,
  build,
} from "./sales-v2-state-matrix.mjs";
const full = {
  state: "S01",
  hasRepresentation: true,
  hasHumanReview: true,
  hasFunctionalProof: true,
};
assert.deepEqual(verificationStatus(full), {
  visual: "PASS",
  functional: "PASS",
});
assert.deepEqual(
  verificationStatus({
    ...full,
    hasHumanReview: false,
    hasFunctionalProof: false,
  }),
  { visual: "NOT VERIFIED", functional: "NOT VERIFIED" },
  "A capture/suite by itself never verifies comparison or behavior",
);
assert.deepEqual(
  verificationStatus({
    ...full,
    visualOverride: "Known extra control",
    functionalOverride: "FAIL",
  }),
  { visual: "FAIL", functional: "FAIL" },
);
assert.deepEqual(
  verificationStatus({
    ...full,
    visualUnresolved: "Pending explicit review",
    functionalOverride: "NOT VERIFIED",
  }),
  { visual: "NOT VERIFIED", functional: "NOT VERIFIED" },
);
const old = {
  baseline: "old",
  sections: [
    {
      frames: [
        {
          id: "1:1",
          status: "unverified",
          currentVerification: { visualStatus: "PASS" },
        },
      ],
    },
  ],
  currentVerification: {},
};
assert.deepEqual(historicalRegistry(old), {
  baseline: "old",
  sections: [{ frames: [{ id: "1:1", status: "unverified" }] }],
});
assert.equal(
  old.sections[0].frames[0].currentVerification.visualStatus,
  "PASS",
  "History comparison must not mutate its input",
);
const { registry, matrix } = build();
assert.deepEqual(matrix.linkedDetailSupersessions.map((row) => row.state).sort(), ["F33", "F35", "O38"]);
for (const row of matrix.rows.filter((row) => row.authorityUpdate)) {
  assert.equal(row.authorityUpdate.status, "SUPERSEDED");
  assert.equal(row.authorityUpdate.canonicalNode, "2774:6085");
  assert.equal(row.visualStatus, "NOT VERIFIED");
  assert.equal(row.functionalStatus, "NOT VERIFIED");
  assert.equal(row.evidence.representation, "historical-superseded-presentation");
  assert.equal(row.supersededPresentation, true);
}
assert(matrix.rows.filter((row) => ["O28", "O43"].includes(row.state)).every((row) => !row.authorityUpdate), "Do not supersede separate creation confirmations");
assert.equal(registry.sections.flatMap((s) => s.frames).length, 425);
assert.equal(matrix.rows.length, 415);
assert.equal(new Set(matrix.rows.map((r) => r.figmaId)).size, 415);
assert.equal(matrix.historicalRegistryFrames,396);assert.equal(matrix.historicalMerchantFrames,386);
assert.equal(matrix.rows.filter(r=>r.state.startsWith('ADV')).length,29);
for(const row of matrix.rows.filter(r=>r.state.startsWith('ADV'))){
 if(!row.evidence.application)assert(row.visualStatus==='NOT VERIFIED'&&row.functionalStatus==='NOT VERIFIED','Native exports alone never verify newly approved runtime states');
 if(row.visualStatus==='PASS')assert(row.evidence.humanReports.some(file=>file.endsWith('advance/independent-visual-review.json')),'ADV needs explicit final independent29-state review, not screenshot count');
}
assert.equal(matrix.rows.filter((r) => r.sourceOnlyPreview).length, 1);
const preview = matrix.rows.find((r) => r.state === "I27");
assert.equal(preview.visualStatus, "NOT VERIFIED");
assert.equal(preview.functionalStatus, "NOT VERIFIED");
assert.equal(preview.evidence.application, null);
const stock=matrix.rows.find(r=>r.figmaId==='2455:8246');
assert.equal(stock.evidence.functionalMapping.exactNode,'2455:8246');
assert.equal(stock.evidence.functionalMapping.sourceLabel,'C16','Latest exact-node stock attribution uses its current canonical registry label');
assert(stock.evidence.functionalMapping.previousSourceLabels.includes('C32'),'Older source-label alias is retained as provenance, not rebound by name to another native');
const mixed=matrix.rows.find(r=>r.figmaId==='2460:8035');
assert.equal(mixed.evidence.functionalMapping.exactNode,'2460:8035','A mixed-cart state binds only its own exact native proof');
assert.notEqual(mixed.evidence.functionalMapping.exactNode,stock.evidence.functionalMapping.exactNode);
for (const row of matrix.rows) {
  assert(["PASS", "FAIL", "NOT VERIFIED"].includes(row.visualStatus));
  assert(["PASS", "FAIL", "NOT VERIFIED"].includes(row.functionalStatus));
  if (row.visualStatus === "PASS")
    assert(
      row.evidence.applicationSHA256 &&
        row.evidence.nativeSHA256 &&
        row.evidence.humanReports.length,
      "A visual PASS needs actual pair plus explicit human review",
    );
  if (row.functionalStatus === "PASS")
    assert(
      row.evidence.packets.length &&
        row.functionalScope &&
        !row.functionalScope.startsWith("Named state"),
      "A functional PASS needs attributable assertions and valid executed packet",
    );
  assert.equal(row.acceptance.fullSystemParity, false);
  assert.equal(row.acceptance.merchant, false);
}
for (const section of registry.sections)
  for (const frame of section.frames)
    if (!frame.reviewerOnly)
      assert.notEqual(
        frame.status,
        "verified",
        "Current evidence must never launder historical merchant acceptance",
      );
console.log(
  "PASS additive matrix: historical396/386 +29approved =425/415; missing evidence stays NOT VERIFIED, known differences remain visible, source preview excluded, historical statuses preserved.",
);
