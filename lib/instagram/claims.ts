/**
 * Words for a post are public and carry the shop's name, so nothing goes in that the item's record or the owner did not say.
 * Two lists of fixed rules, no AI: the online agent's own (prices, numbers, dates, offers, pure, handloom, hurry …), and below
 * them the cloths and the kinds of work, which there may be read from the store's page but here only from the record.
 * Each suggestion comes with a plain English meaning, and both are checked, so the rules also reach languages they do not know.
 */
import { problems, type Problem } from "@/lib/online-agent/check";

const word = (source: string) => new RegExp(`(?<![\\p{L}\\p{M}])(?:${source})(?![\\p{L}\\p{M}])`, "iu");
/** One entry for each cloth or kind of work, in the ways it is written. A shop that said "zari" said it in every script. */
const NAMED: [string, RegExp][] = ([
  ["silk", "silks?|silky|resham\\w*|रेशम\\S*|सिल्क|pattu|tussar|tussah|tasar|टसर"], ["cotton", "cottons?|soo?ti|सूती|कॉटन"], ["linen", "linen|लिनन|लिनेन"], ["wool", "wool\\w*|pashmina|पश्मीना|ऊन\\S*"],
  ["velvet", "velvet\\w*|makhmal\\w*|मखमल\\S*|वेलवेट"], ["georgette", "georgette|जॉर्जेट|जार्जेट"], ["chiffon", "chiffon|शिफॉन|शिफ़ॉन"], ["crepe", "crepe|क्रेप"], ["organza", "organza|ऑर्गेंजा|ऑर्गैंज़ा|आर्गेंजा"], ["satin", "satin|साटन|सैटिन"],
  ["net", "net\\s+(?:saree|sari|dupatta|lehenga|fabric|cloth|ka|ki|ke|work)|नेट\\s+(?:की|का|के)"], ["rayon", "rayon|viscose|रेयॉन"], ["khadi", "khadi|खादी"], ["tissue", "tissue|टिश्यू|टिशू"], ["brocade", "brocades?|kimkhwab|kinkhab|ब्रोकेड"], ["denim", "denim"], ["leather", "leather|लेदर"], ["jacquard", "jacquard|जैकार्ड"], ["polyester", "poly(?:ester)?|पॉलिएस्टर"],
  ["banarasi", "banarasi|benarasi|बनारसी"], ["kanjivaram", "kan(?:j|ch)[iee]*[vp]uram|kanjivaram|कांजीवरम|कांचीपुरम"], ["chanderi", "chanderi|चंदेरी"], ["maheshwari", "maheshwari|माहेश्वरी"], ["patola", "patola|पटोला"], ["paithani", "paithani|पैठणी"], ["jamdani", "jamdani|जामदानी"], ["pochampally", "pochampally|pochampalli"],
  ["bandhani", "bandh(?:a|e)ni|bandhej|tie\\s*-?(?:and|&|n)?\\s*-?dye\\w*|बांधनी|बंधेज"], ["leheriya", "leh[ae]riya|लहरिया"], ["ikat", "ikk?at|इकत"], ["kalamkari", "kalamkari|कलमकारी"], ["ajrakh", "ajrakh?|अजरख"], ["block print", "block\\s*-?print\\w*|ब्लॉक\\s*प्रिंट"], ["print", "digital\\s+print\\w*|printed|प्रिंटेड"],
  ["zari", "zari|jari|ज़री|जरी|gold(?:en)?\\s+thread\\w*|silver\\s+thread\\w*|metallic\\s+thread\\w*"], ["zardozi", "zardozi|zardosi|ज़रदोज़ी|जरदोजी"], ["gota", "gota(?:\\s*-?patti)?|गोटा\\S*"], ["chikan", "chikan(?:kari)?|चिकनकारी|चिकन"], ["phulkari", "phulkari|फुलकारी"], ["mirror", "mirror\\s*-?work\\w*|mirrors?|sheesha|शीशा\\S*"],
  ["sequins", "sequin\\w*|sitar[ae]|सितार\\S*"], ["beads", "bead\\w*|moti(?:\\s+work)?|मोती|pearls?"], ["stones", "stone\\s*-?work\\w*|kundan|कुंदन|polki|swarovski|crystals?"], ["embroidery", "embroider\\w*|kadhai|kadhaai|कढ़ाई|कढाई|thread\\s*-?work\\w*|dhaage\\s+ka\\s+kaam|aari|आरी"], ["applique", "appli(?:que|qué)|patch\\s*-?work"], ["lace", "lace\\w*|लेस"],
  ["handwork", "hand\\s*-?(?:work|made|crafted|stitched|finished|embroidered|painted|dyed)\\w*|handicrafts?|हस्तनिर्मित"], ["custom", "custom\\s*-?(?:made|fit)|made\\s+to\\s+(?:order|measure)|bespoke"],
] as [string, string][]).map(([name, source]) => [name, word(source)]);
/** Praise and news that nobody can check, unless the owner said it or the record shows it. */
const PRAISE: [string, RegExp][] = ([
  ["new", "new(?:ly)?\\s+(?:arriv\\w*|in|launch\\w*|collection|stock|designs?|pieces?)|just\\s+(?:in|arrived|landed|launched)|latest|fresh\\s+(?:arriv\\w*|stock|collection)|nay[aie]\\s+(?:aa?y[aie]|collection|maal|stock|design|piece)|nay[aie]|नय[ाेी]|नई|has\\s+(?:just\\s+)?arrived|abhi\\s+aa?y[aie]"],
  ["best", "best(?!\\s+(?:wishes|time|friend|man))|no\\.?\\s*1|number\\s+one|#1|finest|top\\s+quality|premium|luxur\\w*|sabse\\s+(?:accha|achha|acchi|achhi|sasta|sasti|badhiya)|सबसे\\s+(?:अच्छ\\S*|सस्त\\S*|बढ़िया)|unmatched|world\\s*-?class"],
  ["cheap", "cheap\\w*|lowest\\s+price|affordable|budget|sast[aie]|सस्त\\S*|wholesale\\s+(?:rate|price)|factory\\s+(?:rate|price)"],
  ["popular", "best\\s*-?sell\\w*|trending|viral|most\\s+loved|celebrit\\w*|bollywood|designer|everyone(?:'s|\\s+is)|customers?\\s+(?:love|favou?rite)|exclusive\\w*|limited\\s+edition|one\\s+of\\s+a\\s+kind|unique"],
] as [string, string][]).map(([name, source]) => [name, word(source)]);

/** What the owner may say in their own words even though the shared rules never let an AI say it by itself. */
const THEIRS: ReadonlySet<Problem> = new Set<Problem>(["hurry", "contact", "promise", "order", "stock", "arrival", "policy", "offer"]);
/**
 * What in these words nobody told Threadflo. Empty means they may be shown.
 * `record` is what is known about the items in this post, `asked` what the owner typed for this post, and `owner` what the
 * owner says about the shop in general. "We sell pure silk" is true of the shop and says nothing about this cotton kurta, so
 * cloth, work and purity count only from the first two.
 */
export function unsaid(words: string, meaning: string, record: string, asked = "", owner = ""): string[] {
  const own = [asked, owner].filter(Boolean).join("\n"), here = `${record}\n${asked}`, all = `${here}\n${owner}`, theirs = new Set(own ? problems(own, { told: "", asked: "" }).filter((p) => THEIRS.has(p)) : []), found = new Set<string>();
  for (const text of [words, meaning]) {
    for (const p of problems(text, { told: all, asked: "" })) if (!theirs.has(p)) found.add(p);
    if (problems(text, { told: here, asked: "" }).includes("claim")) found.add("claim");
    for (const [name, says] of NAMED) if (says.test(text) && !says.test(here)) found.add(name);
    for (const [name, says] of PRAISE) if (says.test(text) && !says.test(all)) found.add(name);
  }
  return [...found];
}
