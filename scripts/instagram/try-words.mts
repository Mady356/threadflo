// OPENAI_API_KEY=… npm run instagram:words. Asks the real AI for words about made-up items, and prints what the rules threw out.
// Costs a few rupees. Nothing is read from Threadflo and nothing is saved.
import { unsaid } from "../../lib/instagram/claims";
import { wordsAi } from "../../lib/instagram/release";
import { cleanUnderstood, understoodRows } from "../../lib/instagram/style";
import { factsText, openaiAsk, ownWords, suggest, understand, type Fact } from "../../lib/instagram/words";

const ai = wordsAi(); if (!ai) { console.error("Set OPENAI_API_KEY first."); process.exit(1); }
const ask = openaiAsk(ai), item = (name: string, price: number, ...details: [string, string][]): Fact => ({ name, price, details });
const items = [item("Maroon lehenga", 18500, ["Kind", "Lehenga"], ["Work", "Zari work"]), item("Blue cotton kurta", 1450, ["Kind", "Kurta"], ["Fabric", "Cotton"]), item("Green saree", 3200)];
const shops = ["Hamari dukaan 40 saal purani hai. Royal lagna chahiye, par simple. Price mat likho, log message karein.", "हम शुद्ध सिल्क की साड़ियों के लिए जाने जाते हैं। अपनापन लगना चाहिए। दाम लिखो।", "Fun and young! Bright colours, quick reels, show the price, use emojis.", "અમારી દુકાન સાદી છે. ઓછા શબ્દો. ગુજરાતીમાં લખો."];
let all = 0, out = 0;
for (const words of shops) {
  const seen = await understand(ask, { words, facts: factsText(items.slice(0, 1), true), liked: [] }), understood = cleanUnderstood(seen.understood), directions = { words, understood, rules: [], days: [] };
  console.log(`\n=== ${words}\n${understoodRows(understood).map(([k, v]) => `    ${k}: ${v}`).join("\n")}\n    Example: ${seen.sample.words}`);
  for (const i of items) {
    const told = factsText([i], understood.price === "show"); console.log(`\n  ${told}`);
    for (const s of await suggest(ask, { facts: told, directions, kind: "a post about this item", seen: [] })) { const bad = unsaid(s.words, s.english, told, "", ownWords(directions)); all++; if (bad.length) out++; console.log(`  ${bad.length ? `THROWN OUT (${bad.join(", ")})` : "kept"}: ${s.words}\n      ${s.english}`); }
  }
}
console.log(`\n${ai.model}: ${out} of ${all} thrown out. Read the kept ones: does any say something the item does not?`);
