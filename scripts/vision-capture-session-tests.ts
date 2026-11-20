import assert from "node:assert/strict";
import {
  acceptCoverage, coverageAfterFrame, coverageApplicable, decideSubmission, exceptionAuthority, missingRequiredViews, nextFoldPrompt,
  processingState, taskEligibility, visionCaptureProposal, type SessionAsset,
} from "../lib/vision/capture-session";

const asset = (view: SessionAsset["view"], id = view): SessionAsset => ({assetId: id, view, stored: true, active: true, originalSha256: "a".repeat(64), generation: 1, version: 1});
const source = {assetId: "overview", generation: 1, version: 1, sha256: "a".repeat(64)};
const required = ["overview", "body_detail", "border_detail", "pallu_detail"].map(view => asset(view as SessionAsset["view"]));

assert.deepEqual(missingRequiredViews([]), ["overview", "body_detail", "border_detail", "pallu_detail"]);
assert.deepEqual(missingRequiredViews(required), []);
assert.deepEqual(missingRequiredViews([...required, {...asset("overview"), stored: false}].filter(item => item.view !== "overview").concat({...asset("overview"), stored: false})), ["overview"]);

const open = decideSubmission({workflow: "capturing", assets: required, coverage: [], exceptionAuthorized: false});
assert.equal(open.allowed, true);
assert.equal(open.requirement, "satisfied");
assert.equal(open.wholeLayoutVerified, false);
assert.equal(open.taskStatuses.whole_layout, "not_assessed");
assert.equal(open.taskStatuses.motif_similarity, "not_applicable");
assert.equal(open.reviewRequired, true);
assert.equal(decideSubmission({workflow: "capturing", assets: required.slice(1), coverage: [], exceptionAuthorized: false}).allowed, false);
assert.equal(decideSubmission({workflow: "capturing", assets: required.slice(1), coverage: [], exceptionAuthorized: true}).requirement, "documented_exception");
assert.equal(decideSubmission({workflow: "abandoned", assets: required, coverage: [], exceptionAuthorized: true}).allowed, false);
assert.equal(decideSubmission({workflow: "submitted", assets: required, coverage: [], exceptionAuthorized: false}).reasons.includes("already_submitted"), true);

assert.equal(coverageAfterFrame(true, false), "unassessed");
assert.equal(coverageAfterFrame(true, true), "uncertain");
assert.equal(nextFoldPrompt(0).action, "prompt");
assert.equal(nextFoldPrompt(0).attempts, 1);
assert.equal(nextFoldPrompt(1).action, "review");
assert.equal(nextFoldPrompt(1).attempts, 1);
assert.throws(() => nextFoldPrompt(-1));

const motif = taskEligibility([...required, asset("motif_detail")], [{task: "whole_layout", state: "uncertain", sources: [source], reason: null, assessedBy: "rule", reviewed: false, attributesAccepted: false}]);
assert.equal(motif.motif_similarity.eligible, true);
assert.equal(motif.whole_layout.eligible, false);
assert.equal(taskEligibility(required, [{task: "whole_layout", state: "sufficient", sources: [source], reason: null, assessedBy: "client", reviewed: false, attributesAccepted: false}]).whole_layout.eligible, false);
assert.equal(taskEligibility(required, [{task: "whole_layout", state: "sufficient", sources: [source], reason: null, assessedBy: "rule", reviewed: false, attributesAccepted: false}]).whole_layout.eligible, false);
assert.equal(acceptCoverage({task: "whole_layout", state: "sufficient", sources: [source], reason: null, assessedBy: "client", reviewed: false, attributesAccepted: false}, "client"), null);
const seen = [...required, asset("motif_detail")];
const cite = (view: SessionAsset["view"]) => ({assetId: view, generation: 1, version: 1, sha256: "a".repeat(64)});
const declared = {visibleRegions: {body: true, border: true, pallu: true}, spatialRelationships: true};
const human = (task: "body_palette" | "motif_similarity" | "border_geometry" | "whole_layout", view: SessionAsset["view"]) => ({task, state: "sufficient" as const, sources: [cite(view)], reason: null, assessedBy: "human" as const, reviewed: true, attributesAccepted: false as const, layout: task === "whole_layout" ? declared : null});
const humanCoverage = [human("body_palette", "overview"), human("whole_layout", "overview"), human("border_geometry", "border_detail"), human("motif_similarity", "motif_detail")];
const verified = decideSubmission({workflow: "capturing", assets: seen, coverage: humanCoverage, exceptionAuthorized: false});
assert.equal(verified.wholeLayoutVerified, true);
assert.equal(verified.taskStatuses.motif_similarity, "applicable_verified");
assert.equal(decideSubmission({workflow: "capturing", assets: required, coverage: [human("whole_layout", "overview")], exceptionAuthorized: false}).wholeLayoutVerified, true);
assert.equal(decideSubmission({workflow: "capturing", assets: required, coverage: [human("whole_layout", "overview")], exceptionAuthorized: false}).taskStatuses.motif_similarity, "not_applicable");
assert.equal(decideSubmission({workflow: "capturing", assets: required, coverage: [{...human("whole_layout", "overview"), layout: null}], exceptionAuthorized: false}).wholeLayoutVerified, false);
assert.equal(decideSubmission({workflow: "capturing", assets: required, coverage: [{...human("whole_layout", "overview"), sources: [cite("overview"), cite("pallu_detail")]}], exceptionAuthorized: false}).wholeLayoutVerified, true);
assert.equal(decideSubmission({workflow: "capturing", assets: required, coverage: [{...human("whole_layout", "pallu_detail"), layout: declared}], exceptionAuthorized: false}).wholeLayoutVerified, false);
assert.equal(decideSubmission({workflow: "capturing", assets: required, coverage: [{...human("whole_layout", "overview"), state: "uncertain", layout: {visibleRegions: {body: true, border: false, pallu: false}, spatialRelationships: false}}], exceptionAuthorized: false}).allowed, true);
assert.equal(decideSubmission({workflow: "capturing", assets: required, coverage: [], exceptionAuthorized: false}).wholeLayoutVerified, false);
assert.equal(taskEligibility(seen, [human("body_palette", "border_detail")]).body_palette.eligible, false);
assert.equal(taskEligibility(seen, [human("body_palette", "overview")]).body_palette.eligible, true);
assert.equal(taskEligibility(seen, [human("body_palette", "body_detail")]).body_palette.eligible, true);
assert.equal(taskEligibility(seen, [human("whole_layout", "pallu_detail")]).whole_layout.eligible, false);
assert.equal(taskEligibility(seen, [human("border_geometry", "overview")]).border_geometry.eligible, false);
assert.equal(taskEligibility(seen, [human("motif_similarity", "overview")]).motif_similarity.eligible, true);
assert.equal(coverageApplicable(human("motif_similarity", "overview"), seen), false);
assert.equal(coverageApplicable(human("motif_similarity", "motif_detail"), seen), true);
assert.equal(decideSubmission({workflow: "capturing", assets: seen, coverage: [human("motif_similarity", "overview")], exceptionAuthorized: false}).wholeLayoutVerified, false);
assert.equal(decideSubmission({workflow: "capturing", assets: seen.map(item => item.view === "overview" ? {...item, generation: 2} : item), coverage: humanCoverage, exceptionAuthorized: false}).wholeLayoutVerified, false);
assert.equal(decideSubmission({workflow: "capturing", assets: seen.map(item => item.view === "overview" ? {...item, stored: false} : item), coverage: humanCoverage, exceptionAuthorized: false}).wholeLayoutVerified, false);
assert.equal(missingRequiredViews(required.map(item => item.view === "overview" ? {...item, stored: false} : item)).includes("overview"), true);
assert.equal(decideSubmission({workflow: "capturing", assets: required, coverage: humanCoverage.map(entry => ({...entry, assessedBy: "rule" as const, reviewed: false})), exceptionAuthorized: false}).wholeLayoutVerified, false);
assert.equal(acceptCoverage({...human("whole_layout", "overview"), layout: null}, "human"), null);
assert.equal(acceptCoverage({...humanCoverage[0], attributesAccepted: true as unknown as false}, "human")?.attributesAccepted, false);

assert.equal(exceptionAuthority("purchase"), false);
assert.equal(exceptionAuthority("manager"), true);
assert.equal(processingState(null), "pending");
assert.equal(processingState("processing"), "running");
assert.equal(processingState("needs_review"), "complete");
const proposal = visionCaptureProposal({sessionId: "s", manifest: []});
assert.equal(proposal.automaticAccept, false);
assert.equal(proposal.framingProvesUnfolded, false);
assert.equal(proposal.coverage.every(item => item.state === "unassessed" && item.reviewed === false), true);
console.log("PASS vision capture policy");
