// Made-up answers and words. No request leaves this computer.
import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { photoFields, readProductPhotos } from "../../lib/server/photo-reading";
import { appendVisual } from "../../lib/smart-capture/profile";
import { photoDetails, slideTo, toggle, toggleWork, WORK, workName } from "../../lib/threadflo/photo-details";
import { blankProfile } from "./profile";

const saree = blankProfile("saree", ["a"]), fields = photoFields(saree, ["a"]);

test("every kind of work the reader can give has a shop word", () => {
  const kinds = fields.find((f) => f.key === "work.appearance")!.values.filter((v) => v !== "other");
  assert.deepEqual(kinds.filter((v) => !workName(v)), []); assert.deepEqual(kinds.map(workName).sort(), [...WORK].sort()); assert.equal(workName("other"), "");
});

test("the usual reader's lists are offered the same way: three at most, without the main colour", async () => {
  const before = { ...process.env }, real = globalThis.fetch; process.env.OPENAI_API_KEY = "test-only";
  try {
    const at = (key: string) => fields.find((f) => f.key === key)!.id, detail = (key: string, values: string[]) => ({ detail: at(key), values, photo: 1, clear: true, seen: "" });
    const details = [detail("colour.primary", ["maroon"]), detail("colour.secondary", ["gold_tone", "maroon", "green"]), detail("work.appearance", ["woven_pattern_like", "metallic_thread_like", "sequin_like", "bead_like"])];
    globalThis.fetch = async () => new Response(JSON.stringify({ status: "completed", output: [{ content: [{ type: "output_text", text: JSON.stringify({ product_visible: true, category: null, category_photo: null, details }) }] }] }));
    const bytes = await sharp({ create: { width: 400, height: 500, channels: 3, background: "#7a1f2b" } }).jpeg().toBuffer(), { proposal, model } = await readProductPhotos([{ assetId: "a", bytes }], saree);
    const profile = appendVisual(saree, proposal, { id: "run", model, assetIds: ["a"], at: "2026-12-26T00:00:00.000Z" });
    assert.deepEqual(photoDetails(profile, "a"), { work: ["Woven", "Zari look", "Sequins"], otherColours: ["Gold", "Green"] });
    assert.deepEqual(photoDetails(saree, "a"), { work: [], otherColours: [] }); assert.deepEqual(photoDetails(profile, "another photo"), { work: [], otherColours: [] });
  } finally { process.env = before; globalThis.fetch = real; }
});

test("tapping adds and removes a word and keeps what staff typed", () => {
  assert.equal(toggle("", "Gold"), "Gold"); assert.equal(toggle("Gold", "Green"), "Gold, Green"); assert.equal(toggle("gold , Rani", "Gold"), "Rani"); assert.equal(toggle("Rani,", "Gold"), "Rani, Gold"); assert.equal(toggle("Golden", "Gold"), "Golden, Gold");
  assert.equal(toggleWork("Embroidery, by hand", "Zari look"), "Embroidery, by hand, Zari look");
  assert.equal(toggleWork("Embroidery, by hand, Zari look", "Plain"), "by hand, Plain"); assert.equal(toggleWork("by hand, Plain", "Print"), "by hand, Print"); assert.equal(toggleWork("Plain", "Plain"), "");
});

test("sliding on changes the colour just added, never one that was already there", () => {
  let now = slideTo("Gold", "", "Green"); assert.deepEqual(now, { text: "Gold, Green", last: "Green" });
  now = slideTo(now.text, now.last, "Teal"); assert.deepEqual(now, { text: "Gold, Teal", last: "Teal" });
  now = slideTo(now.text, now.last, "Gold"); assert.deepEqual(now, { text: "Gold", last: "" });
  now = slideTo(now.text, now.last, "Navy"); assert.deepEqual(now, { text: "Gold, Navy", last: "Navy" });
  assert.deepEqual(slideTo(now.text, "", "Pink"), { text: "Gold, Navy, Pink", last: "Pink" }, "opening the line again adds one more");
});
