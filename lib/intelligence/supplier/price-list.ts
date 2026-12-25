/**
 * Supplier price-list reader.
 *
 * Input is rows already extracted from one or more supplier price lists. The
 * engine normalises units, groups like items conservatively and builds a
 * comparison table plus the changes against the same supplier's previous list.
 *
 * Item text and supplier names come from the lists and are untrusted. They are
 * normalised for comparison and quoted in shortened form; nothing in them is
 * interpreted. Items are merged only on an exact normalised name or an alias the
 * merchant supplied. A near match is reported as "possible same item" and stays
 * separate.
 */
import {
  type Caveat,
  NO_ACTIONS,
  type NoActions,
  PACK_UNITS,
  basisPoints,
  daysBetween,
  fingerprint,
  isIsoDate,
  isPaise,
  normaliseName,
  normaliseUnit,
  quote,
  revision,
} from "./shared";

export type PriceListRow = {
  supplier: string;
  /** Date printed on the list (ISO). null when the list is undated. */
  listDate: string | null;
  itemText: string;
  unit: string | null;
  /** Price for one `unit`, in paise. */
  pricePaise: number | null;
  /** Pieces in one dozen/set/box/pack/bundle, only when the list states it. */
  packSize?: number | null;
  /** Where the row came from, e.g. "list-a.pdf p2 r14". Data only. */
  rowRef?: string | null;
};

export type PriceListThresholds = {
  /** Token overlap (Jaccard, basis points) at which two names are "possible same item". */
  nearMatchBps: number;
  /** A list older than this many days against asOf gets a stale caveat. */
  staleDays: number;
};
export const PRICE_LIST_DEFAULTS: PriceListThresholds = {
  nearMatchBps: 6000,
  staleDays: 90,
};

export type PriceListInput = {
  rows: PriceListRow[];
  /** Merchant-supplied: "these two names are the same item". */
  aliases?: { alias: string; canonical: string }[];
  asOf?: string | null;
  thresholds?: Partial<PriceListThresholds>;
};

export type ComparisonCell = {
  supplier: string;
  listDate: string | null;
  pricePaise: number;
  /** Set when a pack price was divided by a stated pack size. */
  convertedFrom: {
    unit: string;
    packSize: number;
    packPricePaise: number;
  } | null;
  rowRef: string | null;
};
export type ComparisonRow = {
  itemKey: string;
  /** Shortened text of the first row seen for this item. */
  itemLabel: string;
  unit: string;
  prices: ComparisonCell[];
  /** Named only when two or more suppliers quote the item in this unit. */
  lowest: { suppliers: string[]; pricePaise: number } | null;
  spreadPaise: number | null;
};
export type PriceChange = {
  supplier: string;
  itemKey: string;
  itemLabel: string;
  unit: string;
  previousListDate: string;
  listDate: string;
  previousPricePaise: number;
  pricePaise: number;
  changePaise: number;
  changeBps: number | null;
};
export type ExcludedRow = {
  rowRef: string | null;
  supplier: string;
  itemLabel: string;
  code: string;
  detail: string;
};

export type PriceListResult = {
  kind: "supplier_price_lists";
  fingerprint: string;
  revision: string;
  comparison: ComparisonRow[];
  priceChanges: PriceChange[];
  newItems: {
    supplier: string;
    itemKey: string;
    itemLabel: string;
    unit: string;
    listDate: string;
  }[];
  droppedItems: {
    supplier: string;
    itemKey: string;
    itemLabel: string;
    unit: string;
    previousListDate: string;
  }[];
  possibleSameItem: {
    a: string;
    b: string;
    unit: string;
    overlapBps: number;
    note: string;
  }[];
  /** Same item name quoted in different units: listed, never converted. */
  unitMismatches: { itemKey: string; units: string[] }[];
  excluded: ExcludedRow[];
  caveats: Caveat[];
  authorizedActions: NoActions;
};

type Clean = {
  supplier: string;
  supplierKey: string;
  listDate: string | null;
  itemKey: string;
  itemLabel: string;
  unit: string;
  pricePaise: number;
  convertedFrom: ComparisonCell["convertedFrom"];
  rowRef: string | null;
};

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function readSupplierPriceLists(input: PriceListInput): PriceListResult {
  const t = { ...PRICE_LIST_DEFAULTS, ...input.thresholds };
  const caveats: Caveat[] = [];
  const excluded: ExcludedRow[] = [];
  const aliases = new Map<string, string>();
  for (const entry of input.aliases ?? []) {
    const from = normaliseName(entry.alias),
      to = normaliseName(entry.canonical);
    if (from && to) aliases.set(from, to);
  }

  const clean: Clean[] = [];
  for (const row of input.rows) {
    const supplier = quote(row.supplier, 60);
    const itemLabel = quote(row.itemText, 60);
    const rowRef = row.rowRef ? quote(row.rowRef, 60) : null;
    const drop = (code: string, detail: string) =>
      excluded.push({ rowRef, supplier, itemLabel, code, detail });
    const name = normaliseName(row.itemText);
    const supplierKey = normaliseName(row.supplier);
    if (!supplierKey) {
      drop("source_missing", "The row has no supplier.");
      continue;
    }
    if (!name) {
      drop("source_missing", "The row has no item text.");
      continue;
    }
    if (!isPaise(row.pricePaise) || row.pricePaise <= 0) {
      drop(
        "price_missing",
        "The row has no usable price. A missing price is not treated as zero.",
      );
      continue;
    }
    if (row.listDate !== null && !isIsoDate(row.listDate)) {
      drop("list_date_invalid", "The list date is not a real calendar date.");
      continue;
    }
    const rawUnit = normaliseUnit(row.unit);
    if (!rawUnit) {
      drop(
        "unit_ambiguous",
        row.unit
          ? `The unit “${quote(row.unit, 20)}” is not recognised.`
          : "The row has no unit.",
      );
      continue;
    }
    let unit = rawUnit,
      pricePaise = row.pricePaise;
    let convertedFrom: Clean["convertedFrom"] = null;
    if (PACK_UNITS.has(rawUnit)) {
      const size = row.packSize;
      if (size === null || size === undefined) {
        // Kept as its own unit: comparable only with the same pack unit, never per piece.
        caveats.push({
          code: "unit_ambiguous",
          detail: `“${itemLabel}” from ${supplier} is priced per ${rawUnit} with no stated pack size. It was not converted to a per-piece price.`,
        });
      } else if (!Number.isInteger(size) || size <= 0) {
        drop(
          "unit_ambiguous",
          `The stated pack size for one ${rawUnit} is not a whole positive number.`,
        );
        continue;
      } else {
        convertedFrom = {
          unit: rawUnit,
          packSize: size,
          packPricePaise: row.pricePaise,
        };
        unit = "piece";
        pricePaise = Math.round(row.pricePaise / size);
      }
    }
    clean.push({
      supplier,
      supplierKey,
      listDate: row.listDate,
      itemKey: aliases.get(name) ?? name,
      itemLabel,
      unit,
      pricePaise,
      convertedFrom,
      rowRef,
    });
  }

  // One supplier's lists, newest first. Undated lists cannot be ordered against dated ones.
  const bySupplier = new Map<string, Clean[]>();
  for (const row of clean)
    bySupplier.set(row.supplierKey, [
      ...(bySupplier.get(row.supplierKey) ?? []),
      row,
    ]);
  const latest: Clean[] = [];
  const priceChanges: PriceChange[] = [];
  const newItems: PriceListResult["newItems"] = [];
  const droppedItems: PriceListResult["droppedItems"] = [];
  const asOf = isIsoDate(input.asOf) ? input.asOf : null;
  const conflicts = new Set<string>();

  for (const [, rows] of [...bySupplier].sort(([a], [b]) => cmp(a, b))) {
    const supplier = rows[0].supplier;
    const dates = [...new Set(rows.map((r) => r.listDate))];
    const dated = dates
      .filter((d): d is string => d !== null)
      .sort()
      .reverse();
    if (dates.includes(null)) {
      caveats.push({
        code: "list_date_missing",
        detail: dated.length
          ? `${supplier} has an undated list alongside dated ones. The undated rows were left out because they cannot be placed in order.`
          : `${supplier}'s list is undated, so its prices cannot be called current and no price change was worked out.`,
      });
      if (dated.length)
        for (const row of rows.filter((r) => r.listDate === null))
          excluded.push({
            rowRef: row.rowRef,
            supplier,
            itemLabel: row.itemLabel,
            code: "list_date_missing",
            detail: "Undated row from a supplier that also has dated lists.",
          });
    }
    const pick = (date: string | null) => {
      const map = new Map<string, Clean>();
      for (const row of rows.filter((r) => r.listDate === date)) {
        const key = `${row.itemKey}|${row.unit}`;
        const seen = map.get(key);
        if (seen && seen.pricePaise !== row.pricePaise)
          conflicts.add(`${row.supplierKey}|${date}|${key}`);
        if (!seen) map.set(key, row);
      }
      for (const [key, row] of [...map])
        if (conflicts.has(`${row.supplierKey}|${date}|${key}`)) {
          map.delete(key);
          excluded.push({
            rowRef: row.rowRef,
            supplier,
            itemLabel: row.itemLabel,
            code: "source_conflict",
            detail: `The same list gives more than one price for this item per ${row.unit}. Neither was used.`,
          });
        }
      return map;
    };
    const current = pick(dated.length ? dated[0] : null);
    latest.push(...current.values());
    if (asOf && dated.length && daysBetween(dated[0], asOf) > t.staleDays)
      caveats.push({
        code: "source_stale",
        detail: `${supplier}'s newest list is dated ${dated[0]}, more than ${t.staleDays} days before ${asOf}.`,
      });
    if (dated.length < 2) continue;
    const previous = pick(dated[1]);
    for (const [key, row] of [...current].sort(([a], [b]) => cmp(a, b))) {
      const before = previous.get(key);
      if (!before)
        newItems.push({
          supplier,
          itemKey: row.itemKey,
          itemLabel: row.itemLabel,
          unit: row.unit,
          listDate: dated[0],
        });
      else if (before.pricePaise !== row.pricePaise)
        priceChanges.push({
          supplier,
          itemKey: row.itemKey,
          itemLabel: row.itemLabel,
          unit: row.unit,
          previousListDate: dated[1],
          listDate: dated[0],
          previousPricePaise: before.pricePaise,
          pricePaise: row.pricePaise,
          changePaise: row.pricePaise - before.pricePaise,
          changeBps: basisPoints(
            row.pricePaise - before.pricePaise,
            before.pricePaise,
          ),
        });
    }
    for (const [key, row] of [...previous].sort(([a], [b]) => cmp(a, b)))
      if (!current.has(key))
        droppedItems.push({
          supplier,
          itemKey: row.itemKey,
          itemLabel: row.itemLabel,
          unit: row.unit,
          previousListDate: dated[1],
        });
  }

  const groups = new Map<string, Clean[]>();
  for (const row of latest) {
    const key = `${row.itemKey}|${row.unit}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const comparison: ComparisonRow[] = [...groups]
    .sort(([a], [b]) => cmp(a, b))
    .map(([, rows]) => {
      const prices = rows
        .map((r) => ({
          supplier: r.supplier,
          listDate: r.listDate,
          pricePaise: r.pricePaise,
          convertedFrom: r.convertedFrom,
          rowRef: r.rowRef,
        }))
        .sort(
          (a, b) => a.pricePaise - b.pricePaise || cmp(a.supplier, b.supplier),
        );
      const several = new Set(rows.map((r) => r.supplierKey)).size >= 2;
      const low = prices[0].pricePaise;
      return {
        itemKey: rows[0].itemKey,
        itemLabel: rows[0].itemLabel,
        unit: rows[0].unit,
        prices,
        lowest: several
          ? {
              suppliers: prices
                .filter((p) => p.pricePaise === low)
                .map((p) => p.supplier),
              pricePaise: low,
            }
          : null,
        spreadPaise: several
          ? prices[prices.length - 1].pricePaise - low
          : null,
      };
    });

  const unitsByItem = new Map<string, Set<string>>();
  for (const row of comparison)
    unitsByItem.set(
      row.itemKey,
      (unitsByItem.get(row.itemKey) ?? new Set()).add(row.unit),
    );
  const unitMismatches = [...unitsByItem]
    .filter(([, units]) => units.size > 1)
    .map(([itemKey, units]) => ({ itemKey, units: [...units].sort() }));
  if (unitMismatches.length)
    caveats.push({
      code: "unit_mismatch",
      detail:
        "Some items are quoted in different units by different suppliers. They are shown on separate rows and were not converted.",
    });

  const possibleSameItem: PriceListResult["possibleSameItem"] = [];
  const names = [
    ...new Set(comparison.map((r) => `${r.itemKey}|${r.unit}`)),
  ].sort();
  for (let i = 0; i < names.length; i += 1)
    for (let j = i + 1; j < names.length; j += 1) {
      const [a, unitA] = names[i].split("|"),
        [b, unitB] = names[j].split("|");
      if (unitA !== unitB) continue;
      const ta = new Set(a.split(" ")),
        tb = new Set(b.split(" "));
      const shared = [...ta].filter((token) => tb.has(token)).length;
      const overlapBps = Math.round(
        (shared * 10_000) / (ta.size + tb.size - shared),
      );
      if (overlapBps >= t.nearMatchBps)
        possibleSameItem.push({
          a: a < b ? a : b,
          b: a < b ? b : a,
          unit: unitA,
          overlapBps,
          note: "Possible same item. Not merged; add an alias if they are the same.",
        });
    }

  if (comparison.some((r) => r.lowest))
    caveats.push({
      code: "price_only",
      detail:
        "“Lowest” compares list prices only. Quality, minimum order, credit terms, freight and GST treatment are not compared.",
    });
  if (!clean.length)
    caveats.push({
      code: "source_missing",
      detail: "No usable price rows were supplied.",
    });

  const lists = [
    ...new Set(clean.map((r) => `${r.supplierKey}|${r.listDate}`)),
  ].sort();
  const body = {
    comparison,
    priceChanges,
    newItems,
    droppedItems,
    possibleSameItem,
    unitMismatches,
    excluded,
    caveats,
  };
  return {
    kind: "supplier_price_lists",
    fingerprint: fingerprint("supplier-price-lists", lists),
    revision: revision(body),
    ...body,
    authorizedActions: NO_ACTIONS,
  };
}
