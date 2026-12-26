// Made-up answers. No request leaves this computer.
import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { photoFields, readProductPhotos } from "../../lib/server/photo-reading";
import { jevReads } from "../../lib/server/photo-reading-jev";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateSchema } from "../../lib/vision/contracts";
import { photoSchema } from "../../lib/server/photo-reading";
import { cascade, merge, skipped } from "./cascade";
import { claudeReader, claudeSchema } from "./claude";
import { blankProfile } from "./profile";
import { limitSpending, SpendLimit } from "./spend";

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
    assert.equal(result.model, "jev-1.14.0"); assert.deepEqual(result.scores["motif.family"], { value: "paisley", score: 0.3 });
    assert.equal(sent.length, 1); assert.match(sent[0].url, /api\.typesafe\.ai/); assert.equal(Object.keys(sent[0].assets).length, 2); assert.equal(Object.keys(sent[0].questions).length, fields.length);
    assert.match(sent[0].questions[fields[0].id].instructions, /recorded it as: saree/);
    const { width, height } = await sharp(Buffer.from(sent[0].assets.photo_1.data_base64, "base64")).metadata(); assert.ok(Math.max(width!, height!) <= 1568);
    answers = says({ "colour.primary": ["tartan", 0.9] }); await assert.rejects(read(), /unusable/);
    answers = says({}); model = "jev-9"; await assert.rejects(read(), /different model/);
    status = 402; await assert.rejects(read(), /402/);
  } finally { globalThis.fetch = before.fetch; if (before.key === undefined) delete process.env.TYPESAFE_API_KEY; else process.env.TYPESAFE_API_KEY = before.key; }
});

test("Jev first: the deeper model is asked only when main colour is unsure, and only about that", async () => {
  const before = { fetch: globalThis.fetch, jev: process.env.TYPESAFE_API_KEY, open: process.env.OPENAI_API_KEY }; process.env.TYPESAFE_API_KEY = process.env.OPENAI_API_KEY = "test-only";
  try {
    const bytes = await sharp({ create: { width: 400, height: 500, channels: 3, background: "#7a1f2b" } }).jpeg().toBuffer(), asked: string[] = []; let sure = 0.95;
    globalThis.fetch = async (url, init) => {
      if (String(url).includes("typesafe")) return new Response(JSON.stringify({ model: "jev-1.14.0", answers: says({ "colour.primary": ["red", sure], "motif.family": ["paisley", 0.55] }), usage: { input_tokens: 5000 } }));
      asked.push(JSON.parse(String(init?.body)).instructions); const id = /^(d\d+): colour primary/m.exec(asked.at(-1)!)![1];
      return new Response(JSON.stringify({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify({ product_visible: true, category: null, category_photo: null, details: [{ detail: id, values: ["maroon"], photo: 1, clear: true, seen: "maroon body" }] }) }] }] }));
    };
    const read = async () => { const r = await readProductPhotos([{ assetId: "a", bytes }], saree, undefined, "jev_first"); return [r.model, Object.fromEntries(r.proposal.observations.map((o) => [o.attribute_key, o.value]))]; };
    assert.deepEqual(await read(), ["jev-1.14.0", { "colour.primary": "red", "motif.family": ["paisley"] }]); assert.equal(asked.length, 0);
    sure = 0.6; const [model, details] = await read(); assert.match(String(model), /^jev-1\.14\.0\+/); assert.deepEqual(details, { "colour.primary": "maroon", "motif.family": ["paisley"] });
    assert.equal(asked.length, 1); assert.equal(asked[0].match(/^d\d+: /gm)!.length, 1);
  } finally { globalThis.fetch = before.fetch; for (const [k, v] of [["TYPESAFE_API_KEY", before.jev], ["OPENAI_API_KEY", before.open]] as const) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});

test("the cut-off report mixes saved answers, and is judged on photos that did not choose it", () => {
  const files = Array.from({ length: 60 }, (_, i) => `saree ${i}.jpg`), key = "colour.primary", good = (i: number) => i % 3 > 0;
  const scores = Object.fromEntries(files.map((f, i) => [f, { [key]: { value: good(i) ? "red" : "blue", score: good(i) ? 0.92 : 0.65 } }]));
  const people = [Object.fromEntries(files.map((f) => [f, { [key]: ["red", "maroon"] }]))], deeper = Object.fromEntries(files.map((f, i) => [f, { [key]: [i % 10 ? "maroon" : "green"] }]));
  assert.deepEqual(merge(scores, deeper, 0.8)[files[1]], { [key]: ["red"] }); assert.deepEqual(merge(scores, deeper, 0.8)[files[3]], { [key]: ["maroon"] }); assert.equal(skipped(scores, files, 0.8), 40);
  const c = cascade(people, scores, deeper, { [key]: "Main colour" }); assert.equal(c.cutoff, 0.7); assert.ok(c.photos > 10 && c.photos < 50 && c.mixed!.rate >= c.alone.rate);
  assert.deepEqual(merge({ x: { [key]: { value: "cannot_tell", score: 0.9 } } }, { x: { [key]: ["red"] } }, 0.8), { x: {} });
});

test("spending is counted per provider and stops before the limit; an unknown price is refused", async () => {
  const real = globalThis.fetch, folder = mkdtempSync(join(tmpdir(), "photos-")); let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response(JSON.stringify({ usage: { input_tokens: 10_000, output_tokens: 2_000 } })); };
  const { spent, stop } = limitSpending(folder, 0.1), call = (model: string, host = "api.openai.com") => fetch(`https://${host}/v1/x`, { method: "POST", body: JSON.stringify({ model }) });
  try {
    await call("gpt-6.1-terra"); await call("gpt-6.1-terra"); assert.ok(Math.abs(spent.openai - 0.04) < 1e-9);
    await assert.rejects(call("gpt-6.1-terra"), SpendLimit); assert.equal(calls, 2); await call("claude-haiku-5-5", "api.anthropic.com"); assert.ok(Math.abs(spent.anthropic - 0.002) < 1e-9);
    await assert.rejects(call("gpt-99"), /No price/); assert.equal(JSON.parse(readFileSync(join(folder, "spend.json"), "utf8")).openai, spent.openai);
  } finally { stop(); globalThis.fetch = real; }
});

test("Claude gets a schema it accepts, and its answer is still checked against ours", async () => {
  const schema = photoSchema(fields), sent = JSON.stringify(claudeSchema(schema)); assert.doesNotMatch(sent, /maxLength|maxItems|"type":\[/);
  const real = globalThis.fetch, key = process.env.ANTHROPIC_API_KEY; process.env.ANTHROPIC_API_KEY = "test-only"; let stop = "end_turn"; const answer = { product_visible: true, category: null, category_photo: null, details: [] };
  globalThis.fetch = async () => new Response(JSON.stringify({ stop_reason: stop, content: [{ type: "thinking", thinking: "" }, { type: "text", text: JSON.stringify(answer) }] }));
  try { const ask = () => claudeReader("claude-haiku-5-5").ask([Buffer.from("x")], "look", schema); assert.deepEqual(await ask(), answer); validateSchema(answer, schema); stop = "max_tokens"; await assert.rejects(ask(), /stopped early/); }
  finally { globalThis.fetch = real; if (key === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = key; }
});
