// Made-up answers. No request leaves this computer.
import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { photoFields, readProductPhotos } from "../../lib/server/photo-reading";
import { JEV_PHOTO_MODEL, jevQuestions, jevReads, WORK_TOLD } from "../../lib/server/photo-reading-jev";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateSchema } from "../../lib/vision/contracts";
import { photoSchema } from "../../lib/server/photo-reading";
import { readForShop } from "../../lib/server/photo-reading";
import { appendVisual } from "../../lib/smart-capture/profile";
import { photoColour } from "../../lib/threadflo/photo-colour";
import { COLOUR_LINE, colourName, placeOnLine } from "../../lib/threadflo/shop-colours";
import { noteInWords, photoDetails } from "../../lib/threadflo/photo-details";
import { sureness } from "./sureness";
import { claudeReader, claudeSchema } from "./claude";
import { blankProfile } from "./profile";
import { limitSpending, SpendLimit } from "./spend";

const saree = blankProfile("saree", ["a", "b"]), fields = photoFields(saree, ["a", "b"]);
const work = fields.find((f) => f.key === "work.appearance")!, pick = (p: Record<string, number>) => ({ type: "choice", choice: Object.keys(p)[0], confidence: Object.values(p)[0], probabilities: p });
/** One answer to every question. Work is asked twice, so it is answered twice. */
const says = (picks: Record<string, [string, number]>) => Object.fromEntries(fields.flatMap((f) => { const [choice, p] = picks[f.key] ?? ["cannot_tell", 0.9], answer = pick({ [choice]: p }); return [[f.id, answer], ...(f === work ? [[`${f.id}_again`, answer]] : [])]; }));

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
    let answers: any = says({ "colour.primary": ["maroon", 0.95], "pattern.family": ["floral", 0.6], "motif.family": ["paisley", 0.3] }), model = JEV_PHOTO_MODEL, status = 200;
    globalThis.fetch = async (url, init) => { sent.push({ url: String(url), ...JSON.parse(String(init?.body)) }); return new Response(JSON.stringify({ model, answers, usage: { input_tokens: 5000 } }), { status }); };
    const read = () => readProductPhotos(["a", "b"].map((assetId) => ({ assetId, bytes })), saree, undefined, "jev"), result: any = await read();
    assert.deepEqual(result.proposal.observations.map((o: any) => [o.attribute_key, o.value, o.confidence_band]), [["colour.primary", "maroon", "medium"], ["pattern.family", ["floral"], "low"]]);
    assert.equal(result.model, JEV_PHOTO_MODEL); assert.deepEqual(result.scores["motif.family"], { value: "paisley", score: 0.3 });
    assert.equal(sent.length, 1); assert.match(sent[0].url, /api\.typesafe\.ai/); assert.equal(Object.keys(sent[0].assets).length, 2); assert.equal(Object.keys(sent[0].questions).length, fields.length + 1);
    assert.match(sent[0].questions[fields[0].id].instructions, /recorded it as: saree/);
    const { width, height } = await sharp(Buffer.from(sent[0].assets.photo_1.data_base64, "base64")).metadata(); assert.ok(Math.max(width!, height!) <= 1568);
    answers = says({ "colour.primary": ["tartan", 0.9] }); await assert.rejects(read(), /unusable/);
    answers = says({}); model = "jev-9"; await assert.rejects(read(), /different model/);
    status = 402; await assert.rejects(read(), /402/);
  } finally { globalThis.fetch = before.fetch; if (before.key === undefined) delete process.env.TYPESAFE_API_KEY; else process.env.TYPESAFE_API_KEY = before.key; }
});

test("a sure colour is one suggestion; an unsure one becomes a short choice for staff, best guess first", async () => {
  const before = { fetch: globalThis.fetch, key: process.env.TYPESAFE_API_KEY }; process.env.TYPESAFE_API_KEY = "test-only";
  try {
    const bytes = await sharp({ create: { width: 400, height: 500, channels: 3, background: "#7a1f2b" } }).jpeg().toBuffer(); let spread: Record<string, number> = { maroon: 0.9, red: 0.1 };
    globalThis.fetch = async () => { const answers: any = says({}), choice = Object.keys(spread)[0]; answers[fields.find((f) => f.key === "colour.primary")!.id] = { type: "choice", choice, confidence: spread[choice], probabilities: spread }; return new Response(JSON.stringify({ model: JEV_PHOTO_MODEL, answers })); };
    const shown = async () => { const { proposal, model } = await readProductPhotos([{ assetId: "a", bytes }], saree, undefined, "jev"); return photoColour(appendVisual(saree, proposal, { id: "run", model, assetIds: ["a"], at: "2026-12-26T00:00:00.000Z" }), "a"); };
    assert.deepEqual(await shown(), { sure: true, colours: ["Maroon"] });
    spread = { maroon: 0.45, gold_tone: 0.01, pink: 0.2, red: 0.3, other: 0.03, cannot_tell: 0.01 }; assert.deepEqual(await shown(), { sure: false, colours: ["Maroon", "Red", "Pink"] });
    // Unable to tell, but not certain of that either: staff still get the likely colours.
    spread = { cannot_tell: 0.4, gold_tone: 0.35, beige: 0.25 }; assert.deepEqual(await shown(), { sure: false, colours: ["Gold", "Beige"] });
    spread = { cannot_tell: 0.97, red: 0.03 }; assert.equal(await shown(), null); assert.equal(photoColour(saree, "a"), null);
  } finally { globalThis.fetch = before.fetch; if (before.key === undefined) delete process.env.TYPESAFE_API_KEY; else process.env.TYPESAFE_API_KEY = before.key; }
});

test("Jev also suggests the work and the other colours: up to three likely ones, never the main colour again", async () => {
  const before = { fetch: globalThis.fetch, key: process.env.TYPESAFE_API_KEY }; process.env.TYPESAFE_API_KEY = "test-only";
  try {
    const bytes = await sharp({ create: { width: 400, height: 500, channels: 3, background: "#7a1f2b" } }).jpeg().toBuffer(); let sent: any, spread: Record<string, Record<string, number>> = {};
    globalThis.fetch = async (_, init) => { sent = JSON.parse(String(init?.body)); const answers: any = says({ "colour.primary": ["red", 0.9] }); for (const [key, p] of Object.entries(spread)) answers[fields.find((f) => f.key === key)!.id] = pick(p); if (spread["work.appearance"]) answers[`${work.id}_again`] = pick(spread["work.appearance"]); return new Response(JSON.stringify({ model: JEV_PHOTO_MODEL, answers })); };
    const read = async () => { const { proposal, model } = await readProductPhotos([{ assetId: "a", bytes }], saree, undefined, "jev"), profile = appendVisual(saree, proposal, { id: "run", model, assetIds: ["a"], at: "2026-12-26T00:00:00.000Z" }); return { shown: photoDetails(profile, "a"), said: Object.fromEntries(profile.observations.map((o) => [o.attribute_key, o])) }; };
    spread = { "colour.secondary": { red: 0.5, gold_tone: 0.3, green: 0.12, pink: 0.05 }, "work.appearance": { embroidery_like: 0.4, metallic_thread_like: 0.25, woven_pattern_like: 0.15, print_like: 0.12, other: 0.08 } };
    let { shown, said } = await read(); assert.deepEqual(shown, { work: ["Embroidery", "Zari look", "Woven"], otherColours: ["Gold", "Green"] });
    // On the item's own page the unsure guess is one suggestion with a note, never three claims at once.
    assert.deepEqual([said["work.appearance"].value, said["work.appearance"].confidence_band], [["embroidery_like"], "low"]); assert.equal(noteInWords(said["work.appearance"].raw_text!), "Not sure. Could be: Embroidery, Zari look, Woven"); assert.equal(noteInWords("Label says 80_20"), "Label says 80_20");
    spread = { "colour.secondary": { cannot_tell: 0.95, gold_tone: 0.05 }, "work.appearance": { mirror_like: 0.92, bead_like: 0.05 } };
    ({ shown, said } = await read()); assert.deepEqual(shown, { work: ["Mirror work"], otherColours: [] }); assert.equal(said["work.appearance"].confidence_band, "medium"); assert.ok(!said["colour.secondary"]);
    const asks = Object.entries(sent.questions as Record<string, { instructions: string }>).filter(([, q]) => /Do NOT give the main colour/.test(q.instructions)).map(([id]) => fields.find((f) => f.id === id)!.key); assert.deepEqual(asks, ["colour.secondary"]);
  } finally { globalThis.fetch = before.fetch; if (before.key === undefined) delete process.env.TYPESAFE_API_KEY; else process.env.TYPESAFE_API_KEY = before.key; }
});

test("work is asked two ways and the scores are averaged, so one wording's habit does not hide the right kind", async () => {
  const before = { fetch: globalThis.fetch, key: process.env.TYPESAFE_API_KEY }; process.env.TYPESAFE_API_KEY = "test-only";
  try {
    const bytes = await sharp({ create: { width: 400, height: 500, channels: 3, background: "#7a1f2b" } }).jpeg().toBuffer(); let first: Record<string, number> = {}, second: Record<string, number> | null = null;
    globalThis.fetch = async () => { const answers: any = says({ "colour.primary": ["red", 0.9] }); answers[work.id] = pick(first); if (second) answers[`${work.id}_again`] = pick(second); else delete answers[`${work.id}_again`]; return new Response(JSON.stringify({ model: JEV_PHOTO_MODEL, answers })); };
    const read = async () => { const { proposal, model, scores } = await readProductPhotos([{ assetId: "a", bytes }], saree, undefined, "jev") as any; return { work: photoDetails(appendVisual(saree, proposal, { id: "run", model, assetIds: ["a"], at: "2027-01-02T00:00:00.000Z" }), "a").work, ...scores["work.appearance"] }; };
    // Asked once, zari would be left out at 6%.
    first = { woven_pattern_like: 0.84, metallic_thread_like: 0.06, print_like: 0.1 }; second = { metallic_thread_like: 0.7, woven_pattern_like: 0.3 };
    let seen = await read(); assert.deepEqual(seen.work, ["Woven", "Zari look"]); assert.equal(seen.value, "woven_pattern_like"); assert.ok(Math.abs(seen.score - 0.57) < 1e-9);
    // Sure only when both ways agree.
    first = { embroidery_like: 0.95, print_like: 0.05 }; second = { embroidery_like: 0.55, print_like: 0.45 }; seen = await read(); assert.deepEqual(seen.work, ["Embroidery", "Print"]); assert.ok(Math.abs(seen.score - 0.75) < 1e-9);
    // Neither can tell: nothing is suggested.
    first = second = { cannot_tell: 0.96, print_like: 0.04 }; assert.deepEqual((await read()).work, []);
    second = null; await assert.rejects(read(), /unusable/); second = { tartan: 1 }; await assert.rejects(read(), /unusable/);
  } finally { globalThis.fetch = before.fetch; if (before.key === undefined) delete process.env.TYPESAFE_API_KEY; else process.env.TYPESAFE_API_KEY = before.key; }
});

test("only work is asked twice, every kind is explained, and a part is named when the item has several", () => {
  const sent = jevQuestions(fields, "saree") as Record<string, { instructions: string; criteria: Record<string, string> }>, second = sent[`${work.id}_again`];
  assert.deepEqual(Object.keys(sent).filter((id) => !fields.some((f) => f.id === id)), [`${work.id}_again`]);
  assert.deepEqual(Object.keys(WORK_TOLD).sort(), [...work.values].sort()); assert.deepEqual(Object.keys(second.criteria), [...work.values, "cannot_tell"]); assert.equal(second.criteria.mirror_like, WORK_TOLD.mirror_like);
  assert.match(second.instructions, /recorded it as: saree/); assert.doesNotMatch(second.instructions, /Look only at/);
  const blouse = { ...work, id: "d90", part: "Blouse (blouse)", target: { component_id: "blouse", region_id: null } }, both = jevQuestions([...fields, blouse], "saree") as typeof sent;
  assert.match(both.d90_again.instructions, /Look only at the Blouse \(blouse\)\./); assert.match(both[`${work.id}_again`].instructions, /Look only at the saree \(saree\)\./);
});

test("when Jev does not answer, the usual reader does; other shops never reach Jev", async () => {
  const before = { ...process.env }, real = globalThis.fetch, warn = console.warn, went: string[] = []; console.warn = () => {};
  Object.assign(process.env, { TYPESAFE_API_KEY: "test-only", OPENAI_API_KEY: "test-only", THREADFLO_JEV_PHOTO_BUSINESS_ID: "shop" });
  try {
    const bytes = await sharp({ create: { width: 400, height: 500, channels: 3, background: "#7a1f2b" } }).jpeg().toBuffer(); let up = true;
    globalThis.fetch = async (url) => {
      const jev = String(url).includes("typesafe"); went.push(jev ? "jev" : "usual"); if (jev) return new Response(JSON.stringify({ model: JEV_PHOTO_MODEL, answers: says({ "colour.primary": ["red", 0.9] }) }), { status: up ? 200 : 503 });
      return new Response(JSON.stringify({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify({ product_visible: true, category: null, category_photo: null, details: [] }) }] }] }));
    };
    const read = (shop: string) => readForShop(shop, [{ assetId: "a", bytes }], saree);
    assert.equal((await read("shop")).model, JEV_PHOTO_MODEL); up = false; assert.notEqual((await read("shop")).model, JEV_PHOTO_MODEL); await read("other"); assert.deepEqual(went, ["jev", "jev", "usual", "usual"]);
  } finally { process.env = before; globalThis.fetch = real; console.warn = warn; }
});

test("the report separates sure answers from the ones staff are asked about", () => {
  const k = "colour.primary", text = sureness([{ a: { [k]: ["red"] }, b: { [k]: ["blue"] }, c: { [k]: ["pink"] } }], { a: { [k]: { value: "red", score: 0.9 } }, b: { [k]: { value: "teal", score: 0.5, choices: ["teal", "blue"] } }, c: { [k]: { value: "pink", score: 0.6, choices: ["pink"] } } });
  assert.match(text, /0\.7 or more: right 1 of 1/); assert.match(text, /asked on 2 of 3.*first choice is right on 1 of 2.*one of the choices on 2 of 2/);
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

test("the colour line holds every colour the reader can give, once, so any guess has a place on it", () => {
  const known = fields.find((f) => f.key === "colour.primary")!.values.filter((v: string) => v !== "other" && v !== "cannot_tell").map(colourName);
  assert.deepEqual(COLOUR_LINE.map((c) => c.value).sort(), [...known].sort());
  assert.equal(placeOnLine(" maroon "), COLOUR_LINE.findIndex((c) => c.value === "Maroon")); assert.equal(placeOnLine("As per photo"), -1);
});
