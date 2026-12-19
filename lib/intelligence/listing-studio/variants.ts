import { label } from "@/lib/provider-normalizers/variant-mapping";
import type {
  ColourwayInput,
  ItemMasterRef,
  ListingSnapshot,
  ProductInput,
} from "./types";

export type DraftVariant = {
  threadfloVariantId: string;
  optionValues: { optionName: string; name: string }[];
  sku: string | null;
  barcode: string | null;
  inventoryItem: {
    sku: string | null;
    harmonizedSystemCode: string | null;
    tracked: true;
  };
  /** Never proposed: the owner sets price. */
  price: null;
};
export type VariantIssue = {
  code: string;
  colourwayId?: string;
  detail: string;
  blocking: boolean;
};

const SHOPIFY_MAX_OPTIONS = 3;
const LETTER_SIZES = [
  "xxs",
  "xs",
  "s",
  "m",
  "l",
  "xl",
  "xxl",
  "2xl",
  "xxxl",
  "3xl",
  "4xl",
  "free size",
];
/** Letter sizes in wearing order, numbers by value, anything else after. */
export function sizeRank(size: string | null) {
  const s = label(size);
  const i = LETTER_SIZES.indexOf(s);
  if (i >= 0) return i;
  const n = Number.parseFloat(s);
  return Number.isFinite(n) ? 100 + n : 10_000;
}
const SHOPIFY_MAX_VARIANTS = 100;

/**
 * Colourways and sizes to Shopify options and variants. One Shopify variant per verified Threadflo variant of this
 * design (INT-CORE-002): no pooling across designs, no guessed option values. SKU, barcode and HSN come only from the
 * Item Master; Threadflo variant SKUs are hints and only checked for disagreement.
 */
export function mapVariants(
  product: ProductInput,
  itemMasters: ItemMasterRef[],
  shopify: ListingSnapshot["shopify"],
) {
  const masters = new Map(itemMasters.map((m) => [m.id, m]));
  const listed = new Map(
    (shopify?.confirmedMappings ?? []).map((m) => [
      m.threadfloVariant,
      m.shopifyVariant,
    ]),
  );
  const excluded: { colourwayId: string; reason: string }[] = [];
  const issues: VariantIssue[] = [];
  const eligible: ColourwayInput[] = [];
  for (const c of product.colourways) {
    if (c.designId !== product.designId)
      excluded.push({
        colourwayId: c.id,
        reason: "different_design_not_pooled",
      });
    else if (c.archived)
      excluded.push({ colourwayId: c.id, reason: "archived" });
    else if (!c.verified)
      excluded.push({ colourwayId: c.id, reason: "not_verified" });
    else if (listed.has(c.id))
      excluded.push({ colourwayId: c.id, reason: "already_on_shopify" });
    else eligible.push(c);
  }
  const all = product.colourways.filter(
    (c) => c.designId === product.designId && c.verified && !c.archived,
  );
  const colours = new Set(all.map((c) => label(c.colour)).filter(Boolean));
  const sizes = new Set(all.map((c) => label(c.size)).filter(Boolean));
  const useColour =
    colours.size > 1 ||
    (colours.size === 1 && all.length > 1 && sizes.size <= 1);
  const useSize = sizes.size > 0 && (sizes.size > 1 || all.length > 1);
  const optionNames = [
    ...(useColour ? ["Colour"] : []),
    ...(useSize ? ["Size"] : []),
  ];

  const keyed = new Map<string, ColourwayInput[]>();
  const ready: ColourwayInput[] = [];
  for (const c of eligible) {
    if ((useColour && !label(c.colour)) || (useSize && !label(c.size))) {
      excluded.push({ colourwayId: c.id, reason: "option_value_missing" });
      issues.push({
        code: "option_value_missing",
        colourwayId: c.id,
        detail:
          "Colourway has no colour or size to tell it apart; staff must complete the Threadflo record.",
        blocking: true,
      });
      continue;
    }
    const key = JSON.stringify([
      useColour ? label(c.colour) : "",
      useSize ? label(c.size) : "",
    ]);
    keyed.set(key, [...(keyed.get(key) ?? []), c]);
  }
  for (const group of keyed.values()) {
    if (group.length > 1) {
      for (const c of group)
        excluded.push({ colourwayId: c.id, reason: "duplicate_option_values" });
      issues.push({
        code: "duplicate_option_values",
        detail: `${group.length} verified variants share the same options; Listing Studio will not pick one.`,
        blocking: true,
      });
    } else ready.push(group[0]);
  }
  if (all.length > 1 && !optionNames.length)
    issues.push({
      code: "no_distinguishing_option",
      detail:
        "Several verified variants but no colour or size to separate them.",
      blocking: true,
    });

  const variants: DraftVariant[] = ready
    .sort(
      (a, b) =>
        label(a.colour).localeCompare(label(b.colour)) ||
        sizeRank(a.size) - sizeRank(b.size) ||
        label(a.size).localeCompare(label(b.size), undefined, {
          numeric: true,
        }) ||
        a.id.localeCompare(b.id),
    )
    .map((c) => {
      const im = c.itemMasterId ? masters.get(c.itemMasterId) : undefined;
      if (!im)
        issues.push({
          code: "item_master_missing",
          colourwayId: c.id,
          detail: "No Item Master row: SKU, barcode and HSN are left empty.",
          blocking: true,
        });
      else if (im.status !== "active")
        issues.push({
          code: "item_master_not_active",
          colourwayId: c.id,
          detail: `Item Master is ${im.status}.`,
          blocking: true,
        });
      const sku = im?.business_item_code?.trim() || null;
      if (im && !sku)
        issues.push({
          code: "sku_missing",
          colourwayId: c.id,
          detail: "Item Master has no business code.",
          blocking: true,
        });
      if (sku && c.sku && label(c.sku) !== label(sku))
        issues.push({
          code: "sku_differs_from_item_master",
          colourwayId: c.id,
          detail:
            "Variant SKU differs from the Item Master code; the Item Master code is used.",
          blocking: false,
        });
      if (im && !im.hsn_sac)
        issues.push({
          code: "hsn_missing",
          colourwayId: c.id,
          detail: "Item Master has no HSN.",
          blocking: false,
        });
      return {
        threadfloVariantId: c.id,
        optionValues: [
          ...(useColour
            ? [{ optionName: "Colour", name: c.colour!.trim() }]
            : []),
          ...(useSize ? [{ optionName: "Size", name: c.size!.trim() }] : []),
        ],
        sku,
        barcode: im?.barcode?.trim() || null,
        inventoryItem: {
          sku,
          harmonizedSystemCode: im?.hsn_sac?.trim() || null,
          tracked: true as const,
        },
        price: null,
      };
    });
  const skus = variants.map((v) => v.sku).filter(Boolean);
  if (new Set(skus).size !== skus.length)
    issues.push({
      code: "duplicate_sku",
      detail: "Two variants carry the same Item Master code.",
      blocking: true,
    });
  if (
    optionNames.length > SHOPIFY_MAX_OPTIONS ||
    variants.length > SHOPIFY_MAX_VARIANTS
  )
    issues.push({
      code: "shopify_limits",
      detail: "Too many options or variants for one Shopify product.",
      blocking: true,
    });
  if (!variants.length && !product.colourways.some((c) => listed.has(c.id)))
    issues.push({
      code: "variant_mapping_missing",
      detail: "No verified Threadflo variant can become a Shopify variant.",
      blocking: true,
    });
  const options = optionNames.map((name) => ({
    name,
    values: [
      ...new Set(
        variants.flatMap((v) =>
          v.optionValues
            .filter((o) => o.optionName === name)
            .map((o) => o.name),
        ),
      ),
    ],
  }));
  const alreadyListed = product.colourways
    .filter((c) => listed.has(c.id))
    .map((c) => ({ colourwayId: c.id, shopifyVariant: listed.get(c.id)! }));
  return {
    options,
    variants,
    excluded,
    issues,
    alreadyListed,
    colourOption: useColour,
    colours: [
      ...new Set(ready.map((c) => (c.colour ?? "").trim()).filter(Boolean)),
    ],
  };
}
