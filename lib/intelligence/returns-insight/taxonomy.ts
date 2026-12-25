/**
 * Deterministic return-reason taxonomy.
 *
 * Reason text (staff notes, customer messages, courier remarks) is DATA. It is
 * only ever matched against the fixed phrase lists below; it is never echoed
 * into output, interpreted as an instruction or sent to a model.
 */

export type Cluster =
  | "size_runs_small"
  | "size_runs_large"
  | "colour_differs_from_photo"
  | "fabric_feel"
  | "stitching_defect"
  | "damaged_in_transit"
  | "changed_mind"
  | "courier_rto"
  | "unclassified";

export const CLUSTER_LABELS: Record<Cluster, string> = {
  size_runs_small: "runs small",
  size_runs_large: "runs large",
  colour_differs_from_photo: "colour differs from photo",
  fabric_feel: "fabric or feel",
  stitching_defect: "stitching or defect",
  damaged_in_transit: "damaged in transit",
  changed_mind: "changed mind",
  courier_rto: "courier return to origin",
  unclassified: "unclassified",
};

/** Structured reason codes a staff form or import may carry. */
const CODES: Record<string, Cluster> = {
  SIZE_SMALL: "size_runs_small",
  TOO_SMALL: "size_runs_small",
  RUNS_SMALL: "size_runs_small",
  TIGHT: "size_runs_small",
  SIZE_LARGE: "size_runs_large",
  TOO_LARGE: "size_runs_large",
  RUNS_LARGE: "size_runs_large",
  LOOSE: "size_runs_large",
  COLOUR_MISMATCH: "colour_differs_from_photo",
  COLOR_MISMATCH: "colour_differs_from_photo",
  NOT_AS_PICTURED: "colour_differs_from_photo",
  FABRIC: "fabric_feel",
  FABRIC_QUALITY: "fabric_feel",
  STITCHING: "stitching_defect",
  DEFECT: "stitching_defect",
  DEFECTIVE: "stitching_defect",
  TRANSIT_DAMAGE: "damaged_in_transit",
  DAMAGED_IN_TRANSIT: "damaged_in_transit",
  CHANGED_MIND: "changed_mind",
  NOT_NEEDED: "changed_mind",
  RTO: "courier_rto",
};

/**
 * Phrase lists, checked in this order. A matched phrase is blanked before the
 * next cluster is checked, so "parcel torn" counts as transit damage and not
 * also as a stitching defect, and "loose thread" is a defect, not a fit issue.
 */
const PHRASES: [Cluster, string[]][] = [
  [
    "damaged_in_transit",
    [
      "damaged in transit",
      "transit damage",
      "package damaged",
      "packet damaged",
      "parcel damaged",
      "box damaged",
      "parcel torn",
      "packet torn",
      "package torn",
      "courier damaged",
      "arrived wet",
    ],
  ],
  [
    "changed_mind",
    [
      "changed mind",
      "changed my mind",
      "change of mind",
      "no longer needed",
      "not needed",
      "dont want",
      "don't want",
      "do not want",
      "ordered by mistake",
      "found cheaper",
    ],
  ],
  [
    "colour_differs_from_photo",
    [
      "colour",
      "color",
      "shade",
      "different from photo",
      "different from picture",
      "not as shown",
      "not as pictured",
      "looks different",
      "rang",
    ],
  ],
  [
    "stitching_defect",
    [
      "stitching",
      "stitch",
      "seam",
      "torn",
      "hole",
      "defect",
      "defective",
      "loose thread",
      "button missing",
      "zip broken",
    ],
  ],
  [
    "size_runs_small",
    [
      "too small",
      "runs small",
      "small fit",
      "too tight",
      "tight",
      "too short",
      "chota",
      "choti",
    ],
  ],
  [
    "size_runs_large",
    [
      "too big",
      "too large",
      "runs large",
      "too loose",
      "loose",
      "oversized",
      "bada",
      "badi",
    ],
  ],
  [
    "fabric_feel",
    [
      "fabric",
      "material",
      "feel",
      "rough",
      "itchy",
      "thin",
      "see through",
      "transparent",
      "kapda",
    ],
  ],
];

const MAX_TEXT = 500;

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const MATCHERS: [Cluster, RegExp[]][] = PHRASES.map(([cluster, list]) => [
  cluster,
  list.map((phrase) => new RegExp(`\\b${escape(phrase)}\\b`, "g")),
]);

export function normaliseCode(code: string): string {
  return code
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

export type Classification = {
  clusters: Cluster[];
  basis: "code" | "text" | "courier" | "none";
};

/**
 * Classify one reason. A recognised code wins over free text. Text is
 * length-capped, lower-cased and matched only against fixed phrases.
 */
export function classifyReason(
  code: string | null | undefined,
  text: string | null | undefined,
): Classification {
  if (typeof code === "string" && code.trim()) {
    const cluster = CODES[normaliseCode(code)];
    if (cluster) return { clusters: [cluster], basis: "code" };
  }
  if (typeof text !== "string" || !text.trim())
    return { clusters: [], basis: "none" };
  let remaining = text.slice(0, MAX_TEXT).toLowerCase().replace(/\s+/g, " ");
  const found: Cluster[] = [];
  for (const [cluster, patterns] of MATCHERS) {
    let hit = false;
    for (const pattern of patterns) {
      pattern.lastIndex = 0;
      if (pattern.test(remaining)) {
        hit = true;
        pattern.lastIndex = 0;
        remaining = remaining.replace(pattern, " ");
      }
    }
    if (hit) found.push(cluster);
  }
  return { clusters: found, basis: found.length ? "text" : "none" };
}
