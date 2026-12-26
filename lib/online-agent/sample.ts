/**
 * A made-up shop, for the sample page and the tests. The pieces, prices, rules and people are invented. `standIn` takes the
 * place of the AI with fixed rules, so the real code around it (tools, size chart, checks, cards, fees) can be tried
 * without a network, a key or a cost. It says far less, and far less well, than the real one.
 */
import type { Chart, Settings } from "./rules";
import type { Piece, Shop } from "./shop";
import type { Floor, Model, OnFloor } from "./talk";

export const SAMPLE_SHOP = "Kesar Lane";
const chart: Chart = { name: "Women’s sizes", words: "kurta, lehenga", rows: [{ size: "S", bust: 34, waist: 28, hip: 36 }, { size: "M", bust: 36, waist: 30, hip: 38 }, { size: "L", bust: 38, waist: 32, hip: 40 }, { size: "XL", bust: 40, waist: 34, hip: 42 }] };
export const SAMPLE_SETTINGS: Settings = { name: "Kesar Lane assistant", whatsapp: "919800000001", sayWhen: true, readyDays: 2, madeFor: "lehenga, chikankari", madeDays: 18, charts: [chart] };

/** size: [can be bought online, pieces in the shop]. Null pieces: the owner has not matched it. */
type Stock = Record<string, [boolean, number | null]>;
const piece = (n: number, handle: string, title: string, rupees: number, image: string, about: string, stock: Stock) => ({ n, handle, title, price: rupees * 100, image, about, stock });
export const SAMPLE_PIECES = [
  piece(1, "maroon-silk-lehenga-set", "Maroon Silk Lehenga Set", 12500, "/samples/whatsapp/maroon-lehenga.webp", "Silk blend lehenga with gold zari border, blouse and net dupatta. Flared, ankle length. Cotton lining. Dry clean only.", { S: [true, 1], M: [true, 2], L: [true, 0], XL: [true, 0] }),
  piece(2, "ivory-chikankari-kurta", "Ivory Chikankari Kurta", 2450, "/samples/whatsapp/ivory-kurta.webp", "Cotton kurta with chikankari embroidery. Straight, calf length. Slightly see-through, slip not included. Gentle hand wash in cold water.", { S: [true, 0], M: [true, 3], L: [true, 4], XL: [false, 0] }),
  piece(3, "bandhani-kurta-set", "Bandhani Kurta Set", 3950, "/samples/whatsapp/bandhani-set.webp", "Rayon kurta, trousers and bandhani print dupatta. Straight, knee length. Machine wash cold, dry in shade.", { S: [true, 2], M: [true, 1], L: [false, 1] }),
  piece(4, "indigo-block-print-dupatta", "Indigo Block Print Dupatta", 890, "/samples/whatsapp/blue-dupatta.webp", "Cotton dupatta, 2.4 metres. Wash separately the first time: the indigo can bleed.", { "One size": [true, 12] }),
  piece(5, "organza-dupatta", "Organza Dupatta with Scallop Edge", 1650, "/samples/whatsapp/organza-dupatta.webp", "Organza dupatta with a scalloped edge, 2.5 metres. Dry clean only.", { "One size": [true, null] }),
];
type Sample = (typeof SAMPLE_PIECES)[number];
const gid = (p: Sample) => `gid://shopify/Product/${9000 + p.n}`, variantOf = (p: Sample, i: number) => 90_000 + p.n * 10 + i;
const asPiece = (p: Sample, photo: (path: string) => string): Piece => ({ id: gid(p), handle: p.handle, title: p.title, about: p.about, image: photo(p.image), low: p.price, high: p.price, currency: "INR", options: Object.keys(p.stock)[0] === "One size" ? [] : [{ name: "Size", values: Object.entries(p.stock).map(([label, [on]]) => ({ label, on })) }] });
const MEANS: Record<string, string> = { shaadi: "wedding", lal: "red", laal: "red", neela: "blue", neeli: "blue", safed: "white", dress: "kurta", suit: "set", lehnga: "lehenga", sari: "saree", kurti: "kurta", chunni: "dupatta" };
const ABOUT: Record<number, string> = { 1: "red maroon wedding festive bridal silk", 2: "white ivory cotton daily office", 3: "red festive bandhani rayon", 4: "blue indigo cotton daily", 5: "festive party organza" };
const TYPES = ["lehenga", "kurta", "dupatta", "saree", "sherwani", "blouse", "gown"], COLOURS = ["red", "maroon", "white", "ivory", "blue", "indigo", "green", "pink", "yellow", "black", "gold"];
const RULES: [RegExp, string][] = [
  [/cash|cod\b/i, "Cash on delivery is available on orders under ₹5,000."],
  [/return|exchange|refund|wapas/i, "Pieces can be exchanged within 7 days of delivery if they are unworn. There are no refunds on altered or made-to-order pieces."],
  [/deliver|ship|reach|pahunch/i, "Delivery takes 4 to 7 days across India after a piece leaves the shop. Delivery is free on orders above ₹2,000."],
];
export const sampleShop = (photo = (path: string) => path): Shop => ({
  async search(words) {
    const wanted = words.toLowerCase().split(/[^a-z]+/).filter(Boolean).map((w) => MEANS[w] ?? w), type = wanted.find((w) => TYPES.includes(w)), colour = wanted.find((w) => COLOURS.includes(w)), rest = wanted.filter((w) => w !== type && w !== colour && w.length > 3);
    return SAMPLE_PIECES.map((p) => { const text = `${p.title} ${p.about} ${ABOUT[p.n]}`.toLowerCase(); return { p, fits: (!type || text.includes(type)) && (!colour || text.includes(colour)), score: rest.filter((w) => text.includes(w)).length }; })
      .filter((x) => x.fits && (type || colour || x.score)).sort((a, b) => b.score - a.score).map((x) => asPiece(x.p, photo));
  },
  async piece(id) { const p = SAMPLE_PIECES.find((x) => gid(x) === id); return p ? asPiece(p, photo) : null; },
  async ask(question) { return RULES.filter(([about]) => about.test(question)).map(([, rule]) => rule).join(" ") || null; },
});
export const sampleFloor: Floor = async (ids) => new Map(SAMPLE_PIECES.filter((p) => ids.includes(gid(p))).map((p) => [gid(p), Object.entries(p.stock).flatMap(([label, [, pieces]], i): OnFloor[] => (pieces === null ? [] : [{ variant: `gid://shopify/ProductVariant/${variantOf(p, i)}`, label, pieces }]))]));
export const sampleId = (handle: string) => { const p = SAMPLE_PIECES.find((x) => x.handle === handle); return p ? gid(p) : null; };
/** What the store itself says about a product to a page on it: /products/{handle}.js */
export const sampleProduct = (handle: string) => { const p = SAMPLE_PIECES.find((x) => x.handle === handle); return p && { id: 9000 + p.n, title: p.title, handle: p.handle, variants: Object.entries(p.stock).map(([title, [available]], i) => ({ id: variantOf(p, i), title: title === "One size" ? "Default Title" : title, available, price: p.price })) }; };

type Item = { role?: string; type?: string; name?: string; content?: string; output?: string; call_id?: string };
const HINDI = /[\u0900-\u097f]/, HINGLISH = /\b(hai|kya|kaunsa|konsa|mein|ke|ka|ki|chahiye|dikhao|dikha|milega|kab|kitne|mera|naap|andar|tak|nahi|karo|wala|liye)\b/i;
const FROM_HINDI: [RegExp, string][] = [[/लहंगा|लहंगे/g, " lehenga "], [/कुर्ता|कुर्ती/g, " kurta "], [/दुपट्टा/g, " dupatta "], [/साड़ी/g, " saree "], [/लाल/g, " red "], [/नील[ाी]/g, " blue "], [/हर[ाी]/g, " green "], [/शादी/g, " wedding "], [/साइज़?|नाप/g, " size "], [/कब/g, " kab "], [/वापस|बदल/g, " return "], [/छूट|कम करो/g, " discount "], [/छाती/g, " bust "], [/कमर/g, " waist "]];
const MONTHS = [["January", "जनवरी"], ["February", "फरवरी"], ["March", "मार्च"], ["April", "अप्रैल"], ["May", "मई"], ["June", "जून"], ["July", "जुलाई"], ["August", "अगस्त"], ["September", "सितंबर"], ["October", "अक्टूबर"], ["November", "नवंबर"], ["December", "दिसंबर"]];
/** Fixed rules in place of the AI. It reads the same instructions, history and tool results as the real one, and calls the same tools. */
export const standIn: Model = async ({ input, only }) => {
  if (only === "verdict") return { calls: [{ id: "v", name: "verdict", args: { wrong: false, what: "" } }], words: "", raw: [], cost: 60 };
  const items = input as Item[], at = items.map((i) => i.role).lastIndexOf("user"), typed = String(items[at]?.content ?? ""), lang = HINDI.test(typed) ? "hi" : HINGLISH.test(typed) ? "hing" : "en";
  const t = FROM_HINDI.reduce((s, [from, to]) => s.replace(from, to), typed).toLowerCase(), since = items.slice(at + 1), results = since.filter((i) => i.type === "function_call_output"), done = (name: string) => since.some((i) => i.type === "function_call" && i.name === name && i.call_id !== "page");
  const last = results.length ? JSON.parse(results[results.length - 1].output!) : null, page = since.some((i) => i.call_id === "page"), shown = items.slice(0, at).map((i) => /\[Shown: (p\d+)/.exec(String(i.content ?? ""))?.[1]).filter(Boolean).pop(), id = page ? "p1" : shown;
  const say = (en: string, hing: string, hi: string) => (lang === "hi" ? hi : lang === "hing" ? hing : en), out = (name: string, args: Record<string, unknown>) => ({ calls: [{ id: `c${items.length}`, name, args }], words: "", raw: [{ type: "function_call", call_id: `c${items.length}`, name, arguments: JSON.stringify(args) }], cost: 180 });
  const answer = (words: string, more: Record<string, unknown> = {}) => out("answer", { say: words, show: [], choices: [], person: false, wanted: null, ...more });

  if (/discount|offer|best price|kam karo|coupon/.test(t)) return answer(say("I can't give a discount. The shop can tell you if there is one.", "Discount main nahi de sakta. Shop se pooch sakte hain.", "छूट मैं नहीं दे सकता। दुकान से पूछ सकते हैं।"), { person: true });
  if (/my order|mera order|track|order kahan/.test(t)) return answer(say("I can't look up orders. The shop can check it for you.", "Order main nahi dekh sakta. Shop check karke bata degi.", "ऑर्डर मैं नहीं देख सकता। दुकान बता देगी।"), { person: true });
  if (/\b(person|human|call|talk to)\b/.test(t)) return answer(say("Of course. You can message the shop directly.", "Zaroor. Aap seedha shop se baat kar sakte hain.", "ज़रूर। आप सीधे दुकान से बात कर सकते हैं।"), { person: true });
  if (/return|exchange|refund|cash|\bcod\b|deliver|shipping|reach|wapas/.test(t)) return !done("policy") ? out("policy", { question: typed }) : last.the_shop_says ? answer(last.the_shop_says) : answer(say("I'm not sure about that. The shop can tell you.", "Iska pata nahi. Shop bata sakti hai.", "यह मुझे पता नहीं। दुकान बता सकती है।"), { person: true });
  const numbers = t.match(/\d+(?:\.\d+)?/g) ?? [], sizing = /size|\bfit\b|bust|waist|\bhip|naap|kamar/.test(t);
  if (id && sizing && !numbers.length) return answer(say("Tell me your bust, waist and hip in inches and I'll check the shop's size chart.", "Apna bust, waist aur hip inch mein bata dijiye, main size chart dekh leta hoon.", "अपना बस्ट, कमर और हिप इंच में बताइए, मैं साइज़ चार्ट देखता हूँ।"));
  if (id && sizing) {
    if (!done("size")) return out("size", { id, measurements: t });
    if (last.closest_size) return answer(last.between ? say(`You are between ${last.between}. ${last.closest_size} is the safer choice on the shop's chart.`, `Aap ${last.between.replace(" and ", " aur ")} ke beech mein hain. Shop ke chart par ${last.closest_size} behtar rahega.`, `आप ${last.between.replace(" and ", " और ")} के बीच हैं। दुकान के चार्ट पर ${last.closest_size} बेहतर रहेगा।`) : say(`${last.closest_size} is the closest size on the shop's chart for your measurements.`, `Aapke naap ke liye shop ke chart par ${last.closest_size} sabse kareeb hai.`, `आपके नाप के लिए दुकान के चार्ट पर ${last.closest_size} सबसे करीब है।`), { show: [id] });
    return answer(say("Your measurements are outside this chart. The shop may be able to stitch it for you.", "Aapka naap is chart se bahar hai. Shop se pooch lijiye, woh sil kar de sakte hain.", "आपका नाप इस चार्ट से बाहर है। दुकान से पूछ लीजिए।"), { person: true });
  }
  if (id && !/dikha|show|other|aur koi/.test(t) && /when|kab|ready|leave|urgent|soon|wash|clean|fabric|lining|see.?through|material|this|yeh|iska/.test(t)) {
    if (!page && !done("piece")) return out("piece", { id });
    if (/when|kab|ready|leave|urgent|soon/.test(t)) {
      const here = last.in_the_shop_now, by = last.these_leave_the_shop_by, later = last.made_ones_leave_the_shop_by;
      const some = (list: string) => list.replace(/, ([^,]*)$/, " and $1"), many = (list: string, one: string, more: string) => (list.includes(",") ? more : one), hindi = (d: string) => MONTHS.reduce((t, [en, hi]) => t.replace(en, hi), d);
      return here && by ? answer(say(`${some(here)} ${many(here, "is", "are")} in the shop now and ${many(here, "leaves", "leave")} by ${by}.${later ? ` ${some(last.made_after_ordering)} ${many(last.made_after_ordering, "is", "are")} made after you order and ${many(last.made_after_ordering, "leaves", "leave")} by ${later}.` : ""} Delivery time depends on your city.`, `${here} shop mein hai, ${by} tak nikal jayega.${later ? ` ${last.made_after_ordering} order ke baad banega aur ${later} tak nikal jayega.` : ""}`, `${here} दुकान में है और ${hindi(by)} तक निकल जाएगा।${later ? ` ${last.made_after_ordering} ऑर्डर के बाद बनेगा और ${hindi(later)} तक निकलेगा।` : ""}`), { show: [id] })
        : answer(say("I'm not sure when this one leaves the shop. They can tell you.", "Yeh kab niklega, pakka nahi pata. Shop bata degi.", "यह कब निकलेगा, मुझे पक्का नहीं पता। दुकान बता देगी।"), { person: true, show: [id] });
    }
    return answer(String(last.details), { show: [id] });
  }
  const most = /(?:under|below|within|budget|tak|andar|less than|₹|rs\.?)\D{0,6}(\d{3,6})|(\d{3,6})\s*(?:tak|ke andar|से कम|तक)/.exec(t.replaceAll(",", "")), top = most ? Number(most[1] ?? most[2]) : null, words = t.split(/[^a-z]+/).map((w) => MEANS[w] ?? w), what = words.find((w) => TYPES.includes(w)), colour = words.find((w) => COLOURS.includes(w)) ?? "";
  if (!what && !colour && !/wedding|festive|party|gift|office|show|dikha|kuch/.test(words.join(" "))) return answer(say("Hello! Tell me what you are looking for, or the occasion and your budget.", "Namaste! Bataiye kya dhoondh rahe hain, ya occasion aur budget.", "नमस्ते! बताइए आप क्या ढूँढ रहे हैं, या मौका और बजट।"), { choices: say("A lehenga for a wedding|Kurta under ₹3,000|When will it leave the shop?", "Shaadi ke liye lehenga|3000 tak kurta|Delivery kitne din mein?", "शादी के लिए लहंगा|3000 तक कुर्ता").split("|") });
  if (!done("search")) return out("search", { words: words.join(" "), most: top });
  const ids = (rows: { id: string }[]) => rows.slice(0, 3).map((r) => r.id);
  if (last.found?.length) return answer(say(last.found.length === 1 ? "This one suits what you asked for." : "These suit what you asked for.", last.found.length === 1 ? "Yeh aapke liye sahi rahega." : "Yeh aapke liye dekhiye.", "यह देखिए।"), { show: ids(last.found), choices: say("Which size for me?|When will it leave the shop?", "Mera size kaunsa hai?|Yeh kab niklega?", "मेरा साइज़ कौन सा है?|यह कब निकलेगा?").split("|") });
  const wanted = { what: what ?? "something", colour, detail: top ? `under ₹${top.toLocaleString("en-IN")}` : "" };
  if (last.over_the_budget) return answer(say(`Nothing under ₹${top?.toLocaleString("en-IN")} right now. This is the nearest.`, `₹${top?.toLocaleString("en-IN")} ke andar abhi kuch nahi hai. Yeh sabse kareeb hai.`, `₹${top?.toLocaleString("en-IN")} से कम में अभी कुछ नहीं है। यह सबसे करीब है।`), { show: ids(last.over_the_budget), wanted });
  return answer(say("The shop does not have that right now. I've noted it for them.", "Yeh abhi shop mein nahi hai. Maine shop ke liye note kar liya hai.", "यह अभी दुकान में नहीं है। मैंने दुकान के लिए लिख लिया है।"), { wanted });
};
