import assert from "node:assert/strict";
import test from "node:test";
import { assess, decode, keyFor, requestFor } from "./candidate.mjs";
const pair = { question: "Is teal available?", reply: "Teal is available, navy sold out.", linked: true };
test("a resolved answer cites a literal clause about the variant", async () => {
  const r = await assess(pair, async () => '{"status":"available","excerpt":0}');
  assert.deepEqual(r, { status:"available", evidence:"Teal is available", via:"model" });
});
test("an unresolved reply and a simple direct answer avoid inference", async () => {
  const unused = () => assert.fail("Unexpected inference");
  assert.equal((await assess({ ...pair, linked:false }, unused)).status, "unconfirmed");
  assert.equal((await assess({ ...pair, reply:"Sold out." }, unused)).via, "rule");
});
test("vague or mixed answers go to the model and failures remain observable", async () => {
  for (const reply of ["Yes, let me check.", "Teal in stock but straps sold out."]) {
    await assert.rejects(assess({ ...pair, reply }, async () => { throw new Error("offline"); }), /offline/);
  }
});
test("invalid labels, invented excerpts and extra fields are rejected", () => {
  for (const output of ['{"status":"unavailable","excerpt":12}', '{"status":"unknown","excerpt":0}',
    '{"status":"available","excerpt":0,"extra":1}']) assert.throws(() => decode(pair.reply, output));
});
test("edited text changes the receipt key; repeated input reuses it", () => {
  const key = (text) => keyFor(requestFor(pair.question, text));
  assert.equal(key(pair.reply), key(pair.reply));
  assert.notEqual(key(pair.reply), key("Only navy is available."));
});
import { assessReferent, decodeReferent, referentRequest } from "./referent.mjs";
test("referent: a claim about pickup or another variant cannot settle the requested item", async () => {
  const r = await assessReferent(pair, async () => '{"excerpt":1,"refers_to":"different_colour_or_size","status":"unavailable"}');
  assert.deepEqual(r, { status:"unconfirmed", evidence:"navy sold out.", refersTo:"different_colour_or_size", modelStatus:"unavailable", via:"model" });
  assert.equal(decodeReferent("Pickup is full.", '{"excerpt":0,"refers_to":"pickup_delivery_or_packaging","status":"unavailable"}').status, "unconfirmed");
  assert.equal(decodeReferent(pair.reply, '{"excerpt":0,"refers_to":"requested_item","status":"available"}').status, "available");
});
test("referent: same attribution gate, exact rule and receipt keys separate from the existing reader", async () => {
  const unused = () => assert.fail("Unexpected inference");
  assert.equal((await assessReferent({ ...pair, linked:false }, unused)).via, "unlinked");
  assert.equal((await assessReferent({ ...pair, reply:"Sold out." }, unused)).via, "rule");
  assert.notEqual(keyFor(referentRequest(pair.question, pair.reply)), keyFor(requestFor(pair.question, pair.reply)));
  for (const output of ['{"excerpt":0,"refers_to":"pickup","status":"available"}', '{"excerpt":9,"refers_to":"requested_item","status":"available"}',
    '{"excerpt":0,"status":"available"}']) assert.throws(() => decodeReferent(pair.reply, output));
});
import { createHash } from "node:crypto";
import { checkLabels, evidenceRight, summarize } from "./score-review.mjs";
test("review scorer: rejects labels that are not frozen, named and independent", () => {
  const raw = '{"id":"X1","question":"q","reply":"r"}\n';
  const ok = { cases_sha256: createHash("sha256").update(raw).digest("hex"), reviewer: "R", independent: true,
    labels: [{ id: "X1", status: "available", support: "r" }] };
  assert.equal(checkLabels(ok, raw).length, 1);
  for (const bad of [{ ...ok, cases_sha256: "0" }, { ...ok, reviewer: " " }, { ...ok, independent: false }, { ...ok, labels: [] }])
    assert.throws(() => checkLabels(bad, raw));
});
test("review scorer: counts each error type, needs evidence for a pair, and leaves blank labels unscored", () => {
  const labels = [{ id: "A", status: "unconfirmed", support: "Five Large left" }, { id: "B", status: "available", support: "five left" },
    { id: "C", status: "", ambiguous: true, support: "" }];
  const key = [{ id: "A", pair: "P1" }, { id: "B", pair: "P1" }, { id: "C", pair: "P2" }];
  const rows = [{ id: "A", actual: "available", evidence: "Five Large left.", via: "model", cached: false, ms: 5 },
    { id: "B", actual: "available", evidence: "Yes", via: "model", cached: true, ms: 1 }, { id: "C", actual: "unavailable", evidence: "x", via: "rule" }];
  const s = summarize(labels, key, rows).summary;
  assert.deepEqual([s.scored, s.right, s.rightWithEvidence, s.falseAvailabilityClaims, s.falseStockouts, s.pairsDecisionsAndEvidenceRight,
    s.modelCalls, s.cacheHits, s.exactRule], [2, 1, 0, 1, 0, "0/12", 1, 1, 1]);
  assert.ok(evidenceRight("Yes, five left.", "five left") && !evidenceRight("Yes", "five left"));
});
