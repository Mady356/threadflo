/**
 * Deterministic split of messy item names ("Blk Kurta XL", "Saree-Red-Zari") into product, colourway, size and design.
 *
 * Only listed vocabulary is recognised. A token that could mean two things (for example "Gr": green or grey) stays
 * ambiguous with both candidates; two products, two colours, two sizes or two design numbers also stay ambiguous.
 * Words outside the vocabulary are kept verbatim as a descriptor and never guessed into a field.
 */
import type { NameSplit, Part } from "./types";

const PRODUCTS: [string, string][] = [
  ["kurta set", "Kurta set"],
  ["salwar suit", "Salwar suit"],
  ["nehru jacket", "Nehru jacket"],
  ["kurta", "Kurta"],
  ["kurti", "Kurti"],
  ["saree", "Saree"],
  ["sari", "Saree"],
  ["lehenga", "Lehenga"],
  ["lehnga", "Lehenga"],
  ["dupatta", "Dupatta"],
  ["suit", "Suit"],
  ["anarkali", "Anarkali"],
  ["sherwani", "Sherwani"],
  ["blouse", "Blouse"],
  ["palazzo", "Palazzo"],
  ["churidar", "Churidar"],
  ["gown", "Gown"],
  ["kaftan", "Kaftan"],
  ["dhoti", "Dhoti"],
  ["stole", "Stole"],
];

const COLOURS: [string, string][] = [
  ["off white", "Off white"],
  ["rani pink", "Rani pink"],
  ["ofwht", "Off white"],
  ["black", "Black"],
  ["blk", "Black"],
  ["blck", "Black"],
  ["white", "White"],
  ["wht", "White"],
  ["red", "Red"],
  ["maroon", "Maroon"],
  ["mrn", "Maroon"],
  ["navy", "Navy"],
  ["nvy", "Navy"],
  ["blue", "Blue"],
  ["blu", "Blue"],
  ["green", "Green"],
  ["grn", "Green"],
  ["grey", "Grey"],
  ["gray", "Grey"],
  ["gry", "Grey"],
  ["yellow", "Yellow"],
  ["ylw", "Yellow"],
  ["pink", "Pink"],
  ["pnk", "Pink"],
  ["gold", "Gold"],
  ["golden", "Gold"],
  ["gld", "Gold"],
  ["silver", "Silver"],
  ["slv", "Silver"],
  ["cream", "Cream"],
  ["crm", "Cream"],
  ["beige", "Beige"],
  ["peach", "Peach"],
  ["mustard", "Mustard"],
  ["teal", "Teal"],
  ["purple", "Purple"],
  ["orange", "Orange"],
  ["magenta", "Magenta"],
  ["wine", "Wine"],
  ["multi", "Multi"],
  ["multicolour", "Multi"],
  ["multicolor", "Multi"],
];
/** Abbreviations with more than one reading. They are never resolved by guessing. */
const AMBIGUOUS_COLOURS: Record<string, string[]> = {
  gr: ["Green", "Grey"],
  bl: ["Black", "Blue"],
};

const SIZES: [string, string][] = [
  ["free size", "Free size"],
  ["freesize", "Free size"],
  ["fs", "Free size"],
  ["xs", "XS"],
  ["s", "S"],
  ["m", "M"],
  ["l", "L"],
  ["xl", "XL"],
  ["xxl", "XXL"],
  ["2xl", "XXL"],
  ["xxxl", "XXXL"],
  ["3xl", "XXXL"],
  ["4xl", "4XL"],
  ["5xl", "5XL"],
];

const lookup = (list: [string, string][]) =>
  new Map(list.map(([k, v]) => [k, v]));
const productMap = lookup(PRODUCTS);
const colourMap = lookup(COLOURS);
const sizeMap = lookup(SIZES);
const phraseLengths = (list: [string, string][]) =>
  [...new Set(list.map(([k]) => k.split(" ").length))].sort((a, b) => b - a);

export function tokenise(name: string) {
  return String(name)
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .split(/[\s\-_/|,;+()[\].]+/)
    .filter(Boolean);
}

/** Canonical colour for a column value or a token: one value, several candidates, or nothing. */
export function readColour(text: string): string[] {
  const key = tokenise(text).join(" ").toLowerCase();
  if (!key) return [];
  if (colourMap.has(key)) return [colourMap.get(key)!];
  if (AMBIGUOUS_COLOURS[key]) return AMBIGUOUS_COLOURS[key];
  return [];
}
export function readSize(text: string): string | null {
  const tokens = tokenise(text).map((t) => t.toLowerCase());
  const key = tokens.join(" ");
  if (sizeMap.has(key)) return sizeMap.get(key)!;
  const marked = key.match(/^(?:size|sz)\s*(\d{2})$/);
  if (marked) return marked[1];
  if (/^\d{2}$/.test(key) && Number(key) >= 26 && Number(key) <= 56) return key;
  return null;
}

const part = (values: string[], from: Part["from"]): Part => {
  const unique = [...new Set(values)];
  if (!unique.length)
    return { value: null, status: "missing", candidates: [], from: null };
  if (unique.length === 1)
    return { value: unique[0], status: "found", candidates: unique, from };
  return { value: null, status: "ambiguous", candidates: unique, from };
};

export function splitName(
  name: string,
  columns: { colour?: string | null; size?: string | null } = {},
): NameSplit {
  const tokens = tokenise(name);
  const lower = tokens.map((t) => t.toLowerCase());
  const products: string[] = [];
  const colours: string[] = [];
  const colourAlternatives: string[][] = [];
  const sizes: string[] = [];
  const designs: string[] = [];
  const rest: string[] = [];
  const reasons: string[] = [];
  let i = 0;
  // The size marker "Sz 40" / "Size 40" is the only way a bare two-digit number becomes a size.
  outer: while (i < lower.length) {
    for (const [map, out, lengths] of [
      [productMap, products, phraseLengths(PRODUCTS)],
      [colourMap, colours, phraseLengths(COLOURS)],
      [sizeMap, sizes, phraseLengths(SIZES)],
    ] as const) {
      for (const n of lengths) {
        const phrase = lower.slice(i, i + n).join(" ");
        if (n <= lower.length - i && map.has(phrase)) {
          out.push(map.get(phrase)!);
          i += n;
          continue outer;
        }
      }
    }
    const t = lower[i];
    if (AMBIGUOUS_COLOURS[t]) {
      colourAlternatives.push(AMBIGUOUS_COLOURS[t]);
      reasons.push(
        `"${tokens[i]}" could be ${AMBIGUOUS_COLOURS[t].join(" or ")}`,
      );
    } else if (
      (t === "size" || t === "sz") &&
      /^\d{2}$/.test(lower[i + 1] || "")
    ) {
      sizes.push(lower[i + 1]);
      i += 2;
      continue;
    } else if (t === "size" || t === "sz") {
      // A bare size marker with no number is filler.
    } else if (/\d/.test(t)) designs.push(tokens[i].toUpperCase());
    else rest.push(tokens[i]);
    i += 1;
  }

  let colour = part(colours, "name");
  if (colourAlternatives.length)
    colour = {
      value: null,
      status: "ambiguous",
      candidates: [...new Set([...colours, ...colourAlternatives.flat()])],
      from: "name",
    };
  else if (colour.status === "ambiguous")
    reasons.push(
      `Several colours in the name: ${colour.candidates.join(", ")}`,
    );
  let size = part(sizes, "name");
  if (size.status === "ambiguous")
    reasons.push(`Several sizes in the name: ${size.candidates.join(", ")}`);
  const product = part(products, "name");
  if (product.status === "ambiguous")
    reasons.push(
      `Several products in the name: ${product.candidates.join(", ")}`,
    );
  const design = part(designs, "name");
  if (design.status === "ambiguous")
    reasons.push(
      `Several design numbers in the name: ${design.candidates.join(", ")}`,
    );

  // An explicit column fills a gap. When it disagrees with the name, both readings stay as candidates.
  const columnColour = columns.colour ? readColour(columns.colour) : [];
  if (columns.colour && !columnColour.length)
    reasons.push(
      `Colour column value "${columns.colour}" is not in the vocabulary`,
    );
  if (columnColour.length) {
    if (colour.status === "missing")
      colour = { ...part(columnColour, "column") };
    else if (
      colour.status === "found" &&
      !(columnColour.length === 1 && columnColour[0] === colour.value)
    ) {
      colour = {
        value: null,
        status: "ambiguous",
        candidates: [...new Set([colour.value!, ...columnColour])],
        from: "name_and_column",
      };
      reasons.push("The name and the Colour column disagree");
    }
  }
  const columnSize = columns.size ? readSize(columns.size) : null;
  if (columnSize) {
    if (size.status === "missing") size = part([columnSize], "column");
    else if (size.status === "found" && size.value !== columnSize) {
      size = {
        value: null,
        status: "ambiguous",
        candidates: [size.value!, columnSize],
        from: "name_and_column",
      };
      reasons.push("The name and the Size column disagree");
    }
  }

  const parts = [product, colour, size, design];
  const status = parts.some((p) => p.status === "ambiguous")
    ? "ambiguous"
    : product.status === "missing" || colour.status === "missing"
      ? "incomplete"
      : "clean";
  return {
    raw: name,
    tokens,
    product,
    colour,
    size,
    design,
    descriptor: rest.length ? rest.join(" ") : null,
    status,
    reasons,
  };
}

/** A comparison key for "similar name" review: never an identity. */
export const similarityKey = (s: NameSplit) =>
  [
    s.product.value,
    s.colour.value,
    s.size.value,
    s.design.value,
    s.descriptor?.toLowerCase(),
  ]
    .map((v) => v ?? "?")
    .join("|");
