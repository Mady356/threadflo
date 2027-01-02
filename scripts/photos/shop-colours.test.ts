// Made-up shops, colours and answers. No request leaves this computer.
import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { photoFields, readForShop, readProductPhotos } from "../../lib/server/photo-reading";
import { JEV_PHOTO_MODEL } from "../../lib/server/photo-reading-jev";
import { shopColours } from "../../lib/server/shop-colours";
import { appendVisual } from "../../lib/smart-capture/profile";
import { photoColour } from "../../lib/threadflo/photo-colour";
import { noteInWords, photoDetails } from "../../lib/threadflo/photo-details";
import { COLOUR_LINE, COLOUR_WORDS, inShopWords, knownColour, lineOf, placeOnLine, shopWords, valueOf, type SavedColour } from "../../lib/threadflo/shop-colours";
import { sureness } from "./sureness";
import { blankProfile } from "./profile";

const saree = blankProfile("saree", ["a"]), fields = photoFields(saree, ["a"]), values = fields.find((f) => f.key === "colour.primary")!.values, idOf = (key: string) => fields.find((f) => f.key === key)!.id;
/** One item per colour given, as the shop typed it. */
const items = (...colours: (string | null)[]): SavedColour[] => colours.map((colour, n) => ({ item: `item ${n}`, colour }));
const times = (n: number, colour: string) => Array.from({ length: n }, () => colour);
const PLAIN = ["White", "Gold", "Yellow", "Orange", "Brown", "Red", "Pink", "Purple", "Blue", "Green", "Black", "Grey"];

test("a shop's words are used only once 25 items have a colour the app knows, and each item counts once", () => {
  assert.equal(shopWords(items(...times(24, "Rani"))), null); assert.ok(shopWords(items(...times(25, "Rani")))); assert.equal(shopWords([]), null);
  assert.equal(shopWords(items(...times(24, "Rani"), ...times(40, "As per photo"), "", null, "C-12", "Red/Gold")), null, "codes, blanks and two colours in one are not colour words");
  assert.equal(shopWords(times(60, "Rani").map((colour) => ({ item: "one design, sixty pieces", colour }))), null);
});

test("the list is the shop's own words in its own spelling, with the plain colours always there", () => {
  const words = shopWords(items(...times(5, "RANI"), ...times(4, "Rani #2 (new stock)"), ...times(4, "rani-2"), ...times(2, "Rani pink"), ...times(8, "golden"), "Gold", ...times(4, " off  White "), "off-white", ...times(3, "Wine"), "Multi"))!;
  assert.deepEqual(words, ["White", "Off white", "Golden", "Yellow", "Orange", "Brown", "Wine", "Red", "Rani", "Pink", "Purple", "Blue", "Green", "Black", "Grey"]);
  for (const unused of ["Teal", "Beige", "Mustard", "Copper", "Silver", "Multicolour"]) assert.ok(!words.includes(unused), unused);
  assert.deepEqual(shopWords(items(...times(30, "Red"))), PLAIN);
  const many = COLOUR_LINE.map((c) => c.value).concat("Wine", "Rani", "Firozi", "Pista", "Olive", "Rust", "Onion", "Mauve", "Lemon", "Gajri", "Sky blue", "Bottle green", "Royal blue");
  const most = shopWords(items(...many, ...times(3, "Pista"), ...times(2, "Rust")))!; assert.equal(most.length, 24); assert.ok(most.includes("Pista") && most.includes("Rust"));
});

test("every word means one of the reader's own values, and no spelling means two things", () => {
  const ours = values.filter((v) => v !== "other"); assert.deepEqual(COLOUR_LINE.map((c) => valueOf(c.value)).sort(), [...ours].sort());
  const said = COLOUR_WORDS.flatMap(([word, , , , also]) => [word.toLowerCase(), ...(also?.split(", ") ?? [])]); assert.deepEqual(said.filter((word, n) => said.indexOf(word) !== n), []); assert.ok(COLOUR_WORDS.every(([, value, , told]) => ours.includes(value) && told.endsWith(".")));
  for (const [word, value] of [["Rani", "pink"], ["rani colour", "pink"], ["OFF-WHITE", "ivory"], ["Golden", "gold_tone"], ["wine", "maroon"], ["Firozi", "blue"], ["Mehendi", "green"], ["Multi colour", "multicolour"]]) assert.equal(valueOf(word), value, word);
  for (const word of COLOUR_LINE) assert.ok(knownColour(word.value)); for (const no of ["", "  ", "S/12", "As per photo", "Red/Gold"]) assert.equal(knownColour(no), false, no);
  assert.equal(valueOf("gold_tone"), "gold_tone");
});

test("the line shows the shop's words in the same order, and a colour it lacks opens at its closest neighbour", () => {
  const words = shopWords(items(...times(20, "Rani"), ...times(5, "Golden"), ...times(3, "Wine")))!, line = lineOf(words), at = (colour: string) => line[placeOnLine(colour, line)].value;
  assert.deepEqual(line.map((c) => c.value), [...words, "Multicolour"]); assert.equal(line.at(-1)!.label, "Many"); assert.ok(line.every((c) => c.swatch.startsWith("#") || c.swatch.startsWith("linear")));
  assert.deepEqual([at("Gold"), at("rani pink"), at("Maroon"), at("Teal"), at("Ivory"), at("Lavender")], ["Golden", "Rani", "Wine", "Blue", "White", "Purple"]);
  assert.equal(placeOnLine("As per photo", line), -1); assert.equal(lineOf(null), COLOUR_LINE); assert.equal(COLOUR_LINE.length, 23); assert.equal(COLOUR_LINE[placeOnLine("Rani")].value, "Pink");
  assert.deepEqual([inShopWords("gold_tone", words), inShopWords("maroon", words), inShopWords("pink", words), inShopWords("silver_tone", words), inShopWords("gold_tone")], ["Golden", "Maroon", "Pink", "Silver", "Gold"], "only the same colour is put in the shop's spelling");
});

test("Jev chooses the main colour from the shop's words; the item still gets one of the app's own values", async () => {
  const before = { ...process.env }, real = globalThis.fetch; process.env.TYPESAFE_API_KEY = "test-only";
  try {
    const bytes = await sharp({ create: { width: 400, height: 500, channels: 3, background: "#7a1f2b" } }).jpeg().toBuffer(), words = shopWords(items(...times(20, "Rani"), ...times(5, "Golden"), ...times(3, "Wine")))!;
    let sent: any, main: Record<string, number> = {}, second: Record<string, number> = {};
    globalThis.fetch = async (_, init) => {
      sent = JSON.parse(String(init?.body)); const said = (p: Record<string, number>) => ({ type: "choice", choice: Object.keys(p)[0], confidence: Object.values(p)[0], probabilities: p });
      return new Response(JSON.stringify({ model: JEV_PHOTO_MODEL, answers: Object.fromEntries(Object.keys(sent.questions).map((id) => [id, said(id === idOf("colour.primary") ? main : id === idOf("colour.secondary") ? second : { cannot_tell: 1 })])) }));
    };
    const read = async () => { const { proposal, model, ...more } = await readProductPhotos([{ assetId: "a", bytes }], saree, undefined, "jev", words), profile = appendVisual(saree, proposal, { id: "run", model, assetIds: ["a"], at: "2026-12-26T00:00:00.000Z" }); return { profile, more: more as any, item: profile.observations.find((o) => o.attribute_key === "colour.primary")! }; };
    main = { Wine: 0.9, Red: 0.1 }; second = { maroon: 0.5, gold_tone: 0.3, green: 0.2 };
    let { profile, item, more } = await read();
    assert.deepEqual([item.value, item.raw_text], ["maroon", "Looks like: Wine"]); assert.deepEqual(photoColour(profile, "a", words), { sure: true, colours: ["Wine"] });
    assert.deepEqual(photoDetails(profile, "a", words).otherColours, ["Golden", "Green"], "the main colour is not offered again, and gold is spelled the shop's way");
    assert.deepEqual(Object.keys(sent.questions[idOf("colour.primary")].criteria), [...words, "multicolour", "other", "cannot_tell"]); assert.match(sent.questions[idOf("colour.primary")].instructions, /shop's own colour names/); assert.match(sent.questions[idOf("colour.primary")].criteria.Rani, /magenta/);
    assert.ok("teal" in sent.questions[idOf("colour.secondary")].criteria, "the other questions keep the app's own values");
    main = { Rani: 0.45, Wine: 0.3, Pink: 0.2, Red: 0.05 }; ({ profile, item, more } = await read());
    assert.deepEqual([item.value, item.raw_text, item.confidence_band], ["pink", "Not sure. Could be: Rani, Wine, Pink", "low"]); assert.equal(noteInWords(item.raw_text!), item.raw_text);
    assert.deepEqual(photoColour(profile, "a", words), { sure: false, colours: ["Rani", "Wine", "Pink"] });
    assert.match(sureness([{ x: { "colour.primary": ["maroon"] } }], { x: more.scores }), /one of the choices on 1 of 1/, "scored against the app's own values");
    main = { multicolour: 0.9 }; ({ profile } = await read()); assert.deepEqual(photoColour(profile, "a", words), { sure: true, colours: ["Multicolour"] });
    main = { Teal: 0.9 }; await assert.rejects(read(), /unusable/, "a word that was not offered is not an answer");
  } finally { process.env = before; globalThis.fetch = real; }
});

test("the words come from this shop's own items only; without them, or for other shops, nothing changes", async () => {
  const before = { ...process.env }, real = globalThis.fetch, warn = console.warn, asked: URL[] = []; console.warn = () => {};
  Object.assign(process.env, { NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:59999", SUPABASE_SERVICE_ROLE_KEY: "test-only", NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-only", TYPESAFE_API_KEY: "test-only", OPENAI_API_KEY: "test-only", THREADFLO_JEV_PHOTO_BUSINESS_ID: "shop" });
  try {
    const bytes = await sharp({ create: { width: 400, height: 500, channels: 3, background: "#7a1f2b" } }).jpeg().toBuffer(), json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
    const rows: Record<string, unknown[]> = { company_entities: [{ id: "branch-1" }, { id: "branch-2" }], inventory_units: items(...times(20, "Rani")), products: items(...times(20, "Rani"), ...times(5, "Wine")) }; let down = "", choices: string[] = [];
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input)); asked.push(url);
      if (url.hostname === "api.typesafe.ai") { const { questions } = JSON.parse(String(init?.body)); choices = Object.keys(questions[idOf("colour.primary")].criteria); return json({ model: JEV_PHOTO_MODEL, answers: Object.fromEntries(Object.keys(questions).map((id) => [id, { type: "choice", choice: "cannot_tell", confidence: 1, probabilities: { cannot_tell: 1 } }])) }); }
      if (url.hostname === "api.openai.com") return json({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify({ product_visible: true, category: null, category_photo: null, details: [] }) }] }] });
      const table = url.pathname.split("/").at(-1)!; return table === down ? json({ message: "down" }, 500) : json(rows[table]);
    };
    const words = await shopColours("group-1"); assert.ok(words?.includes("Rani") && words.includes("Wine") && !words.includes("Teal"));
    const [branches, pieces, products] = asked.map((url) => url.searchParams);
    assert.equal(branches.get("business_group_id"), "eq.group-1"); assert.equal(pieces.get("company_entity_id"), "in.(branch-1,branch-2)"); assert.equal(products.get("business_group_id"), "eq.group-1");
    for (const read of [pieces, products]) assert.deepEqual([read.get("limit"), read.get("order")], ["1000", "created_at.desc"]);
    for (down of ["company_entities", "inventory_units", "products"]) assert.equal(await shopColours("group-1"), null, `${down} cannot be read`); down = "";
    const load = () => shopColours("group-1"); await readForShop("shop", [{ assetId: "a", bytes }], saree, undefined, load); assert.ok(choices.includes("Rani"));
    down = "products"; await readForShop("shop", [{ assetId: "a", bytes }], saree, undefined, load); assert.ok(choices.includes("teal") && !choices.includes("Rani"), "Jev still reads, with the app's own list");
    let loaded = 0; asked.length = 0; await readForShop("another shop", [{ assetId: "a", bytes }], saree, undefined, async () => { loaded++; return words; }); assert.equal(loaded, 0); assert.ok(asked.every((url) => url.hostname === "api.openai.com"));
  } finally { process.env = before; globalThis.fetch = real; console.warn = warn; }
});
