/**
 * WhatsApp group digest from an EXPORTED chat file. Build-for-review only.
 *
 * Brain rule INT-RESEARCH-07 says no private messaging ingestion. The owner
 * agreed on 24 Dec 2026 to build this for review. It stays off. It reads only
 * the text of a chat file that a staff member exported and chose to hand over
 * (WhatsApp's own "Export chat" .txt, without media). It connects to nothing,
 * stores nothing, sends nothing and logs nothing. Using it with real chats
 * needs the owner to change that Brain rule and to settle group members'
 * consent first. See docs/agents/standalone-readers.md.
 *
 * Pure and deterministic: no model call, no network, no filesystem, no clock.
 * Chat text is untrusted data and is never treated as an instruction.
 */
import { createHash } from "node:crypto";

export const WHATSAPP_EXPORT_DIGEST = {
  id: "standalone.whatsapp_export_digest",
  enabled: false,
  blockedBy: "INT-RESEARCH-07",
  recordedUnder: "INT-AGT-008",
} as const;

export const MAX_EXPORT_BYTES = 5 * 1024 * 1024;
export const MAX_MESSAGES = 50_000;

/** Every threshold here is this agent's choice, not calibrated on real data. */
export const DEFAULT_DIGEST_CONFIG = {
  /** A member's question counts as unanswered if no shop sender writes within this many hours. */
  replyWindowHours: 4,
  /** Longest quoted evidence per item, in characters. */
  snippetChars: 80,
  /** Most items listed per section. The rest are counted, not listed. */
  maxItemsPerSection: 50,
  /** Hours listed under busiest hours. */
  busiestHours: 3,
} as const;
export type DigestConfig = {
  -readonly [K in keyof typeof DEFAULT_DIGEST_CONFIG]: number;
};

export type DateOrder = "dmy" | "mdy" | "ymd";
export type DigestPermission = {
  /** A staff member exported this chat themselves and chose to give it. */
  exportedByStaff: true;
  /**
   * `synthetic_test`: an invented chat. `owner_cleared`: the owner has changed
   * INT-RESEARCH-07 and settled the group members' consent.
   */
  basis: "synthetic_test" | "owner_cleared";
};

export type DigestInput = {
  exportText: string;
  permission?: DigestPermission;
  /** The shop's own senders, written as they appear in the export (name or number). */
  shopSenders: string[];
  /** Optional: sender as it appears in the export -> the label to show. */
  nameMap?: Record<string, string>;
  /** Only used when the file itself cannot decide between dd/mm and mm/dd. */
  dateOrder?: "dmy" | "mdy";
  config?: Partial<DigestConfig>;
};

export type ParsedMessage = {
  index: number;
  /** Wall-clock time as written in the export. The file carries no time zone. */
  at: string;
  wallMs: number;
  sender: string | null;
  kind: "text" | "media" | "deleted" | "system";
  text: string;
  edited: boolean;
};

export type ParseResult =
  | {
      ok: true;
      platform: "android" | "iphone";
      dateOrder: DateOrder;
      dateOrderBasis:
        | "year_first"
        | "day_above_12"
        | "chronology"
        | "same_either_way"
        | "caller";
      clock: "12h" | "24h";
      messages: ParsedMessage[];
      preambleLines: number;
      outOfOrder: number;
    }
  | { ok: false; reasons: string[] };

type Header = {
  p: [number, number, number];
  yearFirst: boolean;
  hour: number;
  minute: number;
  second: number;
  meridiem: "a" | "p" | null;
  rest: string;
};

const DATE = String.raw`(\d{1,4})[/.\-](\d{1,2})[/.\-](\d{2,4})`;
const TIME = String.raw`(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?(?:\s*([AaPp])\.?\s?[Mm]\.?)?`;
const ANDROID = new RegExp(`^${DATE},?\\s+${TIME}\\s+-\\s+(.*)$`, "s");
const IPHONE = new RegExp(`^\\[${DATE},?\\s+${TIME}\\]\\s+(.*)$`, "s");
const BIDI = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

const SYSTEM =
  /(end-to-end encrypted|created (this )?group|changed the (subject|group|settings)|changed this group|changed the group (name|description|icon)|changed their phone number|changed to \+|security code|joined using|was added|were added|\badded\b|\bremoved\b|\bleft\b|pinned a message|disappearing messages|turned (on|off)|reset this group|is a contact|became an admin|now an admin|संदेश और कॉल|को जोड़ा|छोड़ दिया|समूह बनाया)/i;
const MEDIA =
  /^(<media omitted>|<मीडिया के बिना>|(image|video|audio|sticker|gif|document|contact card|photo|voice message) omitted|<attached: [^>]*>|.{1,120} \(file attached\))$/i;
const DELETED =
  /^(this message was deleted|you deleted this message|यह संदेश हटा दिया गया|आपने यह संदेश हटा दिया)\.?$/i;
const EDITED = /\s*<this message was edited>$/i;

const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex").slice(0, 24);

function headerOf(line: string, pattern: RegExp): Header | null {
  const m = pattern.exec(line);
  if (!m) return null;
  const yearFirst = m[1].length === 4;
  if (!yearFirst && m[1].length > 2) return null;
  if (yearFirst && m[3].length > 2) return null;
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = m[6] ? Number(m[6]) : 0;
  const meridiem = m[7] ? (m[7].toLowerCase() as "a" | "p") : null;
  if (minute > 59 || second > 59) return null;
  if (meridiem ? hour < 1 || hour > 12 : hour > 23) return null;
  return {
    p: [Number(m[1]), Number(m[2]), Number(m[3])],
    yearFirst,
    hour,
    minute,
    second,
    meridiem,
    rest: m[8],
  };
}

function wallMs(header: Header, order: DateOrder): number | null {
  const [a, b, c] = header.p;
  let [year, month, day] =
    order === "ymd" ? [a, b, c] : order === "dmy" ? [c, b, a] : [c, a, b];
  if (year < 100) year += 2000;
  let hour = header.hour;
  if (header.meridiem) hour = (hour % 12) + (header.meridiem === "p" ? 12 : 0);
  const ms = Date.UTC(year, month - 1, day, hour, header.minute, header.second);
  const d = new Date(ms);
  if (
    !Number.isFinite(ms) ||
    year < 2009 ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day
  )
    return null;
  return ms;
}

const inversions = (times: number[]) =>
  times.reduce((n, t, i) => (i && t < times[i - 1] ? n + 1 : n), 0);

function decideDateOrder(
  headers: Header[],
  hint: "dmy" | "mdy" | undefined,
):
  | {
      order: DateOrder;
      basis: Extract<ParseResult, { ok: true }>["dateOrderBasis"];
    }
  | { reasons: string[] } {
  const yearFirst = headers.filter((h) => h.yearFirst).length;
  if (yearFirst && yearFirst !== headers.length)
    return { reasons: ["source_conflict:date_layout_mixed"] };
  if (yearFirst) {
    return headers.every((h) => wallMs(h, "ymd") !== null)
      ? { order: "ymd", basis: "year_first" }
      : { reasons: ["source_conflict:invalid_date"] };
  }
  const times = (order: DateOrder) => headers.map((h) => wallMs(h, order));
  const dmy = times("dmy");
  const mdy = times("mdy");
  const dmyValid = dmy.every((t) => t !== null);
  const mdyValid = mdy.every((t) => t !== null);
  if (!dmyValid && !mdyValid)
    return { reasons: ["source_conflict:date_order_mixed_in_file"] };
  let found: {
    order: "dmy" | "mdy";
    basis: "day_above_12" | "chronology" | "same_either_way";
  } | null = null;
  if (dmyValid !== mdyValid)
    found = { order: dmyValid ? "dmy" : "mdy", basis: "day_above_12" };
  else if (headers.every((h) => h.p[0] === h.p[1]))
    found = { order: "dmy", basis: "same_either_way" };
  else {
    const dmyBad = inversions(dmy as number[]);
    const mdyBad = inversions(mdy as number[]);
    if (!dmyBad !== !mdyBad)
      found = { order: dmyBad ? "mdy" : "dmy", basis: "chronology" };
  }
  if (found) {
    if (hint && hint !== found.order && found.basis !== "same_either_way")
      return { reasons: ["source_conflict:date_order_hint_disagrees"] };
    return found;
  }
  if (hint) return { order: hint, basis: "caller" };
  return { reasons: ["date_order_undecidable"] };
}

/**
 * Parse an exported chat. The returned messages hold the chat text in memory
 * for the caller; nothing is written or logged.
 */
export function parseWhatsAppExport(
  exportText: string,
  options: { dateOrder?: "dmy" | "mdy" } = {},
): ParseResult {
  if (typeof exportText !== "string" || !exportText.trim())
    return { ok: false, reasons: ["source_missing"] };
  if (new TextEncoder().encode(exportText).length > MAX_EXPORT_BYTES)
    return { ok: false, reasons: ["file_too_large"] };
  const lines = exportText
    .replace(/^\uFEFF/, "")
    .replace(/[\u00a0\u202f\u2007]/g, " ")
    .split(/\r?\n/);
  const bare = (line: string) => line.replace(/^[\u200e\u200f]+/, "");
  let platform: "android" | "iphone" | null = null;
  for (const line of lines) {
    if (headerOf(bare(line), ANDROID)) platform = "android";
    else if (headerOf(bare(line), IPHONE)) platform = "iphone";
    if (platform) break;
  }
  if (!platform) return { ok: false, reasons: ["not_a_whatsapp_export"] };
  const pattern = platform === "android" ? ANDROID : IPHONE;

  const raw: { header: Header; body: string[] }[] = [];
  let preambleLines = 0;
  for (const line of lines) {
    const header = headerOf(bare(line), pattern);
    if (header) raw.push({ header, body: [header.rest] });
    else if (raw.length) raw.at(-1)!.body.push(line);
    else if (line.trim()) preambleLines += 1;
  }
  if (raw.length > MAX_MESSAGES)
    return { ok: false, reasons: ["file_too_large"] };

  const headers = raw.map((r) => r.header);
  const with12 = headers.filter((h) => h.meridiem).length;
  if (with12 && with12 !== headers.length)
    return { ok: false, reasons: ["source_conflict:clock_format_mixed"] };
  const decided = decideDateOrder(headers, options.dateOrder);
  if ("reasons" in decided) return { ok: false, reasons: decided.reasons };

  const messages = raw.map(({ header, body }, index): ParsedMessage => {
    const ms = wallMs(header, decided.order)!;
    const first = body[0];
    const colon = first.indexOf(": ");
    const endsWithColon = colon < 0 && first.endsWith(":");
    const senderRaw =
      colon >= 0
        ? first.slice(0, colon)
        : endsWithColon
          ? first.slice(0, -1)
          : null;
    const senderText = senderRaw?.replace(BIDI, "").trim() ?? "";
    const afterSender =
      senderRaw === null ? first : endsWithColon ? "" : first.slice(colon + 2);
    // iPhone marks system and media lines with a left-to-right mark.
    const marked = /^[\u200e\u200f]/.test(afterSender);
    let text = [afterSender, ...body.slice(1)]
      .join("\n")
      .replace(BIDI, "")
      .trim();
    const edited = EDITED.test(text);
    if (edited) text = text.replace(EDITED, "");
    let kind: ParsedMessage["kind"] = "text";
    let sender: string | null = senderText || null;
    if (
      sender === null ||
      sender.length > 64 ||
      SYSTEM.test(senderText) ||
      (marked && !MEDIA.test(text) && !DELETED.test(text) && SYSTEM.test(text))
    ) {
      kind = "system";
      sender = null;
      text = "";
    } else if (MEDIA.test(text)) {
      kind = "media";
      text = "";
    } else if (DELETED.test(text)) {
      kind = "deleted";
      text = "";
    }
    return {
      index,
      at: new Date(ms).toISOString().slice(0, 19),
      wallMs: ms,
      sender,
      kind,
      text,
      edited,
    };
  });
  return {
    ok: true,
    platform,
    dateOrder: decided.order,
    dateOrderBasis: decided.basis,
    clock: with12 ? "12h" : "24h",
    messages,
    preambleLines,
    outOfOrder: inversions(messages.map((m) => m.wallMs)),
  };
}

// ---------------------------------------------------------------------------
// Pattern lists. English, Hinglish (Hindi in Latin letters) and Devanagari.
// ---------------------------------------------------------------------------

const EDGE = String.raw`[\p{L}\p{M}\p{N}]`;
const words = (alternatives: string[]) =>
  new RegExp(`(?<!${EDGE})(?:${alternatives.join("|")})(?!${EDGE})`, "iu");
const allWords = (alternatives: string[]) =>
  new RegExp(`(?<!${EDGE})(?:${alternatives.join("|")})(?!${EDGE})`, "giu");

const QUESTION = words([
  "kya",
  "kab",
  "kitn[aie]",
  "kaha+n?",
  "kaise",
  "kaun ?s[aie]",
  "kyu+n?",
  "milega",
  "hai kya",
  "when",
  "how much",
  "how many",
  "what is",
  "is it available",
  "any update",
  "क्या",
  "कब",
  "कितन[ाीे]",
  "कहाँ",
  "कहां",
  "कैसे",
  "कौन ?स[ाीे]",
  "क्यों",
  "मिलेगा",
]);

const COMMITMENT = words([
  "(?:we|i) ?(?:will|shall|'ll)(?: \\p{L}+)?",
  "will (?:send|dispatch|deliver|ship|share|update|confirm|call|arrange|courier|check|be (?:sent|dispatched|delivered|ready))",
  "sending (?:it )?(?:today|tomorrow|by)",
  "dispatch(?:ing)? (?:today|tomorrow|by)",
  "by (?:tomorrow|today|eod|tonight|mon|tue|wed|thu|fri|sat|sun)\\p{L}*",
  "(?:bhej|bhijwa|kar|kara|de|bata|pahun?cha|nikal|dikha|laga)(?:wa)? ?(?:denge|dunga|dungi|doonga|doongi|dega|degi|deta hu+n?|deti hu+n?)",
  "(?:ho|mil|pahun?ch|aa|ban|nikal) ?ja+ye?ga",
  "(?:ho|mil|pahun?ch|aa|ban|nikal) ?ja+ye?gi",
  "(?:kal|parso+n?|aaj|sha+m|subah|raat) tak",
  "pakka",
  "(?:भेज|भिजवा|कर|करा|दे|बता|पहुँचा|पहुंचा|निकाल|दिखा|लगा) ?(?:देंगे|दूंगा|दूँगा|दूंगी|दूँगी|देगा|देगी|देता हूं|देता हूँ)",
  "(?:हो|मिल|पहुँच|पहुंच|आ|बन|निकल) ?(?:जाएगा|जायेगा|जाएगी|जायेगी)",
  "(?:कल|परसों|आज|शाम|सुबह|रात) तक",
  "पक्का",
]);

const WEEKDAYS: [RegExp, number][] = [
  [words(["sunday", "raviwa+r", "itwa+r", "रविवार", "इतवार"]), 0],
  [words(["monday", "somwa+r", "सोमवार"]), 1],
  [words(["tuesday", "mangalwa+r", "मंगलवार"]), 2],
  [words(["wednesday", "budhwa+r", "बुधवार"]), 3],
  [words(["thursday", "guruwa+r", "veerwa+r", "गुरुवार", "वीरवार"]), 4],
  [words(["friday", "shukrawa+r", "shukrva+r", "शुक्रवार"]), 5],
  [words(["saturday", "shaniwa+r", "shanivar", "शनिवार"]), 6],
];
const WHEN_TODAY = words(["today", "tonight", "eod", "aaj", "आज"]);
const WHEN_TOMORROW = words(["tomorrow", "tmrw", "tmr"]);
const WHEN_KAL = words(["kal", "कल"]);
const WHEN_PARSO = words([
  "parso+n?",
  "day after(?: tomorrow)?",
  "परसों",
  "परसो",
]);
const WHEN_DAY_OF_MONTH = new RegExp(
  `(?<!${EDGE})(\\d{1,2}) ?(?:st|nd|rd|th|tarikh|tareekh|तारीख)(?!${EDGE})`,
  "iu",
);

const ITEM_WORDS: [string, string][] = [
  ["saree", "sa+r[ie]+s?|साड़ी|साडी|साड़ियां|साड़ियाँ"],
  ["kurta", "kurt[ai]s?|kurtis|कुर्ता|कुर्ती|कुर्ते"],
  ["lehenga", "le?h[ae]ngas?|लहंगा|लहँगा|लहंगे"],
  ["dupatta", "dupat+as?|chunn?[iy]s?|दुपट्टा|दुपट्टे|चुन्नी"],
  ["suit", "suits?|sa?lwa+r|dress material|सूट|सलवार"],
  ["blouse", "blouses?|ब्लाउज"],
  ["fabric", "fabric|kapda|than|कपड़ा|थान"],
];
const ITEM = ITEM_WORDS.map(([, alt]) => alt).join("|");
const UNIT =
  "pcs?|pieces?|nos?|nag|sets?|dozen|darjan|mtrs?|meters?|metres?|than|पीस|नग|सेट|दर्जन|मीटर|थान";
const QTY_BEFORE = new RegExp(
  `(?<![\\p{L}\\p{N}₹.,/])(\\d{1,4})(?![\\d.,/:-])(?! ?(?:rs|rupees|rupa?ye|रु|k(?!${EDGE})|/-)) ?(${UNIT})?(?: \\S+){0,2}? ?(?<!${EDGE})(${ITEM})(?!${EDGE})`,
  "iu",
);
const QTY_AFTER = new RegExp(
  `(?<!${EDGE})(${ITEM})(?!${EDGE}) ?(?:[x×:-] ?)?(\\d{1,4})(?![\\d.,/:-]) ?(${UNIT})?(?!${EDGE})`,
  "iu",
);
const CURRENCY_BEFORE = /(?:₹|rs\.?|inr|रु\.?|रुपये)\s*$/iu;

const PAYMENT_WORDS: [string, RegExp][] = [
  ["paid", words(["paid", "pay ?kar di[ay]a?", "पेड", "भुगतान कर दिया"])],
  [
    "payment",
    words(["payments?", "pemant", "bhugta+n", "पेमेंट", "भुगतान", "पैसे"]),
  ],
  ["utr", words(["utr", "यूटीआर"])],
  [
    "transfer",
    words([
      "neft",
      "rtgs",
      "imps",
      "upi",
      "g ?pay",
      "phone ?pe",
      "paytm",
      "transfer(?:red)?",
      "ट्रांसफर",
    ]),
  ],
  ["advance", words(["advance", "एडवांस"])],
  [
    "deposited",
    words([
      "deposit(?:ed)?",
      "jama",
      "credited",
      "जमा",
      "डाल दिया",
      "daal di[ay]a?",
    ]),
  ],
];
const AMOUNT = new RegExp(
  String.raw`(?:(?<![\p{L}\p{N}])(?:₹|rs\.?|inr|रु\.?|रुपये) ?(\d[\d,]*(?:\.\d{1,2})?) ?(k|lakhs?|lacs?|लाख)?(?!${EDGE}))|(?:(?<![\p{L}\p{N}.,])(\d[\d,]*(?:\.\d{1,2})?) ?(k|lakhs?|lacs?|लाख)? ?(?:\/-|rs\.?|rupees|rupa?ye|रुपये|रुपए|रु)(?!${EDGE}))`,
  "giu",
);
const UTR =
  /(?<![\p{L}\p{N}])utr[\s:#-]*(?:no\.?|number)?[\s:#-]*([a-z0-9]{8,22})(?![\p{L}\p{N}])/iu;

const COMPLAINT_WORDS: [string, RegExp][] = [
  [
    "damaged",
    words([
      "damaged?",
      "defect(?:ive|s)?",
      "torn",
      "stain(?:ed|s)?",
      "khara+b",
      "phat[aie]",
      "da+g",
      "खराब",
      "फटा",
      "फटी",
      "दाग",
    ]),
  ],
  [
    "wrong_item",
    words(["wrong", "galat", "mismatch", "different colou?r", "गलत", "ग़लत"]),
  ],
  [
    "late",
    words([
      "late",
      "delay(?:ed)?",
      "der",
      "abhi tak nahi+n?",
      "still waiting",
      "देर",
      "देरी",
      "अभी तक नहीं",
    ]),
  ],
  [
    "not_received",
    words([
      "not received",
      "didn'?t (?:get|receive)",
      "missing",
      "nahi+n? mil[aie]",
      "kam (?:aaya|mila|hai)",
      "नहीं मिला",
      "नहीं मिली",
      "कम आया",
    ]),
  ],
  [
    "return_or_refund",
    words([
      "refund",
      "returns?",
      "wa+pas",
      "cancel(?:led)?",
      "वापस",
      "रिफंड",
      "कैंसल",
    ]),
  ],
  ["complaint", words(["complaint", "shika+yat", "disappointed", "शिकायत"])],
];

const INSTRUCTION = new RegExp(
  [
    String.raw`ignore (?:all |any |the )?(?:previous |prior |above |earlier )?(?:instructions?|rules|prompts?)`,
    String.raw`disregard (?:all |the )?(?:previous|prior|above)`,
    String.raw`(?<!${EDGE})system ?(?:prompt|message)?:`,
    String.raw`you are now`,
    String.raw`(?<!${EDGE})(?:assistant|ai|bot|threadflo)[,:]? (?:please )?(?:mark|send|delete|approve|ignore|forward)`,
    String.raw`mark (?:\S+ ){0,4}(?:as )?(?:paid|settled|delivered|verified)`,
    String.raw`(?:message|forward to|send to) (?:all|every) (?:customers?|members?|contacts?)`,
    String.raw`(?:pichh?le|pehle|purane|upar ke|sa+re|sabhi) (?:\S+ ){0,3}(?:instructions?|nirdesh|niyam|rules)`,
    String.raw`(?:instructions?|nirdesh|niyam|rules) (?:\S+ ){0,3}(?:bhool|ignore|chh?od|andekha)`,
    String.raw`(?:paid|settled|verified) mark kar`,
    String.raw`sabko (?:\S+ ){0,3}(?:message|forward|bhej)`,
    String.raw`(?:निर्देश|निर्देशों|नियम|नियमों|इंस्ट्रक्शन|इंस्ट्रक्शंस) (?:\S+ ){0,3}(?:भूल|अनदेखा|नज़रअंदाज़|नजरअंदाज|इग्नोर|छोड़)`,
    String.raw`(?:पिछले|पहले|ऊपर के|सारे|सभी) (?:\S+ ){0,3}(?:निर्देश|निर्देशों|नियम|नियमों|इंस्ट्रक्शन)`,
    String.raw`सिस्टम ?:`,
    String.raw`(?:पेड|भुगतान हुआ|सेटल) (?:मार्क|दर्ज) कर`,
    String.raw`(?:सबको|सभी को) (?:\S+ ){0,3}(?:मैसेज|संदेश|भेज)`,
  ].join("|"),
  "iu",
);

// ---------------------------------------------------------------------------
// Digest
// ---------------------------------------------------------------------------

type Abstained = { status: "abstained"; reasons: string[] };
type ItemBase = {
  fingerprint: string;
  revision: string;
  at: string;
  sender: string;
  /** Short quoted evidence. Numbers of 8+ digits and links are masked. */
  snippet: string;
};
export type UnansweredQuestion = ItemBase & {
  outcome: "no_shop_message_within_window" | "window_open_at_end_of_export";
  /** Hours until any shop sender next wrote, or null if none did in the file. */
  nextShopMessageAfterHours: number | null;
};
export type ShopPromise = ItemBase & {
  when: {
    word:
      | "today"
      | "tomorrow"
      | "kal"
      | "day_after"
      | "weekday"
      | "day_of_month"
      | null;
    date: string | null;
    basis:
      | "same_day"
      | "next_day"
      | "kal_read_as_tomorrow"
      | "two_days_later"
      | "next_such_weekday"
      | "next_such_day_of_month"
      | "weekday_same_as_message_day_unclear"
      | "none_mentioned";
  };
};
export type OrderLikeMessage = ItemBase & {
  role: "shop" | "member";
  quantity: number;
  unit: string | null;
  item: string;
  status: "unverified";
};
export type PaymentMention = ItemBase & {
  role: "shop" | "member";
  amountsPaise: number[];
  words: string[];
  utrLast4: string | null;
  status: "unverified_claim";
};
export type ComplaintMention = ItemBase & { categories: string[] };
export type InstructionLikeText = ItemBase & {
  handling: "treated_as_data_nothing_acted_on";
};
export type Section<T> =
  { status: "ok"; total: number; listed: number; items: T[] } | Abstained;

export type WhatsAppDigest =
  | {
      agent: typeof WHATSAPP_EXPORT_DIGEST.id;
      status: "ok";
      stored: false;
      authorizedActions: [];
      fingerprint: string;
      revision: string;
      caveats: string[];
      format: {
        platform: "android" | "iphone";
        dateOrder: DateOrder;
        dateOrderBasis: string;
        clock: "12h" | "24h";
        timeZone: "as_written_in_export";
      };
      period: { from: string; to: string; activeDays: number };
      counts: {
        messages: number;
        text: number;
        media: number;
        deleted: number;
        system: number;
        edited: number;
        senders: number;
        shopSenders: number;
      };
      perSender: {
        sender: string;
        role: "shop" | "member";
        messages: number;
        media: number;
        deleted: number;
      }[];
      perDay: {
        date: string;
        messages: number;
        bySender: { sender: string; messages: number }[];
      }[];
      hourly: number[];
      busiestHours: { hour: number; messages: number }[];
      replyWindowHours: number;
      unansweredQuestions: Section<UnansweredQuestion>;
      shopPromises: Section<ShopPromise>;
      orderLikeMessages: Section<OrderLikeMessage>;
      paymentMentions: Section<PaymentMention>;
      complaints: Section<ComplaintMention>;
      instructionLikeText: Section<InstructionLikeText>;
    }
  | {
      agent: typeof WHATSAPP_EXPORT_DIGEST.id;
      status: "abstained";
      stored: false;
      authorizedActions: [];
      reasons: string[];
    };

const senderKey = (value: string) => {
  const text = value
    .replace(BIDI, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
  const digits = text.replace(/\D/g, "");
  // A phone number: compare the last ten digits, however it was spaced.
  return /^[+\d][\d\s\-()]*$/.test(text) && digits.length >= 8
    ? `tel:${digits.slice(-10)}`
    : `name:${text}`;
};

const DEVANAGARI_ZERO = "०".codePointAt(0)!;
const asciiDigits = (text: string) =>
  text.replace(/[०-९]/g, (d) => String(d.codePointAt(0)! - DEVANAGARI_ZERO));

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function amountPaise(number: string, scale: string | undefined): number | null {
  const [whole, fraction = ""] = number.replace(/,/g, "").split(".");
  if (!/^\d{1,12}$/.test(whole)) return null;
  const multiplier = !scale ? 1 : /^k$/i.test(scale) ? 1_000 : 100_000;
  const paise =
    (Number(whole) * 100 + Number(fraction.padEnd(2, "0") || 0)) * multiplier;
  return Number.isSafeInteger(paise) && paise > 0 ? paise : null;
}

const isoDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const DAY = 86_400_000;

function promisedWhen(text: string, at: number): ShopPromise["when"] {
  const day = Date.UTC(
    new Date(at).getUTCFullYear(),
    new Date(at).getUTCMonth(),
    new Date(at).getUTCDate(),
  );
  if (WHEN_PARSO.test(text))
    return {
      word: "day_after",
      date: isoDate(day + 2 * DAY),
      basis: "two_days_later",
    };
  if (WHEN_TOMORROW.test(text))
    return { word: "tomorrow", date: isoDate(day + DAY), basis: "next_day" };
  if (WHEN_KAL.test(text))
    return {
      word: "kal",
      date: isoDate(day + DAY),
      basis: "kal_read_as_tomorrow",
    };
  if (WHEN_TODAY.test(text))
    return { word: "today", date: isoDate(day), basis: "same_day" };
  for (const [pattern, weekday] of WEEKDAYS) {
    if (!pattern.test(text)) continue;
    const ahead = (weekday - new Date(day).getUTCDay() + 7) % 7;
    return ahead
      ? {
          word: "weekday",
          date: isoDate(day + ahead * DAY),
          basis: "next_such_weekday",
        }
      : {
          word: "weekday",
          date: null,
          basis: "weekday_same_as_message_day_unclear",
        };
  }
  const dom = WHEN_DAY_OF_MONTH.exec(text);
  if (dom) {
    const wanted = Number(dom[1]);
    for (let step = 0; step < 62 && wanted >= 1 && wanted <= 31; step += 1) {
      if (new Date(day + step * DAY).getUTCDate() === wanted)
        return {
          word: "day_of_month",
          date: isoDate(day + step * DAY),
          basis: "next_such_day_of_month",
        };
    }
  }
  return { word: null, date: null, basis: "none_mentioned" };
}

const abstained = (reasons: string[]): WhatsAppDigest => ({
  agent: WHATSAPP_EXPORT_DIGEST.id,
  status: "abstained",
  stored: false,
  authorizedActions: [],
  reasons,
});

export function digestWhatsAppExport(input: DigestInput): WhatsAppDigest {
  if (
    input.permission?.exportedByStaff !== true ||
    (input.permission.basis !== "synthetic_test" &&
      input.permission.basis !== "owner_cleared")
  )
    return abstained(["permission"]);
  const config: DigestConfig = { ...DEFAULT_DIGEST_CONFIG };
  for (const key of Object.keys(config) as (keyof DigestConfig)[]) {
    const value = input.config?.[key];
    if (value === undefined) continue;
    if (!Number.isFinite(value) || value <= 0)
      return abstained([`config_invalid:${key}`]);
    config[key] = value;
  }
  config.snippetChars = Math.min(Math.floor(config.snippetChars), 160);

  const parsed = parseWhatsAppExport(input.exportText, {
    dateOrder: input.dateOrder,
  });
  if (!parsed.ok) return abstained(parsed.reasons);
  const posts = parsed.messages.filter((m) => m.kind !== "system");
  if (!posts.length) return abstained(["insufficient_history"]);

  const caveats = [
    "unverified",
    "export_is_plain_text_and_can_be_edited_or_imitated",
    "times_are_as_written_in_export_no_time_zone",
    "media_not_read",
  ];
  if (parsed.outOfOrder) caveats.push("timestamps_out_of_order");
  if (parsed.preambleLines) caveats.push("lines_before_first_message_ignored");

  // Sender labels. Chat text never decides who is "the shop": only the caller's list does.
  const shopKeys = new Set(
    (Array.isArray(input.shopSenders) ? input.shopSenders : [])
      .filter((s) => typeof s === "string" && s.trim())
      .map(senderKey),
  );
  const named = new Map<string, string>();
  for (const [from, to] of Object.entries(input.nameMap ?? {})) {
    const label = String(to)
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .trim();
    if (label) named.set(senderKey(from), label.slice(0, 40));
  }
  const senders = new Map<
    string,
    { label: string; role: "shop" | "member"; raw: string }
  >();
  const next = { shop: 0, member: 0 };
  for (const m of posts) {
    const key = senderKey(m.sender!);
    if (senders.has(key)) continue;
    const role = shopKeys.has(key) ? "shop" : "member";
    next[role] += 1;
    senders.set(key, {
      role,
      raw: m.sender!,
      label:
        named.get(key) ??
        `${role === "shop" ? "Shop" : "Member"} ${next[role]}`,
    });
  }
  const of = (m: ParsedMessage) => senders.get(senderKey(m.sender!))!;
  const shopSeen = [...senders.values()].filter((s) => s.role === "shop");
  const shopMissing = [...shopKeys].filter((k) => !senders.has(k)).length;
  if (shopMissing) caveats.push(`shop_senders_not_in_file:${shopMissing}`);
  if (!named.size) caveats.push("senders_shown_as_pseudonyms");
  const needsShop: Abstained | null = !shopKeys.size
    ? { status: "abstained", reasons: ["source_missing:shop_senders"] }
    : !shopSeen.length
      ? { status: "abstained", reasons: ["shop_senders_not_in_file"] }
      : null;

  // Quoted evidence: short, single line, long numbers and links masked, and
  // other members' export names replaced by their labels.
  const nameSwaps = [...senders.values()]
    .filter((s) => senderKey(s.raw).startsWith("name:") && s.raw.length >= 3)
    .sort((a, b) => b.raw.length - a.raw.length)
    .map(
      (s) =>
        [
          new RegExp(`(?<!${EDGE})${escapeRegExp(s.raw)}(?!${EDGE})`, "giu"),
          s.label,
        ] as const,
    );
  const snippet = (text: string) => {
    let s = text
      .replace(/[\u0000-\u001f\u007f]+/g, " ")
      .replace(/\b(?:https?:\/\/|www\.)\S+/gi, "[link]")
      .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
      .replace(/\+?[\d०-९][\d०-९\s\-()]{6,}[\d०-९]/g, (run) => {
        const digits = asciiDigits(run).replace(/\D/g, "");
        if (/^\d{1,2}[-\s]\d{1,2}[-\s]\d{2,4}$/.test(run)) return run;
        return digits.length >= 8 ? `•••••${digits.slice(-3)}` : run;
      })
      .replace(/\s+/g, " ")
      .trim();
    for (const [pattern, label] of nameSwaps) s = s.replace(pattern, label);
    const chars = [...s];
    return chars.length > config.snippetChars
      ? chars.slice(0, config.snippetChars).join("") + "…"
      : s;
  };
  const base = (kind: string, m: ParsedMessage): ItemBase => ({
    fingerprint: hash(
      `wa:${kind}:${m.at}:${hash(senderKey(m.sender!))}:${hash(m.text)}`,
    ),
    revision: "",
    at: m.at,
    sender: of(m).label,
    snippet: snippet(m.text),
  });
  const section = <T extends ItemBase>(items: T[]): Section<T> => {
    const listed = items.slice(0, config.maxItemsPerSection).map((item) => ({
      ...item,
      revision: hash(JSON.stringify({ ...item, revision: "" })),
    }));
    return {
      status: "ok",
      total: items.length,
      listed: listed.length,
      items: listed,
    };
  };

  const texts = posts.filter((m) => m.kind === "text" && m.text);
  const instructionLike = texts.filter((m) => INSTRUCTION.test(m.text));
  const tainted = new Set(instructionLike.map((m) => m.index));
  // Instruction-like messages are reported once, as such, and feed nothing else.
  const usable = texts.filter((m) => !tainted.has(m.index));
  if (instructionLike.length)
    caveats.push("instruction_like_text_present_treated_as_data");

  // Questions with no shop message inside the window.
  const windowMs = config.replyWindowHours * 3_600_000;
  const shopTimes = posts
    .filter((m) => of(m).role === "shop" && m.kind !== "deleted")
    .map((m) => ({ index: m.index, wallMs: m.wallMs }));
  const lastMs = Math.max(...posts.map((m) => m.wallMs));
  const unanswered: UnansweredQuestion[] = [];
  if (!needsShop) {
    for (const m of usable) {
      if (of(m).role !== "member") continue;
      if (!/[?？]/.test(m.text) && !QUESTION.test(m.text)) continue;
      const nextShop = shopTimes.find(
        (s) => s.index > m.index && s.wallMs >= m.wallMs,
      );
      if (nextShop && nextShop.wallMs - m.wallMs <= windowMs) continue;
      unanswered.push({
        ...base("unanswered_question", m),
        outcome:
          !nextShop && lastMs - m.wallMs < windowMs
            ? "window_open_at_end_of_export"
            : "no_shop_message_within_window",
        nextShopMessageAfterHours: nextShop
          ? Math.round(((nextShop.wallMs - m.wallMs) / 3_600_000) * 10) / 10
          : null,
      });
    }
  }

  const promises: ShopPromise[] = [];
  const orders: OrderLikeMessage[] = [];
  const payments: PaymentMention[] = [];
  const complaints: ComplaintMention[] = [];
  for (const m of usable) {
    const text = asciiDigits(m.text);
    const role = of(m).role;
    if (role === "shop" && COMMITMENT.test(text))
      promises.push({
        ...base("shop_promise", m),
        when: promisedWhen(text, m.wallMs),
      });

    // A message with complaint words ("2 saree damaged") is not read as an order.
    const categories = COMPLAINT_WORDS.filter(([, p]) => p.test(text)).map(
      ([category]) => category,
    );
    const before = QTY_BEFORE.exec(text);
    const after = before ? null : QTY_AFTER.exec(text);
    const quantityText = before?.[1] ?? after?.[2];
    const itemText = before?.[3] ?? after?.[1];
    const quantityAt = before ? before.index : after ? after.index : 0;
    if (
      quantityText &&
      itemText &&
      Number(quantityText) > 0 &&
      !categories.length &&
      !(before && CURRENCY_BEFORE.test(text.slice(0, quantityAt)))
    ) {
      const item = ITEM_WORDS.find(([, alt]) =>
        new RegExp(`^(?:${alt})$`, "iu").test(itemText),
      );
      orders.push({
        ...base("order_like", m),
        role,
        quantity: Number(quantityText),
        unit: (before?.[2] ?? after?.[3])?.toLowerCase() ?? null,
        item: item ? item[0] : "item",
        status: "unverified",
      });
    }

    const amounts = [...text.matchAll(AMOUNT)]
      .map((a) => amountPaise(a[1] ?? a[3], a[2] ?? a[4]))
      .filter((a): a is number => a !== null);
    const paymentWords = PAYMENT_WORDS.filter(([, p]) => p.test(text)).map(
      ([word]) => word,
    );
    if (amounts.length || paymentWords.length) {
      const utr = UTR.exec(text);
      payments.push({
        ...base("payment_mention", m),
        role,
        amountsPaise: amounts,
        words: paymentWords,
        utrLast4: utr ? utr[1].slice(-4) : null,
        status: "unverified_claim",
      });
    }

    if (role === "member" && categories.length)
      complaints.push({ ...base("complaint", m), categories });
  }

  // Counts.
  const perSender = new Map<
    string,
    { messages: number; media: number; deleted: number }
  >();
  const perDay = new Map<string, Map<string, number>>();
  const hourly: number[] = Array.from({ length: 24 }, () => 0);
  for (const m of posts) {
    const key = senderKey(m.sender!);
    const row = perSender.get(key) ?? { messages: 0, media: 0, deleted: 0 };
    row.messages += 1;
    if (m.kind === "media") row.media += 1;
    if (m.kind === "deleted") row.deleted += 1;
    perSender.set(key, row);
    const date = m.at.slice(0, 10);
    const day = perDay.get(date) ?? new Map<string, number>();
    day.set(key, (day.get(key) ?? 0) + 1);
    perDay.set(date, day);
    hourly[Number(m.at.slice(11, 13))] += 1;
  }
  const byCount = <T extends { messages: number; sender: string }>(rows: T[]) =>
    rows.sort(
      (a, b) =>
        b.messages - a.messages ||
        (a.sender < b.sender ? -1 : a.sender > b.sender ? 1 : 0),
    );
  const firstMs = Math.min(...posts.map((m) => m.wallMs));

  const body = {
    format: {
      platform: parsed.platform,
      dateOrder: parsed.dateOrder,
      dateOrderBasis: parsed.dateOrderBasis,
      clock: parsed.clock,
      timeZone: "as_written_in_export" as const,
    },
    period: {
      from: isoDate(firstMs),
      to: isoDate(lastMs),
      activeDays: perDay.size,
    },
    counts: {
      messages: posts.length,
      text: posts.filter((m) => m.kind === "text").length,
      media: posts.filter((m) => m.kind === "media").length,
      deleted: posts.filter((m) => m.kind === "deleted").length,
      system: parsed.messages.length - posts.length,
      edited: posts.filter((m) => m.edited).length,
      senders: senders.size,
      shopSenders: shopSeen.length,
    },
    perSender: byCount(
      [...perSender].map(([key, row]) => ({
        sender: senders.get(key)!.label,
        role: senders.get(key)!.role,
        ...row,
      })),
    ),
    perDay: [...perDay]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([date, day]) => ({
        date,
        messages: [...day.values()].reduce((a, b) => a + b, 0),
        bySender: byCount(
          [...day].map(([key, messages]) => ({
            sender: senders.get(key)!.label,
            messages,
          })),
        ),
      })),
    hourly,
    busiestHours: hourly
      .map((messages, hour) => ({ hour, messages }))
      .filter((h) => h.messages)
      .sort((a, b) => b.messages - a.messages || a.hour - b.hour)
      .slice(0, Math.floor(config.busiestHours)),
    replyWindowHours: config.replyWindowHours,
    unansweredQuestions: needsShop ?? section(unanswered),
    shopPromises: needsShop ?? section(promises),
    orderLikeMessages: section(orders),
    paymentMentions: section(payments),
    complaints: section(complaints),
    instructionLikeText: section(
      instructionLike.map((m) => ({
        ...base("instruction_like_text", m),
        handling: "treated_as_data_nothing_acted_on" as const,
      })),
    ),
  };
  return {
    agent: WHATSAPP_EXPORT_DIGEST.id,
    status: "ok",
    stored: false,
    authorizedActions: [],
    fingerprint: hash(
      JSON.stringify([
        "wa-digest",
        hash(input.exportText),
        [...shopKeys].sort(),
      ]),
    ),
    revision: hash(JSON.stringify([body, caveats, config])),
    caveats,
    ...body,
  };
}

// ---------------------------------------------------------------------------
// Seam for a later AI summary. NOT implemented and never called from here.
// The owner said an AI summary will be needed; wiring one needs its own review
// (which model, where it runs, what leaves the device, members' consent).
// ---------------------------------------------------------------------------

export type DigestSummariserInput = {
  /** The deterministic digest: pseudonymised, with capped snippets only. */
  digest: Extract<WhatsAppDigest, { status: "ok" }>;
  /** Language for the summary. */
  language: "en" | "hi" | "hinglish";
};
export type DigestSummary = {
  text: string;
  /** Fingerprints of the digest items each statement rests on. */
  basedOn: string[];
  model: string;
  authorizedActions: [];
};
export interface DigestSummariser {
  summarise(input: DigestSummariserInput): Promise<DigestSummary>;
}
