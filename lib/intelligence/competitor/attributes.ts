/**
 * Automatic product attribute extraction.
 *
 * Reads what a store already publishes about a product (structured tags and
 * options, product type, schema.org fields, title, description and image
 * colour samples) and votes per attribute. Each attribute carries the
 * sources that agree, the evidence, a confidence and a status:
 *
 * - confident: structured data, or two independent sources, agree;
 * - needs_review: a single weak source, or sources disagree;
 * - unknown: nothing found.
 *
 * Nothing is guessed from the brand or price. Uncertain attributes are
 * escalated for a person instead of being used silently by discovery.
 */
import type { ProductDescriptor } from "./contracts";

export type AttributeKey = "category" | "colour" | "fabric" | "pattern" | "fit" | "audience" | "graphic" | "occasion" | "sleeve" | "closure" | "construction";
export type AttributeSource = "tag" | "option" | "product_type" | "jsonld" | "title" | "description" | "image";
export type AttributeValue = {
  value: string | null;
  status: "confident" | "needs_review" | "unknown";
  confidence: number;
  sources: AttributeSource[];
  evidence: string[];
  alternatives: { value: string; sources: AttributeSource[] }[];
};
export type AttributeSet = Record<AttributeKey, AttributeValue>;

export type AttributeInput = {
  title: string;
  description?: string | null;
  tags?: string[];
  product_type?: string | null;
  options?: { name: string; values: string[] }[];
  jsonld?: { color?: string | null; material?: string | null }[];
  /** Named colours sampled from the main product image(s), e.g. by the capture script. */
  image_colours?: string[];
};

const WEIGHT: Record<AttributeSource, number> = { tag: 0.9, option: 0.9, jsonld: 0.85, product_type: 0.8, title: 0.7, description: 0.45, image: 0.35 };

/** Vocabulary: canonical value → patterns. Order matters inside a key (more specific first). */
const VOCAB: Record<AttributeKey, [string, RegExp][]> = {
  category: [
    // Things a store sells that are not products a shopper compares: gift cards, wrapping, add-ons, samples.
    ["non-product", /\b(e-?)?gift ?cards?|gift ?vouchers?|gift ?wrap(ping)?|shipping protection|order protection|insurance|customi[sz]ation|personali[sz]ation charges?|add-?ons?|swatch(es)?|fabric samples?|test product|do not (buy|delete)|mystery (box|bag|pack|bundle)e?s?|surprise (box|bag)e?s?|lucky (dip|box)|blind box(es)?\b/i],
    // Accessories that name the product they go with ("cap sweat liner", "bag charm") are not that product.
    ["accessory", /\bsweat ?(guard|liner)s?|cap liners?|bag charms?|charms?|key ?chains?|key ?rings?|shoe ?laces?|shoe care|shoe cleaner|insoles?\b/i],
    ["saree-blouse", /\b(saree )?blouse\b(?! piece)/i],
    ["saree", /\bsar(ee|i)s?\b/i],
    ["co-ord-set", /\bco-?ords?( sets?)?|coord ?sets?\b/i],
    ["kurta-set", /\bkurt(a|i)s? (set|pant set|palazzo set)|kurt(a|i)s? (&|and|with) (bottoms?|pants?|palazzos?|dupatta)|suit sets?|salwar suits?\b/i],
    ["kurta", /\bkurt(a|i|is|as)\b/i],
    ["cap", /\b(baseball |trucker |dad |snapback )?caps?\b(?! sleeve)/i],
    ["bucket-hat", /\bbucket hats?\b/i],
    ["polo", /\bpolos?( t-? ?shirts?)?\b/i],
    ["t-shirt", /\bt-? ?shirts?\b|\btees?\b/i],
    ["shirt", /\bshirts?\b/i],
    ["hoodie", /\bhoodies?\b|\bsweatshirts?\b/i],
    ["jeans", /\bjeans\b|\bdenims?\b(?= (pants|jeans))/i],
    ["jacket", /\bjackets?|puffers?|blazers?|bombers?|shackets?|vests?|gilets?|cardigans?\b/i],
    ["top", /\btops?|blouse tops?|crop tops?|camis?|tank tops?|tunics?\b/i],
    ["track-pants", /\btrack ?pants?|joggers?|sweatpants?\b/i],
    ["trousers", /\btrousers?\b|\bpants\b|\bchinos?\b|\bcargos?\b/i],
    ["jumpsuit", /\bjumpsuits?|playsuits?\b/i],
    ["dress", /\bdress(es)?\b/i],
    ["sneakers", /\bsneakers?\b|\btrainers?\b|\brunning shoes?\b/i],
    ["loafers", /\bloafers?|moccasins?|slip-?ons?|boat shoes?|derbys?|oxfords?|brogues?\b/i],
    ["boots", /\bboots?|chelsea\b/i],
    ["heels", /\bheels?|stilettos?|pumps|wedges?|block heels?\b/i],
    ["ethnic-footwear", /\bjuttis?|mojaris?|kolhapuris?\b/i],
    ["flats", /\bballerinas?|ballet flats?|flats\b/i],
    ["sandals", /\bsandals?\b|\bslides?\b|\bflip-?flops?\b|\bslippers?\b|\bclogs?\b/i],
    ["shoes", /\bshoes?\b|\bfootwear\b/i],
    ["backpack", /\bbackpacks?|laptop (bags?|sleeves?)\b/i],
    ["potli-clutch", /\bpotlis?( bags?)?|clutch(es)?\b/i],
    ["travel-bag", /\bduff(le|el)s?( bags?)?|trolley|luggage|suitcases?|weekender\b/i],
    ["handbag", /\bbaguettes?|handbags?|shoulder bags?|sling bags?|cross-?body( bags?)?|hobo( bags?)?\b/i],
    ["tote-bag", /\btotes?( bag)?\b/i],
    ["bag", /\bbags?\b/i],
    ["earrings", /\bearrings?\b|\bjhumkas?\b|\bstuds?\b|\bear ?cuffs?\b|\bhoops?\b/i],
    ["necklace", /\bnecklaces?\b|\bpendants?\b|\bchains?\b|\bchokers?\b|\bmangalsutras?\b/i],
    ["bracelet", /\bbracelets?|bangles?|kadas?|cuffs?\b/i],
    ["ring", /\brings?\b/i],
    ["anklet", /\banklets?|payals?\b/i],
    // Home furnishings.
    ["bedsheet", /\bbed ?sheets?|bedding sets?|fitted sheets?|bed ?spreads?|bed ?covers?\b/i],
    ["quilt", /\bquilts?|dohars?|comforters?|razais?|duvets?( covers?)?\b/i],
    ["curtain", /\bcurtains?\b|\bdrapes\b|\bdrape (panel|curtain|rod)s?\b/i], // "drape" alone is also a garment word ("drape skirt", "pre-draped saree")
    ["table-linen", /\btable ?(runners?|cloths?|covers?|linen|mats?)|place ?mats?|napkins?\b/i],
    ["rug", /\brugs?|dhurries?|durries?|carpets?|door ?mats?\b/i],
    ["towel", /\b(bath |hand )?towels?\b/i],
    ["cushion-cover", /\bcushion( covers?)?|pillow ?covers?|throw pillows?\b/i],
    // Small accessories.
    ["belt", /\bbelts?\b/i],
    ["wallet", /\bwallets?|card ?holders?|card ?cases?\b/i],
    ["sunglasses", /\bsunglass(es)?|eyewear\b/i],
    ["watch", /\bwatch(es)?\b(?! ?(strap|band))/i],
    ["socks", /\bsocks?\b/i],
    ["scarf-stole", /\bscarf|scarves|stoles?|dupattas?|shawls?|mufflers?\b/i],
    ["hair-accessory", /\bscrunchies?|hair ?(clips?|bands?|pins?|ties?)|claw clips?|headbands?\b/i],
  ],
  construction: [
    // Caps
    ["trucker", /\btrucker|mesh back\b/i],
    ["snapback", /\bsnap-?back|flat ?brim\b/i],
    ["dad-cap", /\bdad ?caps?|unstructured|curved (brim|visor)\b/i],
    ["beanie", /\bbeanies?|knit caps?\b/i],
    ["visor", /\bvisors?\b/i],
    // Earrings
    ["ear-cuff", /\bear ?cuffs?|ear ?climbers?\b/i],
    ["jhumka", /\bjhumk(a|i)s?\b/i],
    ["hoop", /\bhoops?|huggies?\b/i],
    ["stud", /\bstuds?\b/i],
    ["drop", /\bdrops?|danglers?|dangles?\b/i],
    // Footwear and bags
    ["high-top", /\bhigh-?tops?\b/i],
    ["low-top", /\blow-?tops?\b/i],
    ["cabin", /\bcabin\b/i],
    ["check-in", /\bcheck-?in|large luggage\b/i],
    // Home
    ["single", /\bsingle (bed|size)\b/i],
    ["double", /\bdouble (bed|size)|queen( size)?\b/i],
    ["king", /\bking( size)?\b/i],
  ],
  colour: [
    ["black", /\bblack|jet|onyx|charcoal black\b/i],
    ["white", /\bwhite|ivory|off-?white|cream\b/i],
    ["pink", /\bpink|rose|blush|fuchsia|magenta|rani\b/i],
    ["red", /\bred|maroon|wine|crimson|burgundy\b/i],
    ["blue", /\bblue|navy|indigo|teal|turquoise|aqua\b/i],
    ["green", /\bgreen|olive|sage|mint|emerald|bottle green\b/i],
    ["yellow", /\byellow|mustard|lemon|haldi\b/i],
    ["orange", /\borange|rust|peach|coral|tangerine\b/i],
    ["purple", /\bpurple|lavender|lilac|violet|mauve|plum\b/i],
    ["brown", /\bbrown|tan|beige|khaki|camel|coffee|cocoa|taupe\b/i],
    ["grey", /\bgr[ae]y|ash|silver|melange\b/i],
    ["multi", /\bmulti-?colou?r(ed)?\b/i],
  ],
  fabric: [
    ["mul-cotton", /\bmul ?mul|mul[- ]cotton|mulmul\b/i],
    ["linen", /\blinen\b/i],
    ["silk", /\b(pure |mulberry |banarasi |kanjeevaram )?silk\b(?! ?(like|touch|feel))/i],
    ["modal", /\bmodal\b/i],
    ["chanderi", /\bchanderi\b/i],
    ["denim", /\bdenim\b/i],
    ["suede", /\bsuede\b/i],
    ["leather", /\b(genuine |vegan |faux )?leather\b/i],
    ["polyester", /\bpolyester|poly-?blend\b/i],
    ["rayon", /\brayon|viscose\b/i],
    ["georgette", /\bgeorgette|chiffon\b/i],
    ["organza", /\borganza|tissue\b/i],
    ["cotton", /\bcotton\b/i],
  ],
  pattern: [
    ["block-print", /\bblock-?print(ed)?|hand-?block\b/i],
    ["checked", /\bcheck(ed|s|ered)\b|\bplaid\b|\bgingham\b/i],
    ["striped", /\bstripe(d|s)?\b/i],
    ["floral", /\bfloral|flowers?\b/i],
    ["embroidered", /\bembroider(ed|y)\b/i],
    ["printed", /\bprint(ed)?\b|\bgraphic\b/i],
    ["solid", /\bplain|solid|basic\b/i],
  ],
  fit: [
    ["oversized", /\bover-?sized|drop shoulder|boxy\b/i],
    ["relaxed", /\brelaxed\b/i],
    ["slim", /\bslim|skinny\b/i],
    ["regular", /\bregular fit\b/i],
    ["free-size", /\bfree ?size|one ?size\b/i],
  ],
  audience: [
    // An age range ("2-3 Y", "6 to 12 months") means children's clothing. It must be a real range in years or
    // months: garment measurements such as "0.28 m" or "length 27 m" are not ages, and sizes given as "6-12 M"
    // are read from the size option (KIDS_SIZE), not from free text.
    ["kids", /\bkids?\b|\bfor (boys|girls)\b|\binfants?\b|\btoddlers?\b|\bbab(y|ies)\b|\bnew-?borns?\b|\bonesies?\b|\brompers?\b|(?<![\d.])\d{1,2} ?(-|to) ?\d{1,2} ?(y|yrs?|years?|mos?|months?)\b/i],
    ["unisex", /\bunisex\b/i],
    ["women", /\bwom[ae]n'?s?|ladies|female\b/i],
    ["men", /\bmen'?s?\b|\bmale\b/i],
  ],
  graphic: [
    ["licensed", /\bmarvel|disney|dc comics|spider-?man|batman|harry potter|star wars|anime|naruto\b/i],
    ["logo", /\blogo\b|\bembroidered (brand|logo)\b/i],
    ["print", /\bgraphic|printed|print\b/i],
    ["none", /\bplain|solid|basic|essential\b/i],
  ],
  occasion: [
    ["festive", /\bfestive|wedding|party wear|occasion\b/i],
    ["office", /\boffice|work ?wear|formal\b/i],
    ["everyday", /\beveryday|daily ?wear|casual\b/i],
    ["sport", /\bsport|gym|running|athleisure\b/i],
  ],
  sleeve: [
    ["sleeveless", /\bsleeveless\b/i],
    ["full-sleeve", /\bfull sleeves?|long sleeves?\b/i],
    ["half-sleeve", /\bhalf sleeves?|short sleeves?\b/i],
  ],
  closure: [
    ["adjustable-strap", /\badjustable (strap|closure|back)|strap ?back|velcro|buckle\b/i],
    ["snapback", /\bsnap-?back\b/i],
  ],
};

// Every pattern is a set of alternatives; wrap them so word boundaries apply to each ("teal" must not match "stealth").
for (const list of Object.values(VOCAB))
  for (const entry of list) entry[1] = new RegExp(`\\b(?:${entry[1].source.replace(/^\\b/, "").replace(/\\b$/, "")})\\b`, entry[1].flags);

/** A size that is an age: "2-3Y", "6-12M", "3-4 Years", "0-3 months". */
export const KIDS_SIZE = /^\s*\d{1,2}\s*(-|to)\s*\d{1,2}\s*(y|yrs?|years?|m|mths?|months?)\s*$/i;

/** Units sold together: "Pack of 3", "Set of 2", "(3 pcs)", "Combo". Returns 1 when single. */
export function packSize(title: string): number {
  const m = title.match(/\b(?:pack|set|combo|box) of (\d{1,2})\b/i) ?? title.match(/\b(\d{1,2}) ?(?:pcs|pieces|pack|pairs)\b/i) ?? title.match(/\(\s*(\d{1,2})\s*(?:pcs?|pieces?)?\s*\)/i);
  if (m) return Math.max(1, Number(m[1]));
  if (/\bcombo\b/i.test(title)) return 2;
  return 1;
}

const strip = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

/** Store tags like "Fabric_Mul Cotton", "colour-pink", "Colour: Black" → key and value text. */
function keyedTags(tags: string[]) {
  const out: { key: AttributeKey; text: string; raw: string }[] = [];
  const map: Record<string, AttributeKey> = { fabric: "fabric", material: "fabric", colour: "colour", color: "colour", pattern: "pattern", print: "pattern", fit: "fit", gender: "audience", occasion: "occasion", sleeve: "sleeve", type: "category", category: "category" };
  for (const t of tags) {
    const m = t.match(/^(fabric|material|colou?r|pattern|print|fit|gender|occasion|sleeve|type|category)\s*[_:\-]\s*(.+)$/i);
    if (m) out.push({ key: map[m[1].toLowerCase()], text: m[2], raw: t });
  }
  return out;
}

function matchKey(key: AttributeKey, text: string): string | null {
  for (const [value, re] of VOCAB[key]) if (re.test(text)) return value;
  return null;
}
function allMatches(key: AttributeKey, text: string): string[] {
  return VOCAB[key].filter(([, re]) => re.test(text)).map(([v]) => v);
}

export function extractAttributes(input: AttributeInput): AttributeSet {
  const votes: Record<AttributeKey, Map<string, { score: number; sources: Set<AttributeSource>; evidence: string[] }>> = Object.fromEntries(
    (Object.keys(VOCAB) as AttributeKey[]).map((k) => [k, new Map()]),
  ) as never;
  const vote = (key: AttributeKey, value: string | null, source: AttributeSource, evidence: string) => {
    if (!value) return;
    const v = votes[key].get(value) ?? { score: 0, sources: new Set<AttributeSource>(), evidence: [] };
    // The title says what the product is; tags are often collection names ("Jeans & Cargo", "Earrings" on a pair of pants).
    if (!v.sources.has(source)) v.score += key === "category" && source === "title" ? 1 : WEIGHT[source];
    v.sources.add(source);
    if (v.evidence.length < 3) v.evidence.push(`${source}: ${evidence.slice(0, 120)}`);
    votes[key].set(value, v);
  };

  const tags = input.tags ?? [];
  const keyed = keyedTags(tags);
  for (const k of keyed) vote(k.key, matchKey(k.key, k.text), "tag", k.raw);
  // Unkeyed tags still name categories, fabrics and occasions ("Saree", "Mulmul", "Everyday Saree").
  for (const t of tags.filter((t) => !keyed.some((k) => k.raw === t))) {
    if (/^(rs\.?|₹|\d|sale|new|bestsell|offer|[a-z]{2,4}\d)/i.test(t)) continue;
    for (const key of ["category", "fabric", "occasion", "audience"] as AttributeKey[]) vote(key, matchKey(key, t), "tag", t);
    // A tag that is only a colour word ("Grey") names the colour; longer tags ("Black Friday") do not.
    if (/^[a-z]+$/i.test(t.trim())) vote("colour", matchKey("colour", t), "tag", t);
    if (/^(boys|girls)$/i.test(t.trim())) vote("audience", "kids", "tag", t);
  }
  for (const o of input.options ?? []) {
    if (/colou?r|shade/i.test(o.name) && o.values.length === 1) vote("colour", matchKey("colour", o.values[0]), "option", `${o.name}: ${o.values[0]}`);
    if (/size/i.test(o.name) && o.values.length === 1) vote("fit", matchKey("fit", o.values[0]), "option", `${o.name}: ${o.values[0]}`);
    // Sizes given as ages ("2-3Y", "6-12 M", "3-4 Years") mean children's clothing, whatever the title says.
    if (/size|age/i.test(o.name) && o.values.length && o.values.filter((v) => KIDS_SIZE.test(v)).length >= Math.ceil(o.values.length / 2))
      vote("audience", "kids", "option", `${o.name}: ${o.values.slice(0, 4).join(", ")}`);
  }
  if (input.product_type) for (const key of ["category", "fabric", "pattern"] as AttributeKey[]) vote(key, matchKey(key, input.product_type), "product_type", input.product_type);
  for (const j of input.jsonld ?? []) {
    if (j.color) vote("colour", matchKey("colour", j.color), "jsonld", `color ${j.color}`);
    if (j.material) vote("fabric", matchKey("fabric", j.material), "jsonld", `material ${j.material}`);
  }
  for (const key of Object.keys(VOCAB) as AttributeKey[]) {
    const title = input.title;
    // A title naming two colours ("pink and white") is multi-coloured; both are recorded.
    const hits = key === "colour" ? allMatches(key, title) : [matchKey(key, title)].filter((x): x is string => !!x);
    for (const h of hits) vote(key, h, "title", title);
  }
  const desc = strip(input.description ?? "");
  if (desc) {
    for (const key of Object.keys(VOCAB) as AttributeKey[]) {
      if (key === "colour" || key === "category") continue; // descriptions mention other products and colours too often
      const sentence = desc.split(/(?<=[.!?])\s+/).find((s) => matchKey(key, s));
      if (sentence) vote(key, matchKey(key, sentence), "description", sentence);
    }
  }
  for (const c of input.image_colours ?? []) vote("colour", matchKey("colour", c), "image", c);

  // A set named in the title is a set, even where the product type says "Kurtis".
  for (const [child, parent] of [["kurta-set", "kurta"], ["co-ord-set", "trousers"]] as const) {
    const c = votes.category.get(child);
    const p = votes.category.get(parent);
    if (c?.sources.has("title") && p) {
      for (const src of p.sources) if (!c.sources.has(src)) (c.sources.add(src), (c.score += WEIGHT[src]));
      votes.category.delete(parent);
    }
  }
  // A specific value and its parent agree ("mul cotton" is cotton): fold the parent's votes into the child.
  for (const [child, parent] of [["mul-cotton", "cotton"], ["chanderi", "cotton"], ["denim", "cotton"]] as const) {
    const c = votes.fabric.get(child);
    const p = votes.fabric.get(parent);
    if (c && p) {
      for (const src of p.sources) if (!c.sources.has(src)) (c.sources.add(src), (c.score += WEIGHT[src]));
      votes.fabric.delete(parent);
    }
  }

  const out = {} as AttributeSet;
  for (const key of Object.keys(VOCAB) as AttributeKey[]) {
    const ranked = [...votes[key].entries()].sort((a, b) => b[1].score - a[1].score);
    if (!ranked.length) {
      out[key] = { value: null, status: "unknown", confidence: 0, sources: [], evidence: [], alternatives: [] };
      continue;
    }
    const [value, top] = ranked[0];
    const second = ranked[1]?.[1];
    const structured = [...top.sources].some((s) => s === "tag" || s === "option" || s === "jsonld" || s === "product_type");
    const independent = top.sources.size >= 2;
    // Disagreement: a rival with comparable weight. Two title colours are a multi-colour product, not a conflict.
    const titleColours = key === "colour" ? ranked.filter(([, v]) => v.sources.has("title")).length : 0;
    const conflict = !!second && second.score >= top.score * 0.75 && !(key === "colour" && titleColours >= 2);
    const confidence = Math.min(1, Math.round((top.score / (top.score + (second?.score ?? 0) * 0.8 || 1)) * Math.min(1, top.score) * 100) / 100);
    out[key] = {
      value: key === "colour" && titleColours >= 2 ? ranked.filter(([, v]) => v.sources.has("title")).map(([v]) => v).sort().join("+") : value,
      status: !conflict && (structured || independent || top.score >= 0.7) ? "confident" : "needs_review",
      confidence,
      sources: [...top.sources],
      evidence: top.evidence,
      alternatives: ranked.slice(1, 4).map(([v, x]) => ({ value: v, sources: [...x.sources] })),
    };
  }
  // Plain products have no graphic; a solid pattern without a graphic signal implies "none".
  if (out.graphic.status === "unknown" && out.pattern.value === "solid") out.graphic = { ...out.pattern, value: "none", alternatives: [] };
  return out;
}

/** Category price bands (₹) for value / mid / premium positioning. Editable per merchant market. */
export const PRICE_BANDS: Record<string, [number, number]> = {
  cap: [600, 1500],
  "bucket-hat": [600, 1500],
  saree: [1500, 4000],
  "saree-blouse": [800, 2500],
  "co-ord-set": [1500, 4500],
  polo: [800, 2500],
  jumpsuit: [1500, 4500],
  backpack: [1500, 5000],
  "potli-clutch": [600, 2000],
  "travel-bag": [2000, 8000],
  handbag: [1200, 4000],
  accessory: [200, 1000],
  "non-product": [0, 0],
  loafers: [2000, 5000],
  boots: [3000, 7000],
  heels: [1500, 4000],
  "ethnic-footwear": [800, 2500],
  flats: [1000, 3000],
  "cushion-cover": [400, 1500],
  bedsheet: [1200, 4000],
  quilt: [2000, 6000],
  curtain: [1000, 3500],
  "table-linen": [500, 2000],
  rug: [1500, 8000],
  towel: [400, 1500],
  belt: [600, 2000],
  wallet: [700, 2500],
  sunglasses: [1000, 4000],
  watch: [2000, 8000],
  socks: [200, 800],
  "scarf-stole": [800, 3000],
  "hair-accessory": [200, 900],
  bracelet: [800, 3000],
  ring: [600, 2500],
  anklet: [600, 2000],
  jacket: [2000, 5000],
  top: [800, 2500],
  "track-pants": [1000, 2500],
  kurta: [1200, 3500],
  "kurta-set": [2000, 5000],
  "t-shirt": [800, 2500],
  shirt: [1200, 3500],
  hoodie: [1500, 4000],
  jeans: [1500, 4000],
  trousers: [1500, 4000],
  dress: [1500, 4500],
  sneakers: [2500, 6000],
  sandals: [1000, 3000],
  shoes: [1500, 5000],
  bag: [1500, 5000],
  "tote-bag": [800, 2500],
  earrings: [800, 2500],
  necklace: [1000, 3500],
};
const AUDIENCE: Record<string, string> = { men: "adult-men", women: "adult-women", unisex: "adult-unisex", kids: "kids-unisex" };

export type DerivedDescriptor = { descriptor: ProductDescriptor; review: string[] };

/**
 * Turn extracted attributes into a discovery descriptor. Only confident
 * attributes become match tokens; uncertain ones are listed for review.
 */
export function deriveDescriptor(attrs: AttributeSet, opts: { price: number; channel?: string; ships_in_india?: boolean; default_audience?: string }): DerivedDescriptor {
  const review: string[] = [];
  const tokens: string[] = [];
  for (const key of ["colour", "fabric", "pattern", "fit", "graphic", "closure", "sleeve", "construction"] as AttributeKey[]) {
    const a = attrs[key];
    if (a.status === "confident" && a.value) tokens.push(`${key}:${a.value}`);
    else if (a.status === "needs_review") review.push(`${key}: ${a.value} (${a.sources.join(", ")}${a.alternatives.length ? `; also ${a.alternatives.map((x) => x.value).join(", ")}` : ""})`);
  }
  const category = attrs.category.value ?? "unknown";
  if (attrs.category.status !== "confident") review.push(`category: ${attrs.category.value ?? "not found"}`);
  const band = PRICE_BANDS[category];
  const positioning: ProductDescriptor["positioning"] = !band ? "mid" : opts.price < band[0] ? "value" : opts.price > band[1] ? "premium" : "mid";
  if (!band) review.push(`positioning: no price band for "${category}"`);
  const occasion = attrs.occasion.value;
  const audience = attrs.audience.status === "confident" && attrs.audience.value ? AUDIENCE[attrs.audience.value] : (opts.default_audience ?? "adult-unisex");
  if (attrs.audience.status === "needs_review") review.push(`audience: ${attrs.audience.value}`);
  return {
    descriptor: {
      category,
      attributes: tokens.sort(),
      price: opts.price,
      use_cases: occasion ? [occasion] : ["everyday"],
      positioning,
      channels: [opts.channel ?? "own_store"],
      ships_in_india: opts.ships_in_india ?? true,
      audience,
      evidence_source: "listing",
    },
    review,
  };
}
