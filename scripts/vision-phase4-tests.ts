import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { canDecide, identityView, motifIdentitiesEnabled, resolveIdentity, suggestIdentities } from "../lib/vision/motif-identities";
import { syntheticIdentityCatalogue } from "../lib/vision/motif-identity-fixture";

async function main() {
  delete process.env.THREADFLO_MOTIF_IDENTITIES;
  assert.equal(motifIdentitiesEnabled(), false);
  process.env.THREADFLO_MOTIF_GALLERY = "1";
  assert.equal(motifIdentitiesEnabled(), false);
  delete process.env.THREADFLO_MOTIF_GALLERY;
  console.log("PASS Phase 4 flag is off by default and separate from the gallery flag");

  assert.equal(canDecide("purchase", "propose"), true);
  assert.equal(canDecide("purchase", "associate", "proposed"), true);
  assert.equal(canDecide("purchase", "associate", "accepted"), false);
  assert.equal(canDecide("purchase", "merge"), false);
  assert.equal(canDecide("manager", "split"), true);
  assert.equal(canDecide("sales", "propose"), false);
  assert.equal(canDecide("viewer", "associate", "rejected"), false);
  console.log("PASS reviewers propose; owners, admins and managers confirm, accept, merge and split");

  const catalogue = syntheticIdentityCatalogue();
  const historical = resolveIdentity(catalogue.identities, "x");
  assert.equal(historical?.canonical.id, "y");
  assert.deepEqual(historical?.path, ["x", "y"]);
  assert.equal(historical?.historical, true);
  assert.equal(resolveIdentity(catalogue.identities, "missing"), null);
  const looped = catalogue.identities.map(identity => identity.id === "y" ? { ...identity, status: "merged" as const, canonical_id: "x" } : identity);
  assert.equal(resolveIdentity(looped, "x"), null);
  console.log("PASS merged UUIDs resolve to the survivor and a corrupt cycle resolves to nothing");

  const view = identityView(catalogue, "x");
  assert.ok(view);
  assert.equal(view.identity.id, "y");
  assert.deepEqual(view.mergedIdentityIds, ["x"]);
  assert.equal(view.acceptedCount, 3);
  assert.deepEqual(view.representative.map(item => item.reference_id).sort(), ["a", "b", "c"]);
  assert.equal(view.needsReview.length, 1);
  assert.equal(view.aliases.includes("Synthetic mor"), true);
  assert.equal(view.structural[0].kind, "identity_merged");
  assert.equal(identityView(catalogue, "z")?.acceptedCount, 0);
  console.log("PASS identity view counts current accepted crops, flags ineligible evidence, and shows merge history");

  const suggested = suggestIdentities(catalogue, [{ referenceId: "c", cosine: 0.99 }, { referenceId: "a", cosine: 0.98 }, { referenceId: "e", cosine: 0.97 }, { referenceId: "f", cosine: 0.96 }]);
  assert.deepEqual(suggested.map(item => item.identityId), ["y"]);
  assert.equal(suggested[0].identityAccepted, false);
  assert.equal(suggested[0].scoreInterpretation, "uncalibrated_ranking");
  assert.equal(JSON.stringify(catalogue).includes("0.99"), false);
  console.log("PASS suggestions only point at confirmed identities and never accept anything");

  const server = await readFile(new URL("../lib/server/motif-identities.ts", import.meta.url), "utf8");
  const domain = await readFile(new URL("../lib/vision/motif-identities.ts", import.meta.url), "utf8");
  const page = await readFile(new URL("../components/vision/motif-identities/MotifIdentities.tsx", import.meta.url), "utf8");
  for (const source of [server, domain, page]) {
    assert.equal(/from\(["'](products|purchases|sales|stock|inventory)/.test(source), false);
    assert.equal(/attributesAccepted|motifIdentityAccepted\s*[:=]\s*true/.test(source), false);
  }
  // The only score path is the read-only suggestion; no decision body carries a score.
  assert.equal(/cosine/.test(server.slice(server.indexOf("export async function decideMotifIdentity"), server.indexOf("export async function suggestMotifIdentities"))), false);
  assert.equal(/decide_motif_identity/.test(server.slice(server.indexOf("export async function suggestMotifIdentities"))), false);
  console.log("PASS no operational writes and no score reaches an identity decision");
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
