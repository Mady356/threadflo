/** Numbers written as words, in English, Hinglish and Hindi: "saadhe baarah hazaar" and "साढ़े बारह हज़ार" are 12500. */
const ONES: [number, string][] = [
  [1, "one ek एक"], [2, "two do दो"], [3, "three teen तीन"], [4, "four char chaar चार"], [5, "five paanch panch पाँच पांच"], [6, "six chhe che छह छः छे"], [7, "seven saat sat सात"], [8, "eight aath आठ"], [9, "nine nau नौ"], [10, "ten das दस"],
  [11, "eleven gyarah gyaarah ग्यारह"], [12, "twelve barah baarah बारह"], [13, "thirteen terah तेरह"], [14, "fourteen chaudah चौदह"], [15, "fifteen pandrah पंद्रह पन्द्रह"], [16, "sixteen solah सोलह"], [17, "seventeen satrah सत्रह"], [18, "eighteen atharah अठारह"], [19, "nineteen unnis उन्नीस"], [20, "twenty bees बीस"],
  [21, "ikkis इक्कीस"], [22, "bais बाईस"], [24, "chaubis चौबीस"], [25, "pachees pachis पच्चीस"], [30, "thirty tees तीस"], [35, "paintees पैंतीस"], [40, "forty chalis chalees चालीस"], [45, "paintalis पैंतालीस"], [50, "fifty pachaas pachas पचास"], [60, "sixty saath साठ"], [70, "seventy sattar सत्तर"], [75, "pachattar पचहत्तर"], [80, "eighty assi अस्सी"], [90, "ninety nabbe नब्बे"], [95, "pachanve पचानवे"], [99, "ninyanve निन्यानवे"],
  [1.5, "dedh डेढ़"], [2.5, "dhai dhaai ढाई अढ़ाई"],
];
const PART: [number, string][] = [[0.5, "saadhe sadhe साढ़े"], [0.25, "sava सवा"], [-0.25, "paune पौने"]], TIMES: [number, string][] = [[100, "hundred sau सौ"], [1000, "thousand hazaar hazar हजार"], [100000, "lakh lakhs लाख"]];
const plain = (w: string) => w.normalize("NFC").toLowerCase().replace(/\u093c/g, "").replace(/[ढड]़/g, (c) => c[0]);
const book = (list: [number, string][]) => new Map(list.flatMap(([n, words]) => words.split(" ").map((w): [string, number] => [plain(w), n])));
const one = book(ONES), part = book(PART), times = book(TIMES);
/** A small number alone stays a word ("de do" is "give it"), unless a time or a share follows it. */
const COUNTS = /^(?:din|days?|weeks?|haft\S*|months?|mahin\S*|ghant\S*|hours?|percent|pieces?|pcs|दिन|हफ्त\S*|महीन\S*|घंट\S*|प्रतिशत|पीस)$/;

export function numberWords(text: string) {
  const bits = text.split(/(\s+)/), out: string[] = [];
  for (let i = 0; i < bits.length; i++) {
    if (i % 2) { out.push(bits[i]); continue; } // the space between two words
    let total = 0, now: number | null = null, extra = 0, scaled = false, last = -1, tail = "";
    for (let j = i; j < bits.length; j += 2) {
      const [, word, after] = /^(.*?)([.,!?;:।)]*)$/.exec(bits[j])!, w = plain(word), n = one.get(w) ?? (/^₹?\d+(?:\.\d+)?$/.test(w) ? Number(w.replace("₹", "")) : undefined);
      if (part.has(w)) { if (now !== null) break; extra = part.get(w)!; } else if (n !== undefined) { if (now !== null && !(now >= 20 && n < 10)) break; now = (now ?? 0) + n + extra; extra = 0; } else if (times.has(w)) { total += (now ?? 1) * times.get(w)!; now = null; scaled = true; } else break;
      last = j; tail = after; if (after) break;
    }
    const digits = /^₹?\d/.test(bits[i]), next = last >= 0 ? plain((bits[last + 2] ?? "").replace(/[.,!?;:।)]+$/, "")) : "";
    if (last >= 0 && (scaled || (!digits && !tail && now !== null && COUNTS.test(next)))) { out.push(`${bits[i].startsWith("₹") ? "₹" : ""}${Math.round((total + (now ?? 0)) * 100) / 100}${tail}`); i = last; } else out.push(bits[i]);
  }
  return out.join("");
}
