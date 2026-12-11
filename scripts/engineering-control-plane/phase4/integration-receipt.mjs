import { agentId, json } from "../contract.mjs";
import { containsPrivateMaterial } from "../phase2/profiles.mjs";
import { verifierIdentity } from "./contracts.mjs";

const commit = /^[a-f0-9]{40}$/;
const digest = /^[a-f0-9]{64}$/;
export const integrationEnvironment = "local_offline";

export function checkedIntegrationReceipt(subject, receipt) {
  const { id, revision, observedAt, verifier, checks } = receipt ?? {};
  const inputs = verifier?.inputs;
  if (!subject || !agentId.test(id ?? "") || json(receipt.subject) !== json(subject) ||
      !commit.test(revision ?? "") || revision === subject.source || revision === subject.candidate ||
      receipt.environment !== integrationEnvironment ||
      typeof observedAt !== "string" || !Number.isFinite(Date.parse(observedAt)) ||
      new Date(observedAt).toISOString() !== observedAt || Date.parse(observedAt) > Date.now() ||
      !inputs || !/^sha256:[a-f0-9]{64}$/.test(inputs.image ?? "") ||
      !["lock", "manifest", "recipe", "integration"].every(key => digest.test(inputs[key] ?? "")) ||
      json(inputs.checks) !== json(subject.checks) ||
      json(verifierIdentity({ repository: subject.repository, baseline: revision }, subject.artifact, inputs)) !== json(verifier) ||
      !Array.isArray(checks) || checks.length !== subject.checks.length ||
      !checks.every((check, index) => check && check.check === subject.checks[index] && check.source === revision &&
        check.artifact === subject.artifact && check.verification === verifier.key && typeof check.passed === "boolean" &&
        Number.isSafeInteger(check.elapsedMs) && check.elapsedMs >= 0 &&
        (check.summary === undefined || (typeof check.summary === "string" && check.summary.length <= 700 && !containsPrivateMaterial(check.summary))))) {
    throw new Error("integration_receipt_mismatch");
  }
  return { id, subject, revision, observedAt, environment: integrationEnvironment, verifier, checks,
    passed: checks.every(check => check.passed) };
}
