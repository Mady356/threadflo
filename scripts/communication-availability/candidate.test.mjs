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
