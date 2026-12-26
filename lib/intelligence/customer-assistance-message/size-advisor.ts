import { normalise } from "./text";
import type {
  FitPreference,
  Girth,
  Language,
  Measure,
  ReturnRecord,
  SizeAdvice,
  SizeChart,
} from "./types";

/**
 * Size advisor for one design (deterministic, offline).
 *
 * Reads the measurements a customer stated, as staff pasted or typed them,
 * against the design's reviewed size chart and, optionally, its return
 * history. It suggests a size with a confidence level and its reasons, never
 * a fit guarantee. It abstains when measurements are missing or contradictory,
 * the chart is missing or unreviewed, or the design is free size; for custom
 * stitching it says "custom". Return reasons are staff-entered text: they are
 * matched against fixed patterns and never echoed.
 *
 * Thresholds below are this helper's choice, not calibrated on real data.
 */

const CM_PER_IN = 2.54;
/** How far a body measurement may exceed a size and still be read as "snug" in it. */
const TOLERANCE_IN = 0.5;
/** Returns needed in one direction before they count as a signal. */
const MIN_RETURN_SIGNAL = 2;

/** Plausible body or garment ranges in inches; outside them a value is not used. */
const RANGE_IN: Record<Measure, [number, number]> = {
  bust: [24, 60],
  waist: [20, 56],
  hip: [26, 64],
  length: [10, 60],
  height: [48, 84],
};
const GIRTHS: Girth[] = ["bust", "waist", "hip"];

const KEYWORDS: [Measure, string][] = [
  ["bust", "bust|chest|chhati|chati|seena|sina|छाती|सीना|बस्ट"],
  ["waist", "waist|kamar|कमर|वेस्ट"],
  ["hip", "hips|hip|kulha|kulhe|कूल्हे|कूल्हा|हिप"],
  ["length", "length|lambai|लंबाई|लम्बाई"],
  ["height", "height|hight|kad|kadd|कद|हाइट"],
];
const NUM = String.raw`(\d{1,3}(?:\.\d{1,2})?)\s*(?:(inches|inch|in|"|''|cms|cm|centimetres|centimeters|इंच|सेमी)(?![a-z]))?`;
const FILLER = String.raw`(?:\s*[:=-]\s*|\s+)(?:(?:is|are|was|hai|around|approx|about|ki|ka|ke|of|lagbhag|करीब|है|की|का)\s+){0,3}`;
const FEET = String.raw`(?<![\d.])(\d)\s*(?:ft|feet|foot|'|फीट|फुट)\s*(?:(\d{1,2})\s*(?:inches|inch|in|"|इंच)?)?`;

type Parsed = SizeAdvice["measurements"][number];

function unitOf(raw: string | undefined): "in" | "cm" | null {
  if (!raw) return null;
  return /^(cm|cms|centimetres|centimeters|सेमी)$/.test(raw) ? "cm" : "in";
}

function inRange(m: Measure, inches: number): boolean {
  const [lo, hi] = RANGE_IN[m];
  return inches >= lo && inches <= hi;
}

/**
 * Measurements stated in the text. A value with no unit is read as inches or
 * cm by range; a value that fits both or neither is reported so the advisor
 * can abstain. "5.4 ft" is read the colloquial way, as 5 ft 4 in.
 */
export function parseMeasurements(text: string): {
  measurements: Parsed[];
  problems: string[];
} {
  let t = normalise(text);
  const out: Parsed[] = [];
  const problems = new Set<string>();
  const add = (m: Measure, value: number, unitRaw: string | undefined) => {
    const unit = unitOf(unitRaw);
    if (unit) {
      const inches = unit === "cm" ? value / CM_PER_IN : value;
      if (!inRange(m, inches)) problems.add(`implausible_${m}`);
      else out.push({ measure: m, value, unit, unitInferred: false });
      return;
    }
    const asIn = inRange(m, value);
    const asCm = inRange(m, value / CM_PER_IN);
    if (asIn && asCm) problems.add(`unit_ambiguous_${m}`);
    else if (!asIn && !asCm) problems.add(`implausible_${m}`);
    else
      out.push({
        measure: m,
        value,
        unit: asIn ? "in" : "cm",
        unitInferred: true,
      });
  };
  // Height in feet, with or without a keyword: "5 ft 4", "5'4", "5.4 ft".
  t = t.replace(
    /(?<![\d.])(\d)\.(\d{1,2})\s*(?:ft|feet|फीट|फुट)/g,
    (_, f, i) => {
      if (Number(i) > 11) {
        problems.add("implausible_height");
        return " ";
      }
      problems.add("height_decimal_read_as_feet_inches");
      out.push({
        measure: "height",
        value: Number(f) * 12 + Number(i),
        unit: "in",
        unitInferred: false,
      });
      return " ";
    },
  );
  t = t.replace(new RegExp(FEET, "g"), (_, f, i) => {
    const inches = Number(f) * 12 + Number(i ?? 0);
    if (!inRange("height", inches) || Number(i ?? 0) > 11)
      problems.add("implausible_height");
    else
      out.push({
        measure: "height",
        value: inches,
        unit: "in",
        unitInferred: false,
      });
    return " ";
  });
  for (const [measure, kw] of KEYWORDS) {
    // Keyword first: "bust 36", "kamar: 32 hai", "hip is 40 in".
    t = t.replace(
      new RegExp(`(?:^|[^a-z])(?:${kw})${FILLER}${NUM}`, "g"),
      (_, value, unit) => {
        add(measure, Number(value), unit);
        return " ";
      },
    );
    // Number first: "36 bust", "32 ki kamar".
    t = t.replace(
      new RegExp(`${NUM}\\s*(?:ki|ka|का|की)?\\s*(?:${kw})(?![a-z])`, "g"),
      (_, value, unit) => {
        add(measure, Number(value), unit);
        return " ";
      },
    );
  }
  return { measurements: out, problems: [...problems] };
}

/** Fit wording in the text; both kinds, or neither, give null. */
export function fitPreferenceIn(text: string): FitPreference | null {
  const t = normalise(text);
  const relaxed =
    /\b(loose|relaxed|comfortable|comfort fit|dheela|dheeli|khula)\b|ढीला|ढीली/.test(
      t,
    );
  const fitted = /\b(fitted|snug|body\s*fit|slim fit|tight fit)\b/.test(t);
  return relaxed === fitted ? null : relaxed ? "relaxed" : "fitted";
}

const SMALL = /\b(small|tight|chhota|chota|tang|kasa)\b|छोटा|टाइट|तंग/i;
const LARGE = /\b(large|big|loose|bada|dheela)\b|ढीला|बड़ा/i;

function returnSignal(
  designId: string,
  returns: ReturnRecord[],
): { signal: SizeAdvice["returnSignal"]; history: boolean } {
  let small = 0;
  let large = 0;
  let any = false;
  for (const r of returns) {
    if (r.designId !== designId || !Number.isInteger(r.count) || r.count <= 0)
      continue;
    any = true;
    const s = SMALL.test(r.reason);
    const l = LARGE.test(r.reason);
    if (s && !l) small += r.count;
    if (l && !s) large += r.count;
  }
  const signal =
    small >= MIN_RETURN_SIGNAL && small >= 2 * large
      ? "runs_small"
      : large >= MIN_RETURN_SIGNAL && large >= 2 * small
        ? "runs_large"
        : small >= MIN_RETURN_SIGNAL || large >= MIN_RETURN_SIGNAL
          ? "mixed"
          : "none";
  return { signal, history: any };
}

const TEXT = {
  thanks: {
    en: "Thank you for sharing your measurements.",
    hinglish: "Measurements share karne ke liye dhanyavaad.",
    hi: "माप भेजने के लिए धन्यवाद।",
  },
  single: {
    en: (s: string) =>
      `On our size chart for this design, size ${s} is the closest match.`,
    hinglish: (s: string) =>
      `Is design ke size chart ke hisaab se size ${s} sabse kareeb hai.`,
    hi: (s: string) =>
      `इस डिज़ाइन के साइज़ चार्ट के अनुसार साइज़ ${s} सबसे करीब है।`,
  },
  between: {
    en: (a: string, b: string, s: string) =>
      `On our size chart for this design you are between sizes ${a} and ${b}; we would suggest ${s}.`,
    hinglish: (a: string, b: string, s: string) =>
      `Is design ke size chart ke hisaab se aap size ${a} aur ${b} ke beech mein hain; hum ${s} suggest karenge.`,
    hi: (a: string, b: string, s: string) =>
      `इस डिज़ाइन के साइज़ चार्ट के अनुसार आप साइज़ ${a} और ${b} के बीच हैं; हमारा सुझाव ${s} है।`,
  },
  ask: {
    en: "Could you share your bust, waist and hip measurements, in inches or cm?",
    hinglish:
      "Kya aap apna bust, kamar aur hip ka naap (inch ya cm mein) bhej sakte hain?",
    hi: "क्या आप अपनी छाती, कमर और हिप का माप (इंच या सेमी में) भेज सकते हैं?",
  },
  recheck: {
    en: "Could you please confirm your measurements once more?",
    hinglish: "Kya aap apna naap ek baar phir confirm kar sakte hain?",
    hi: "क्या आप अपना माप एक बार फिर बता सकते हैं?",
  },
  custom: {
    en: "This design is stitched to your measurements.",
    hinglish: "Yeh design aapke naap se silega.",
    hi: "यह डिज़ाइन आपके माप से सिला जाएगा।",
  },
} as const;

function draft(language: Language, parts: string[], slot: string | null) {
  return {
    language,
    text: [...parts, ...(slot ? [`[Staff to confirm: ${slot}.]`] : [])].join(
      " ",
    ),
    sent: false as const,
  };
}

/** Body value in the chart's unit, plus the ease to add when the chart lists garment sizes. */
function inChartUnit(p: Parsed, unit: "in" | "cm"): number {
  if (p.unit === unit) return p.value;
  return unit === "cm" ? p.value * CM_PER_IN : p.value / CM_PER_IN;
}

type Fit = { girth: Girth; index: number; between: boolean };

export function adviseSize(input: {
  text: string;
  chart: SizeChart | null;
  returns?: ReturnRecord[];
  fitPreference?: FitPreference | null;
  language: Language;
}): SizeAdvice {
  const { chart, language } = input;
  const { measurements, problems } = parseMeasurements(input.text);
  const fitPreference =
    input.fitPreference ?? fitPreferenceIn(input.text) ?? null;
  const caveats = new Set<string>();
  const reasons: string[] = [];
  const advice = (
    patch: Partial<SizeAdvice> & Pick<SizeAdvice, "status">,
  ): SizeAdvice => ({
    reason: null,
    designId: chart?.designId ?? null,
    size: null,
    confidence: null,
    between: null,
    measurements,
    fitPreference,
    returnSignal: "none",
    reasons,
    caveats: [...caveats].sort(),
    draft: null,
    ...patch,
  });
  const abstain = (reason: string, d: SizeAdvice["draft"] = null) => {
    caveats.add(reason);
    return advice({
      status: "abstained",
      reason,
      draft: d,
      caveats: [...caveats].sort(),
    });
  };

  if (!chart) return abstain("size_chart_missing");
  if (chart.kind === "free_size") return abstain("free_size");
  if (!chart.reviewId) return abstain("size_chart_unreviewed");

  // Contradictions: implausible values, an ambiguous unit, or one measure stated twice differently.
  const contradictions = problems.filter(
    (p) => p !== "height_decimal_read_as_feet_inches",
  );
  for (const m of new Set(measurements.map((x) => x.measure))) {
    const values = measurements
      .filter((x) => x.measure === m)
      .map((x) => inChartUnit(x, "in"));
    if (Math.max(...values) - Math.min(...values) > TOLERANCE_IN)
      contradictions.push(`conflicting_${m}`);
  }
  if (problems.includes("height_decimal_read_as_feet_inches"))
    caveats.add("height_decimal_read_as_feet_inches");
  if (contradictions.length) {
    contradictions.forEach((c) => caveats.add(c));
    return abstain(
      "measurements_contradictory",
      draft(language, [TEXT.recheck[language]], null),
    );
  }

  if (chart.kind === "custom_stitching") {
    if (!measurements.some((m) => GIRTHS.includes(m.measure as Girth)))
      caveats.add("measurements_missing");
    reasons.push(
      "This design is custom-stitched, so no standard size is suggested.",
    );
    return advice({
      status: "custom",
      size: "custom",
      caveats: [...caveats].sort(),
      draft: draft(
        language,
        [TEXT.custom[language]],
        "the customer's measurements with the tailor before stitching",
      ),
    });
  }

  const girths = GIRTHS.flatMap((g) => {
    const p = measurements.find((m) => m.measure === g);
    return p && chart.sizes.some((s) => s.measurements[g] != null)
      ? [{ g, p }]
      : [];
  });
  if (!girths.length)
    return abstain(
      "measurements_missing",
      draft(language, [TEXT.ask[language]], null),
    );

  const tol = chart.unit === "cm" ? TOLERANCE_IN * CM_PER_IN : TOLERANCE_IN;
  const fits: Fit[] = [];
  let easeMissing = false;
  for (const { g, p } of girths) {
    const rows = chart.sizes
      .map((s, index) => ({ index, v: s.measurements[g] }))
      .filter((r): r is { index: number; v: number } => r.v != null);
    if (rows.some((r, i) => i > 0 && r.v <= rows[i - 1].v))
      return abstain("size_chart_invalid");
    const ease = chart.basis === "garment" ? chart.ease?.[g] : 0;
    if (ease == null) easeMissing = true;
    const required = inChartUnit(p, chart.unit) + (ease ?? 0);
    const at = rows.findIndex((r) => r.v >= required);
    const last = rows[rows.length - 1];
    if (at === -1) {
      if (required - last.v > tol) {
        reasons.push(`The ${g} is above the largest size on the chart.`);
        return abstain("above_size_chart");
      }
      fits.push({ girth: g, index: last.index, between: false });
      reasons.push(
        `The ${g} is at the top of size ${chart.sizes[last.index].label}.`,
      );
      continue;
    }
    if (
      at === 0 &&
      rows.length > 1 &&
      rows[0].v - required > rows[1].v - rows[0].v
    ) {
      reasons.push(`The ${g} is well below the smallest size on the chart.`);
      return abstain("below_size_chart");
    }
    const between = at > 0 && required - rows[at - 1].v <= tol;
    fits.push({ girth: g, index: rows[at].index, between });
    reasons.push(
      between
        ? `The ${g} falls between sizes ${chart.sizes[rows[at - 1].index].label} and ${chart.sizes[rows[at].index].label}.`
        : `The ${g} fits size ${chart.sizes[rows[at].index].label} on the chart.`,
    );
  }
  if (easeMissing) {
    caveats.add("ease_not_given");
    reasons.push(
      "The chart lists garment measurements without ease, so body and garment were compared directly.",
    );
  }

  const binding = Math.max(...fits.map((f) => f.index));
  const spread = binding - Math.min(...fits.map((f) => f.index));
  if (spread >= 2) {
    caveats.add("measurements_span_sizes");
    reasons.push(
      "The measurements point to sizes two or more apart; an alteration may be needed.",
    );
  }
  const atBinding = fits.filter((f) => f.index === binding);
  const isBetween = binding > 0 && atBinding.every((f) => f.between);

  const { signal, history } = returnSignal(chart.designId, input.returns ?? []);
  if (history && signal === "none") caveats.add("insufficient_history");
  if (signal === "mixed") caveats.add("return_signal_mixed");

  let index = binding;
  let between: [string, string] | null = null;
  let confidence: "high" | "medium" | "low";
  if (isBetween) {
    between = [chart.sizes[binding - 1].label, chart.sizes[binding].label];
    if (signal === "runs_small") {
      reasons.push(
        "Returns for this design say it runs small, so the larger size.",
      );
      confidence = "medium";
    } else if (signal === "runs_large") {
      index = binding - 1;
      reasons.push(
        "Returns for this design say it runs large, so the smaller size.",
      );
      confidence = "medium";
    } else if (fitPreference) {
      if (fitPreference === "fitted") index = binding - 1;
      reasons.push(
        `The customer asked for a ${fitPreference} fit, so the ${fitPreference === "fitted" ? "smaller" : "larger"} size.`,
      );
      confidence = "medium";
    } else {
      reasons.push(
        "No fit preference or return signal, so the larger size: a garment can usually be taken in more easily than let out (this helper's default).",
      );
      confidence = "low";
    }
  } else {
    confidence = girths.length >= 2 && spread === 0 ? "high" : "medium";
    if (signal === "runs_small" && binding < chart.sizes.length - 1) {
      reasons.push(
        "Returns for this design say it runs small; check whether the next size up suits better.",
      );
      confidence = "medium";
    }
  }
  if (spread >= 2 || easeMissing || signal === "mixed") confidence = "low";
  if (girths.some((g) => g.p.unitInferred)) caveats.add("unit_inferred");

  const length = measurements.find((m) => m.measure === "length");
  const garmentLength = chart.sizes[index].measurements.length;
  if (length && garmentLength != null) {
    const diff = Math.abs(inChartUnit(length, chart.unit) - garmentLength);
    if (diff > tol * 2) {
      caveats.add("length_differs");
      reasons.push(
        `The garment length in size ${chart.sizes[index].label} differs from the length the customer gave.`,
      );
    }
  }

  const size = chart.sizes[index].label;
  return advice({
    status: "suggested",
    size,
    confidence,
    between,
    returnSignal: signal,
    caveats: [...caveats].sort(),
    draft: draft(
      language,
      [
        TEXT.thanks[language],
        between
          ? TEXT.between[language](between[0], between[1], size)
          : TEXT.single[language](size),
      ],
      `size ${size} against the garment and the customer's fit preference before replying`,
    ),
  });
}
