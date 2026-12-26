// Made-up answers. No request leaves this computer.
import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { photoFields, readProductPhotos } from "../../lib/server/photo-reading";
import { jevReads } from "../../lib/server/photo-reading-jev";
import { blankProfile } from "./profile";

const saree = blankProfile("saree", ["a", "b"]), fields = photoFields(saree, ["a", "b"]);
const says = (picks: Record<string, [string, number]>) => Object.fromEntries(fields.map((f) => { const [choice, p] = picks[f.key] ?? ["cannot_tell", 0.9]; return [f.id, { type: "choice", choice, confidence: p, probabilities: { [choice]: p } }]; }));

test("Jev is used only for the business named in the settings, and only with a key", () => {
  const before = { ...process.env };
  try {
    delete process.env.TYPESAFE_API_KEY; process.env.THREADFLO_JEV_PHOTO_BUSINESS_ID = "shop"; assert.equal(jevReads("shop"), false);
    process.env.TYPESAFE_API_KEY = "test-only"; assert.equal(jevReads("shop"), true); assert.equal(jevReads("other"), false);
    delete process.env.THREADFLO_JEV_PHOTO_BUSINESS_ID; assert.equal(jevReads("shop"), false); assert.equal(jevReads(undefined), false);
  } finally { process.env = before; }
});

test("Jev's answers become the same suggestions; unsure ones are left out and a bad reply is a failure", async () => {
  const before = { fetch: globalThis.fetch, key: process.env.TYPESAFE_API_KEY }; process.env.TYPESAFE_API_KEY = "test-only";
  try {
    const bytes = await sharp({ create: { width: 3000, height: 4000, channels: 3, background: "#7a1f2b" } }).jpeg().toBuffer(), sent: any[] = [];
    let answers: any = says({ "colour.primary": ["maroon", 0.95], "pattern.family": ["floral", 0.6], "motif.family": ["paisley", 0.3] }), model = "jev-1.14.0", status = 200;
    globalThis.fetch = async (url, init) => { sent.push({ url: String(url), ...JSON.parse(String(init?.body)) }); return new Response(JSON.stringify({ model, answers, usage: { input_tokens: 5000 } }), { status }); };
    const read = () => readProductPhotos(["a", "b"].map((assetId) => ({ assetId, bytes })), saree, undefined, "jev"), result: any = await read();
    assert.deepEqual(result.proposal.observations.map((o: any) => [o.attribute_key, o.value, o.confidence_band]), [["colour.primary", "maroon", "medium"], ["pattern.family", ["floral"], "low"]]);
    assert.equal(result.model, "jev-1.14.0"); assert.ok(Math.abs(result.usd - 0.00021) < 1e-9); assert.deepEqual(result.scores["motif.family"], { value: "paisley", score: 0.3 });
    assert.equal(sent.length, 1); assert.match(sent[0].url, /api\.typesafe\.ai/); assert.equal(Object.keys(sent[0].assets).length, 2); assert.equal(Object.keys(sent[0].questions).length, fields.length);
    assert.match(sent[0].questions[fields[0].id].instructions, /recorded it as: saree/);
    const { width, height } = await sharp(Buffer.from(sent[0].assets.photo_1.data_base64, "base64")).metadata(); assert.ok(Math.max(width!, height!) <= 1568);
    answers = says({ "colour.primary": ["tartan", 0.9] }); await assert.rejects(read(), /unusable/);
    answers = says({}); model = "jev-9"; await assert.rejects(read(), /different model/);
    status = 402; await assert.rejects(read(), /402/);
  } finally { globalThis.fetch = before.fetch; if (before.key === undefined) delete process.env.TYPESAFE_API_KEY; else process.env.TYPESAFE_API_KEY = before.key; }
});
