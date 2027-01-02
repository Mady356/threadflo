// npm run test:photo-search. The real SQL, pgvector and the real Supabase client, on an in-process Postgres. Every name and
// photo is made up, and no provider is called: the "sample" fingerprint stands in for the model.
import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
import { choices, closeness, colourOf, groupAsks, likelyColour, likeness, matches, narrowed, NO_WISH, PHOTO_MOST, placeWords, priceSteps, ranked, readFrom, requestText, sameDesign, shown, summary, swatchOf, wishFrom, wishWords, type Piece, type Wish } from "../../lib/photo-search/model";
import { photoSearchNamed, photoSearchOn, photoSearchReader } from "../../lib/photo-search/release";
import type { OperationalActor } from "../../lib/server/operational/authz";
import { fingerprinter, NotAPhoto, photoForPrint, printsOf, SAMPLE, unit, vectorText, type Fingerprinter } from "../../lib/server/photo-fingerprint";
import { askedLately, checkPiece, findFromPhoto, likePiece, preparePhotos, saidAsk } from "../../lib/server/photo-search";
import { serve, type Stand } from "../picks/rest";
import { report, score } from "./alike";
import { BARE, DESIGN, HELPER, KURTA, LEHENGA, MUSTARD, OWNER, RED as RED_DUPATTA, SELLER } from "../picks/shop";
import { base64, BLUE, BUTTI_RED, CHECK_PINK, ELSEWHERE, FLOOR, GREEN, GROUP, id, IVORY, LEHERIYA, LEHERIYA_BLUE, LEHERIYA_GREEN, LEHERIYA_RED, MAIN, NOT_OURS, ONE_IVORY, ONE_PHOTO, ONE_PINK, OTHER, photoShop, picture, RED, SECOND, SHOP, SOLD_OUT, STORE } from "./shop";

const actor = (userId: string, role: OperationalActor["role"], business = SHOP, group = GROUP): OperationalActor => ({ userId, businessId: business, businessGroupId: group, role, isDemo: false });
const owner = actor(OWNER, "owner"), seller = actor(SELLER, "sales"), helper = actor(HELPER, "sales"), branch = { id: MAIN, name: "Kesar Lane" }, second = { id: SECOND, name: "Second shop" };
const client = (s: Stand): any => createClient("http://photo.test", "service", { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: (input, init) => serve(s, new Request(input as string, init)) } });
const refuses = (work: Promise<unknown>, status: number, words: RegExp) => assert.rejects(work, (e: any) => { assert.equal(e.status, status, e.message); assert.match(e.message, words); return true; });
const cosine = (a: number[], b: number[]) => a.reduce((sum, v, i) => sum + v * b[i], 0);
/** A shop whose photos are ready to search. */
async function ready() { const s = await photoShop(), db = client(s); await preparePhotos(owner, branch, 0, db, SAMPLE); return { s, db, sql: s.sql }; }
const photoOf = async (pattern: Parameters<typeof picture>[0], colour: Parameters<typeof picture>[1], shift = 20) => base64(await picture(pattern, colour, shift));
const piece = (more: Partial<Piece>): Piece => ({ id: "a", design: "a", name: "Saree", kind: "Sarees", colour: "", fabric: "", work: [], price: 1000, here: 1, elsewhere: 0, photo: null, near: 0.5, shape: 0.5, ...more });

test("off for everyone unless a business is named and a model is chosen", () => {
  assert.equal(photoSearchNamed(SHOP, undefined), false); assert.equal(photoSearchNamed(SHOP, "all"), false); assert.equal(photoSearchNamed("", ""), false); assert.equal(photoSearchNamed(SHOP, ` ${OTHER}, ${SHOP.toUpperCase()} `), true);
  assert.equal(photoSearchOn(SHOP, { THREADFLO_PHOTO_SEARCH: SHOP }), false, "a named business still needs a model");
  assert.equal(photoSearchOn(SHOP, { THREADFLO_PHOTO_SEARCH: SHOP, THREADFLO_PHOTO_FINGERPRINT: "gemini" }), false, "and the model needs its key");
  assert.equal(photoSearchOn(SHOP, { THREADFLO_PHOTO_SEARCH: SHOP, THREADFLO_PHOTO_FINGERPRINT: "gemini", GEMINI_API_KEY: "k" }), true);
  assert.equal(photoSearchOn(OTHER, { THREADFLO_PHOTO_SEARCH: SHOP, THREADFLO_PHOTO_FINGERPRINT: "gemini", GEMINI_API_KEY: "k" }), false);
  assert.equal(fingerprinter({ THREADFLO_PHOTO_FINGERPRINT: "sample" })?.model, SAMPLE.model); assert.equal(fingerprinter({ THREADFLO_PHOTO_FINGERPRINT: "sample", VERCEL_ENV: "production" }), null, "the stand-in never answers for a real shop");
  assert.equal(fingerprinter({ THREADFLO_PHOTO_FINGERPRINT: "voyage", GEMINI_API_KEY: "k" }), null); assert.equal(fingerprinter({ THREADFLO_PHOTO_FINGERPRINT: "something-else", GEMINI_API_KEY: "k" }), null);
  // The privacy page names who reads the photos only once a business has it, and says nothing for the stand-in.
  assert.equal(photoSearchReader({}), null); assert.equal(photoSearchReader({ THREADFLO_PHOTO_FINGERPRINT: "gemini", GEMINI_API_KEY: "k", THREADFLO_PHOTO_SEARCH: " , " }), null); assert.equal(photoSearchReader({ THREADFLO_PHOTO_SEARCH: SHOP, THREADFLO_PHOTO_FINGERPRINT: "gemini" }), null);
  assert.equal(photoSearchReader({ THREADFLO_PHOTO_SEARCH: SHOP, THREADFLO_PHOTO_FINGERPRINT: "gemini", GEMINI_API_KEY: "k" }), "Google"); assert.equal(photoSearchReader({ THREADFLO_PHOTO_SEARCH: SHOP, THREADFLO_PHOTO_FINGERPRINT: "voyage", VOYAGE_API_KEY: "k" }), "Voyage AI"); assert.equal(photoSearchReader({ THREADFLO_PHOTO_SEARCH: SHOP, THREADFLO_PHOTO_FINGERPRINT: "sample" }), "");
});

test("each provider is asked the way its documentation says, and a bad answer is refused", async () => {
  const jpeg = await picture("plain", RED, 0, 40, 40), sent: { url: string; init: RequestInit }[] = [];
  const answers = (body: unknown, status = 200): typeof fetch => async (url, init) => { sent.push({ url: String(url), init: init! }); return new Response(JSON.stringify(body), { status }); };
  const values = (n: number) => Array.from({ length: n }, (_, i) => (i % 7) - 3);
  const gemini = fingerprinter({ THREADFLO_PHOTO_FINGERPRINT: "Gemini", GEMINI_API_KEY: " g-key " }, answers({ embedding: { values: values(768) } }))!, made = await gemini.make(jpeg);
  assert.equal(sent[0].url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:embedContent"); assert.equal((sent[0].init.headers as any)["x-goog-api-key"], "g-key");
  const asked = JSON.parse(String(sent[0].init.body)); assert.deepEqual(Object.keys(asked), ["content", "output_dimensionality"]); assert.equal(asked.output_dimensionality, 768); assert.deepEqual(asked.content.parts[0].inline_data, { mime_type: "image/jpeg", data: jpeg.toString("base64") });
  assert.equal(made.length, 768); assert.ok(Math.abs(Math.hypot(...made) - 1) < 1e-9, "scaled to length 1"); assert.match(gemini.model, /^gemini-embedding-2\/768\//);
  const voyage = fingerprinter({ THREADFLO_PHOTO_FINGERPRINT: "voyage", VOYAGE_API_KEY: "v-key" }, answers({ object: "list", data: [{ embedding: values(1024) }] }))!; assert.equal((await voyage.make(jpeg)).length, 1024);
  assert.equal(sent[1].url, "https://api.voyageai.com/v1/multimodalembeddings"); assert.equal((sent[1].init.headers as any).Authorization, "Bearer v-key");
  assert.deepEqual(JSON.parse(String(sent[1].init.body)), { model: "voyage-multimodal-3.5", inputs: [{ content: [{ type: "image_base64", image_base64: `data:image/jpeg;base64,${jpeg.toString("base64")}` }] }] });
  assert.notEqual(gemini.model, voyage.model, "two models never share a name, so their numbers are never compared");
  const refused = (transport: typeof fetch, words: RegExp) => assert.rejects(fingerprinter({ THREADFLO_PHOTO_FINGERPRINT: "gemini", GEMINI_API_KEY: "k" }, transport)!.make(jpeg), words);
  // The provider's own words may repeat what was sent, so only the number is kept.
  await refused(answers({ error: { message: "the key g-key is wrong" } }, 403), /^Error: The fingerprint provider answered 403$/); await refused(answers({ embedding: { values: values(512) } }), /unusable/); await refused(answers({ embedding: { values: Array(768).fill(0) } }), /empty/); await refused(answers({ embedding: { values: [...values(767), "x"] } }), /unusable/); await refused(answers({}), /unusable/);
  assert.throws(() => unit([1, 2, Number.NaN, 4, 5, 6, 7, 8]), /unusable/); assert.equal(vectorText([0.123456789, -1]), "[0.123457,-1]");
});

test("the stand-in fingerprint tells stripes from dots, and knows a design in another colour", async () => {
  const print = async (pattern: Parameters<typeof picture>[0], colour: Parameters<typeof picture>[1], shift = 0) => printsOf(SAMPLE, await picture(pattern, colour, shift));
  const red = await print("stripes", RED), again = await print("stripes", RED), moved = await print("stripes", RED, 20), green = await print("stripes", GREEN), dots = await print("dots", RED), plain = await print("plain", IVORY);
  assert.deepEqual(red, again, "the same photo always gives the same numbers"); assert.ok(cosine(red.colour, moved.colour) > 0.95);
  assert.ok(cosine(red.grey, green.grey) > 0.95, "without colour, the same stripes are the same"); assert.ok(cosine(red.colour, green.colour) < 0.5, "with colour, red is not green");
  assert.ok(cosine(red.colour, dots.colour) > cosine(red.colour, green.colour)); assert.ok(cosine(red.grey, dots.grey) < 0.5);
  assert.ok(plain.grey.every(Number.isFinite), "a flat picture still gives numbers a database can compare");
  await assert.rejects(photoForPrint(Buffer.from("not a photo at all")), NotAPhoto);
  const large = await photoForPrint(await picture("checks", BLUE, 0, 2400, 1800)), { default: sharp } = await import("sharp"), meta = await sharp(large.colour).metadata(); assert.equal(Math.max(meta.width!, meta.height!), 768); assert.equal((await sharp(large.grey).stats()).isOpaque, true);
});

test("what she asks for next is answered from what the shop has", () => {
  const pieces = [
    piece({ id: "r", design: "d", name: "Leheriya", colour: "Red", fabric: "Georgette", work: ["Zari look"], price: 4200, near: 0.99, shape: 0.99 }),
    piece({ id: "g", design: "d", name: "Leheriya", colour: "Bottle green", fabric: "Georgette", price: 4200, here: 0, elsewhere: 1, near: 0.2, shape: 0.98 }),
    piece({ id: "b", design: "d", name: "Leheriya", colour: "Royal blue", fabric: "georgette", work: ["Zari look", "Print"], price: 4600, near: 0.2, shape: 0.97 }),
    piece({ id: "x", design: "x", name: "Butti", colour: "Tomato red", fabric: "Silk", price: 3900, near: 0.97, shape: 0.1 }),
    piece({ id: "k", design: "k", name: "Checks set", kind: "Kurta sets", colour: "As per photo", price: null, near: 0.5, shape: 0.5 }),
  ];
  assert.deepEqual(["Rani", "rani pink", "Tomato red", "Gold", "gold_tone", "As per photo", "", "MU-22"].map(colourOf), ["pink", "pink", "red", "gold_tone", "gold_tone", "", "", ""]);
  assert.deepEqual(["green", "pink", "gold_tone", "nothing"].map(swatchOf), ["#28963c", "#f082aa", "#d4af37", ""]);
  // As in her photo: the same red comes first, then the other red, though its pattern is nothing like it.
  assert.deepEqual(ranked(pieces, NO_WISH).map((p) => p.id), ["r", "x", "g", "b", "k"]);
  // "Any colour": only the design counts. "Do you have it in green?": only the green one, and it is the closest design.
  assert.deepEqual(ranked(pieces, { ...NO_WISH, colour: "any" }).map((p) => p.id), ["r", "g", "b", "k", "x"]); assert.deepEqual(ranked(pieces, { ...NO_WISH, colour: ["green"] }).map((p) => p.id), ["g"]);
  assert.deepEqual(ranked(pieces, { ...NO_WISH, colour: ["green", "blue"] }).map((p) => p.id), ["g", "b"]); assert.ok(closeness(pieces[1], { ...NO_WISH, colour: ["green"] }) > closeness(pieces[1], NO_WISH));
  const wish: Wish = { ...NO_WISH, kind: "sarees" }, c = choices(pieces, wish);
  assert.deepEqual(c.colours, [{ value: "red", label: "Red", count: 2 }, { value: "blue", label: "Blue", count: 1 }, { value: "green", label: "Green", count: 1 }]);
  assert.deepEqual(c.fabrics.map((f) => [f.value, f.count]), [["Georgette", 3], ["Silk", 1]], "the shop's own spelling, counted once however it was typed"); assert.deepEqual(c.work.map((w) => [w.value, w.count]), [["Zari look", 2], ["Print", 1]]);
  assert.deepEqual(c.kinds.map((k) => [k.value, k.count]), [["Sarees", 4], ["Kurta sets", 1]], "the other kinds stay on offer");
  // The line above the pieces never claims they are alike: it counts what fits among the closest.
  assert.equal(summary(choices(pieces, NO_WISH), NO_WISH, 5), "5 pieces, closest first"); assert.equal(summary(choices(pieces, { ...NO_WISH, colour: "any" }), { ...NO_WISH, colour: "any" }, 5), "5 pieces, closest first");
  assert.equal(summary(c, wish, 5), "4 of 5 fit · ₹3,900 to ₹4,600 · 3 here, 1 in another place"); assert.equal(summary(choices([], NO_WISH), NO_WISH, 0), "Nothing to show");
  assert.deepEqual([NO_WISH, { ...NO_WISH, colour: "any" as const }, { ...NO_WISH, here: true }, { ...NO_WISH, colour: ["red"] }, { ...NO_WISH, max: 1 }].map(narrowed), [false, false, true, true, true]);
  // One wish narrows the counts for the others, never for itself.
  const silk = { ...wish, fabric: ["Silk"] }, withSilk = choices(pieces, silk); assert.deepEqual(withSilk.colours.map((x) => [x.value, x.count]), [["red", 1]]); assert.deepEqual(withSilk.fabrics.map((f) => f.count), [3, 1]); assert.equal(summary(withSilk, silk, 5), "1 of 5 fit · ₹3,900");
  assert.deepEqual(ranked(pieces, { ...NO_WISH, max: 4200 }).map((p) => p.id), ["r", "x", "g"], "a piece with no price is not under any price"); assert.deepEqual(ranked(pieces, { ...NO_WISH, here: true }).map((p) => p.id), ["r", "x", "b", "k"]);
  assert.deepEqual(ranked(pieces, { ...NO_WISH, work: ["print"] }).map((p) => p.id), ["b"]);
  // Nothing in her colour: the screen says so and still shows the closest, by design, whatever their colour.
  const pink = { ...NO_WISH, colour: ["pink"] }; assert.equal(summary(choices(pieces, pink), pink, 5), "None fit all of that. Showing the closest."); assert.deepEqual([shown(pieces, pink).fits, shown(pieces, pink).pieces.map((p) => p.id)], [0, ["r", "g", "b", "k", "x"]]);
  // A green kurta set that is here: nothing has it all, so the pieces with the most of it are shown. Here that is the one kurta set.
  const much = { ...NO_WISH, kind: "Kurta sets", colour: ["green"], here: true }; assert.deepEqual([shown(pieces, much).fits, shown(pieces, much).pieces.map((p) => p.id)], [0, ["k"]]);
  // A pink saree up to 4,000: the one saree under the price, not the dearer ones and not the kurta set.
  assert.deepEqual(shown(pieces, { ...NO_WISH, kind: "Sarees", colour: ["pink"], max: 4000 }).pieces.map((p) => p.id), ["x"]);
  // The kind counts for more than all the rest together: a green kurta set up to 5,000 that is here gets the kurta set, though each saree has more of the rest.
  assert.deepEqual(shown(pieces, { ...NO_WISH, kind: "Kurta sets", colour: ["green"], max: 5000, here: true }).pieces.map((p) => p.id), ["k"]);
  // Being here counts least: in green and only here, the green one in another place comes before the ones here in other colours.
  assert.deepEqual(shown(pieces, { ...NO_WISH, colour: ["green"], here: true }).pieces.map((p) => [p.id, p.here]), [["g", 0]]);
  // When every piece has as much of it as every other, all are shown, closest design first.
  assert.deepEqual(shown(pieces, { ...NO_WISH, colour: ["pink"], fabric: ["Linen"] }).pieces.map((p) => p.id), ["r", "g", "b", "k", "x"]);
  assert.deepEqual([shown(pieces, { ...NO_WISH, colour: ["green"] }).fits, shown(pieces, { ...NO_WISH, colour: ["green"] }).pieces.map((p) => p.id)], [1, ["g"]], "when something fits, only what fits");
  assert.deepEqual(shown(pieces, NO_WISH).pieces.map((p) => p.id), ranked(pieces, NO_WISH).map((p) => p.id)); assert.deepEqual(shown([], pink), { pieces: [], fits: 0 });
  const green = { ...NO_WISH, colour: ["green"] }; assert.equal(summary(choices(pieces, green), green, 5), "1 of 5 fit · ₹4,200 · All in another place");
  assert.equal(matches(pieces[4], { ...NO_WISH, kind: "Sarees" }), false); assert.deepEqual(sameDesign(pieces, pieces[0]).map((p) => p.id), ["g", "b"]);
  assert.deepEqual([pieces[0], pieces[1], piece({ here: 0, elsewhere: 0 })].map(placeWords), ["1 here", "In another place", "None left"]);
  // Two pieces as close as each other: the one that is here comes first.
  assert.deepEqual(ranked([piece({ id: "away", here: 0, elsewhere: 2 }), piece({ id: "here" })], NO_WISH).map((p) => p.id), ["here", "away"]);
  assert.equal(closeness(piece({ near: null, shape: 0.8 }), NO_WISH), 0.8, "a missing number does not count as far away");
  // For the owner: the same piece, then the same design in another colour, then another design in the same colour.
  assert.deepEqual([{ near: 0.95, shape: 0.95 }, { near: 0.75, shape: 0.6 }, { near: 0.8, shape: 0.95 }, { near: null, shape: null }].map((p, n) => ({ n, is: likeness(p) })).sort((a, b) => b.is - a.is).map((p) => p.n), [0, 2, 1, 3]); assert.ok(Math.abs(likeness({ near: 0.4, shape: null }) - 0.4) < 1e-9, "one measure alone stands for both");
});

test("a model is measured by whether it finds the other colours of a design", async () => {
  const print = async (file: string, design: string, pattern: Parameters<typeof picture>[0], colour: Parameters<typeof picture>[1], shift = 0) => ({ file, design, ...(await printsOf(SAMPLE, await picture(pattern, colour, shift))) });
  const prints = [await print("a", "leheriya", "stripes", RED), await print("b", "leheriya", "stripes", GREEN, 10), await print("c", "leheriya", "stripes", BLUE, 20), await print("d", "butti", "dots", RED), await print("e", "butti", "dots", GREEN, 10), await print("f", "alone", "checks", RED)];
  const found = score(prints); assert.deepEqual([found.photos, found.asked], [6, 5], "a design photographed once asks nothing");
  // With the colour taken out, the same stripes in another colour are the closest. With it left in, another red pattern often is.
  assert.deepEqual(found.grey, { top1: 5, top5: 5, top10: 5 }); assert.ok(found.colour.top1 < 5); assert.equal(found.colour.top10, 5, "ten is more than the folder holds");
  assert.match(report(found, "sample"), /^sample: 6 photos, 5 of them with another colour of their design in the folder\.\n  with the colour taken out  another colour of the same design is the closest photo for 100% \(5 of 5\)/);
  assert.deepEqual(score([]), { photos: 0, asked: 0, colour: { top1: 0, top5: 0, top10: 0 }, grey: { top1: 0, top5: 0, top10: 0 } });
});

test("price limits are offered from what is there, and the colour of her photo is only guessed when the closest agree", () => {
  const priced = [900, 1800, 2400, 2600, 4200, 4600, 9500, 12500].map((price, i) => piece({ id: `p${i}`, price, colour: i < 3 ? "Teal" : i < 5 ? "Navy" : i === 5 ? "Black" : "Maroon" }));
  assert.deepEqual(priceSteps(priced, NO_WISH), [{ value: 2500, count: 3 }, { value: 5000, count: 6 }, { value: 10000, count: 7 }]);
  // Her budget from the visit is offered too, and the limit in use stays on offer.
  assert.deepEqual(priceSteps(priced, { ...NO_WISH, max: 3000 }, 4000).map((s) => [s.value, s.count]), [[2500, 3], [3000, 4], [4000, 4], [5000, 6], [10000, 7]]);
  // A limit that leaves everything in is not worth a tap. Nor is one when nothing has a price.
  assert.deepEqual(priceSteps([piece({ price: 1000 }), piece({ id: "b", price: 1000 })], NO_WISH), []); assert.deepEqual(priceSteps([piece({ price: null })], NO_WISH), []); assert.deepEqual(priceSteps([], NO_WISH, 5000), [{ value: 5000, count: 0 }]);
  // Counted among the pieces her other wishes leave.
  assert.deepEqual(priceSteps(priced, { ...NO_WISH, colour: ["teal"] }), [{ value: 1000, count: 1 }, { value: 2000, count: 2 }]);
  // The colour most of the closest share: three of the five closest, by the shop's own records, or no guess at all.
  const near = (colour: string, n: number, i: number) => piece({ id: `n${i}`, colour, near: n });
  assert.equal(likelyColour([near("Red", 0.9, 1), near("Tomato red", 0.8, 2), near("Rani", 0.85, 3), near("Cherry red", 0.7, 4), near("Green", 0.6, 5), near("Green", 0.1, 6), near("Green", 0.1, 7)]), "red");
  assert.equal(likelyColour([near("Red", 0.9, 1), near("Red", 0.8, 2), near("Rani", 0.85, 3), near("Blue", 0.7, 4), near("Green", 0.6, 5)]), ""); assert.equal(likelyColour([near("Red", 0.9, 1), near("Red", 0.8, 2)]), ""); assert.equal(likelyColour([]), "");
  assert.equal(likelyColour([near("MU-22", 0.99, 1), near("As per photo", 0.98, 2), near("Red", 0.9, 3), near("Red", 0.8, 4), near("Red", 0.7, 5), piece({ id: "no print", colour: "Green", near: null })]), "red", "a colour the app does not know is passed over");
});

test("what is kept about an ask is a few plain words", () => {
  const read = { colour: "red" };
  assert.equal(wishWords({ ...NO_WISH, kind: "Lehenga", work: ["Zari look", "Sequins"], max: 8000 }, read), "Lehenga · Red · Zari look · Sequins · up to ₹8,000"); assert.equal(wishWords({ ...NO_WISH, colour: ["green", "teal"], fabric: ["Silk"] }, read), "Green or Teal · Silk");
  assert.equal(wishWords({ ...NO_WISH, colour: "any", work: ["Print"] }, read), "Any colour · Print"); assert.equal(wishWords(NO_WISH, null), ""); assert.equal(wishWords({ ...NO_WISH, colour: ["gold_tone"] }, null), "Gold");
  assert.equal(requestText({ ...NO_WISH, kind: "Lehenga", colour: ["green"] }, read), "Showed a photo: Lehenga · Green. Nothing like it in the shop."); assert.equal(requestText(NO_WISH, null), "Showed a photo. Nothing like it in the shop.");
  // Whatever a phone sends, only a wish comes out.
  assert.deepEqual(wishFrom({ kind: ` ${"k".repeat(90)} `, colour: ["green", "Green", "drop table", 7, "red", "gold_tone"], fabric: ["Silk", "Silk", ""], work: "Print", max: "5000", here: "yes", extra: { a: 1 } }), { kind: "k".repeat(60), colour: ["green", "red", "gold_tone"], fabric: ["Silk"], work: [], max: null, here: false });
  assert.deepEqual(wishFrom(null), NO_WISH); assert.deepEqual(wishFrom({ colour: "any", max: 4999.6, here: true }), { ...NO_WISH, colour: "any", max: 5000, here: true }); assert.equal(wishFrom({ max: -1 }).max, null); assert.equal(wishFrom({ max: Infinity }).max, null);
  assert.equal(wishFrom({ colour: [] }).colour, "photo"); assert.equal(wishFrom({ colour: ["not a colour"] }).colour, "photo", "no colour named is the photo's own colour");
  assert.deepEqual(readFrom({ colour: "red", more: "ignored" }), { colour: "red" }); assert.deepEqual(readFrom({ colour: "silver_tone" }), { colour: "silver_tone" }); for (const odd of [{ colour: "Crimson" }, { colour: 4 }, {}, "red", null]) assert.equal(readFrom(odd), null);
  const asks = [
    { read, wish: { ...NO_WISH, kind: "Lehenga" }, outcome: "nothing" as const }, { read, wish: { ...NO_WISH, kind: "lehenga" }, outcome: "liked" as const }, { read: null, wish: { ...NO_WISH, kind: "Saree", colour: ["pink"] }, outcome: "nothing" as const },
    { read, wish: { ...NO_WISH, kind: "Saree", colour: "any" as const }, outcome: "shown" as const }, { read: null, wish: NO_WISH, outcome: "shown" as const },
  ];
  // Where she named a colour it is hers. Where she wanted the photo's own, it is the app's guess and says so. Where any would do, none is said.
  assert.deepEqual(groupAsks(asks), [{ words: "Lehenga · looks red", asked: 2, nothing: 1 }, { words: "Saree · Pink", asked: 1, nothing: 1 }, { words: "Not said", asked: 1, nothing: 0 }, { words: "Saree", asked: 1, nothing: 0 }]);
  assert.deepEqual(groupAsks([{ read, wish: NO_WISH, outcome: "shown" }]), [{ words: "Looks red", asked: 1, nothing: 0 }]);
});

test("only the server can read or write what is kept, and nothing of her photo is among it", async () => {
  const s = await photoShop();
  for (const role of ["anon", "authenticated"]) {
    for (const table of ["photo_fingerprints", "photo_asks"]) assert.deepEqual(await s.sql("select has_table_privilege($1,$2,'select') r, has_table_privilege($1,$2,'insert') w", [role, table]), [{ r: false, w: false }], `${role} ${table}`);
    for (const fn of ["photo_search_near(uuid,text,text,text,integer)", "photo_search_like(uuid,text,uuid,integer)", "photo_check_facts(uuid,uuid,uuid[],date,boolean)"]) assert.deepEqual(await s.sql("select has_function_privilege($1,$2,'execute') x", [role, `public.${fn}`]), [{ x: false }], `${role} ${fn}`);
  }
  assert.deepEqual(await s.sql("select relname, relrowsecurity from pg_class where relname in ('photo_fingerprints','photo_asks') order by 1"), [{ relname: "photo_asks", relrowsecurity: true }, { relname: "photo_fingerprints", relrowsecurity: true }]);
  // No picture, no fingerprint of it, no customer and no visit: a column of any of those would have to be added on purpose.
  assert.deepEqual((await s.sql("select column_name c from information_schema.columns where table_name='photo_asks' order by 1")).map((r) => r.c), ["asked_by", "asked_on", "business_id", "created_at", "entity_id", "expires_at", "id", "outcome", "read", "shown", "wish"]);
});

test("item photos are made ready a page at a time, and kept in step with the shop", async () => {
  const s = await photoShop(), db = client(s), count = async (where = "true") => Number((await s.sql(`select count(*) n from photo_fingerprints where ${where}`))[0].n);
  await refuses(preparePhotos(owner, branch, 0, db, null), 404, /not available/);
  // Out of time before it starts: nothing is lost, and it says where to go on from.
  assert.deepEqual(await preparePhotos(seller, branch, 0, db, SAMPLE, Date.now() - 1), { ready: 0, made: 0, looked: 0, next: 0 });
  const first = await preparePhotos(seller, branch, 0, db, SAMPLE); assert.deepEqual(first, { ready: 12, made: 12, looked: 18, next: null }); assert.equal(await count(), 24, "each photo as it is, and without its colour");
  assert.equal(await count(`entity_id <> '${MAIN}' or business_id <> '${SHOP}'`), 0); assert.equal(await count(`product_id in ('${ELSEWHERE}','${NOT_OURS}','${DESIGN}','${ONE_IVORY}')`), 0, "another branch, another business, and items with no photo of their own");
  assert.deepEqual(await s.sql("select kind, model, asset_id is not null a, profile_id is not null p, photo ~ '^[0-9a-f-]{36}:[0-9a-f]{8}$' tagged from photo_fingerprints where product_id=$1 order by kind", [LEHERIYA_RED]), [{ kind: "colour", model: SAMPLE.model, a: true, p: true, tagged: true }, { kind: "grey", model: SAMPLE.model, a: true, p: true, tagged: true }]);
  // Asked again, nothing is made twice.
  const calls: number[] = [], counting: Fingerprinter = { model: SAMPLE.model, make: (jpeg) => { calls.push(jpeg.length); return SAMPLE.make(jpeg); } };
  assert.deepEqual(await preparePhotos(owner, branch, 0, db, counting), { ready: 12, made: 0, looked: 18, next: null }); assert.equal(calls.length, 0);
  // A new photo of one item: that one is done again. A photo taken away: its fingerprint goes too.
  const before = (await s.sql("select embedding::text e, photo from photo_fingerprints where product_id=$1 and kind='colour'", [BUTTI_RED]))[0], path = `business/${SHOP}/capture/${id(999)}/original.jpg`;
  s.files.set(path, await picture("checks", GREEN)); await s.pg.exec("reset role");
  await s.sql("insert into capture_assets(id,business_id,entity_id,line_id,target_type,target_id,original_path,metadata) values($1,$2,$3,'line','product',$4,$5,$6)", [id(999), SHOP, MAIN, BUTTI_RED, path, { original: { mime_type: "image/jpeg", width_px: 600, height_px: 800 } }]);
  await s.sql("update clothing_profiles set document=$1 where target_id=$2", [{ subject: { scope: "design" }, assets: [{ asset_id: id(999), kind: "image", roles: ["front"], component_ids: ["main"] }] }, BUTTI_RED]);
  await s.sql("update capture_assets set removal_requested_at=now() where target_id=$1", [CHECK_PINK]); await s.pg.exec("set role service_role");
  assert.deepEqual(await preparePhotos(owner, branch, 0, db, counting), { ready: 11, made: 1, looked: 18, next: null }); assert.equal(calls.length, 2);
  const after = (await s.sql("select embedding::text e, photo, asset_id from photo_fingerprints where product_id=$1 and kind='colour'", [BUTTI_RED]))[0]; assert.notEqual(after.e, before.e); assert.notEqual(after.photo, before.photo); assert.equal(after.asset_id, id(999)); assert.equal(await count(`product_id='${CHECK_PINK}'`), 0);
  // Another model starts from nothing and leaves the first one's work alone.
  const other: Fingerprinter = { model: "another/76/p1", make: SAMPLE.make }; assert.equal((await preparePhotos(owner, branch, 0, db, other)).ready, 11); assert.equal(await count(), 44);
  // The provider is down: say so, and leave nothing half made.
  const down: Fingerprinter = { model: "down/76/p1", make: async () => { throw new Error("The fingerprint provider answered 503"); } };
  await refuses(preparePhotos(owner, branch, 0, db, down), 503, /could not get your photos ready/); assert.equal(await count("model='down/76/p1'"), 0);
  // One photo that cannot be opened is left for later. The rest are still made.
  s.files.set(path, Buffer.from("broken")); await s.sql("delete from photo_fingerprints where model=$1", [SAMPLE.model]);
  assert.deepEqual(await preparePhotos(owner, branch, 0, db, SAMPLE), { ready: 10, made: 10, looked: 18, next: null });
  // The second branch has its own photos and nothing of the first's, in the tables and in what the database will search.
  assert.equal((await preparePhotos(owner, second, 0, db, SAMPLE)).made, 1); assert.deepEqual(await s.sql("select distinct product_id from photo_fingerprints where entity_id=$1", [SECOND]), [{ product_id: ELSEWHERE }]);
  const print = vectorText((await printsOf(SAMPLE, await picture("stripes", RED))).colour), near = async (entity: string, model = SAMPLE.model) => ((await s.sql("select public.photo_search_near($1,$2,$3,$3,500) r", [entity, model, print]))[0].r as { product: string }[]).map((r) => r.product);
  assert.deepEqual(await near(SECOND), [ELSEWHERE]); assert.equal((await near(MAIN)).length, 10); assert.ok(!(await near(MAIN)).includes(ELSEWHERE)); assert.deepEqual(await near(MAIN, "no such model"), []); assert.deepEqual(await near(id(7)), []);
  assert.deepEqual(await s.sql("select public.photo_search_like($1,$2,$3,10) r", [MAIN, SAMPLE.model, ELSEWHERE]), [{ r: null }], "a piece of another branch is no place to start from");
});

test("a long list is gone through in pages", async () => {
  const s = await photoShop(), db = client(s); await s.pg.exec("reset role");
  for (let i = 0; i < 70; i++) await s.pg.query("insert into products(id,business_group_id,current_entity_id,title,price,created_at) values($1,$2,$3,$4,100,now()+make_interval(mins=>$5))", [id(5000 + i), GROUP, MAIN, `New item ${i}`, i + 1]);
  await s.pg.exec("set role service_role");
  const one = await preparePhotos(owner, branch, 0, db, SAMPLE); assert.deepEqual([one.made, one.looked, one.next], [0, 60, 60], "the newest sixty have no photos yet");
  const two = await preparePhotos(owner, branch, one.next, db, SAMPLE); assert.deepEqual([two.made, two.looked, two.next, two.ready], [12, 88, null, 12]);
  assert.equal((await preparePhotos(owner, branch, -5, db, SAMPLE)).looked, 60, "a strange place to start from means the start"); assert.equal((await preparePhotos(owner, branch, 100_000, db, SAMPLE)).next, null);
});

test("her photo finds the closest pieces, with what a sale would say about each", async () => {
  const { s, db, sql } = await ready(); s.log.length = 0;
  const found = await findFromPhoto(seller, branch, { location: FLOOR, photo: await photoOf("stripes", RED) }, db, SAMPLE);
  assert.equal(found.ready, 12); assert.equal(found.pieces.length, 12);
  const byId = new Map(found.pieces.map((p) => [p.id, p])), red = byId.get(LEHERIYA_RED)!, green = byId.get(LEHERIYA_GREEN)!, blue = byId.get(LEHERIYA_BLUE)!;
  assert.deepEqual({ ...red, near: null, shape: null, photo: null }, { id: LEHERIYA_RED, design: LEHERIYA, name: "Leheriya saree", kind: "Sarees", colour: "Red", fabric: "Georgette", work: ["Zari look"], price: 4200, here: 2, elsewhere: 0, photo: null, near: null, shape: null });
  assert.match(red.photo!, new RegExp(`^/api/products/${LEHERIYA_RED}/passport/photo/[0-9a-f-]{36}\\?profile=[0-9a-f-]{36}&view=thumbnail$`));
  assert.deepEqual([green.here, green.elsewhere, blue.here, blue.price, blue.work], [0, 1, 3, 4600, ["Zari look", "Print"]]);
  // As in her photo, then in any colour, then "do you have it in green or blue?".
  assert.equal(ranked(found.pieces, NO_WISH)[0].id, LEHERIYA_RED); assert.deepEqual(new Set(ranked(found.pieces, { ...NO_WISH, colour: "any" }).slice(0, 3).map((p) => p.id)), new Set([LEHERIYA_RED, LEHERIYA_GREEN, LEHERIYA_BLUE]));
  assert.deepEqual(new Set(ranked(found.pieces, { ...NO_WISH, colour: ["green", "blue"] }).map((p) => p.id)), new Set([LEHERIYA_BLUE, LEHERIYA_GREEN]));
  assert.ok(red.near! > byId.get(BUTTI_RED)!.near! && byId.get(BUTTI_RED)!.near! > green.near!, "the same red, another red, then green"); assert.ok(green.shape! > 0.9 && byId.get(BUTTI_RED)!.shape! < 0.5);
  // None left, another branch, another business: never shown.
  for (const gone of [SOLD_OUT, ELSEWHERE, NOT_OURS, ONE_PHOTO, DESIGN]) assert.ok(!byId.has(gone), gone);
  // One photo of a design stands for each of its colours.
  assert.deepEqual([ONE_IVORY, ONE_PINK].map((p) => [byId.get(p)!.colour, byId.get(p)!.here, byId.get(p)!.elsewhere, byId.get(p)!.shape === byId.get(ONE_IVORY)!.shape, byId.get(p)!.photo!.includes(`/api/products/${ONE_PHOTO}/`)]), [["Ivory", 2, 0, true, true], ["Pink", 0, 1, true, true]]);
  assert.deepEqual([byId.get(KURTA)!.here, byId.get(KURTA)!.elsewhere], [0, 2], "pieces with the karigar are not the shop's to sell today");
  // What is kept: that it was asked, by whom, on which day. Not the photo, and nothing made from it.
  const [ask] = await sql("select * from photo_asks"); assert.equal(ask.id, found.ask);
  assert.deepEqual({ business: ask.business_id, entity: ask.entity_id, by: ask.asked_by, read: ask.read, wish: ask.wish, outcome: ask.outcome, shown: ask.shown }, { business: SHOP, entity: MAIN, by: SELLER, read: null, wish: NO_WISH, outcome: "shown", shown: 12 });
  assert.equal(found.read, null, "two reds among the five closest is not enough to call her photo red"); assert.ok(JSON.stringify(ask).length < 600, "a few words, and not one byte of her photo"); assert.ok(Date.parse(ask.expires_at) - Date.now() > 179 * 86_400_000);
  assert.ok(!s.log.some((q) => /insert into "(?!photo_asks)|^update |^delete from "(?!photo_asks)/.test(q)), "a search changes nothing but the record that it was asked");
});

test("a search that cannot be made says why, and keeps nothing", async () => {
  const { s, db, sql } = await ready(), photo = await photoOf("stripes", RED), asks = async () => Number((await sql("select count(*) n from photo_asks"))[0].n);
  await refuses(findFromPhoto(seller, branch, { location: FLOOR, photo }, db, null), 404, /not available/);
  await refuses(findFromPhoto(seller, branch, { location: FLOOR }, db, SAMPLE), 400, /Take or choose a photo/); await refuses(findFromPhoto(seller, branch, { location: FLOOR, photo: "<svg onload=x>" }, db, SAMPLE), 400, /Take or choose a photo/);
  await refuses(findFromPhoto(seller, branch, { location: FLOOR, photo: Buffer.from("this is text, not a photo").toString("base64") }, db, SAMPLE), 400, /not a photo Threadflo can open/);
  await refuses(findFromPhoto(seller, branch, { location: FLOOR, photo: "A".repeat(PHOTO_MOST + 4) }, db, SAMPLE), 400, /too large/);
  // A place of another branch or business, the karigar's, or none: the shop's stock is not shown from there.
  for (const place of [id(14), id(15), id(13), "", "everywhere", null]) await refuses(findFromPhoto(seller, branch, { location: place, photo }, db, SAMPLE), 400, /where you are selling from/);
  const down: Fingerprinter = { model: SAMPLE.model, make: async () => { throw new Error("The fingerprint provider answered 500"); } };
  await refuses(findFromPhoto(seller, branch, { location: FLOOR, photo }, db, down), 503, /could not look at the photo just now/); assert.equal(await asks(), 0);
  // A data address works as well as plain base64. Old asks go when a new one comes.
  await sql("insert into photo_asks(business_id,entity_id,asked_by,asked_on,expires_at) values($1,$2,$3,current_date-200,now()-interval '1 day'),($1,$4,$3,current_date-200,now()-interval '1 day')", [SHOP, MAIN, SELLER, SECOND]);
  const found = await findFromPhoto(seller, branch, { location: STORE, photo: `data:image/jpeg;base64,${photo}` }, db, SAMPLE); assert.ok(found.ask);
  assert.deepEqual(await sql("select entity_id, asked_on = current_date - 200 old from photo_asks order by asked_on"), [{ entity_id: SECOND, old: true }, { entity_id: MAIN, old: false }], "only this branch's own old asks are cleared");
  assert.deepEqual([found.pieces.find((p) => p.id === LEHERIYA_GREEN)!.here, found.pieces.find((p) => p.id === LEHERIYA_RED)!.here, found.pieces.find((p) => p.id === LEHERIYA_RED)!.elsewhere], [1, 0, 2], "here is where this sale is being made");
  // The record failing must not cost her the answer.
  s.fail = 'insert into "photo_asks"'; const still = await findFromPhoto(seller, branch, { location: FLOOR, photo }, db, SAMPLE); s.fail = ""; assert.equal(still.ask, null); assert.equal(still.pieces.length, 12);
  // No photos made ready yet: nothing found, and it says so by the count.
  const empty = await photoShop(); assert.deepEqual(await findFromPhoto(seller, branch, { location: FLOOR, photo }, client(empty), SAMPLE).then((f) => [f.pieces.length, f.ready, f.read]), [0, 0, null]);
});

test("more like a piece the shop has: its own other colours first, then the closest", async () => {
  const { db, sql } = await ready(), like = await likePiece(seller, branch, { location: FLOOR, product: LEHERIYA_RED }, db, SAMPLE);
  assert.equal(like.source?.id, LEHERIYA_RED); assert.equal(like.design, LEHERIYA); assert.deepEqual(new Set(like.pieces.slice(0, 2).map((p) => p.id)), new Set([LEHERIYA_GREEN, LEHERIYA_BLUE])); assert.ok(!like.pieces.some((p) => p.id === LEHERIYA_RED));
  assert.equal(like.pieces[2].id, BUTTI_RED, "after its own colours, the piece that looks most like it"); assert.equal(Number((await sql("select count(*) n from photo_asks"))[0].n), 0, "looking at the shop's own stock is not a customer asking");
  // A colour whose photo is not ready is still its design's colour.
  await sql("delete from photo_fingerprints where product_id=$1", [LEHERIYA_GREEN]); const again = await likePiece(seller, branch, { location: FLOOR, product: LEHERIYA_BLUE }, db, SAMPLE), green = again.pieces.find((p) => p.id === LEHERIYA_GREEN)!;
  assert.deepEqual([again.pieces.slice(0, 2).map((p) => p.id).sort(), green.near, green.shape, Boolean(green.photo)], [[LEHERIYA_RED, LEHERIYA_GREEN].sort(), null, null, true]);
  // A colour with no photo of its own is looked for by its design's photo: its other colour first, then what looks closest.
  const shared = await likePiece(seller, branch, { location: FLOOR, product: ONE_PINK }, db, SAMPLE); assert.deepEqual([shared.source?.id, shared.design, shared.pieces[0].id, Boolean(shared.source?.photo), shared.pieces[1].id], [ONE_PINK, ONE_PHOTO, ONE_IVORY, true, CHECK_PINK], "the other checks come next");
  // A colour with no photo, of a design with none: another colour's photo stands for the design's look, with its colour left out.
  const lent = await likePiece(seller, branch, { location: FLOOR, product: RED_DUPATTA }, db, SAMPLE); assert.deepEqual([lent.source?.id, lent.design, lent.pieces[0].id], [RED_DUPATTA, DESIGN, MUSTARD]); assert.ok(lent.pieces.length > 1 && lent.pieces.every((p) => p.near === null && (p.id === MUSTARD || p.shape !== null)), "closest by design only");
  // From an item with no photo anywhere in its design, there is nothing to compare.
  const bare = await likePiece(seller, branch, { location: FLOOR, product: BARE }, db, SAMPLE); assert.deepEqual([bare.source?.id, bare.pieces], [BARE, []]);
  // From the design itself, which is sold as its colours: no piece of its own, its colours first, then what looks closest to its photo.
  const whole = await likePiece(seller, branch, { location: FLOOR, product: LEHERIYA }, db, SAMPLE); assert.deepEqual([whole.source, whole.design, whole.pieces.slice(0, 3).map((p) => p.id).sort()], [null, LEHERIYA, [LEHERIYA_RED, LEHERIYA_GREEN, LEHERIYA_BLUE].sort()]); assert.ok(whole.pieces.length > 3 && whole.pieces.every((p) => p.near === null), "and after them what looks closest, by design only");
  const once = await likePiece(seller, branch, { location: FLOOR, product: ONE_PHOTO }, db, SAMPLE); assert.deepEqual([once.source, once.design, once.pieces.slice(0, 2).map((p) => p.id).sort()], [null, ONE_PHOTO, [ONE_IVORY, ONE_PINK].sort()]); assert.ok(once.pieces.length > 2, "the design's own photo finds the rest");
  // The picture at the top is the one the others were compared with: its own, its design's, or one colour's. None when there is none.
  const pictured = (found: { photo: string | null }) => found.photo?.split("/")[3] ?? null;
  assert.deepEqual([like, shared, lent, bare, whole, once].map(pictured), [LEHERIYA_RED, ONE_PHOTO, MUSTARD, null, LEHERIYA_RED, ONE_PHOTO]); assert.match(String(whole.photo), /^\/api\/products\/[0-9a-f-]{36}\/passport\/photo\/[0-9a-f-]{36}\?profile=[0-9a-f-]{36}&view=thumbnail$/);
  for (const product of [NOT_OURS, ELSEWHERE, id(77777), "", "x"]) await refuses(likePiece(seller, branch, { location: FLOOR, product }, db, SAMPLE), 404, /not here any more/);
  await refuses(likePiece(seller, branch, { location: id(14), product: LEHERIYA_RED }, db, SAMPLE), 400, /where you are selling from/); await refuses(likePiece(seller, branch, { location: FLOOR, product: LEHERIYA_RED }, db, null), 404, /not available/);
  // A fingerprint left behind in another branch does not stand for the design: the next colour's does, and the rest is still found.
  await sql("update photo_fingerprints set entity_id=$1 where product_id=$2", [SECOND, LEHERIYA_RED]); const moved = await likePiece(seller, branch, { location: FLOOR, product: LEHERIYA }, db, SAMPLE); assert.deepEqual([pictured(moved), moved.pieces.length > 3], [LEHERIYA_BLUE, true]);
});

test("how it went is said by the person who searched, and the app's own guess is kept apart", async () => {
  const { db, sql } = await ready(); await sql("update products set metadata='{\"colour\":\"Cherry red\"}' where id=$1", [LEHENGA]);
  const photo = await photoOf("stripes", RED), found = await findFromPhoto(seller, branch, { location: FLOOR, photo }, db, SAMPLE), ask = found.ask, row = async () => (await sql("select read, wish, outcome, shown from photo_asks where id=$1", [ask]))[0];
  // Three of the five closest are red by the shop's own records, so her photo is taken to be red. A guess, and kept as one.
  assert.deepEqual(found.read, { colour: "red" }); assert.deepEqual(await row(), { read: { colour: "red" }, wish: NO_WISH, outcome: "shown", shown: 12 });
  await saidAsk(seller, branch, { ask, wish: { kind: "Sarees", colour: ["green"], max: 5000, junk: true }, outcome: "nothing", shown: 3.4 }, db);
  assert.deepEqual(await row(), { read: { colour: "red" }, wish: { kind: "Sarees", colour: ["green"], fabric: [], work: [], max: 5000, here: false }, outcome: "nothing", shown: 3 });
  // Somebody else, another branch, another business: the ask stays as it was.
  await saidAsk(helper, branch, { ask, wish: NO_WISH, outcome: "liked", shown: 9 }, db); await saidAsk(seller, second, { ask, wish: NO_WISH, outcome: "liked", shown: 9 }, db); await saidAsk(actor(SELLER, "sales", OTHER, id(6)), branch, { ask, wish: NO_WISH, outcome: "liked", shown: 9 }, db);
  assert.deepEqual([(await row()).outcome, (await row()).shown, (await row()).wish.kind], ["nothing", 3, "Sarees"]);
  for (const bad of [{ ask, outcome: "sold" }, { ask: "x", outcome: "liked" }, { outcome: "liked" }, { ask, outcome: "" }]) await refuses(saidAsk(seller, branch, bad, db), 400, /not possible/);
  await saidAsk(seller, branch, { ask, wish: "nonsense", outcome: "liked", shown: 100000 }, db); assert.deepEqual(await row(), { read: { colour: "red" }, wish: NO_WISH, outcome: "liked", shown: 999 });
});

test("the owner's check: the closest pieces the shop has, and what happened to them", async () => {
  const { s, db, sql } = await ready(), stripes = await photoOf("stripes", GREEN), checked = await checkPiece(owner, branch, { photo: stripes }, db, SAMPLE);
  assert.deepEqual([checked.days, checked.costs, checked.ready, checked.have.length], [90, true, 12, 12]);
  assert.deepEqual(checked.have.slice(0, 3).map((p) => p.id), [LEHERIYA_GREEN, ...[LEHERIYA_RED, LEHERIYA_BLUE].sort((a, b) => likeness(checked.have.find((p) => p.id === b)!) - likeness(checked.have.find((p) => p.id === a)!))], "the same piece, then its design in the other colours"); const red = checked.have.find((p) => p.id === LEHERIYA_RED)!, butti = checked.have.find((p) => p.id === BUTTI_RED)!, green = checked.have[0];
  assert.deepEqual([red.sold, red.paid, red.paidOn, red.here, red.elsewhere], [2, 1850, "2026-11-12", 2, 0], "sold less returned in the 90 days, the newest bill's rate, and every piece the shop has");
  assert.deepEqual([butti.sold, butti.paid, green.sold, green.paid, green.paidOn, green.here], [1, 1600, 0, null, null, 1]); assert.match(String(green.since), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(Number((await sql("select count(*) n from photo_asks"))[0].n), 0, "the owner looking is not a customer asking");
  // Someone who may not see buying prices gets the same answer without them.
  const plain = await checkPiece(seller, branch, { photo: stripes }, db, SAMPLE); assert.equal(plain.costs, false); assert.ok(plain.have.every((p) => p.paid === null && p.paidOn === null)); assert.ok(!/1850|1700|1600|2026-11-12/.test(JSON.stringify(plain))); assert.equal(plain.have.find((p) => p.id === LEHERIYA_RED)!.sold, 2);
  assert.deepEqual(plain.have.map((p) => p.id), checked.have.map((p) => p.id));
  // A cancelled sale, one in another branch and one long ago do not count. Nor does a purchase still in draft, or another branch's bill.
  await s.pg.exec("reset role"); await sql("insert into sale_entries(business_group_id,company_entity_id,status,sale_date,sales_visit_id) values($1,$2,'cancelled',current_date,$3),($1,$4,'confirmed',current_date,$5)", [GROUP, MAIN, id(310), SECOND, id(311)]); await sql("insert into sales_visit_lines(visit_id,product_id,quantity) values($1,$3,50),($2,$3,70)", [id(310), id(311), LEHERIYA_RED]);
  await sql("insert into purchase_entries(id,business_group_id,company_entity_id,invoice_date,status) values($1,$2,$3,'2026-12-30','confirmed'),($4,$2,$5,'2026-12-31','draft')", [id(410), GROUP, SECOND, id(411), MAIN]); await sql("insert into purchase_line_items(purchase_entry_id,product_id,rate) values($1,$3,9999),($2,$3,7777)", [id(410), id(411), LEHERIYA_RED]); await s.pg.exec("set role service_role");
  const after = (await checkPiece(owner, branch, { photo: stripes }, db, SAMPLE)).have.find((p) => p.id === LEHERIYA_RED)!; assert.deepEqual([after.sold, after.paid], [2, 1850]);
  // The second branch sees only its own.
  await preparePhotos(owner, second, 0, db, SAMPLE); assert.deepEqual((await checkPiece(owner, second, { photo: stripes }, db, SAMPLE)).have.map((p) => [p.id, p.here]), [[ELSEWHERE, 5]]);
  await refuses(checkPiece(owner, branch, {}, db, SAMPLE), 400, /Take or choose a photo/); await refuses(checkPiece(owner, branch, { photo: "nope" }, db, SAMPLE), 400, /not a photo Threadflo can open/); await refuses(checkPiece(owner, branch, { photo: stripes }, db, null), 404, /not available/);
});

test("what customers showed lately, as counts", async () => {
  const { db, sql } = await ready(), ask = async (who: OperationalActor, kind: string, colour: string[] | null, outcome: "shown" | "liked" | "nothing") => { const f = await findFromPhoto(who, branch, { location: FLOOR, photo: await photoOf("checks", BLUE) }, db, SAMPLE); await saidAsk(who, branch, { ask: f.ask, wish: { kind, ...(colour ? { colour } : {}) }, outcome, shown: 1 }, db); return f.ask!; };
  await ask(seller, "Lehenga", ["pink"], "nothing"); await ask(helper, "lehenga", ["pink"], "nothing"); await ask(seller, "Lehenga", ["pink"], "liked"); await ask(seller, "Sarees", null, "shown"); const old = await ask(helper, "Sarees", ["red"], "nothing"), gone = await ask(helper, "Sarees", ["red"], "nothing");
  await sql("update photo_asks set asked_on=current_date-45 where id=$1", [old]); await sql("update photo_asks set expires_at=now()-interval '1 minute' where id=$1", [gone]);
  await sql("insert into photo_asks(business_id,entity_id,asked_by,asked_on,wish,outcome) values($1,$2,$3,current_date,$4,'nothing')", [SHOP, SECOND, SELLER, { kind: "Sarees" }]);
  assert.deepEqual(await askedLately(owner, branch, db), { days: 30, asked: 4, nothing: 2, groups: [{ words: "Lehenga · Pink", asked: 3, nothing: 2 }, { words: "Sarees", asked: 1, nothing: 0 }] });
  assert.deepEqual((await askedLately(owner, second, db)).groups, [{ words: "Sarees", asked: 1, nothing: 1 }]); assert.equal((await askedLately(actor(OWNER, "owner", OTHER, id(6)), branch, db)).asked, 0);
});
