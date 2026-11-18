import type { DatasetManifest } from "./dataset";
import type { PairEvidence } from "./experiment";

const photo = (id: string, family: string, quality: "clear" | "blurred" | "folded" | "partial" | "poor_light" | "multi_garment" = "clear") => ({
  id, designFamilyId: family, businessId: "fixture-business", authorizedExternalProcessing: false, quality, category: "kurta",
});

/** Synthetic, explicitly authorized fixture. These labels are not merchant ground truth. */
export const FIXTURE_MANIFEST: DatasetManifest = {
  datasetVersion: "jev-fixture-v1",
  preprocessingVersion: "prepare-image-v1",
  holdoutFamilies: ["hold-exact", "hold-other"],
  note: "Synthetic photographs and scripted judgments. The 97-photo fingerprint set is not pair-labeled ground truth and is not included.",
  photos: [
    photo("dev-a1", "dev-red"), photo("dev-a2", "dev-red"),
    photo("dev-b1", "dev-blue"), photo("dev-b2", "dev-blue", "poor_light"),
    photo("dev-c1", "dev-other"), photo("dev-c2", "dev-other", "folded"),
    photo("hold-a1", "hold-exact"), photo("hold-a2", "hold-exact", "blurred"),
    photo("hold-b1", "hold-other"), photo("hold-b2", "hold-other", "partial"),
  ],
  pairs: [
    { id: "dev-exact", leftId: "dev-a1", rightId: "dev-a2", queryFamilyId: "dev-red", truth: "exact_visual_design", reviewer: "fixture", unassessable: false },
    { id: "dev-colour", leftId: "dev-b1", rightId: "dev-b2", queryFamilyId: "dev-blue", truth: "same_design_different_colourway", reviewer: "fixture", unassessable: false },
    { id: "dev-different", leftId: "dev-c1", rightId: "dev-c2", queryFamilyId: "dev-other", truth: "different_design", reviewer: "fixture", unassessable: false },
    { id: "hold-exact", leftId: "hold-a1", rightId: "hold-a2", queryFamilyId: "hold-exact", truth: "exact_visual_design", reviewer: "fixture", unassessable: false },
    { id: "hold-different", leftId: "hold-b1", rightId: "hold-b2", queryFamilyId: "hold-other", truth: "different_design", reviewer: "fixture", unassessable: false },
    { id: "hold-unassessable", leftId: "hold-a1", rightId: "hold-a2", queryFamilyId: "hold-exact", truth: null, reviewer: "fixture", unassessable: true },
  ],
};

export const FIXTURE_EVIDENCE: PairEvidence[] = [
  { pair: FIXTURE_MANIFEST.pairs[0], evidence: { whole: 0.93, structure: 0.91, palette: 0.9, comparable: true }, jev: "exact_visual_design" },
  { pair: FIXTURE_MANIFEST.pairs[1], evidence: { whole: 0.72, structure: 0.88, palette: 0.25, comparable: true }, jev: "same_design_different_colourway" },
  { pair: FIXTURE_MANIFEST.pairs[2], evidence: { whole: 0.22, structure: 0.18, palette: 0.4, comparable: true }, jev: "different_design" },
  { pair: FIXTURE_MANIFEST.pairs[3], evidence: { whole: 0.9, structure: 0.86, palette: 0.84, comparable: true }, jev: "exact_visual_design", relevantCandidateId: "hold-a2", candidates: [
    { id: "lookalike", designFamilyId: "hold-other", evidence: { whole: 0.97, structure: 0.4, palette: 0.8, comparable: true } },
    { id: "hold-a2", designFamilyId: "hold-exact", evidence: { whole: 0.9, structure: 0.86, palette: 0.84, comparable: true } },
  ], candidateJudgments: { lookalike: { relationship: "different_design" }, "hold-a2": { relationship: "exact_visual_design" } } },
  { pair: FIXTURE_MANIFEST.pairs[4], evidence: { whole: 0.3, structure: 0.2, palette: 0.35, comparable: true }, jev: "insufficient_evidence", relevantCandidateId: null, candidates: [
    { id: "hold-b2", designFamilyId: "hold-other", evidence: { whole: 0.3, structure: 0.2, palette: 0.35, comparable: true } },
  ], candidateJudgments: { "hold-b2": { relationship: "insufficient_evidence" } } },
];
