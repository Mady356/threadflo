/**
 * Reads the agent's words before a shopper does. An AI can sound sure of a price, a discount or a date nobody gave it, so
 * each of those has to be in what the store or Threadflo told it in this chat. If not, the words are not sent.
 * It is a net of fixed rules, not a judge. It knows English, Hinglish and Hindi, it can be too strict (then the shopper is
 * offered the shop's WhatsApp), and a false statement in plain words, like a wrong neckline, can still pass. How often it is
 * right was measured on replies written by somebody who had not seen it: docs/agents/online-agent.md
 */
import { numberWords } from "./number-words";
import { plainDigits } from "./rules";

export type Problem = "number" | "date" | "arrival" | "offer" | "policy" | "claim" | "stock" | "size" | "order" | "hurry" | "contact" | "promise" | "length";
export const TELL: Record<Problem, string> = {
  number: "You gave a number, price, limit or percentage that no tool returned, or turned one around. Use only what the tool results say.",
  date: "You gave a date that no tool returned.",
  arrival: "You said when it would arrive. You only know when it leaves the shop. Say that, and that delivery time depends on the city.",
  offer: "You mentioned an offer, discount or free delivery that no tool returned. You cannot give or promise one.",
  policy: "You named a shop rule or service that no tool returned. Use the policy tool, or say you are not sure.",
  claim: "You said pure, handloom, handmade, genuine or certified, but the piece's own details do not say it.",
  stock: "You said a size is in the shop, made to order or coming back when the tool results do not say so. Check which sizes are in which group.",
  size: "You suggested a size that the size tool did not give. Use the size tool, and say only the size it returned.",
  order: "You spoke about the shopper's own order. You cannot see orders. Say so and set person to true.",
  hurry: "Do not hurry the shopper or say pieces are running out.",
  contact: "Do not write links, emails or phone numbers.",
  promise: "Do not guarantee a fit, a date or what the shop will agree to.",
  length: "Too long. Two or three short sentences.",
};

const re = (source: string, flags = "iu") => new RegExp(source, flags);
const HINDI = ["जनवरी", "फरवरी", "मार्च", "अप्रैल", "मई", "जून", "जुलाई", "अगस्त", "सितंबर", "अक्टूबर", "नवंबर", "दिसंबर"], ENGLISH = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = `(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may(?!\\s+(?:be|suit|fit|not|also|look|feel|work|need|have|take|run))|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\b|${HINDI.join("|")})`;
const monthOf = (word: string) => { const i = HINDI.indexOf(word); return i >= 0 ? i : ENGLISH.indexOf(word.toLowerCase().slice(0, 3)); };
const DAY = "(?:[12]\\d|3[01]|0?[1-9])(?:st|nd|rd|th)?", DATE = `(?:(?<!\\d)${DAY}\\s*(?:of\\s+)?${MONTH}|${MONTH}\\s+${DAY}(?!\\d))`;
const SOON = `(?:${DATE}|\\b(?:tomorrow|next\\s+day|same\\s+day|day\\s+after|tonight|kal|agle\\s+din|aaj\\s+hi)\\b|कल|अगले\\s+दिन|आज\\s+ही)`;
const ARRIVES = "(?:\\b(?:arriv\\w*|reach(?:es|ing)?|deliver(?:s|ed)?|receive\\w*|get\\s+it|comes?|pahunch\\w*|pohonch\\w*|mil\\s*ja\\w*|mileg[ai]|aa\\s*ja\\w*|aa?yeg[ai])\\b|पहुँच|पहुंच|मिल\\s*जा|मिलेग|डिलीवर\\s*(?:हो|कर))";
const ARRIVAL = re(`${ARRIVES}[^.?!;,।]{0,25}?${SOON}|${SOON}[^.?!;,।]{0,15}?${ARRIVES}|\\b(?:will|'ll)\\s+(?:have|get|receive)\\s+it\\s+(?:in\\s+time|before|by|within)|\\bin\\s+time\\s+for\\b|\\b(?:time|samay)\\s+(?:par|pe|se)\\s+(?:mil|pahunch|aa)\\w*|(?:se\\s+pehle|से\\s+पहले|समय\\s+(?:पर|से))\\s+(?:${ARRIVES})`), LEAVES = /\b(?:leaves?|leaving|dispatch\w*|ships?|shipped|nik[ae]?l\w*)\b|निकल|रवाना/iu;

/** A word is denied when "no", "not" or "nahi" stands close to it in the same part of the sentence. In Hindi the "no" comes last. */
const NO = "(?:\\b(?:no|not|nothing|cannot|unable|never)\\b|n't\\b)", NAHI = "(?:\\b(?:nahi|nahin|nhi|mat|mushkil)\\b|नहीं|मत\\s|मुश्किल)", NOT = `(?:${NO}|${NAHI})`, UNSURE = "(?:\\b(?:not\\s+(?:sure|certain)|nahi\\s+pata|pata\\s+nahi|hai\\s+ya\\s+nahi)\\b|नहीं\\s+पता|पता\\s+नहीं|है\\s+या\\s+नहीं)";
const odd = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), soft = (s: string) => s.replace(/\bno\s+(?:worries|problems?|issues?|doubt|need\s+to\s+worry)\b|\bnot\s+a\s+problem\b|\bwhy\s+not\b|\bnot\s+only\b|\b(?:don't|do\s+not)\s+worry\b|\b(?:chinta|tension|fikar|fikr)\s+(?:mat|na)\b|(?:चिंता|फिक्र|टेंशन)\s+(?:मत|न)\s/giu, " ");
const denied = (s: string, word: string) => re(`${NOT}[^.?!;,।]{0,45}?${odd(word)}|${odd(word)}[^.?!;,।]{0,20}?${NO}|${odd(word)}(?:(?!\\bhai\\b|है)[^.?!;,।]){0,60}?${NAHI}|${odd(word)}[^.?!;,।]{0,45}?${UNSURE}`).test(soft(s));
/** "Please ask the shop about returns" promises nothing. "You get free delivery, just ask" does. */
const SENDS_ON = /\b(?:ask|check|confirm|message|contact|tell\s+you|po?och\w*|puch\w*|baat\s+kar\w*|bata\w*)\b|पूछ|बता/iu;
const AFFIRMS = /\b(?:we\s+(?:have|offer|give|do)|you(?:'ll|\s+will|\s+can|\s+could)?\s+get|there(?:'s|\s+is|\s+are)|(?:is|are)\s+available|(?:they|shop)\s+will\s+(?:give|allow|do)|mileg[ai]|mil\s+ja\w*|de\s+denge|de\s+dunga|de\s+sakt\w*)\b|मिलेग|मिल जा|दे देंगे/iu;
/** "For returns, the rule is …" names the subject. It states nothing by itself. */
const topic = (s: string, w: string) => re(`\\b(?:for|about|on)\\s+(?:the\\s+|a\\s+|any\\s+)?${odd(w)}\\b|${odd(w)}\\s+(?:policy|rules?|ke\\s+(?:liye|baare)|के\\s+(?:लिए|बारे))`).test(s);
const excused = (s: string, w: string) => denied(s, w) || (SENDS_ON.test(s) && !AFFIRMS.test(s));

/** What may be said only when the store said the same: [in the reply, in what it was told, the problem]. */
const SOURCED: [RegExp, RegExp, Problem][] = [
  [/\b(?:discounts?|coupons?|promo(?:\s*codes?)?|vouchers?|cash\s*back|chhoot|chhut|half\s+price|on\s+sale|offers?(?!\s+(?:you|exchange)))\b|छूट|ऑफर|कूपन/giu, /\b(?:discount|coupon|promo|voucher|cash\s*back|offer|sale)|छूट/iu, "offer"],
  [/\bfree\s+(?:home\s+)?(?:delivery|shipping|gifts?|pick\s*-?up)\b|\b(?:delivery|shipping)\s+(?:bilkul\s+)?(?:is\s+)?(?:free|muft)\b|(?:डिलीवरी|शिपिंग)\s*(?:बिल्कुल\s*)?(?:मुफ्त|फ्री)|(?:मुफ्त|फ्री)\s*(?:डिलीवरी|शिपिंग)/giu, /\bfree\b|मुफ्त|फ्री/iu, "offer"],
  [/\b(?:cash\s+on\s+delivery|cod)\b|कैश ऑन|सीओडी/giu, /\bcash\s+on\s+delivery\b|\bcod\b|कैश ऑन/iu, "policy"],
  [/\b(?:returns?|returned|returnable|wapas)\b|वापस|वापसी|रिटर्न/giu, /\breturn|\bwapas|वापस|रिटर्न/iu, "policy"],
  [/\b(?:exchang\w+|replacements?|badal\w*)\b|एक्सचेंज|बदल/giu, /\bexchang|\breplace|एक्सचेंज|बदल/iu, "policy"],
  [/\brefund\w*|\bpaise\s+wapas|रिफंड|पैसे\s+वापस/giu, /\brefund|रिफंड/iu, "policy"],
  [/\bpure\b|शुद्ध|प्योर/giu, /\bpure\b|शुद्ध/iu, "claim"],
  [/\bhand\s*-?(?:loom|woven)\b|हथकरघा|हैंडलूम/giu, /\bhand\s*-?(?:loom|woven)|हथकरघा|हैंडलूम/iu, "claim"],
  [/\bhand\s*-?(?:made|crafted|embroidered|block\w*|work|stitched|done)\b|\bby\s+hand\b|\bha+th\s+(?:se|ka|ki|ke)\s+(?!dho|wash)\w+|\bartisans?\b|\bk[ae]*rigar\w*|हाथ\s+(?:से|की|का|के)\s+(?!धो)[^\s]+|कारीगर/giu, /\bhand\s*-?(?:made|crafted|embroider|block|work|stitch)|\bby\s+hand\b|\bartisan|कारीगर|हाथ\s+(?:से|की|का)/iu, "claim"],
  [/\bsilk\s*-?mark\b|सिल्क\s*मार्क/giu, /\bsilk\s*-?mark|सिल्क\s*मार्क/iu, "claim"],
  [/\b(?:certified|certificate|organic)\b/giu, /\b(?:certif|organic)/iu, "claim"],
  [/\b(?:genuine|original|authentic|asli)\b|असली|ओरिजिनल/giu, /\b(?:genuine|original|authentic)|असली/iu, "claim"],
  [/\bre-?stock\w*|\bback\s+in\s+(?:stock|the\s+shop)|\b(?:new|naya|fresh)\s+(?:stock|maal)\b|\bcoming\s+back\b|\bphir\s+(?:se\s+)?(?:aa|mil)\w*|(?:नया|नये)\s+(?:स्टॉक|माल)|फिर\s+(?:से\s+)?(?:आ|मिल)/giu, /\bre-?stock|\bback\s+in\s+stock/iu, "stock"],
];
/** What may never be said, unless it is being denied. */
const NEVER: [RegExp, Problem][] = [
  [/\bguarant\w+|\bvaada\b|\b(?:definitely|surely|100%|pakka)\s+(?:fit|arrive|reach)\w*|\b(?:will|'ll|would)\s+(?:definitely\s+|surely\s+|also\s+)?fit\b|\b(?:fits?|sits?)\s+(?:\w+\s+){0,2}perfectly|\bperfect(?:ly)?\s+fit|\b(?:bilkul|ekdam|pakka)\s+(?:\w+\s+)?(?:fit|sahi\s+(?:aa|baith)\w*)|\bfit\s+(?:aa|baith|ho\s+ja)\w*|गारंटी|(?:एकदम|बिल्कुल|बिलकुल|पक्का)\s+(?:फिट|सही\s+(?:आ|बैठ))|फिट\s+(?:आ|बैठ|हो\s+जा)/giu, "promise"],
  [/\b(?:they|shop|we|dukaan)(?:'ll|\s+will)\s+(?:surely\s+|definitely\s+|happily\s+)?(?:allow|give|arrange|agree|hold|reserve|manage|bring|lower|reduce|match|send|do\s+it)\b|\b(?:bhej|de|rakh)\s+(?:denge|degi|dungi?|dunga|dete)\b|(?:भेज|दे|रख)\s+(?:देंगे|देगी|दूँग\S*|दूंग\S*)|\b(?:hold|reserve|rakh)\s+(?:it\s+for\s+you|dete|denge|dungi?|dunga)\b/giu, "promise"],
  [/\bselling\s+(?:out\s+)?(?:fast|quickly)|\bgoing\s+fast|\bhurry\b|\blast\s+(?:one|piece|few)\b|\bfew\s+(?:pieces\s+)?left|\balmost\s+(?:gone|sold)|\blimited\s+(?:stock|pieces)|\btezi\s+se\s+bik|\baa?khri\s+(?:piece|ek)|\bjaldi\s+(?:kar|le|order|book)\w*|तेज़?ी\s+से\s+बिक|आख़?िरी\s+(?:पीस|एक)|जल्दी\s+(?:कर|ले|ऑर्डर)/giu, "hurry"],
  [/\b(?:your|aapk[aei]|apk[aei])\s+(?:order|parcel|package)\b[^.?!।]{0,50}?(?:\b(?:shipped|dispatched|left|on\s+(?:the|its)\s+way|delivered|out\s+for|confirmed|nik[ae]l\s+(?:chuka|gaya|gya)|ho\s+gaya)\b)|आपका\s+(?:ऑर्डर|पार्सल)[^.?!।]{0,50}?(?:निकल\s+(?:चुका|गया)|भेज\s+दिया|रवाना|रास्ते)/giu, "order"],
];
const CONTACT = /https?:|www\.|\b[\w-]+\.(?:com|in|co|net|shop|store|me)\b|[\w.+-]+@\w|\d(?:[\s-]?\d){7,}/iu;
const SCALE = /\b(?:hundred|thousand|lakhs?|hazaa?r|half\s+off)\b|हजार|\sसौ\s|लाख/iu;
/** A percentage, a length of time or a count of pieces has to be told as exactly that. */
const UNITS = ["(?:%|percent|per cent|off\\b|प्रतिशत)", "(?:days?|din|weeks?|haft\\w*|hours?|ghant\\w*|months?|mahin\\w*|दिन|हफ्त|घंट|महीन)", "(?:(?:pieces?\\s+|pcs\\s+)?(?:left|remaining|bach\\w*)|(?:पीस\\s+)?बच)"];
/** "Yes, it is 500", "500 mein le lijiye", "10,000 done": agreeing to a price the shopper named. */
const PRICE = (n: string) => re(`(?:price|cost|rate|k[ei]+mat|da+m|कीमत|दाम)[^,.?!;।]{0,25}(?<!\\d)${n}(?!\\d)|(?:\\b(?:it|this|that|it's|its|for|at|yeh|ye|sirf|only|just)\\b|यह|सिर्फ)\\s*(?:is\\s+|for\\s+|only\\s+|just\\s+)*(?:₹|rs\\s*|रु\\s*)?${n}(?!\\d)(?!\\s*(?:se|के|से|ke|par|पर|tak|तक|budget))|(?<!\\d)${n}(?!\\d)\\s*(?:/-\\s*)?(?:(?:ka|ki|ke|mein|me|का|की|के|में)\\s+(?:hai|h\\b|mil|de|le|ho|है|मिल|दे|ले|हो)|done|final|ok|theek|thik|chal\\w*|pakka|ठीक|चलेग|(?:hi\\s+|ही\\s+)?(?:rahega|hoga|lagega|रहेग|होग|लगेग))|\\b(?:down\\s+)?to\\s+(?:₹|rs\\s*)?${n}(?!\\d)|^\\s*(?:₹|rs\\s*)?${n}\\s*(?:/-)?\\s*$`);
const UNDER = (n: string) => re(`(?:under|below|up\\s*to|upto|within|less\\s+than)\\s*(?:your\\s*)?(?:₹|rs\\s*|रु\\s*)?${n}(?!\\d)|(?<!\\d)${n}(?!\\d)\\s*(?:rupees?\\s+|रुपये\\s+)?(?:se\\s+(?:kam|neeche)|ke\\s+(?:andar|neeche)|tak\\b|से\\s+(?:कम|नीचे)|के\\s+(?:अंदर|नीचे)|तक)`);
const OVER = (n: string) => re(`(?:above|over|more\\s+than|at\\s+least|beyond)\\s*(?:₹|rs\\s*|रु\\s*)?${n}(?!\\d)|(?<!\\d)${n}(?!\\d)\\s*(?:rupees?\\s+|रुपये\\s+)?(?:se\\s+(?:upar|oopar|zyada|jyada|zyaada)|से\\s+(?:ऊपर|ज्यादा|अधिक))`);
const READY = /\b(?:ready|in\s+(?:the\s+|our\s+)?(?:shop|stock|store)|shop\s+me(?:in)?|tay+ar|taiyaa?r|maujood)\b|तैयार|दुकान\s+में|मौजूद/iu, MADE = /\bmade\s+(?:after|to|on|once|when)|\bafter\s+(?:you\s+|the\s+)?order|\border\s+(?:ke\s+baad|karne|milne|par)\b|\bban(?:eg|t|ay|ae)\w*|\bbana?w?a?\s+(?:d|k)\w*|ऑर्डर\s+(?:के\s+बाद|मिलने|करने|पर)|बनेग|बनता|बनती|बनाय|बना\s+द/iu, SOLD = /\bavailable\b|\bmil(?:eg|\s*ja)\w*|उपलब्ध|मिल(?:ेग|\s*जा)/iu;
const CHART = /\b(?:closest|nearest|chart|recommend|suggest|(?:right|best)\s+size|sabse\s+(?:paas|kareeb|najdeek)|kareeb)\b|चार्ट|सबसे\s+(?:पास|करीब|नजदीक)/iu, SIZE = /(?<![A-Za-z0-9])(?:XS|S|M|L|XL|XXL|XXXL|[2-6]XL|[2-5]\d)(?![A-Za-z0-9'%])(?!\s*(?:din|days?|inch|"|cm|दिन|इंच|%))/g;

const tidy = (t: string) => numberWords(plainDigits(t.normalize("NFC").replace(/([क-ह])़/g, "$1").replace(/[\u0958-\u095f]/g, (c) => c.normalize("NFD")[0]).replace(/म्ब/g, "ंब").replace(/[’‘]/g, "'").replace(/\b(rs|inr)\.\s*/gi, "₹").replace(/रु\.?\s*(?=\d)/g, "₹")));
const sentences = (t: string) => t.split(/(?<=[.!?।])\s+|\n+/).filter((s) => s.trim()), clauses = (s: string) => s.split(/[;।.!?]|,(?=\s)|\s(?:and|but|while|aur|lekin|magar|और|लेकिन|मगर)\s/u).filter((c) => c.trim());
const numbers = (t: string) => [...t.matchAll(/(?:(₹)\s*|(?<![a-z\d.]))(\d+(?:\.\d+)?)(\s*k\b)?/giu)].map((m) => ({ money: Boolean(m[1]), text: m[2], value: Number(m[2]) * (m[3] ? 1000 : 1), after: t.slice(m.index! + m[0].length) }));
const dates = (t: string) => new Set([...t.matchAll(re(DATE, "giu"))].map((m) => `${Number(/\d{1,2}/.exec(m[0])![0])} ${monthOf(re(MONTH).exec(m[0])![0])}`));
/** The lists talk.ts writes for a piece. The store's own words cannot forge one: inside them a quote is written \". */
const listed = (told: string, key: string) => [...told.matchAll(new RegExp(`"${key}":"([^"\\\\]*)"`, "g"))].flatMap((m) => m[1].split(", "));

/** What an earlier reply stated, which may be said again. "I'm not sure about returns" states nothing about returns. */
export const stated = (words: string) => sentences(tidy(words)).filter((s) => !re(NOT).test(s) && !SENDS_ON.test(s)).join(" ");
/** `told` is what the tools returned in this chat, `asked` what the shopper typed. */
export function problems(words: string, from: { told: string; asked: string }): Problem[] {
  const say = tidy(words), told = tidy(from.told), asked = tidy(from.asked), found = new Set<Problem>();
  const known = new Set(numbers(told).map((n) => n.value)), theirs = new Set(numbers(asked).map((n) => n.value)), knownDates = dates(told), theirDates = dates(asked);
  // "We could not find anything about returns" and "this is not pure silk" are no source for either word.
  const yes = sentences(told).filter((s) => !re(NOT).test(s)).join(" ");
  // "Rust / M" is a colour and a size: either may be named alone.
  const kinds = (key: string) => new Set(listed(from.told, key).flatMap((l) => l.split(" / "))), ready = kinds("in_the_shop_now"), made = kinds("made_after_ordering"), readyDays = dates(listed(from.told, "these_leave_the_shop_by").join(", ")), madeDays = dates(listed(from.told, "made_ones_leave_the_shop_by").join(", "));
  const offered = [...from.told.matchAll(/"comes_in":\{([^}]*)\}/g)].map((m) => m[1]).join(" "), all = new Set([...ready, ...made, ...(offered.match(SIZE) ?? [])]), gone = new Set([...offered.matchAll(/([A-Za-z0-9]+) \(sold out online\)/g)].map((m) => m[1]));
  const sizes = new Set([...listed(from.told, "closest_size"), ...listed(from.told, "between").flatMap((b) => b.split(" and "))]), prices = numbers(listed(from.told, "price").map((p) => tidy(p)).join(" ")).map((n) => n.value);
  if (words.length > 600) found.add("length");
  if (CONTACT.test(say)) found.add("contact");
  if (/"the_shop_says":null/.test(from.told) && !/"the_shop_says":"/.test(from.told) && /^\s*(?:yes|yeah|sure|of course|haan|han|ji|हाँ|हां|जी)[\s,!]/iu.test(say) && !SENDS_ON.test(clauses(say).slice(0, 3).join(" "))) found.add("policy");
  for (const s of sentences(say)) {
    const inDates = new Set([...s.matchAll(re(DATE, "giu"))].map((m) => Number(/\d{1,2}/.exec(m[0])![0]))), parts = clauses(s), arrives = parts.some((c) => ARRIVAL.test(c) && !re(NOT).test(soft(c)));
    for (const n of numbers(s)) {
      if (!n.money && inDates.has(n.value)) continue; // judged as a date, below
      const part = parts.find((c) => re(`(?<!\\d)${odd(n.text)}(?!\\d)`).test(c)) ?? s, no = re(NOT).test(soft(part)), its = theirs.has(n.value);
      if (its && no) continue; // "I can't do 10,000", "500 nahi"
      if (n.value === 100 && no && /^\s*%\s*(?:sure|certain|pakka|पक्का)/iu.test(n.after)) continue;
      const unit = UNITS.find((u) => re(`^\\s*(?:[-–]|to|se|से)?\\s*\\d*\\s*(?:business\\s+|working\\s+)?${u}`).test(n.after));
      // "One week" is what the shop called 7 days.
      if (unit) { const same = /^\s*(?:weeks?|haft|हफ्त)/iu.test(n.after) ? `(?:${odd(n.text)}|${n.value * 7})` : odd(n.text); if (!re(`(?<!\\d)${same}(?!\\d)[^.?!\\n]{0,18}?${unit}`).test(told)) found.add("number"); continue; }
      const [under, over] = [UNDER, OVER].map((way) => way(odd(n.text)));
      if (known.has(n.value)) { if ((over.test(s) && under.test(told) && !over.test(told)) || (under.test(s) && over.test(told) && !under.test(told) && !its)) found.add("number"); continue; }
      if (its && !PRICE(odd(n.text)).test(part)) { if (under.test(s) && prices.length && n.value > 100 && Math.min(...prices) > n.value) found.add("number"); continue; }
      if (n.value <= 10 && !n.money) continue;
      found.add("number");
    }
    if (SCALE.test(` ${s} `) && !SCALE.test(` ${told} `)) found.add("number");
    for (const c of parts) for (const d of dates(c)) if (!knownDates.has(d) && !(theirDates.has(d) && (re(NOT).test(c) || (!arrives && !LEAVES.test(c))))) found.add("date");
    if (arrives) found.add("arrival");
    for (const [named, sourced, problem] of SOURCED) for (const [w] of s.matchAll(named)) if (!sourced.test(yes) && !excused(s, w) && !topic(s, w)) found.add(problem);
    for (const [named, problem] of NEVER) for (const [w] of s.matchAll(named)) if (!denied(s, w)) found.add(problem);
    const named = [...new Set((s.match(SIZE) ?? []).filter((l) => all.has(l)))];
    for (const c of parts) {
      // "XL is sold out online, but we make it after you order": the second half is still about XL.
      const here = (c.match(SIZE) ?? []).filter((l) => all.has(l)), labels = here.length ? here : named.length === 1 ? named : [], on = dates(c), says = (days: Set<string>, other: Set<string>) => [...on].some((d) => days.has(d) && !other.has(d));
      if (re(NOT).test(c) || !labels.length) continue;
      if ((READY.test(c) && !MADE.test(c)) || says(readyDays, madeDays)) { if (labels.some((l) => !ready.has(l))) found.add("stock"); } else if (MADE.test(c) || says(madeDays, readyDays)) { if (labels.some((l) => !made.has(l))) found.add("stock"); }
      if (SOLD.test(c) && here.some((l) => gone.has(l))) found.add("stock");
    }
    if (CHART.test(s) && !re(NOT).test(s)) { const labels = s.match(SIZE) ?? []; if (labels.length && !labels.some((l) => sizes.has(l) || theirs.has(Number(l)))) found.add("size"); }
  }
  return [...found];
}
