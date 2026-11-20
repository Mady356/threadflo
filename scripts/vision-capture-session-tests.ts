import assert from "node:assert/strict";
import {
  acceptCoverage, coverageAfterFrame, decideSubmission, exceptionAuthority, missingRequiredViews, nextFoldPrompt,
  processingState, taskEligibility, visionCaptureProposal, type SessionAsset,
} from "../lib/vision/capture-session";

const asset = (view: SessionAsset["view"], id = view): SessionAsset => ({assetId: id, view, stored: true, active: true, originalSha256: "a".repeat(64)});
const required = ["overview", "body_detail", "border_detail", "pallu_detail"].map(view => asset(view as SessionAsset["view"]));

assert.deepEqual(missingRequiredViews([]), ["overview", "body_detail", "border_detail", "pallu_detail"]);
assert.deepEqual(missingRequiredViews(required), []);
assert.deepEqual(missingRequiredViews([...required, {...asset("overview"), stored: false}].filter(item => item.view !== "overview").concat({...asset("overview"), stored: false})), ["overview"]);

const open = decideSubmission({workflow: "capturing", assets: required, coverage: [], exceptionAuthorized: false});
assert.equal(open.allowed, true);
assert.equal(open.requirement, "satisfied");
assert.equal(open.coverageVerified, false);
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

const motif = taskEligibility([...required, asset("motif_detail")], [{task: "whole_layout", state: "uncertain", sourceAssetIds: ["overview"], reason: null, assessedBy: "rule", reviewed: false}]);
assert.equal(motif.motif_similarity.eligible, true);
assert.equal(motif.whole_layout.eligible, false);
assert.equal(taskEligibility(required, [{task: "whole_layout", state: "sufficient", sourceAssetIds: ["overview"], reason: null, assessedBy: "client", reviewed: false}]).whole_layout.eligible, false);
assert.equal(taskEligibility(required, [{task: "whole_layout", state: "sufficient", sourceAssetIds: ["overview"], reason: null, assessedBy: "rule", reviewed: false}]).whole_layout.eligible, false);
assert.equal(acceptCoverage({task: "whole_layout", state: "sufficient", sourceAssetIds: ["overview"], reason: null, assessedBy: "client", reviewed: false}, "client"), null);
const humanCoverage = ["body_palette", "motif_similarity", "border_geometry", "whole_layout"].map(task => ({task: task as "body_palette" | "motif_similarity" | "border_geometry" | "whole_layout", state: "sufficient" as const, sourceAssetIds: ["overview"], reason: null, assessedBy: "human" as const, reviewed: true}));
assert.equal(decideSubmission({workflow: "capturing", assets: required, coverage: humanCoverage, exceptionAuthorized: false}).coverageVerified, true);
assert.equal(decideSubmission({workflow: "capturing", assets: required, coverage: humanCoverage.map(entry => ({...entry, assessedBy: "rule" as const, reviewed: false})), exceptionAuthorized: false}).coverageVerified, false);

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
