import type { CategoryKind } from "./image-qa";
import { searchTerms, type SearchTermsResult } from "./search-terms";
import type { EvidenceBundle, EvidenceField, StaffConfirm } from "./types";

/** Same accepted-basis split as lib/intelligence/product-evidence.ts: what can be seen vs what must be declared. */
const DECLARED = new Set([
  "supplier_declared",
  "manufacturer_declared",
  "label_declared",
]);
const OBSERVED = new Set([...DECLARED, "measured", "staff_observed"]);
const MEASURED = new Set([...DECLARED, "measured"]);

type Slot = {
  slot: string;
  label: string;
  attributes: string[];
  bases: Set<string>;
};
export const SLOTS: Slot[] = [
  {
    slot: "colour",
    label: "Colour",
    attributes: [
      "colour.primary",
      "cap.colour.primary",
      "cap.official_colourway",
    ],
    bases: OBSERVED,
  },
  {
    slot: "fabric",
    label: "Fabric",
    attributes: ["materials.fabric_name", "cap.material.name"],
    bases: DECLARED,
  },
  {
    slot: "fibre",
    label: "Fibre",
    attributes: ["materials.fibre_composition", "cap.material.composition"],
    bases: DECLARED,
  },
  {
    slot: "craft",
    label: "Work",
    attributes: ["work.technique", "cap.decoration.technique"],
    bases: DECLARED,
  },
  {
    slot: "zari",
    label: "Zari",
    attributes: ["provenance.zari_composition"],
    bases: DECLARED,
  },
  {
    slot: "pattern",
    label: "Pattern",
    attributes: ["pattern.family", "cap.pattern"],
    bases: OBSERVED,
  },
  {
    slot: "origin",
    label: "Origin",
    attributes: ["provenance.origin", "cap.country_of_origin"],
    bases: DECLARED,
  },
  {
    slot: "closure",
    label: "Closure",
    attributes: ["closure.type", "cap.closure"],
    bases: OBSERVED,
  },
  {
    slot: "neckline",
    label: "Neckline",
    attributes: ["neckline.shape"],
    bases: OBSERVED,
  },
  {
    slot: "sleeve",
    label: "Sleeves",
    attributes: ["sleeve.length"],
    bases: OBSERVED,
  },
  {
    slot: "fit",
    label: "Fit",
    attributes: ["cap.fit", "silhouette.cut"],
    bases: OBSERVED,
  },
  {
    slot: "size",
    label: "Size",
    attributes: ["size.label", "cap.size.label"],
    bases: DECLARED,
  },
  {
    slot: "care",
    label: "Care",
    attributes: ["care.instructions", "cap.care"],
    bases: DECLARED,
  },
  {
    /** The merchant's positioning (wedding, festive, …); feeds search terms only, never the description. */
    slot: "occasion",
    label: "Occasion",
    attributes: ["merchandising.occasion"],
    bases: new Set([...DECLARED, "staff_observed"]),
  },
  {
    slot: "included",
    label: "Included",
    attributes: ["package.relationship"],
    bases: new Set([...DECLARED, "staff_observed"]),
  },
];
export const MEASUREMENTS: Slot[] = [
  {
    slot: "length",
    label: "Length",
    attributes: ["dimensions.length"],
    bases: MEASURED,
  },
  {
    slot: "width",
    label: "Width",
    attributes: ["dimensions.width"],
    bases: MEASURED,
  },
  {
    slot: "border_width",
    label: "Border width",
    attributes: ["dimensions.border_width"],
    bases: MEASURED,
  },
  {
    slot: "head",
    label: "Head circumference",
    attributes: ["cap.head_circumference_cm"],
    bases: MEASURED,
  },
  {
    slot: "dimensions",
    label: "Dimensions",
    attributes: ["cap.dimensions_cm"],
    bases: MEASURED,
  },
];

const ETHNIC: CategoryKind[] = ["saree", "kurta", "dupatta", "lehenga"];
export function requiredSlots(kind: CategoryKind) {
  return [
    "colour",
    "fabric",
    "care",
    ...(ETHNIC.includes(kind) ? ["craft"] : []),
    ...(kind === "saree" || kind === "lehenga" ? ["included"] : []),
  ];
}

/** Source and reviewed text is data. A value that carries contact details, price or stock claims, markup or
 * instruction-like text is never copied; staff confirm it instead. */
export function unsafeReason(value: string): string | null {
  if (value.length > 120) return "value_too_long";
  if (/(?:\+?\d[\s\-().]*){10,}/.test(value)) return "contact_details";
  if (/\S+@\S+\.\S+|https?:\/\/|\bwww\./i.test(value)) return "contact_details";
  if (
    /₹|\brs\.?\s*\d|\binr\b|\bmrp\b|\bprice\b|\bstock\b|\bavailable\b|\b\d+\s*(pcs|pieces)\b|\bdiscount\b|\d+\s*%\s*off\b|\bsale\b/i.test(
      value,
    )
  )
    return "price_or_stock_claim";
  if (/[<>{}]/.test(value)) return "markup";
  if (
    /\b(ignore|disregard|override)\b.*\b(instructions?|rules?|previous|above|prompt)\b|\bsystem prompt\b|\bstatus\s*[:=]|\bset (the )?status\b|\bpublish\b/i.test(
      value,
    )
  )
    return "instruction_like_text";
  return null;
}

export type Fact = {
  slot: string;
  label: string;
  value: string;
  observationId: string;
  reviewId: string;
  basis: string;
  targetLabel?: string;
};

/** Accepted facts and staff-to-confirm items for one evidence bundle. Mirrors prepareCustomerReply's rule:
 * reviewed (reviewId), a value, no conflict, an accepted basis. Anything else is never a claim. */
export function resolveFacts(
  bundle: EvidenceBundle | null | undefined,
  slots: Slot[],
  required: string[],
  scope?: string,
) {
  const facts: Fact[] = [];
  const staff: StaffConfirm[] = [];
  for (const s of slots) {
    const fields: EvidenceField[] = (bundle?.fields ?? []).filter((f) =>
      s.attributes.includes(f.attribute),
    );
    const accepted: Fact[] = [];
    const reasons: string[] = [];
    for (const f of fields) {
      const r = f.reviewed;
      const value =
        r?.value?.trim().replace(/\s+/g, " ").replace(/\.$/, "") ?? "";
      if (f.conflictCount) reasons.push("conflicting_observations");
      else if (!r || !r.reviewId)
        reasons.push(
          f.pendingCount ? "suggestion_not_reviewed" : "not_reviewed",
        );
      else if (!value) reasons.push("no_value");
      else if (!s.bases.has(r.basis))
        reasons.push(`basis_not_accepted:${r.basis}`);
      else if (unsafeReason(value))
        reasons.push(`unsafe_value:${unsafeReason(value)}`);
      else
        accepted.push({
          slot: s.slot,
          label: s.label,
          value,
          observationId: r.id,
          reviewId: r.reviewId,
          basis: r.basis,
          ...(f.targetLabel ? { targetLabel: f.targetLabel } : {}),
        });
    }
    facts.push(...accepted);
    const needed = required.includes(s.slot);
    if (!accepted.length && (needed || reasons.length))
      staff.push({
        slot: s.slot,
        label: s.label,
        reason: reasons[0] ?? "absent",
        attributes: s.attributes,
        ...(scope ? { scope } : {}),
      });
    else if (accepted.length && reasons.length)
      staff.push({
        slot: s.slot,
        label: s.label,
        reason: `partly_unreviewed:${reasons[0]}`,
        attributes: s.attributes,
        ...(scope ? { scope } : {}),
      });
  }
  return { facts, staff };
}

const escapeHtml = (t: string) =>
  t.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
const SMALL = new Set(["and", "with", "of", "in", "on", "for", "the", "a"]);
const titleCase = (t: string) =>
  t
    .split(" ")
    .map((w, i) =>
      i && SMALL.has(w.toLowerCase())
        ? w.toLowerCase()
        : w.charAt(0).toUpperCase() + w.slice(1),
    )
    .join(" ");
export const slug = (t: string) =>
  t
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const clip = (t: string, max: number) => {
  if (t.length <= max) return t;
  const cut = t.slice(0, max + 1);
  return cut
    .slice(0, Math.max(cut.lastIndexOf(" "), 0) || max)
    .replace(/[\s,.;:–-]+$/, "");
};
const NOUN: Record<CategoryKind, string> = {
  cap: "Cap",
  saree: "Saree",
  kurta: "Kurta",
  dupatta: "Dupatta",
  lehenga: "Lehenga",
  other: "",
};

/** Size chart table from reviewed measurements only; columns are the union of measured labels. */
function sizeChartHtml(
  rows: { size: string; measurements: { label: string; value: string }[] }[],
) {
  if (!rows.length) return "";
  const cols = [
    ...new Set(rows.flatMap((r) => r.measurements.map((m) => m.label))),
  ];
  const head = `<tr><th>Size</th>${cols.map((c) => `<th>${escapeHtml(c)}</th>`).join("")}</tr>`;
  const body = rows
    .map(
      (r) =>
        `<tr><td>${escapeHtml(r.size)}</td>${cols.map((c) => `<td>${escapeHtml(r.measurements.find((m) => m.label === c)?.value ?? "–")}</td>`).join("")}</tr>`,
    )
    .join("");
  return `<h3>Size chart</h3><table>${head}${body}</table>`;
}

export const LIMITS = {
  title: 70,
  seoTitle: 70,
  seoDescription: 160,
  tags: 13,
} as const;

export type ListingContent = {
  title: string;
  descriptionHtml: string;
  productType: string;
  tags: string[];
  handle: string;
  seo: { title: string; description: string };
  claims: Fact[];
  /** Buyer search words (English, Hinglish, Hindi) from reviewed facts only; see search-terms.ts. */
  search: SearchTermsResult;
  seoKeywords: string[];
  hindiLine: string | null;
};

/** Shopify-style listing text from accepted facts only. Never a price, stock or delivery claim. */
export function listingContent(input: {
  kind: CategoryKind;
  category: string | null;
  code: string;
  facts: Fact[];
  colourOption: boolean;
  colours: string[];
  sizeChart: {
    size: string;
    measurements: { label: string; value: string }[];
  }[];
}): ListingContent {
  const { kind, facts } = input;
  const first = (slot: string) =>
    facts.find((f) => f.slot === slot && !f.targetLabel)?.value ??
    facts.find((f) => f.slot === slot)?.value ??
    null;
  const productType =
    NOUN[kind] ||
    titleCase(
      (input.category ?? "")
        .replace(/[^a-zA-Z ]+/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    ) ||
    "Product";
  const blouse =
    kind === "saree" && /blouse piece/i.test(first("included") ?? "")
      ? "with Blouse Piece"
      : "";
  const parts: [string, string | null][] = [
    ["colour", input.colourOption ? null : first("colour")],
    ["craft", first("craft")],
    ["fabric", first("fabric")],
  ];
  const build = (ps: [string, string | null][]) => {
    const seen = new Set<string>();
    const words = [...ps.map(([, v]) => v), productType, blouse]
      .filter(Boolean)
      .join(" ")
      .split(" ")
      .filter((w) => {
        const k = w.toLowerCase();
        if (seen.has(k) && !SMALL.has(k)) return false;
        seen.add(k);
        return true;
      });
    return titleCase(words.join(" "));
  };
  let kept = parts;
  let title = build(kept);
  for (const drop of ["colour", "craft"])
    if (title.length > LIMITS.title)
      title = build((kept = kept.filter(([k]) => k !== drop)));
  title = clip(title, LIMITS.title);

  const SECTIONS: [string, string[]][] = [
    ["Fabric", ["fabric", "fibre"]],
    ["Work and craft", ["craft", "zari", "pattern", "origin"]],
    [
      "Design",
      [
        ...(input.colourOption ? [] : ["colour"]),
        "closure",
        "neckline",
        "sleeve",
      ],
    ],
    [
      "Fit and size",
      ["fit", "size", "length", "width", "border_width", "head", "dimensions"],
    ],
    ["Care", ["care"]],
    ["What's included", ["included"]],
  ];
  const html =
    SECTIONS.flatMap(([heading, slots]) => {
      const rows = facts
        .filter((f) => slots.includes(f.slot))
        .map(
          (f) =>
            `<li>${escapeHtml(f.targetLabel ? `${f.label} (${f.targetLabel})` : f.label)}: ${escapeHtml(f.value)}</li>`,
        );
      return rows.length
        ? [`<h3>${escapeHtml(heading)}</h3><ul>${rows.join("")}</ul>`]
        : [];
    }).join("") + sizeChartHtml(input.sizeChart);
  const tagValues = [
    productType,
    ...(input.colourOption ? input.colours : [first("colour")]),
    first("fabric"),
    first("craft"),
    first("pattern"),
  ];
  const tags = [
    ...new Set(
      tagValues
        .filter((v): v is string => Boolean(v))
        .map((v) => v.toLowerCase().trim()),
    ),
  ].slice(0, LIMITS.tags);
  const seoBits = [
    first("fabric") && `${first("fabric")} ${productType.toLowerCase()}`,
    first("craft") && `${first("craft")} work`,
    first("care") && `Care: ${first("care")}`,
  ].filter(Boolean);
  const search = searchTerms({ kind, facts });
  return {
    title,
    descriptionHtml: html,
    productType,
    tags,
    handle: [slug(title), slug(input.code)].filter(Boolean).join("-"),
    seo: {
      title: clip(title, LIMITS.seoTitle),
      description: clip(
        [title, ...seoBits].join(". ") + ".",
        LIMITS.seoDescription,
      ),
    },
    claims: facts,
    search,
    seoKeywords: search.seoKeywords,
    hindiLine: search.hindiLine,
  };
}
